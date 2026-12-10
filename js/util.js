export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Escape, then allow *emphasis* in annotation text. */
export const rich = (s) => esc(s).replace(/\*([^*]+)\*/g, '<em>$1</em>');

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
