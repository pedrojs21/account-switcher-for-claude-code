'use strict';
// Token usage per account and model, and what it would cost at API prices, from the local session logs.
// Read incrementally and saved day by day in the usage history (src/history.js).
const path = require('path');
const { rt, K, cfg, notifyChanged, baseDir } = require('./runtime');
const accounts = require('./accounts');
const quota = require('./quota');
const state = require('./state');
const history = require('./history');
const { UsageIndex, recordTokens } = require('../lib/usage');
const { costOf } = require('../lib/prices');
const { WEEK } = require('../lib/combined');
const { liveSessions } = require('../lib/sessions');

// As far back as the logs are read: Claude Code keeps them 30 days unless told otherwise.
const DAYS = 30;
const DAY = 864e5;
// Responses whose account is not known: from before the extension noted which account ran each conversation.
const UNKNOWN = '?';

/** @type {Map<string, InstanceType<typeof UsageIndex>>} by projects folder */
const indexes = new Map();
/** @type {Spend | null} */
let spend = null;
/** @type {Promise<void> | null} */
let running = null;
/** @type {NodeJS.Timeout | undefined} */
let debounce;

/**
 * @typedef {{ tokens: number, usd: number, out: number }} Amount
 * @typedef {Amount & { models: Record<string, Amount & { priced: boolean }>, accounts: Record<string, Amount> }} Totals
 * @typedef {[number, number, number, number, number, number, number]} DayCell
 *   input, 5-minute cache writes, 1-hour cache writes, cache reads, output, US$, responses
 * @typedef {{ at: number, from: number, today: Totals, week: Totals, month: Totals, cycles: Record<string, Amount>,
 *   daily: Record<string, Record<string, Record<string, DayCell>>> }} Spend
 *   month: the 30 days of logs; cycles: per account, since its current week started; daily: day → account → model
 */

const amount = () => ({ tokens: 0, usd: 0, out: 0 });
/** @returns {Totals} */
const totals = () => ({ ...amount(), models: {}, accounts: {} });
/** @param {Amount} a @param {number} tokens @param {number} usd @param {number} out */
function add(a, tokens, usd, out) {
  a.tokens += tokens;
  a.usd += usd;
  a.out += out;
}

// "2026-12-01" in local time.
/** @param {number} ms */
function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** @param {import('./accounts').Account} a */
const projectsOf = (a) => path.join(accounts.configDirOf(a), 'projects');

// The folders to read. With shared history the base profile's folder holds every account's conversations (the
// others link to it), and which account ran each response is told by the sessions noted below; otherwise each
// account has its own.
/** @returns {{ dir: string, owner: string | null }[]} */
function sources() {
  if (cfg('shareHistory')) return [{ dir: path.join(baseDir(), 'projects'), owner: null }];
  return accounts.allAccounts().map((a) => ({ dir: projectsOf(a), owner: a.id }));
}

/**
 * @param {{ r: import('../lib/usage').UsageRecord, owner: string | null }[]} all
 * @param {number} now
 * @returns {Spend}
 */
