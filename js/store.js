// All user state lives in localStorage on this device. Nothing is sent anywhere.
const KEY = 'opening-trainer-v1';

const defaults = () => ({
  srs: {},          // cardKey -> { due, ivl, ease, reps, lapses }
  settings: { username: '', maxGames: 300, autoAdvance: false },
  insights: null,   // result of the last "my games" analysis
});

function load() {
  const d = defaults();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) || {};
    return { ...d, ...saved, settings: { ...d.settings, ...(saved.settings || {}) } };
  } catch {
    return d;
  }
}

export const state = load();

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode / quota */ }
}

export function exportState() {
  return JSON.stringify(state, null, 1);
}

export function importState(json) {
  const parsed = JSON.parse(json);
  if (!parsed || typeof parsed !== 'object' || typeof parsed.srs !== 'object') throw new Error('Not a trainer backup file');
  const d = defaults();
  Object.assign(state, d, parsed, { settings: { ...d.settings, ...(parsed.settings || {}) } });
  save();
}

export function resetProgress() {
  state.srs = {};
  save();
}
