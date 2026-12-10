// A small SM-2 style scheduler. Grades are assigned automatically:
//   good  - right move first try, no help
//   hard  - right move but a hint was used (or an equally good non-repertoire move was tried first)
//   again - wrong move, or the answer was revealed
import { state, save } from './store.js';

const DAY = 864e5;

export const isNew = (key) => !state.srs[key];
export const isDue = (key, now = Date.now()) => !!state.srs[key] && state.srs[key].due <= now;

/** Mark a card as introduced (shown with its answer). It becomes due immediately. */
export function introduce(key) {
  if (state.srs[key]) return;
  state.srs[key] = { due: Date.now(), ivl: 0, ease: 2.5, reps: 0, lapses: 0 };
  save();
}

export function grade(key, g) {
  const now = Date.now();
  const c = state.srs[key] || { due: now, ivl: 0, ease: 2.5, reps: 0, lapses: 0 };
  if (g === 'again') {
    c.lapses += c.reps > 0 ? 1 : 0;
    c.reps = 0;
    c.ivl = 0;
    c.ease = Math.max(1.3, c.ease - 0.2);
    c.due = now;
  } else {
    if (g === 'hard') {
      c.ease = Math.max(1.3, c.ease - 0.15);
      c.ivl = c.reps === 0 ? 1 : Math.max(1, Math.round(c.ivl * 1.2));
    } else {
      c.ivl = c.reps === 0 ? 1 : c.reps === 1 ? 3 : Math.max(c.ivl + 1, Math.round(c.ivl * c.ease));
    }
    c.reps += 1;
    c.due = now + c.ivl * DAY - 4 * 36e5; // a few hours early so "tomorrow" means any time tomorrow
  }
  state.srs[key] = c;
  save();
}

/** Human readable "next review" for a card. */
export function nextReview(key) {
  const c = state.srs[key];
  if (!c) return '';
  if (c.ivl === 0) return 'again today';
  return c.ivl === 1 ? 'tomorrow' : `in ${c.ivl} days`;
}
