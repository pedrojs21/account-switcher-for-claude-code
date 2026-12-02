'use strict';
// The accounts as one, from their latest readings and what the logs say they cost (see lib/combined.js).
const { cfg } = require('./runtime');
const accounts = require('./accounts');
const quota = require('./quota');
const usage = require('./usage');
const lib = require('../lib/combined');

// The accounts that have plan limits and a reading of them.
/** @returns {import('../lib/combined').AccountUsage[]} */
function inputs() {
  return accounts
    .allAccounts()
    .filter(quota.checkable)
    .flatMap((a) => {
      const q = quota.quotaOf(a.id);
      if (!q || !q.sevenDay) return [];
      const l = accounts.activeLimit(a.id);
      return [{ id: a.id, weekly: q.sevenDay, fiveHour: q.fiveHour, limitUntil: l ? l.until : null }];
    });
}

/**
 * Everything the views show of the accounts as one, or null with fewer than two accounts read.
 * perHour: points used an hour lately; usdPerPoint: what a point of a week costs; accountsPerWeek: how many
 * full weeks of one account the last 7 days used.
 */
function snapshot(now = Date.now()) {
  const list = inputs();
  if (list.length < 2) return null;
  const spend = usage.spendOf();
  const usdPerPoint = spend
    ? lib.usdPerPoint(list.map((a) => ({ usedPct: /** @type {any} */ (a.weekly).usedPct, usd: spend.cycles[a.id]?.usd || 0 })))
    : null;
  const perHour = (spend && usdPerPoint ? spend.week.usd / usdPerPoint / 168 : null) || lib.averagePace(list, now);
  return {
    list,
    pool: lib.pool(list),
    pick: lib.recommend(list, now),
    forecast: cfg('forecast') !== 'off' && perHour ? lib.forecastAll(list, { now, perHour }) : null,
    perHour,
    usdPerPoint,
    accountsPerWeek: spend && usdPerPoint ? spend.week.usd / (usdPerPoint * 100) : null,
  };
}

module.exports = { snapshot, inputs };
