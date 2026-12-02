'use strict';
// The usage history, kept by the extension because Claude Code deletes its logs after a while (30 days by
// default): per day, account and model, what was used and what it would have cost at API prices; how each
// account's weeks ended; and the stretches when no account could be used.
const { K } = require('./runtime');
const state = require('./state');

const HOUR = 3600e3;
const KEEP_GAPS_MS = 365 * 864e5;
const KEEP_WEEKS = 104;

/**
 * @typedef {import('./usage').DayCell} DayCell
 * @typedef {{ end: number, peak: number, hitAt: number | null }} WeekEnd how a week ended: its reset, the
 *   highest % seen and when it was used up
 * @typedef {{ v: 1, days: Record<string, Record<string, Record<string, DayCell>>>,
 *   weeks: Record<string, WeekEnd[]>, open: Record<string, { resetsAt: number, peak: number, hitAt: number | null } | null>,
 *   gaps: [number, number][] }} History
 */

/** @returns {History} */
function read() {
  /** @type {any} */
  const h = state.get(K.HISTORY, null);
  if (!h || h.v !== 1) return { v: 1, days: {}, weeks: {}, open: {}, gaps: [] };
  return { v: 1, days: h.days || {}, weeks: h.weeks || {}, open: h.open || {}, gaps: h.gaps || [] };
}

/** @param {Record<string, Record<string, DayCell>>} day */
const responses = (day) => Object.values(day || {}).reduce((s, models) => s + Object.values(models).reduce((n, c) => n + c[6], 0), 0);

// Saves the days the logs still hold. A day is replaced only by one with at least as many responses: the logs
// of its first hours may already be gone, and nothing the history saved is ever lost that way.
/** @param {Record<string, Record<string, Record<string, DayCell>>>} daily */
function saveDays(daily) {
  const h = read();
  let changed = false;
  const days = { ...h.days };
  for (const [k, v] of Object.entries(daily)) {
    if (days[k] && responses(days[k]) > responses(v)) continue;
    if (JSON.stringify(days[k]) === JSON.stringify(v)) continue;
    days[k] = v;
    changed = true;
  }
  if (changed) state.set(K.HISTORY, { ...h, days });
}

// Follows an account's week: the highest % seen and when it was used up. When a new week starts, the one that
// was open is kept as ended.
/** @param {string} id @param {{ usedPct: number, resetsAt: number | null } | null | undefined} w @param {number} at */
function noteWeek(id, w, at) {
  if (!w || !w.resetsAt) return;
  const h = read();
  let open = h.open[id] || null;
  let changed = false;
  if (open && Math.abs(open.resetsAt - w.resetsAt) > HOUR) {
    // Ended only when its reset came: a reset time that moves while the week goes on is not a new week.
    if (w.resetsAt > open.resetsAt && open.resetsAt <= at + HOUR)
      h.weeks[id] = [...(h.weeks[id] || []), { end: open.resetsAt, peak: open.peak, hitAt: open.hitAt }].slice(-KEEP_WEEKS);
    open = null;
    changed = true;
  }
  const peak = Math.max(open ? open.peak : 0, Math.round(w.usedPct));
  const hitAt = (open && open.hitAt) || (w.usedPct >= 100 ? at : null);
  if (!open || peak !== open.peak || hitAt !== open.hitAt) {
    h.open[id] = { resetsAt: w.resetsAt, peak, hitAt };
    changed = true;
  }
  if (changed) state.set(K.HISTORY, h);
}

// Called every minute: while no account can be used, the current stretch grows (or one starts).
/** @param {boolean} none @param {number} [now] */
function noteGap(none, now = Date.now()) {
  if (!none) return;
  const h = read();
  const last = h.gaps.at(-1);
  if (last && now - last[1] <= 3 * 60e3) last[1] = now;
  else h.gaps.push([now, now]);
  h.gaps = h.gaps.filter((g) => g[1] >= now - KEEP_GAPS_MS);
  state.set(K.HISTORY, h);
}

// Hours with no account to use since `from` (stretches noted by several windows can overlap).
/** @param {number} from @param {number} [to] */
function gapHours(from, to = Date.now()) {
  const spans = read()
    .gaps.map(([a, b]) => [Math.max(a, from), Math.min(b, to)])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of spans) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total / HOUR;
}

module.exports = { read, saveDays, noteWeek, noteGap, gapHours };
