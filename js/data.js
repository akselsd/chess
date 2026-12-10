import { Chess } from '../vendor/chess.js';

export const epd = (chess) => chess.fen().split(' ').slice(0, 4).join(' ');

export let openings = [];
export let cards = {};
export let meta = {};
/** position (after one of our moves) -> Set of opponent replies the repertoire covers */
export const oppMoves = new Map();
/** cardKey -> sortable position in the repertoire */
export const order = new Map();
export const lineById = new Map();

export async function loadData() {
  const res = await fetch('data/repertoire.json');
  if (!res.ok) throw new Error('Could not load repertoire data');
  const data = await res.json();
  openings = data.openings;
  cards = data.cards;
  meta = { generated: data.generated, depth: data.depth };
  let n = 0;
  for (const op of openings) {
    const me = op.color === 'white' ? 'w' : 'b';
    op.cardKeys = new Set();
    for (const line of op.lines) {
      lineById.set(line.id, line);
      line.opening = op;
      line.cardKeys = [];
      const chess = new Chess();
      for (const san of line.moves) {
        const key = epd(chess);
        if (chess.turn() === me) {
          line.cardKeys.push(key);
          op.cardKeys.add(key);
          if (!order.has(key)) order.set(key, n++);
        } else {
          if (!oppMoves.has(key)) oppMoves.set(key, new Set());
          oppMoves.get(key).add(san);
        }
        chess.move(san);
      }
    }
  }
}

export function replay(sans) {
  const chess = new Chess();
  for (const s of sans) chess.move(s);
  return chess;
}

/** ["e4","c6","d4"] -> "1.e4 c6 2.d4" */
export function fmtPath(sans, from = 0) {
  let out = '';
  sans.forEach((s, i) => {
    if (i < from) return;
    if (i % 2 === 0) out += `${i / 2 + 1}.${s} `;
    else out += (i === from ? `${(i + 1) / 2}…${s} ` : `${s} `);
  });
  return out.trim();
}

/** "12…Be7" / "5.Qf3" for the move a card asks for */
export function fmtMove(card, san = card.san) {
  const i = card.path.length;
  return i % 2 === 0 ? `${i / 2 + 1}.${san}` : `${(i + 1) / 2}…${san}`;
}
