'use strict';
// The History tab: what each of the last 30 days cost by account, how many weeks of one account each week used,
// whether the plan fits, how each week ended and the stretches with no account to use. From the usage history
// the extension keeps (src/history.js), so it goes back further than Claude Code's own logs. The chart of cost
// per day is also the one of the Spend tab.
const { t } = require('../runtime');
const accounts = require('../accounts');
const usage = require('../usage');
const history = require('../history');
const combined = require('../combined');
const f = require('./format');
const { colorOf } = require('./view');
const { commonPlan } = require('./summary');

const DAY = 864e5;
const UNKNOWN_COLOR = 'var(--vscode-disabledForeground)';

/** @param {string} id */
const nameOf = (id) => (id === usage.UNKNOWN ? t('no known account') : accounts.findAccount(id)?.name || id);
/** @param {string} id */
function colorFor(id) {
  const a = accounts.findAccount(id);
  return a ? colorOf(a) : UNKNOWN_COLOR;
}

/** Noon of the day `back` days before `now`, in local time. @param {number} now @param {number} back */
function noon(now, back) {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - back);
  return d.getTime();
}

/** @param {Record<string, Record<string, import('../usage').DayCell>> | undefined} day */
function dayTotals(day) {
  /** @type {Record<string, { tokens: number, usd: number }>} */
  const byAccount = {};
  for (const [acc, models] of Object.entries(day || {})) {
    const a = (byAccount[acc] = { tokens: 0, usd: 0 });
    for (const c of Object.values(models)) {
      a.tokens += c[0] + c[1] + c[2] + c[3] + c[4];
      a.usd += c[5];
    }
  }
  return byAccount;
}

// The days on which an account used up its week.
function usedUpDays() {
  const h = history.read();
  const keys = new Set();
  for (const list of Object.values(h.weeks)) for (const w of list) if (w.hitAt) keys.add(usage.dayKey(w.hitAt));
  for (const w of Object.values(h.open || {})) if (w && w.hitAt) keys.add(usage.dayKey(w.hitAt));
  return keys;
}

/**
 * Cost per day by account: the latest `count` days, from the first one with something recorded.
 * @param {Record<string, Record<string, Record<string, import('../usage').DayCell>>>} dayMap
 * @param {number} now @param {number} count
 * @param {{ small?: boolean, onlyToday?: boolean }} [opts] onlyToday: the days before today are drawn faded
 */
function chartModel(dayMap, now, count, opts = {}) {
  const span = [];
  for (let back = count - 1; back >= 0; back--) {
    const at = noon(now, back);
    span.push({ at, totals: dayTotals(dayMap[usage.dayKey(at)]) });
  }
  const first = span.findIndex((d) => Object.keys(d.totals).length);
  if (first < 0) return null;
  const days = span.slice(first);
  const order = [usage.UNKNOWN, ...accounts.allAccounts().map((a) => a.id)];
  const seen = new Set(days.flatMap((d) => Object.keys(d.totals)));
  const ids = [...order.filter((id) => seen.has(id)), ...[...seen].filter((id) => !order.includes(id))];
  const totalOf = (/** @type {typeof span[number]} */ d) => Object.values(d.totals).reduce((s, a) => s + a.usd, 0);
  const top = days.reduce((m, d) => (totalOf(d) > totalOf(m) ? d : m), days[0]);
  const max = totalOf(top);
  const marks = usedUpDays();
  // Every day is labelled in a short chart; in a long one, today and every 7 days before it.
  const every = count > 14 ? 7 : 1;
  const shown = days.map((d, i) => ({
    label: (days.length - 1 - i) % every === 0 ? String(new Date(d.at).getDate()) : '',
    title: `${f.day(d.at)}: ${f.usd(totalOf(d))}`,
    segs: ids.map((id) => ({ usd: d.totals[id]?.usd || 0, color: colorFor(id) })),
    dim: !!opts.onlyToday && i < days.length - 1,
    mark: marks.has(usage.dayKey(d.at)),
  }));
  return {
    small: !!opts.small,
    title: t('Cost per day'),
    days: shown,
    max,
    maxLabel: max ? t('highest: {0}', f.usd(max)) : '',
    label: t(
      'Cost per day from {0} to {1}. Highest: {2} on {3}.',
      f.day(days[0].at),
      f.day(days[days.length - 1].at),
      f.usd(max),
      f.day(top.at)
    ),
    legend: ids.map((id) => ({ name: nameOf(id), color: colorFor(id) })),
    markLabel: shown.some((d) => d.mark) ? t('an account used up its week') : '',
  };
}

