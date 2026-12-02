'use strict';
// "Accounts" view of the Claude Accounts sidebar: one compact card per account with its 5-hour and weekly
// usage, the switch button and, behind "More", the rest of what it can do. Every action runs a registered
// command, so the view adds no behavior of its own. The Explorer tree stays as the plain-list alternative.
const vscode = require('vscode');
const { t, COLORS } = require('../runtime');
const accounts = require('../accounts');
const quota = require('../quota');
const usage = require('../usage');
const identity = require('../identity');
const env = require('../environment');
const perChat = require('../perChat');
const f = require('./format');
const { Section, page, ACTIONS, colorOf } = require('./view');
const { render } = require('./client/accounts');

/** @typedef {import('../accounts').Account} Account */

const VIEW_ID = 'claudeAccounts.panel';
const STALE_MS = 15 * 60e3;

/** @param {number} n @param {string | null} currency */
function money(n, currency) {
  try {
    if (currency) return new Intl.NumberFormat(vscode.env.language, { style: 'currency', currency }).format(n);
  } catch {
    /* unknown currency code */
  }
  return n.toFixed(2) + (currency ? ` ${currency}` : '');
}

/** @param {string} label @param {{ usedPct: number, resetsAt: number | null } | null | undefined} w */
function windowModel(label, w) {
  if (!w) return null;
  const pct = Math.round(w.usedPct);
  return { label, pct, text: `${pct}%`, when: w.resetsAt ? f.clock(w.resetsAt) : '', aria: t('{0}: {1}% used', label, pct) };
}

// How old the figures are.
/** @param {number} at @param {number} now */
function age(at, now) {
  const minutes = Math.floor((now - at) / 60e3);
  if (minutes < 1) return t('Updated just now');
  if (now - at <= STALE_MS) return t('Updated {0} min ago', minutes);
  return t('as of {0}', f.clock(at));
}

/** @param {Account} a @param {Account} cur */
function cardModel(a, cur, now = Date.now()) {
  const q = quota.quotaOf(a.id);
  const signedIn = accounts.isSignedIn(a);
  const subscription = a.kind === 'subscription';
  const windows = q
    ? [
        windowModel(t('5 h'), q.fiveHour),
        windowModel(t('wk'), q.sevenDay),
        ...(q.models || []).map((m) => windowModel(t('{0} weekly', m.name), m)),
      ].filter(Boolean)
    : [];
  const details = [];
  const line = identity.identityLine(a);
  if (line) details.push(line);
  if (q?.extra)
    details.push(
      t(
        'Extra usage: {0} of {1}',
        money(q.extra.used, q.extra.currency),
        q.extra.limit === null ? '?' : money(q.extra.limit, q.extra.currency)
      )
    );
  if (quota.autoChecks() && quota.pausedUntil(a.id, now)) details.push(t('Not checked on its own: paused until it resets'));
  const cycle = usage.usageOf(a.id)?.cycle;
  if (cycle && cycle.tokens) details.push(t('This week: {0} tokens · ≈ {1}', f.tokens(cycle.tokens), f.usd(cycle.usd)));
  return {
    id: a.id,
    name: a.name,
    emoji: f.isEmojiIcon(a) ? a.icon : '',
    color: a.color && COLORS.includes(a.color) ? a.color : '',
    accent: colorOf(a),
    current: a.id === cur.id,
    loggedOut: subscription && signedIn === false,
    age: q?.at ? age(q.at, now) : signedIn === false && subscription ? t('Not logged in') : '',
    limit: f.limitLine(a.id),
    windows,
    empty: !q && subscription && signedIn ? t('Usage appears after Claude Code checks it for this account.') : '',
    details,
    newChat: perChat.active() && perChat.eligible(a),
    canRefresh: quota.checkable(a),
    checking: quota.isChecking(a.id),
  };
}

function viewModel() {
  const cur = accounts.selectedAccount();
  const started = accounts.findAccount(env.state.panelAccountId);
  return {
    banner: env.reloadPending(cur.id)
      ? {
          text: t('The Claude Code panel still uses "{0}" until the window reloads.', started ? started.name : '?'),
          button: t('Reload window'),
          action: 'reload',
        }
      : null,
    cards: accounts.allAccounts().map((a) => cardModel(a, cur)),
    strings: {
      current: t('current'),
      switch: t('Switch'),
      login: t('Log in'),
      terminal: t('Terminal'),
      terminalTitle: t('Open terminal as this account'),
      continue: t('Continue conversation'),
      continueTitle: t('Continue the latest conversation of this folder with this account'),
      newChat: t('New chat'),
      newChatTitle: t('New Claude Code chat as this account, without switching the window'),
      manage: t('Manage'),
      add: t('Add account...'),
      empty: t('Add an account to use several Claude Code accounts.'),
      refresh: t('Refresh the usage of this account'),
      refreshing: t('Checking usage...'),
      more: t('More'),
    },
  };
}

const description = () => t('current: {0}', accounts.selectedAccount().name);

class AccountsPanel extends Section {
  constructor() {
    super({ id: VIEW_ID, render, model: viewModel, description });
  }
}

/** @param {string} cspSource @param {string} [lang] */
const html = (cspSource, lang) => page({ render }, cspSource, lang);

module.exports = { VIEW_ID, AccountsPanel, viewModel, cardModel, html, ACTIONS };
