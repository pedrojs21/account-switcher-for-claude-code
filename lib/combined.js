'use strict';
// The accounts as one: how much of the week is left between them, which one to use now, and when they run out
// at the recent pace. Pure: the callers supply the readings. Each account's week counts 100 points.

const HOUR = 3600e3;
const WEEK = 7 * 24 * HOUR;
// Above this, an account's 5-hour window is nearly used up: another one is better for now.
const NEARLY_FULL_5H = 90;

/**
 * @typedef {{ usedPct: number, resetsAt: number | null }} Window
 * @typedef {{ id: string, weekly: Window | null, fiveHour: Window | null, limitUntil?: number | null }} AccountUsage
 */

// When an account can be used again: 0 when it can be used now.
/** @param {AccountUsage} a @param {number} now */
function blockedUntil(a, now) {
  let until = 0;
  for (const w of [a.weekly, a.fiveHour]) if (w && w.usedPct >= 100 && w.resetsAt && w.resetsAt > now) until = Math.max(until, w.resetsAt);
  if (a.limitUntil && a.limitUntil > now) until = Math.max(until, a.limitUntil);
  return until;
}

/** @param {AccountUsage} a */
const freeOf = (a) => (a.weekly ? Math.max(0, 100 - a.weekly.usedPct) : 0);
// A week whose reset time is unknown or past counts as starting again a week from now.
/** @param {AccountUsage} a @param {number} now */
const resetOf = (a, now) => (a.weekly && a.weekly.resetsAt && a.weekly.resetsAt > now ? a.weekly.resetsAt : now + WEEK);

/** @param {AccountUsage[]} list */
const known = (list) => list.filter((a) => a.weekly);

/**
 * The weeks of every account as one: points used and left of 100 per account.
 * @param {AccountUsage[]} list
 */
function pool(list) {
  const each = known(list);
  const total = 100 * each.length;
  const used = each.reduce((s, a) => s + Math.min(100, Math.max(0, /** @type {Window} */ (a.weekly).usedPct)), 0);
  return {
    total,
    used,
    free: total - used,
    usedPct: total ? (100 * used) / total : 0,
    freePct: total ? (100 * (total - used)) / total : 0,
  };
}

/**
 * Which account to use now. Of those that can be used, the one whose week resets first, since what it has
 * left is lost at its reset; one whose 5-hour window is nearly used up gives way to another for now.
 * - resetsFirst: `other` resets later
 * - fiveHour: `other` would reset first, but its 5-hour window is nearly used up
 * - only: the rest cannot be used now; `other` is the one back first
 * - none: no account can be used; `id` is the one back first, at `until`
 * @param {AccountUsage[]} list @param {number} now
 * @returns {{ id: string, reason: 'resetsFirst' | 'fiveHour' | 'only' | 'none', other: string | null, until: number } | null}
 */
function recommend(list, now) {
  const each = known(list);
  if (!each.length) return null;
  const byReset = (/** @type {AccountUsage} */ x, /** @type {AccountUsage} */ y) => resetOf(x, now) - resetOf(y, now);
  const blocked = each.map((a) => ({ a, until: blockedUntil(a, now) }));
  const usable = blocked.filter((b) => !b.until).map((b) => b.a);
  const firstBack = blocked.filter((b) => b.until).sort((x, y) => x.until - y.until)[0];
  if (!usable.length) return { id: firstBack.a.id, reason: 'none', other: null, until: firstBack.until };
  usable.sort(byReset);
  if (usable.length === 1) return { id: usable[0].id, reason: 'only', other: firstBack ? firstBack.a.id : null, until: 0 };
  const roomy = usable.filter((a) => !a.fiveHour || a.fiveHour.usedPct < NEARLY_FULL_5H);
  if (roomy.length && roomy[0] !== usable[0]) return { id: roomy[0].id, reason: 'fiveHour', other: usable[0].id, until: 0 };
  return { id: usable[0].id, reason: 'resetsFirst', other: usable[1].id, until: 0 };
}

/**
 * When the accounts run out if they are used at `perHour` points an hour, the one that resets first first,
 * and the first stretch with none left. Each week starts again at its reset. The 5-hour windows are left out:
 * they pause the use, they do not end it.
 * @param {AccountUsage[]} list
 * @param {{ now: number, perHour: number, horizonMs?: number }} opts
 * @returns {{ runsOut: Record<string, number | null>, gap: { from: number, to: number } | null } | null}
 *   runsOut: when each account's current week runs out, or null when it lasts until its reset
 */
function forecastAll(list, { now, perHour, horizonMs = WEEK }) {
  const each = known(list);
  if (!each.length || !(perHour > 0)) return null;
  const st = each.map((a) => ({ id: a.id, free: freeOf(a), reset: resetOf(a, now), first: true }));
  /** @type {Record<string, number | null>} */
  const runsOut = Object.fromEntries(each.map((a) => [a.id, null]));
  const end = now + horizonMs;
  let t = now;
  /** @type {{ from: number, to: number } | null} */
  let gap = null;
  for (let guard = 0; t < end && guard < 1000; guard++) {
    for (const s of st) {
      if (s.reset > t) continue;
      s.free = 100;
      s.reset += WEEK;
      s.first = false;
    }
    const nextReset = Math.min(...st.map((s) => s.reset));
    const cur = st.filter((s) => s.free > 1e-9).sort((x, y) => x.reset - y.reset)[0];
    if (!cur) {
      gap = { from: t, to: nextReset };
      break;
    }
    const outAt = t + (cur.free / perHour) * HOUR;
    if (outAt <= nextReset) {
      cur.free = 0;
      if (cur.first) runsOut[cur.id] = Math.round(outAt);
      t = outAt;
    } else {
      cur.free -= ((nextReset - t) / HOUR) * perHour;
      t = nextReset;
    }
  }
  if (gap && gap.from >= end) gap = null;
  if (gap) gap = { from: Math.round(gap.from), to: gap.to };
  return { runsOut, gap };
}

/**
 * What one point of a week costs, from what each account used so far this week. Null when no account has
 * used enough of its week to tell.
 * @param {{ usedPct: number, usd: number }[]} cycles
 */
function usdPerPoint(cycles) {
  const ok = cycles.filter((c) => c.usedPct >= 5 && c.usd > 0);
  if (!ok.length) return null;
  return ok.reduce((s, c) => s + c.usd, 0) / ok.reduce((s, c) => s + c.usedPct, 0);
}

// Points an hour from each account's average since its week started (when nothing better is known).
/** @param {AccountUsage[]} list @param {number} now */
function averagePace(list, now) {
  let sum = 0;
  let n = 0;
  for (const a of known(list)) {
    const w = /** @type {Window} */ (a.weekly);
    if (!w.resetsAt) continue;
    const hours = (now - (w.resetsAt - WEEK)) / HOUR;
    if (hours < 12) continue;
    sum += Math.min(100, w.usedPct) / hours;
    n++;
  }
  return n ? sum : null;
}

module.exports = { HOUR, WEEK, NEARLY_FULL_5H, blockedUntil, pool, recommend, forecastAll, usdPerPoint, averagePace };