/** @param {number} hi @param {number} lo @param {number} n @param {number} gaps @param {number | null} perPoint */
function planLines(lo, hi, n, gaps, perPoint) {
  const lines = [
    Math.abs(hi - lo) < 0.15
      ? t('You use about {0} accounts a week.', f.number(hi, 1))
      : t('You use between {0} and {1} accounts a week.', f.number(lo, 1), f.number(hi, 1)),
  ];
  if (gaps >= 1)
    lines.push(t('In the last two weeks you had no account to use for {0} h: one more account would give you room.', Math.round(gaps)));
  else if (hi >= n * 0.9)
    lines.push(t('Your {0} accounts are just enough: if you run out two weeks in a row, one more would give you room.', n));
  else if (hi <= n - 0.8) lines.push(t('You have room to spare: this pace fits in {0} accounts.', Math.max(1, Math.ceil(hi))));
  else lines.push(t('Your {0} accounts are enough, with some room.', n));
  if (perPoint)
    lines.push(t('A full week of one account is worth about {0} at API prices, measured with your own usage.', f.usd(perPoint * 100)));
  return lines;
}

function viewModel(now = Date.now()) {
  const h = history.read();
  const c = combined.snapshot(now);
  const perPoint = c ? c.usdPerPoint : null;

  // Four blocks of 7 days, the latest first, and how many weeks of one account each used.
  const span = [];
  for (let back = 27; back >= 0; back--) {
    const at = noon(now, back);
    span.push({ at, totals: dayTotals(h.days[usage.dayKey(at)]) });
  }
  const blocks = [0, 7, 14, 21].flatMap((skip) => {
    const range = span.slice(28 - skip - 7, 28 - skip);
    const sum = { tokens: 0, usd: 0 };
    for (const d of range)
      for (const a of Object.values(d.totals)) {
        sum.tokens += a.tokens;
        sum.usd += a.usd;
      }
    if (!sum.tokens) return [];
    const use = perPoint ? sum.usd / (perPoint * 100) : null;
    return [
      {
        label: `${f.day(range[0].at)} – ${f.day(range[range.length - 1].at)}`,
        text: `${f.tokens(sum.tokens)} · ${f.usd(sum.usd)}`,
        accounts: use === null ? '' : t('≈ {0} accounts', f.number(use, 1)),
        use,
      },
    ];
  });
  const uses = /** @type {number[]} */ (blocks.map((b) => b.use).filter((u) => u !== null));
  const limited = c ? c.list.length : accounts.allAccounts().filter((a) => !a.disabled).length;
  const plan = uses.length
    ? planLines(Math.min(...uses), Math.max(...uses), limited, history.gapHours(now - 14 * DAY, now), perPoint)
    : null;
  const planName = commonPlan();

  // How each account's weeks ended, the latest first.
  const weeks = Object.entries(h.weeks)
    .flatMap(([id, list]) => list.map((w) => ({ id, ...w })))
    .sort((x, y) => y.end - x.end)
    .slice(0, 6)
    .map((w) => {
      const line = t('{0} · week to {1}: {2}%', nameOf(w.id), f.day(w.end), w.peak);
      return w.hitAt
        ? `${line} · ${t('used up {0}', f.formatDate(w.hitAt, { weekday: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}`
        : line;
    });

  return {
    chart: chartModel(h.days, now, 30),
    blocksTitle: planName ? t('{0} accounts a week', planName) : t('Accounts a week'),
    blocks: blocks.map(({ label, text, accounts: a }) => ({ label, text, accounts: a })),
    planTitle: t('Are {0} accounts enough?', limited),
    plan,
    weeks,
    gaps: t('Hours with no account to use in the last 30 days: {0}', f.number(history.gapHours(now - 30 * DAY, now), 1)),
    strings: {
      nothing: t('Nothing recorded yet in the session logs of this computer.'),
      weeks: t('How each week ended'),
      weeksSoon: t('Recorded from this version on: the % each account reached and when it was used up.'),
    },
  };
}

module.exports = { viewModel, chartModel };
