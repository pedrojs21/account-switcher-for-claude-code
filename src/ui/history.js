'use strict';
// "History and plan" view of the Claude Accounts sidebar: what each day cost, how the weeks went, the stretches
// with no account to use, the models of the last 30 days, and whether the plan fits the usage. From the usage
// history the extension keeps (src/history.js), so it goes back further than Claude Code's own logs.
const { t } = require('../runtime');
const accounts = require('../accounts');
const usage = require('../usage');
const history = require('../history');
const combined = require('../combined');
const { modelName } = require('../../lib/prices');
const f = require('./format');
const { Section, colorOf } = require('./view');
const { accountsPerWeekLine } = require('./summary');
const { render } = require('./client/history');

const VIEW_ID = 'claudeAccounts.history';
const DAY = 864e5;
const UNKNOWN_COLOR = 'var(--vscode-disabledForeground)';

/** @param {string} id */
const nameOf = (id) => (id === usage.UNKNOWN ? t('no known account') : accounts.findAccount(id)?.name || id);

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
  const all = accounts.allAccounts();
  const colorFor = (/** @type {string} */ id) => {
    const a = accounts.findAccount(id);
    return a ? colorOf(a) : UNKNOWN_COLOR;
  };
  const order = [usage.UNKNOWN, ...all.map((a) => a.id)];

  // The last 14 days, from the first one with something recorded.
  const span = [];
  for (let back = 13; back >= 0; back--) {
    const at = noon(now, back);
    span.push({ at, totals: dayTotals(h.days[usage.dayKey(at)]) });
  }
  const first = span.findIndex((d) => Object.keys(d.totals).length);
  const days = first < 0 ? [] : span.slice(first);
  const seen = new Set(days.flatMap((d) => Object.keys(d.totals)));
  const ids = [...order.filter((id) => seen.has(id)), ...[...seen].filter((id) => !order.includes(id))];
  const totalOf = (/** @type {typeof span[number]} */ d) => Object.values(d.totals).reduce((s, a) => s + a.usd, 0);
  const top = days.reduce((m, d) => (totalOf(d) > totalOf(m) ? d : m), days[0] || span[0]);
  const max = days.length ? totalOf(top) : 0;

  // Two blocks of 7 days, the latest first, and how many weeks of one account each used.
  const c = combined.snapshot(now);
  const perPoint = c ? c.usdPerPoint : null;
  const blocks = [0, 7].flatMap((skip) => {
    const range = span.slice(14 - skip - 7, 14 - skip);
    const sum = range.reduce(
      (s, d) => {
        for (const a of Object.values(d.totals)) {
          s.tokens += a.tokens;
          s.usd += a.usd;
        }
        return s;
      },
      { tokens: 0, usd: 0 }
    );
    if (!sum.tokens) return [];
    return [
      {
        label: `${f.day(range[0].at)} – ${f.day(range[range.length - 1].at)}`,
        text: `${f.tokens(sum.tokens)} · ${f.usd(sum.usd)}`,
        accounts: perPoint ? t('≈ {0} accounts', f.number(sum.usd / (perPoint * 100), 1)) : '',
        use: perPoint ? sum.usd / (perPoint * 100) : null,
      },
    ];
  });
  const uses = /** @type {number[]} */ (blocks.map((b) => b.use).filter((u) => u !== null));
  const limited = c ? c.list.length : accounts.allAccounts().length;
  const plan = uses.length
    ? planLines(Math.min(...uses), Math.max(...uses), limited, history.gapHours(now - 14 * DAY, now), perPoint)
    : null;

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

  // The models of the last 30 days.
  /** @type {Record<string, { tokens: number, usd: number }>} */
  const models = {};
  const unknown = { tokens: 0, usd: 0 };
  for (let back = 29; back >= 0; back--) {
    for (const [acc, list] of Object.entries(h.days[usage.dayKey(noon(now, back))] || {})) {
      for (const [m, cell] of Object.entries(list)) {
        const tokens = cell[0] + cell[1] + cell[2] + cell[3] + cell[4];
        const r = (models[m] ||= { tokens: 0, usd: 0 });
        r.tokens += tokens;
        r.usd += cell[5];
        if (acc === usage.UNKNOWN) {
          unknown.tokens += tokens;
          unknown.usd += cell[5];
        }
      }
    }
  }
  const sorted = Object.entries(models).sort(([, x], [, y]) => y.usd - x.usd || y.tokens - x.tokens);
  const total = sorted.reduce((s, [, r]) => ({ tokens: s.tokens + r.tokens, usd: s.usd + r.usd }), { tokens: 0, usd: 0 });

  return {
    days: days.map((d) => ({
      label: String(new Date(d.at).getDate()),
      title: `${f.day(d.at)}: ${f.usd(totalOf(d))}`,
      segs: ids.map((id) => ({ usd: d.totals[id]?.usd || 0, color: colorFor(id) })),
    })),
    max,
    maxLabel: max ? t('highest: {0}', f.usd(max)) : '',
    chartLabel: days.length
      ? t(
          'Cost per day from {0} to {1}. Highest: {2} on {3}.',
          f.day(days[0].at),
          f.day(days[days.length - 1].at),
          f.usd(max),
          f.day(top.at)
        )
      : '',
    legend: ids.map((id) => ({ name: nameOf(id), color: colorFor(id) })),
    blocks: blocks.map(({ label, text, accounts: a }) => ({ label, text, accounts: a })),
    plan,
    weeks,
    gaps: t('Hours with no account to use in the last 30 days: {0}', f.number(history.gapHours(now - 30 * DAY, now), 1)),
    models: sorted.map(([m, r]) => ({ name: modelName(m), tokens: f.tokens(r.tokens), usd: f.usd(r.usd) })),
    total: { tokens: f.tokens(total.tokens), usd: f.usd(total.usd) },
    unknown: unknown.tokens
      ? t(
          '{0} tokens ({1}) are from before the extension noted which account ran each conversation: their model is known, their account is not.',
          f.tokens(unknown.tokens),
          f.usd(unknown.usd)
        )
      : '',
    strings: {
      nothing: t('Nothing recorded yet in the session logs of this computer.'),
      chart: t('Cost per day'),
      plan: t('Plan'),
      weeks: t('How each week ended'),
      weeksSoon: t('Recorded from this version on: the % each account reached and when it was used up.'),
      models: t('By model'),
      models30: t('last 30 days'),
      model: t('Model'),
      tokens: t('Tokens'),
      cost: t('Cost'),
      total: t('Total'),
    },
  };
}

function description() {
  const c = combined.snapshot();
  return c && c.accountsPerWeek ? accountsPerWeekLine(c.accountsPerWeek) : undefined;
}

class HistoryView extends Section {
  constructor() {
    super({ id: VIEW_ID, render, model: () => viewModel(), description });
  }
}

module.exports = { VIEW_ID, HistoryView, viewModel };
