'use strict';
// "Summary" view of the Claude Accounts sidebar: the accounts as one. How much of the week is left between
// them, which account to use now and why, when they run out at the recent pace, and what the last 7 days cost.
const { t } = require('../runtime');
const accounts = require('../accounts');
const perChat = require('../perChat');
const usage = require('../usage');
const combined = require('../combined');
const { blockedUntil, NEARLY_FULL_5H } = require('../../lib/combined');
const f = require('./format');
const { Section, colorOf } = require('./view');
const { render } = require('./client/summary');

const VIEW_ID = 'claudeAccounts.summary';
const HOUR = 3600e3;

/** @param {string} id */
const nameOf = (id) => accounts.findAccount(id)?.name || id;

/**
 * Which account to use and why, as the view shows it.
 * @param {NonNullable<ReturnType<typeof combined.snapshot>>} c @param {number} now
 */
function pickModel(c, now) {
  const p = c.pick;
  if (!p) return null;
  const cur = accounts.selectedAccount();
  const byId = new Map(c.list.map((a) => [a.id, a]));
  const name = nameOf(p.id);
  const lines = [];
  const fiveHour = (/** @type {string} */ id) => {
    const w = byId.get(id)?.fiveHour;
    return w && w.usedPct >= NEARLY_FULL_5H && w.resetsAt
      ? t('{0} is at {1}% of its 5 hours until {2}.', nameOf(id), Math.round(w.usedPct), f.clock(w.resetsAt))
      : '';
  };
  if (p.reason === 'none') {
    return {
      title: t('No account can be used now'),
      lines: [t('{0} is back {1}.', name, f.when(p.until))],
      switchId: null,
      newChatId: null,
    };
  }
  const weekly = byId.get(p.id)?.weekly;
  if (p.reason === 'fiveHour' && p.other) lines.push(fiveHour(p.other));
  else if (p.reason === 'only' && p.other) {
    const other = byId.get(p.other);
    lines.push(t('{0} cannot be used until {1}.', nameOf(p.other), f.when(other ? blockedUntil(other, now) : now)));
  } else if (weekly && weekly.resetsAt)
    lines.push(t('What {0} has left runs out first ({1}): use it before it is lost.', name, f.when(weekly.resetsAt)));
  if (p.id !== cur.id && p.reason !== 'fiveHour') {
    const busy = fiveHour(cur.id);
    if (busy) lines.unshift(busy);
  }
  const switching = p.id !== cur.id;
  const target = accounts.findAccount(p.id);
  return {
    title: switching ? t('Use {0} now', name) : t('Keep using {0}', name),
    lines: lines.filter(Boolean),
    switchId: switching ? p.id : null,
    switchLabel: t('Switch to {0}', name),
    newChatId: switching && target && perChat.active() && perChat.eligible(target) ? p.id : null,
    newChatLabel: t('New chat with {0}', name),
  };
}

/** @param {NonNullable<ReturnType<typeof combined.snapshot>>} c */
function forecastModel(c) {
  const fc = c.forecast;
  if (!fc) return null;
  const parts = c.list.map((a) => {
    const at = fc.runsOut[a.id];
    return at ? t('{0} runs out {1}', nameOf(a.id), f.when(at)) : t('{0} lasts until it resets', nameOf(a.id));
  });
  let gap = null;
  if (fc.gap) {
    const back = [...c.list].sort(
      (x, y) => Math.abs((x.weekly?.resetsAt || 0) - fc.gap.to) - Math.abs((y.weekly?.resetsAt || 0) - fc.gap.to)
    )[0];
    const hours = Math.max(1, Math.round((fc.gap.to - fc.gap.from) / HOUR));
    gap = t('About {0} h with no Claude: from {1} until {2} is back.', hours, f.when(fc.gap.from), nameOf(back.id));
  }
  return { line: t('At your pace of the last 7 days: {0}.', f.list(parts)), gap };
}

function viewModel(now = Date.now()) {
  const c = combined.snapshot(now);
  if (!c)
    return {
      ready: false,
      empty: t('The summary appears when the usage of at least two accounts with plan limits is known.'),
    };
  const color = (/** @type {string} */ id) => {
    const a = accounts.findAccount(id);
    return a ? colorOf(a) : 'var(--vscode-charts-blue)';
  };
  const freePct = 100 - Math.round(c.pool.usedPct);
  const spend = usage.spendOf();
  return {
    ready: true,
    week: {
      used: t('Week · {0}% used', Math.round(c.pool.usedPct)),
      left: t('{0}% left', freePct),
      aria: c.list.map((a) => t('{0}: {1}% used', nameOf(a.id), Math.round(a.weekly?.usedPct || 0))).join(', '),
      segments: c.list.map((a) => ({ pct: a.weekly?.usedPct || 0, color: color(a.id) })),
    },
    rows: c.list.map((a) => ({
      color: color(a.id),
      label: t('{0} · {1}% left', nameOf(a.id), Math.round(Math.max(0, 100 - (a.weekly?.usedPct || 0)))),
      resets: a.weekly?.resetsAt ? t('resets {0}', f.when(a.weekly.resetsAt)) : '',
    })),
    fiveHour: t(
      '5 hours: {0}',
      c.list
        .filter((a) => a.fiveHour)
        .map((a) => {
          const w = /** @type {any} */ (a.fiveHour);
          return w.resetsAt
            ? t('{0} {1}% (until {2})', nameOf(a.id), Math.round(w.usedPct), f.clock(w.resetsAt))
            : `${nameOf(a.id)} ${Math.round(w.usedPct)}%`;
        })
        .join(' · ')
    ),
    pick: pickModel(c, now),
    forecast: forecastModel(c),
    spend: spend ? t('7 days: {0} tokens · ≈ {1}', f.tokens(spend.week.tokens), f.usd(spend.week.usd)) : '',
    plan: c.accountsPerWeek ? accountsPerWeekLine(c.accountsPerWeek) : '',
    strings: { cost: t('Tokens and cost'), history: t('History and plan') },
  };
}

// The plan the accounts with limits have in common ("Pro"), or ''.
function commonPlan() {
  const plans = new Set(combined.inputs().map((a) => accounts.getIdentity(a.id)?.plan || ''));
  return plans.size === 1 ? [...plans][0] : '';
}

// "≈ 1.8 Pro accounts a week": how many full weeks of one account the last 7 days used.
/** @param {number} n */
function accountsPerWeekLine(n) {
  const plan = commonPlan();
  return plan ? t('≈ {0} {1} accounts a week', f.number(n, 1), plan) : t('≈ {0} accounts a week', f.number(n, 1));
}

function description() {
  const c = combined.snapshot();
  if (!c) return undefined;
  const left = t('{0}% left', 100 - Math.round(c.pool.usedPct));
  const p = c.pick;
  if (!p) return left;
  if (p.reason === 'none') return `${left} · ${t('none available')}`;
  return `${left} · ${p.id === accounts.selectedAccount().id ? t('keep {0}', nameOf(p.id)) : t('use {0}', nameOf(p.id))}`;
}

class SummaryView extends Section {
  constructor() {
    super({ id: VIEW_ID, render, model: () => viewModel(), description });
  }
}

module.exports = { VIEW_ID, SummaryView, viewModel, accountsPerWeekLine };
