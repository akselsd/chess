// The training session: shows one card at a time on a chessground board.
import { Chessground } from '../vendor/chessground.min.js';
import { Chess } from '../vendor/chess.js';
import { cards, replay, fmtMove, fmtPath, lineById } from './data.js';
import { state } from './store.js';
import * as srs from './srs.js';
import { esc, rich } from './util.js';

const OPP_DELAY = 450;

function dests(chess) {
  const map = new Map();
  for (const m of chess.moves({ verbose: true })) {
    if (!map.has(m.from)) map.set(m.from, []);
    map.get(m.from).push(m.to);
  }
  return map;
}

function classify(loss) {
  if (loss == null) return null;
  if (loss <= 25) return { cls: 'alt', label: 'Fine, but not our move' };
  if (loss <= 70) return { cls: 'inacc', label: 'Inaccuracy' };
  if (loss <= 200) return { cls: 'mistake', label: 'Mistake' };
  return { cls: 'blunder', label: 'Blunder' };
}

const fmtLoss = (loss) => (loss >= 1900 ? 'loses by force' : `about ${(loss / 100).toFixed(1)} pawns worse than the best move`);

/**
 * @param root      element to render into
 * @param opts.title    heading
 * @param opts.items    [{ key, intro }] - intro cards are shown with the answer
 * @param opts.line     optional line (when walking a line start to finish)
 * @param opts.onExit   called when the user leaves
 */
