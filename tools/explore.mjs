// Usage: node tools/explore.mjs "e4 c6 d4 d5" [depth] [multipv]
// Prints the engine's top moves after the given SAN sequence. Handy when extending the repertoire.
import { Chess } from 'chess.js';
import { Engine } from './engine.mjs';

const [seq = '', depth = '20', multipv = '5'] = process.argv.slice(2);
const eng = new Engine();
for (const s of seq.split('|')) {
  const chess = new Chess();
  for (const san of s.trim().split(/\s+/).filter(Boolean)) chess.move(san);
  const t = Date.now();
  const res = await eng.analyse(chess.fen(), { depth: +depth, multipv: +multipv });
  console.log(`\n${s.trim()}  (${chess.turn() === 'w' ? 'White' : 'Black'} to move, ${Date.now() - t}ms)`);
  for (const r of res) {
    const c = new Chess(chess.fen());
    const sans = [];
    for (const u of r.pv.slice(0, 7)) {
      try { sans.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; }
    }
    console.log(`  ${(r.cp / 100).toFixed(2).padStart(6)}  ${sans.join(' ')}`);
  }
}
eng.quit();
