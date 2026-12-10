// Builds data/repertoire.json from repertoire/*.mjs.
//  - validates that every move is legal and that no position has two different answers
//  - merges lines into position-keyed flashcards
//  - (unless --no-engine) asks Stockfish to score every legal move in every card position,
//    so the app can tell "fine but not our move" from "this loses a pawn, because ...".
// Usage: node tools/build.mjs [--no-engine] [--depth 16]
import { Chess } from 'chess.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const useEngine = !args.includes('--no-engine');
const depth = +(args[args.indexOf('--depth') + 1] || 0) || 16;
const WARN_LOSS = 40; // centipawns a repertoire move may be worse than the engine's favourite

const epd = (chess) => chess.fen().split(' ').slice(0, 4).join(' ');
const files = fs.readdirSync(path.join(root, 'repertoire')).filter((f) => f.endsWith('.mjs')).sort();
const cachePath = path.join(root, 'tools', '.engine-cache.json');
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};

const out = { generated: new Date().toISOString().slice(0, 10), depth: useEngine ? depth : null, openings: [], cards: {} };
let problems = 0;
const fail = (msg) => { console.error('ERROR ' + msg); problems++; };

for (const f of files) {
  const op = (await import(path.join(root, 'repertoire', f))).default;
  const me = op.color === 'white' ? 'w' : 'b';
  const opening = { id: op.id, name: op.name, color: op.color, intro: op.intro, lines: [] };
  for (const line of op.lines) {
    const chess = new Chess();
    const sans = [];
    for (const entry of line.moves) {
      const [san, text, hint] = Array.isArray(entry) ? entry : [entry];
      const key = epd(chess);
      const mine = chess.turn() === me;
      let mv;
      try { mv = chess.move(san); } catch { fail(`${op.id}/${line.id}: illegal move ${san} after "${sans.join(' ')}"`); break; }
      if (mv.san !== san) fail(`${op.id}/${line.id}: write ${san} as ${mv.san}`);
      if (mine) {
        let card = out.cards[key];
        if (!card) {
          card = out.cards[key] = { o: op.id, path: [...sans], san, from: mv.from, to: mv.to, why: '', hint: '', opp: '', lines: [] };
        } else if (card.san !== san) {
          fail(`${op.id}/${line.id}: position after "${sans.join(' ')}" answered with ${san} here but ${card.san} in ${card.lines[0]}`);
        }
        if (text && !card.why) card.why = text;
        if (hint && !card.hint) card.hint = hint;
        if (!card.lines.includes(line.id)) card.lines.push(line.id);
      } else if (text) {
        // note on the opponent's move: attach to the card that arises after it
        (line._opp ??= {})[epd(chess)] = text;
      }
      sans.push(san);
    }
    if (chess.turn() === me) fail(`${op.id}/${line.id}: line must end on our own move`);
    for (const [k, text] of Object.entries(line._opp || {})) if (out.cards[k] && !out.cards[k].opp) out.cards[k].opp = text;
    opening.lines.push({ id: line.id, name: line.name, summary: line.summary, plan: line.plan, moves: sans });
  }
  for (const [seq, wrong] of Object.entries(op.mistakes || {})) {
    const chess = new Chess();
    try { for (const s of seq.split(' ')) chess.move(s); } catch { fail(`${op.id}: mistakes key "${seq}" is not a legal sequence`); continue; }
    const card = out.cards[epd(chess)];
    if (!card) { fail(`${op.id}: mistakes key "${seq}" is not a card position`); continue; }
    for (const san of Object.keys(wrong)) {
      if (!chess.moves().includes(san)) fail(`${op.id}: mistake ${san} is not legal after "${seq}"`);
      if (san === card.san) fail(`${op.id}: mistake ${san} is the repertoire move after "${seq}"`);
    }
    card.mistakes = { ...(card.mistakes || {}), ...wrong };
  }
  out.openings.push(opening);
}

for (const [k, c] of Object.entries(out.cards)) {
  if (!c.why) fail(`no explanation for ${c.san} after "${c.path.join(' ')}"`);
  if (!c.hint) fail(`no hint for ${c.san} after "${c.path.join(' ')}"`);
}
if (problems) { console.error(`\n${problems} problem(s); not writing output.`); process.exit(1); }

const keys = Object.keys(out.cards);
console.log(`${out.openings.reduce((n, o) => n + o.lines.length, 0)} lines, ${keys.length} cards`);

if (useEngine) {
  const { Engine } = await import('./engine.mjs');
  const eng = new Engine();
  let done = 0;
  for (const k of keys) {
    const card = out.cards[k];
    const fen = k + ' 0 1';
    const ck = `${k}|${depth}`;
    if (!cache[ck]) {
      const chess = new Chess(fen);
      const res = await eng.analyse(fen, { depth, multipv: chess.moves().length });
      const best = res[0].cp;
      const ev = {};
      for (const r of res) {
        const c = new Chess(fen);
        const m = c.move({ from: r.uci.slice(0, 2), to: r.uci.slice(2, 4), promotion: r.uci[4] });
        let reply = '';
        if (r.pv[1]) { try { reply = c.move({ from: r.pv[1].slice(0, 2), to: r.pv[1].slice(2, 4), promotion: r.pv[1][4] }).san; } catch { /* truncated pv */ } }
        ev[m.san] = [Math.max(0, Math.min(2000, best - r.cp)), reply];
      }
      cache[ck] = { cp: best, ev };
      fs.writeFileSync(cachePath, JSON.stringify(cache));
    }
    card.cp = cache[ck].cp;
    card.ev = cache[ck].ev;
    done++;
    const loss = card.ev[card.san]?.[0];
    const flag = loss > WARN_LOSS ? `   <-- WARNING: engine prefers ${Object.keys(card.ev)[0]}` : '';
    console.log(`[${done}/${keys.length}] ${card.path.join(' ')} -> ${card.san}  loss ${loss}${flag}`);
    for (const san of Object.keys(card.mistakes || {})) console.log(`        mistake ${san}: loss ${card.ev[san]?.[0]}, reply ${card.ev[san]?.[1]}`);
  }
  eng.quit();
} else {
  // keep any previous engine data so a quick rebuild doesn't lose it
  const prevPath = path.join(root, 'data', 'repertoire.json');
  if (fs.existsSync(prevPath)) {
    const prev = JSON.parse(fs.readFileSync(prevPath, 'utf8'));
    out.depth = prev.depth;
    for (const k of keys) if (prev.cards[k]?.ev) { out.cards[k].ev = prev.cards[k].ev; out.cards[k].cp = prev.cards[k].cp; }
  }
}

fs.mkdirSync(path.join(root, 'data'), { recursive: true });
fs.writeFileSync(path.join(root, 'data', 'repertoire.json'), JSON.stringify(out));
console.log(`wrote data/repertoire.json (${(fs.statSync(path.join(root, 'data', 'repertoire.json')).size / 1024).toFixed(0)} KB)`);