export function startSession(root, { title, items, line = null, onExit }) {
  let idx = 0;
  let queue = items.map((it) => ({ ...it }));
  const total = queue.length;
  const stats = { good: 0, hard: 0, again: 0, learned: 0 };
  const failedOnce = new Set();
  let cg = null;
  let chess = new Chess();
  let cur = null;      // current queue item
  let card = null;
  let phase = 'idle';  // idle | ask | wrong | done
  let hintLevel = 0;
  let helped = false;  // used a hint or tried an equally-good alternative
  let missed = false;  // played a bad move or revealed the answer
  let timer = null;

  root.innerHTML = `
    <div class="train">
      <div class="train-top">
        <button class="icon-btn" data-act="exit" aria-label="Back">←</button>
        <div class="train-title"><div class="t1">${esc(title)}</div><div class="t2" id="t2"></div></div>
        <div class="train-count" id="count"></div>
      </div>
      <div class="progress"><div id="bar"></div></div>
      <div class="board-wrap"><div id="board" class="board"></div></div>
      <div class="panel" id="panel"></div>
    </div>`;
  const $ = (id) => root.querySelector('#' + id);
  const panel = $('panel');

  root.querySelector('.train').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'exit') exit();
    else if (act === 'hint') hint();
    else if (act === 'reveal') reveal();
    else if (act === 'retry') retry();
    else if (act === 'next') next();
    else if (act === 'again') restart();
  });

  function exit() {
    clearTimeout(timer);
    cg?.destroy();
    onExit();
  }

  function shapes(list) { cg.setAutoShapes(list); }

  function lock() { cg.set({ movable: { color: undefined, dests: new Map() } }); }

  function unlock() {
    cg.set({
      turnColor: chess.turn() === 'w' ? 'white' : 'black',
      movable: { color: chess.turn() === 'w' ? 'white' : 'black', dests: dests(chess) },
    });
  }

  function setBoard(c, lastMove) {
    cg.set({
      fen: c.fen(),
      turnColor: c.turn() === 'w' ? 'white' : 'black',
      lastMove: lastMove ? [lastMove.from, lastMove.to] : undefined,
      check: c.inCheck(),
    });
  }

  function show() {
    clearTimeout(timer);
    if (idx >= queue.length) return finish();
    cur = queue[idx];
    card = cards[cur.key];
    hintLevel = 0; helped = false; missed = false;
    phase = 'idle';
    const op = lineById.get(card.lines[0]).opening;
    const lineName = line ? '' : lineById.get(card.lines[0]).name;
    $('t2').textContent = line ? line.summary : `${op.name} · ${lineName}`;
    $('count').textContent = `${Math.min(idx + 1, queue.length)}/${queue.length}`;
    $('bar').style.width = `${(idx / queue.length) * 100}%`;

    const orientation = op.color;
    const before = replay(card.path.slice(0, -1));
    if (!cg) {
      cg = Chessground($('board'), {
        fen: before.fen(),
        orientation,
        coordinates: true,
        animation: { duration: 220 },
        highlight: { lastMove: true, check: true },
        movable: { free: false, color: undefined, showDests: true, events: { after: onUserMove } },
        premovable: { enabled: false },
        drawable: { enabled: false, visible: true },
        draggable: { showGhost: true },
      });
    } else {
      cg.set({ orientation });
      if (before.fen().split(' ')[0] !== cg.getFen()) setBoard(before);
    }
    shapes([]);
    lock();
    renderThinking();
    const playOpp = () => {
      chess = before;
      let mv = null;
      if (card.path.length) mv = chess.move(card.path[card.path.length - 1]);
      setBoard(chess, mv);
      ask();
    };
    if (card.path.length) timer = setTimeout(playOpp, OPP_DELAY); else playOpp();
  }

  function personalNote() {
    const d = state.insights?.deviations?.[cur.key];
    if (!d) return '';
    return `<div class="note personal">⚑ You have left the repertoire here in ${d.n} of your own game${d.n === 1 ? '' : 's'}.</div>`;
  }

  function renderThinking() { panel.innerHTML = '<div class="prompt muted">…</div>'; }

  function ask() {
    phase = 'ask';
    unlock();
    const side = chess.turn() === 'w' ? 'White' : 'Black';
    if (cur.intro) {
      shapes([{ orig: card.from, dest: card.to, brush: 'green' }]);
      panel.innerHTML = `
        <div class="tag new">New move</div>
        <h2>${esc(fmtMove(card))}</h2>
        ${card.opp ? `<p class="opp">${rich(card.opp)}</p>` : ''}
        <p>${rich(card.why)}</p>
        <p class="muted small">Play it on the board to continue.</p>`;
    } else {
      panel.innerHTML = `
        <div class="prompt"><span class="dot ${side.toLowerCase()}"></span>${side} to move — what do you play?</div>
        ${card.path.length ? `<p class="muted small">${esc(fmtPath(card.path))}</p>` : ''}
        ${personalNote()}
        <div id="hintbox"></div>
        <div class="actions">
          <button class="btn ghost" data-act="hint">Hint</button>
          <button class="btn ghost" data-act="reveal">Show answer</button>
        </div>`;
    }
  }

  function hint() {
    if (phase !== 'ask') return;
    helped = true;
    hintLevel++;
    const box = root.querySelector('#hintbox');
    if (hintLevel === 1) {
      box.innerHTML = `${card.opp ? `<p class="opp">${rich(card.opp)}</p>` : ''}<p class="hint">💡 ${rich(card.hint)}</p>`;
      root.querySelector('[data-act="hint"]').textContent = 'Show piece';
    } else {
      shapes([{ orig: card.from, brush: 'yellow' }]);
      root.querySelector('[data-act="hint"]').disabled = true;
    }
  }

  function markMissed() {
    missed = true;
    if (failedOnce.has(cur.key)) return;
    failedOnce.add(cur.key);
    srs.grade(cur.key, 'again');
    stats.again++;
  }

  function reveal() {
    if (phase !== 'ask') return;
    markMissed();
    shapes([{ orig: card.from, dest: card.to, brush: 'green' }]);
    const box = root.querySelector('#hintbox');
    box.innerHTML = `<p class="hint">The move is <b>${esc(fmtMove(card))}</b>. Play it on the board.</p>`;
    root.querySelector('.actions').remove();
  }

  function onUserMove(orig, dest) {
    if (phase !== 'ask') return;
    const legal = chess.moves({ verbose: true }).find((m) => m.from === orig && m.to === dest && (!m.promotion || m.promotion === 'q'));
    if (!legal) { setBoard(chess); unlock(); return; }
    if (legal.san === card.san) return correct();
    wrong(legal);
  }

  function correct() {
    const mv = chess.move(card.san);
    setBoard(chess, mv);
    lock();
    shapes([]);
    phase = 'done';

    let result;
    if (cur.intro) {
      srs.introduce(cur.key);
      stats.learned++;
      result = 'learned';
    } else if (missed) {
      result = 'again'; // already graded in markMissed()
    } else if (failedOnce.has(cur.key)) {
      result = 'relearned';
    } else {
      result = helped ? 'hard' : 'good';
    }

    if (result === 'again') {
      requeue();
    } else if (result === 'relearned') {
      srs.grade(cur.key, 'hard');
    } else if (result === 'good' || result === 'hard') {
      // Only move the schedule forward when the card was actually due;
      // practising a line early shouldn't inflate intervals.
      if (srs.isNew(cur.key) || srs.isDue(cur.key)) srs.grade(cur.key, result);
      stats[result]++;
    }

    const last = idx === queue.length - 1;
    const when = result === 'again' ? (line ? 'added to your reviews' : 'coming back later this session')
      : result === 'learned' ? '' : `next review ${srs.nextReview(cur.key)}`;
    panel.innerHTML = `
      <div class="tag ${result === 'again' ? 'bad' : 'ok'}">${result === 'again' ? 'Now you know' : result === 'learned' ? 'Got it' : 'Correct'}</div>
      <h2>${esc(fmtMove(card))}</h2>
      ${!cur.intro ? `<p>${rich(card.why)}</p>` : ''}
      ${when ? `<p class="muted small">${when}</p>` : ''}
      <div class="actions"><button class="btn primary" data-act="next">${last ? 'Finish' : 'Next'}</button></div>`;
    if (cur.intro || (state.settings.autoAdvance && result === 'good')) {
      timer = setTimeout(next, cur.intro ? 500 : 1100);
    }
  }

  function requeue() {
    // bring the card back a few positions later (not in a line walk: order matters there)
    if (line) return;
    const at = Math.min(queue.length, idx + 4);
    queue.splice(at, 0, { key: cur.key, intro: false });
  }

  function wrong(mv) {
    const ev = card.ev?.[mv.san];
    const loss = ev ? ev[0] : null;
    const custom = card.mistakes?.[mv.san];
    let cl = classify(loss);
    if (custom && cl?.cls === 'alt') cl = { cls: 'inacc', label: 'Not our move' };
    const isAlt = cl?.cls === 'alt' && !custom;
    if (isAlt || cur.intro) helped = true; else markMissed();

    // show the move and the opponent's best answer
    const tmp = new Chess(chess.fen());
    const played = tmp.move(mv.san);
    setBoard(tmp, played);
    lock();
    const sh = [];
    let replyTxt = '';
    if (!isAlt && ev?.[1]) {
      try {
        const r = tmp.move(ev[1]);
        sh.push({ orig: r.from, dest: r.to, brush: 'red' });
        replyTxt = `The engine's reply: <b>${esc(ev[1])}</b> (red arrow).`;
      } catch { /* stale data */ }
    }
    shapes(sh);
    phase = 'wrong';

    const mine = state.insights?.deviations?.[cur.key]?.moves?.[mv.san];
    const body = custom
      ? `<p>${rich(custom)}</p>`
      : isAlt
        ? `<p>The engine rates <b>${esc(mv.san)}</b> about as highly as the repertoire move, so this isn't a mistake. But the plans in this course are built on a different move here, so stick with one.</p>`
        : `<p>${cl ? `<b>${esc(mv.san)}</b> is ${fmtLoss(loss)}.` : `<b>${esc(mv.san)}</b> is not the repertoire move.`}</p>`;
    panel.innerHTML = `
      <div class="tag ${isAlt ? 'warn' : 'bad'}">${cl ? cl.label : 'Not the move'}</div>
      <h2>${esc(fmtMove(card, mv.san))}${isAlt ? '' : '?'}</h2>
      ${body}
      ${custom && cl && loss > 25 ? `<p class="muted small">Engine: ${fmtLoss(loss)}.</p>` : ''}
      ${replyTxt ? `<p class="muted small">${replyTxt}</p>` : ''}
      ${mine ? `<p class="note personal">⚑ You played this in ${mine} of your own game${mine === 1 ? '' : 's'}.</p>` : ''}
      ${!isAlt ? `<p class="hint">💡 ${rich(card.hint)}</p>` : ''}
      <div class="actions"><button class="btn primary" data-act="retry">Try again</button></div>`;
  }

  const lastOpp = () => (card.path.length ? replay(card.path.slice(0, -1)).move(card.path[card.path.length - 1]) : null);

  function retry() {
    if (phase !== 'wrong') return;
    if (cur.intro) { setBoard(chess, lastOpp()); return ask(); }
    setBoard(chess, lastOpp());
    shapes([]);
    phase = 'ask';
    unlock();
    panel.innerHTML = `
      <div class="prompt"><span class="dot ${chess.turn() === 'w' ? 'white' : 'black'}"></span>Try again.</div>
      <div id="hintbox"><p class="hint">💡 ${rich(card.hint)}</p></div>
      <div class="actions">
        <button class="btn ghost" data-act="hint">Show piece</button>
        <button class="btn ghost" data-act="reveal">Show answer</button>
      </div>`;
    hintLevel = 1;
  }

  function next() {
    if (phase !== 'done') return;
    clearTimeout(timer);
    idx++;
    show();
  }

  function restart() {
    // quiz the same line again without the answers
    queue = line.cardKeys.map((key) => ({ key, intro: false }));
    idx = 0;
    stats.good = stats.hard = stats.again = stats.learned = 0;
    failedOnce.clear();
    show();
  }

  function finish() {
    phase = 'end';
    $('bar').style.width = '100%';
    $('count').textContent = '';
    shapes([]);
    const parts = [];
    if (stats.learned) parts.push(`${stats.learned} new`);
    if (stats.good) parts.push(`${stats.good} correct`);
    if (stats.hard) parts.push(`${stats.hard} with help`);
    if (stats.again) parts.push(`${stats.again} missed`);
    panel.innerHTML = `
      <div class="tag ok">Done</div>
      <h2>${line ? esc(line.name) : 'Session complete'}</h2>
      <p class="muted">${parts.join(' · ') || `${total} cards`}</p>
      ${line?.plan ? `<h3>What now?</h3><p>${rich(line.plan)}</p>` : ''}
      <div class="actions">
        ${line ? `<button class="btn ghost" data-act="again">${stats.learned ? 'Quiz me on this line' : 'Again'}</button>` : ''}
        <button class="btn primary" data-act="exit">Back to overview</button>
      </div>`;
  }

  show();
}