function buildSpend(all, now) {
  /** @type {Record<string, [string, number][]>} */
  const ran = state.get(K.SESSIONS, {});
  const ownerOf = (/** @type {string | null} */ session, /** @type {number} */ ts) =>
    (session && (ran[session] || []).filter((x) => x[1] <= ts).at(-1)?.[0]) || UNKNOWN;
  const overrides = /** @type {Record<string, unknown>} */ (cfg('modelPrices')) || {};
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  /** @type {Record<string, number>} */
  const cycleStart = {};
  for (const a of accounts.allAccounts()) {
    const w = quota.quotaOf(a.id)?.sevenDay;
    if (w && w.resetsAt) cycleStart[a.id] = w.resetsAt - WEEK;
  }
  const out = { at: now, from: now - DAYS * DAY, today: totals(), week: totals(), month: totals(), cycles: {}, daily: {} };
  for (const { r, owner } of all) {
    const acc = owner || ownerOf(r.session, r.ts);
    const usd = costOf(r, overrides);
    const tokens = recordTokens(r);
    for (const [t, from] of /** @type {[Totals, number][]} */ ([
      [out.month, now - DAYS * DAY],
      [out.week, now - 7 * DAY],
      [out.today, midnight.getTime()],
    ])) {
      if (r.ts < from) continue;
      add(t, tokens, usd || 0, r.out);
      const m = t.models[r.model] || (t.models[r.model] = { ...amount(), priced: usd !== null });
      add(m, tokens, usd || 0, r.out);
      add(t.accounts[acc] || (t.accounts[acc] = amount()), tokens, usd || 0, r.out);
    }
    if (cycleStart[acc] && r.ts >= cycleStart[acc]) add(out.cycles[acc] || (out.cycles[acc] = amount()), tokens, usd || 0, r.out);
    const day = (out.daily[dayKey(r.ts)] ||= {});
    const models = (day[acc] ||= {});
    const cell = (models[r.model] ||= [0, 0, 0, 0, 0, 0, 0]);
    cell[0] += r.input;
    cell[1] += r.w5;
    cell[2] += r.w1;
    cell[3] += r.read;
    cell[4] += r.out;
    cell[5] += usd || 0;
    cell[6]++;
  }
  return out;
}

// Reads what is new in the logs, works the figures out again and saves the days in the history.
async function refreshCurrentUsage() {
  if (running) return running;
  running = (async () => {
    const now = Date.now();
    try {
      noteSessions();
      const list = sources();
      for (const dir of [...indexes.keys()]) if (!list.some((s) => s.dir === dir)) indexes.delete(dir);
      /** @type {{ r: import('../lib/usage').UsageRecord, owner: string | null }[]} */
      const all = [];
      for (const s of list) {
        let index = indexes.get(s.dir);
        if (!index) indexes.set(s.dir, (index = new UsageIndex()));
        await index.refresh(s.dir, now, DAYS);
        for (const r of index.records(now - DAYS * DAY)) all.push({ r, owner: s.owner });
      }
      spend = buildSpend(all, now);
      history.saveDays(spend.daily);
      notifyChanged();
    } catch (e) {
      rt.log.warn(`Usage: ${e}`);
    }
  })().finally(() => (running = null));
  return running;
}

// Coalesces bursts of log writes into one refresh.
function scheduleRefresh(delayMs = 30e3) {
  if (debounce) return;
  debounce = setTimeout(() => {
    debounce = undefined;
    refreshCurrentUsage();
  }, delayMs);
}

/** @returns {Spend | null} */
const spendOf = () => spend;

// What an account used today and in its current week, for the status bar and its card.
/** @param {string} id */
function usageOf(id) {
  if (!spend) return null;
  return { today: spend.today.accounts[id] || amount(), cycle: spend.cycles[id] || null };
}

// ───────── which account ran a conversation ─────────
// Transcripts do not say it (a conversation keeps the account that started it), but every running claude
// registers in its account's own folder. Seen every minute and remembered.

// Enough for the conversations of the 30 days of logs.
const MAX_SESSIONS = 1000;

function noteSessions() {
  try {
    /** @type {Record<string, [string, number][]>} */
    const all = state.get(K.SESSIONS, {});
    /** @type {typeof all} */
    const added = {};
    for (const a of accounts.allAccounts())
      for (const { session, since } of liveSessions(accounts.configDirOf(a))) {
        const list = added[session] || all[session] || [];
        const last = list.at(-1);
        if (last && (last[0] === a.id || last[1] >= since)) continue;
        added[session] = [...list, [a.id, since]];
      }
    if (!Object.keys(added).length) return;
    const entries = Object.entries({ ...all, ...added }).sort(([, x], [, y]) => (x.at(-1)?.[1] || 0) - (y.at(-1)?.[1] || 0));
    state.set(K.SESSIONS, Object.fromEntries(entries.slice(-MAX_SESSIONS)));
  } catch (e) {
    rt.log.warn(`Sessions: ${e}`);
  }
}

const dispose = () => debounce && clearTimeout(debounce);

module.exports = { UNKNOWN, DAYS, dayKey, refreshCurrentUsage, scheduleRefresh, spendOf, usageOf, noteSessions, dispose };
