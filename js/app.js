import { loadData, openings, cards, order, meta, fmtPath, fmtMove, lineById } from './data.js';
import { state, save, exportState, importState, resetProgress } from './store.js';
import { isNew, isDue } from './srs.js';
import { startSession } from './train.js';
import { fetchLichess, parsePgn, analyse } from './games.js';
import { esc, rich, plural } from './util.js';

const app = document.getElementById('app');
let training = false;

const byOrder = (a, b) => order.get(a) - order.get(b);
const allKeys = () => Object.keys(cards);
const dueKeys = (keys = allKeys()) => keys.filter((k) => isDue(k)).sort(byOrder);
const mistakeKeys = () => Object.entries(state.insights?.deviations || {})
  .filter(([k]) => cards[k]).sort((a, b) => b[1].n - a[1].n).map(([k]) => k);

function shell(active, body) {
  app.innerHTML = `
    <header class="top">
      <h1>♞ Opening Trainer</h1>
      <nav>
        <a href="#/" class="${active === 'home' ? 'on' : ''}">Train</a>
        <a href="#/games" class="${active === 'games' ? 'on' : ''}">My games</a>
        <a href="#/settings" class="${active === 'settings' ? 'on' : ''}">Settings</a>
      </nav>
    </header>
    <main>${body}</main>`;
}

function train(opts) {
  if (!opts.items.length) return;
  training = true;
  startSession(app, { ...opts, onExit: () => { training = false; route(); } });
  window.scrollTo(0, 0);
}

/* ---------- Home ---------- */

function lineStatus(line) {
  const keys = line.cardKeys;
  const fresh = keys.filter(isNew).length;
  const due = keys.filter((k) => isDue(k)).length;
  if (fresh === keys.length) return { cls: 'new', text: 'New' };
  if (fresh) return { cls: 'new', text: `${fresh} new` };
  if (due) return { cls: 'due', text: `${due} due` };
  return { cls: 'ok', text: '✓' };
}

function home() {
  const due = dueKeys();
  const total = allKeys().length;
  const seen = allKeys().filter((k) => !isNew(k)).length;
  const mk = mistakeKeys();
  shell('home', `
    <section class="hero">
      <button class="btn primary big" data-act="review" ${due.length ? '' : 'disabled'}>
        ${due.length ? `Review ${plural(due.length, 'due card')}` : seen ? 'Nothing due — nice' : 'Pick a line below to start'}
      </button>
      ${mk.length ? `<button class="btn ghost big" data-act="mistakes">⚑ Drill my game mistakes (${mk.length})</button>` : ''}
      <p class="muted small center">${seen}/${total} positions learned</p>
    </section>
    ${openings.map((op) => {
      const keys = [...op.cardKeys];
      const s = keys.filter((k) => !isNew(k)).length;
      return `
      <section class="opening">
        <div class="opening-head">
          <h2><span class="dot ${op.color}"></span>${esc(op.name)} <span class="muted small">as ${op.color}</span></h2>
          <span class="muted small">${s}/${keys.length}</span>
        </div>
        <div class="progress thin"><div style="width:${(s / keys.length) * 100}%"></div></div>
        <p class="muted small">${rich(op.intro)}</p>
        <ul class="lines">
          ${op.lines.map((l) => {
            const st = lineStatus(l);
            return `<li><button class="line" data-line="${esc(l.id)}">
              <span class="line-text"><b>${esc(l.name)}</b><span class="muted small">${esc(l.summary)}</span></span>
              <span class="chip ${st.cls}">${st.text}</span>
            </button></li>`;
          }).join('')}
        </ul>
      </section>`;
    }).join('')}
    <p class="muted small center foot">Tap a line to learn it move by move. Learned positions come back for review on a spaced schedule.</p>`);

  app.querySelector('main').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.act === 'review') {
      train({ title: 'Review', items: dueKeys().map((key) => ({ key, intro: false })) });
    } else if (b.dataset.act === 'mistakes') {
      train({ title: 'My game mistakes', items: mistakeKeys().map((key) => ({ key, intro: false })) });
    } else if (b.dataset.line) {
      const line = lineById.get(b.dataset.line);
      train({
        title: `${line.opening.name}: ${line.name}`,
        line,
        items: line.cardKeys.map((key) => ({ key, intro: isNew(key) })),
      });
    }
  };
}

