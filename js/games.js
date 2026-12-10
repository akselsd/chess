// Compares your own games with the repertoire. Runs entirely in the browser:
// games are fetched straight from the public Lichess API (or read from a PGN
// file) and only a small summary is kept in localStorage.
import { Chess } from '../vendor/chess.js';
import { openings, cards, oppMoves, epd } from './data.js';

export async function fetchLichess(username, max, onProgress) {
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${max}&moves=true&tags=false&clocks=false&evals=false&opening=false`;
  let res;
  try {
    res = await fetch(url, { headers: { Accept: 'application/x-ndjson' } });
  } catch {
    throw new Error('Could not reach Lichess. Check your connection (or an ad-blocker), or import a PGN file instead.');
  }
  if (res.status === 404) throw new Error(`Lichess has no player called "${username}".`);
  if (res.status === 429) throw new Error('Lichess is rate-limiting requests. Wait a minute and try again.');
  if (!res.ok) throw new Error(`Lichess answered with an error (${res.status}). You can import a PGN file instead.`);
  const games = [];
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const me = username.toLowerCase();
  const take = (line) => {
    if (!line.trim()) return;
    const g = JSON.parse(line);
    if (g.variant !== 'standard' || g.initialFen || !g.moves) return;
    const white = g.players?.white?.user?.id === me;
    const black = g.players?.black?.user?.id === me;
    if (!white && !black) return;
    games.push({ id: g.id, color: white ? 'white' : 'black', moves: g.moves.split(' ') });
    onProgress?.(games.length);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 1); }
  }
  take(buf);
  return games;
}

export function parsePgn(text, username) {
  const me = username.trim().toLowerCase();
  const games = [];
  for (const chunk of text.replace(/\r/g, '').split(/\n(?=\[Event )/)) {
    const tag = (name) => (chunk.match(new RegExp(`\\[${name} "([^"]*)"\\]`)) || [])[1] || '';
    if (tag('Variant') && !/^standard$/i.test(tag('Variant'))) continue;
    if (tag('FEN')) continue;
    const white = tag('White').toLowerCase() === me;
    const black = tag('Black').toLowerCase() === me;
    if (!white && !black) continue;
    const body = chunk.replace(/^\[.*\]$/gm, '').replace(/\{[^}]*\}/g, ' ').replace(/\([^)]*\)/g, ' ');
    const moves = body.split(/\s+/)
      .map((t) => t.replace(/^\d+\.+/, '').replace(/[!?]+$/, ''))
      .filter((t) => t && !/^(\$\d+|1-0|0-1|1\/2-1\/2|\*)$/.test(t) && !/^\d+\.*$/.test(t));
    const id = (tag('Site').match(/lichess\.org\/(\w{8})/) || [])[1] || '';
    if (moves.length) games.push({ id, color: white ? 'white' : 'black', moves });
  }
  return games;
}

/**
 * Walk every relevant game through the repertoire and record where it stops:
 *  - deviation: we had a repertoire move and played something else
 *  - gap: the opponent played something the repertoire doesn't cover
 *  - complete: we followed a line to its end
 */
export function analyse(games) {
  const out = { at: Date.now(), games: games.length, perOpening: {}, deviations: {}, gaps: {} };
  for (const op of openings) {
    const entry = op.lines[0].moves.slice(0, op.color === 'white' ? 3 : 2);
    const stat = out.perOpening[op.id] = { games: 0, complete: 0, deviated: 0, gap: 0, depth: 0 };
    for (const g of games) {
      if (g.color !== op.color) continue;
      if (!entry.every((s, i) => g.moves[i] === s)) continue;
      stat.games++;
      const chess = new Chess();
      const me = op.color === 'white' ? 'w' : 'b';
      let ply = 0;
      let outcome = 'complete';
      try {
        for (; ply < g.moves.length; ply++) {
          const key = epd(chess);
          const san = g.moves[ply];
          if (chess.turn() === me) {
            const card = cards[key];
            if (!card || !op.cardKeys.has(key)) break; // past the end of the line
            if (san !== card.san) {
              outcome = 'deviated';
              const d = out.deviations[key] ??= { n: 0, moves: {}, game: '', ply: 0 };
              d.n++;
              d.moves[san] = (d.moves[san] || 0) + 1;
              if (g.id) { d.game = g.id; d.ply = ply + 1; }
              break;
            }
          } else {
            const known = oppMoves.get(key);
            if (!known) break; // line finished on our previous move
            if (!known.has(san)) {
              outcome = 'gap';
              const gk = `${key}|${san}`;
              const gp = out.gaps[gk] ??= { o: op.id, path: g.moves.slice(0, ply), san, n: 0, game: '', ply: 0 };
              gp.n++;
              if (g.id) { gp.game = g.id; gp.ply = ply + 1; }
              break;
            }
          }
          chess.move(san);
        }
      } catch {
        continue; // unparsable game
      }
      stat[outcome]++;
      stat.depth += ply;
    }
  }
  return out;
}