/* ---------- My games ---------- */

function insightsHtml() {
  const ins = state.insights;
  if (!ins) return '<p class="muted">No games analysed yet.</p>';
  const devs = Object.entries(ins.deviations).filter(([k]) => cards[k]).sort((a, b) => b[1].n - a[1].n);
  const gaps = Object.values(ins.gaps).sort((a, b) => b.n - a.n);
  const link = (x) => (x.game ? ` <a href="https://lichess.org/${esc(x.game)}#${x.ply}" target="_blank" rel="noopener">example game ↗</a>` : '');
  return `
    <p class="muted small">Last analysis: ${plural(ins.games, 'game')}, ${new Date(ins.at).toLocaleDateString()}.</p>
    <div class="stats">
      ${openings.map((op) => {
        const s = ins.perOpening[op.id] || { games: 0 };
        if (!s.games) return `<div class="stat"><b>${esc(op.name)}</b><span class="muted small">no games found</span></div>`;
        return `<div class="stat"><b>${esc(op.name)}</b>
          <span class="small">${plural(s.games, 'game')} · in book for ${(s.depth / s.games / 2).toFixed(1)} moves on average</span>
          <span class="muted small">${s.deviated} you left book · ${s.gap} opponent left book · ${s.complete} reached the end of a line</span></div>`;
      }).join('')}
    </div>
    <h3>Where you leave the repertoire</h3>
    ${devs.length ? `
      <button class="btn primary" data-act="mistakes">Drill these ${plural(devs.length, 'position')}</button>
      <ul class="findings">${devs.map(([k, d]) => {
        const c = cards[k];
        const played = Object.entries(d.moves).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${esc(s)}${n > 1 ? ` ×${n}` : ''}`).join(', ');
        const worst = Object.keys(d.moves).map((s) => c.ev?.[s]?.[0]).filter((x) => x != null);
        const loss = worst.length ? Math.max(...worst) : null;
        return `<li>
          <div class="f-head"><span class="chip due">×${d.n}</span><span class="path">${esc(fmtPath(c.path)) || 'First move'}</span></div>
          <div>You played <b>${played}</b>${loss != null ? ` <span class="muted small">(${loss <= 25 ? 'engine: fine' : `engine: −${(loss / 100).toFixed(1)}`})</span>` : ''}</div>
          <details><summary>Show the repertoire move</summary><p><b>${esc(fmtMove(c))}</b> — ${rich(c.why)}</p></details>
          <div class="muted small">${link(d)}</div>
        </li>`;
      }).join('')}</ul>` : '<p class="muted">Nothing found — you followed the repertoire whenever it applied.</p>'}
    <h3>Opponent moves the repertoire doesn't cover yet</h3>
    ${gaps.length ? `<p class="muted small">Good candidates for new lines, most frequent first.</p>
      <ul class="findings">${gaps.slice(0, 25).map((g) => `<li>
        <div class="f-head"><span class="chip new">×${g.n}</span><span class="path">${esc(fmtPath([...g.path, g.san]))}</span></div>
        <div class="muted small">${link(g)}</div></li>`).join('')}</ul>` : '<p class="muted">None.</p>'}`;
}

function games() {
  shell('games', `
    <section>
      <h2>Find my leaks</h2>
      <p class="muted small">Pulls your recent games from the public Lichess API and checks them against the repertoire. Everything runs in your browser; your username and the results are stored on this device only.</p>
      <label>Lichess username
        <input id="user" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(state.settings.username)}" placeholder="username">
      </label>
      <label>Games to check
        <select id="max">${[100, 300, 1000].map((n) => `<option ${n === state.settings.maxGames ? 'selected' : ''}>${n}</option>`).join('')}</select>
      </label>
      <div class="actions">
        <button class="btn primary" data-act="fetch">Analyse my games</button>
        <label class="btn ghost file">Import PGN<input id="pgn" type="file" accept=".pgn,text/plain" hidden></label>
      </div>
      <p id="status" class="small" role="status"></p>
    </section>
    <section id="insights">${insightsHtml()}</section>`);

  const $ = (s) => app.querySelector(s);
  const status = (msg, bad) => { $('#status').textContent = msg; $('#status').className = `small ${bad ? 'err' : 'muted'}`; };
  const finish = (list) => {
    state.insights = analyse(list);
    save();
    $('#insights').innerHTML = insightsHtml();
    const rel = Object.values(state.insights.perOpening).reduce((n, s) => n + s.games, 0);
    status(`Checked ${plural(list.length, 'game')}; ${rel} used this repertoire.`);
  };
  const readUser = () => {
    const u = $('#user').value.trim();
    state.settings.username = u;
    state.settings.maxGames = +$('#max').value;
    save();
    return u;
  };

  $('main').onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'mistakes') {
      train({ title: 'My game mistakes', items: mistakeKeys().map((key) => ({ key, intro: false })) });
    } else if (b.dataset.act === 'fetch') {
      const u = readUser();
      if (!u) return status('Enter your Lichess username first.', true);
      b.disabled = true;
      status('Downloading games…');
      try {
        const list = await fetchLichess(u, state.settings.maxGames, (n) => status(`Downloading games… ${n}`));
        if (!list.length) status('No standard games found for that user.', true); else finish(list);
      } catch (err) {
        status(err.message, true);
      }
      b.disabled = false;
    }
  };
  $('#pgn').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const u = readUser();
    if (!u) return status('Enter your username first so I know which side you played.', true);
    const list = parsePgn(await file.text(), u);
    if (!list.length) status(`No games by "${u}" in that file.`, true); else finish(list);
    e.target.value = '';
  };
}

/* ---------- Settings ---------- */

function settings() {
  const seen = allKeys().filter((k) => !isNew(k)).length;
  shell('settings', `
    <section>
      <h2>Training</h2>
      <label class="row"><input type="checkbox" id="auto" ${state.settings.autoAdvance ? 'checked' : ''}> Move on automatically after a correct answer</label>
    </section>
    <section>
      <h2>Your progress</h2>
      <p class="muted small">${seen} positions learned. Progress is stored in this browser only — export a backup to move it to another device.</p>
      <div class="actions">
        <button class="btn ghost" data-act="export">Export backup</button>
        <label class="btn ghost file">Import backup<input id="imp" type="file" accept="application/json,.json" hidden></label>
        <button class="btn danger" data-act="reset">Reset progress</button>
      </div>
      <p id="status" class="small muted" role="status"></p>
    </section>
    <section>
      <h2>About the content</h2>
      <p class="muted small">${allKeys().length} positions in ${openings.reduce((n, o) => n + o.lines.length, 0)} lines. The explanations are written for this trainer (not taken from a book or course) and every repertoire move${meta.depth ? ` and every alternative was checked with Stockfish at depth ${meta.depth}` : ' is validated for legality'}. Treat the commentary as a club-level guide to the ideas, and trust the engine numbers over the prose where they disagree.</p>
      <p class="muted small">Board: <a href="https://github.com/lichess-org/chessground" target="_blank" rel="noopener">chessground</a> (GPL-3.0). Rules: <a href="https://github.com/jhlywa/chess.js" target="_blank" rel="noopener">chess.js</a> (BSD-2-Clause). Data built ${esc(meta.generated || '')}.</p>
    </section>`);
  const $ = (s) => app.querySelector(s);
  $('#auto').onchange = (e) => { state.settings.autoAdvance = e.target.checked; save(); };
  $('main').onclick = (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'export') {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([exportState()], { type: 'application/json' }));
      a.download = `opening-trainer-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } else if (act === 'reset') {
      if (confirm('Forget all learned positions and review history? This cannot be undone.')) { resetProgress(); settings(); }
    }
  };
  $('#imp').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { importState(await file.text()); settings(); app.querySelector('#status').textContent = 'Backup imported.'; }
    catch (err) { $('#status').textContent = `Import failed: ${err.message}`; $('#status').className = 'small err'; }
  };
}

/* ---------- Router ---------- */

function route() {
  if (training) return;
  const h = location.hash;
  if (h.startsWith('#/games')) games();
  else if (h.startsWith('#/settings')) settings();
  else home();
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);
loadData().then(route).catch((err) => {
  app.innerHTML = `<p class="loading err">${esc(err.message)}</p>`;
});
