'use strict';
// The Claude Accounts sidebar, one view with three tabs. Accounts: the accounts as one (which to use, the week
// of all of them, when they run out) and one compact card per account with the switch button and, behind
// "More", the rest of what it can do. Spend: tokens and their cost at API prices. History: day by day, week by
// week, and whether the plan fits. Every action runs a registered command, so the view adds no behavior of its
// own. The Explorer tree stays as the plain-list alternative.
const vscode = require('vscode');
const { t, COLORS, DEFAULT_ID } = require('../runtime');
const accounts = require('../accounts');
const quota = require('../quota');
const usage = require('../usage');
const identity = require('../identity');
const env = require('../environment');
const perChat = require('../perChat');
const f = require('./format');
const summary = require('./summary');
const cost = require('./cost');
const history = require('./history');
const { Section, page, ACTIONS, colorOf } = require('./view');
const { render } = require('./client/panel');
const parts = {
  accounts: require('./client/accounts').render,
  cost: require('./client/cost').render,
  history: require('./client/history').render,
  chart: require('./client/chart').render,
};

/** The tabs, in order. */
const TABS = ['accounts', 'cost', 'history'];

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
  const disabled = !!a.disabled;
  // A disabled account's last usage figures are old news: they are not shown.
  const q = disabled ? null : quota.quotaOf(a.id);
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
  if (!disabled && quota.autoChecks() && quota.pausedUntil(a.id, now)) details.push(t('Not checked on its own: paused until it resets'));
  const cycle = usage.usageOf(a.id)?.cycle;
  if (cycle && cycle.tokens) details.push(t('This week: {0} tokens · ≈ {1}', f.tokens(cycle.tokens), f.usd(cycle.usd)));
  return {
    id: a.id,
    name: a.name,
    emoji: f.isEmojiIcon(a) ? a.icon : '',
    color: a.color && COLORS.includes(a.color) ? a.color : '',
    accent: colorOf(a),
    current: a.id === cur.id,
    disabled,
    canDisable: !disabled && a.id !== DEFAULT_ID,
    loggedOut: !disabled && subscription && signedIn === false,
    age: disabled ? '' : q?.at ? age(q.at, now) : signedIn === false && subscription ? t('Not logged in') : '',
    limit: disabled ? '' : f.limitLine(a.id),
    windows,
    empty: disabled
      ? t('Not used, checked or counted until you enable it.')
      : !q && subscription && signedIn
        ? t('Usage appears after Claude Code checks it for this account.')
        : '',
    details,
    newChat: perChat.active() && perChat.eligible(a),
    canRefresh: quota.checkable(a),
    checking: quota.isChecking(a.id),
  };
}

function viewModel(now = Date.now()) {
  const cur = accounts.selectedAccount();
  const all = accounts.allAccounts();
  const started = accounts.findAccount(env.state.panelAccountId);
  return {
    tabs: { label: t('Views'), accounts: t('Accounts'), cost: t('Spend'), history: t('History') },
    summary: summary.viewModel(now),
    cost: cost.viewModel(now),
    history: history.viewModel(now),
    banner: env.reloadPending(cur.id)
      ? {
          text: t('The Claude Code panel still uses "{0}" until the window reloads.', started ? started.name : '?'),
          button: t('Reload window'),
          action: 'reload',
        }
      : null,
    // Disabled accounts last: they are kept, not used.
    cards: [...all.filter((a) => !a.disabled), ...all.filter((a) => a.disabled)].map((a) => cardModel(a, cur, now)),
    strings: {
      current: t('current'),
      disabled: t('disabled'),
      enable: t('Enable'),
      disable: t('Disable'),
      disableTitle: t('Stop using this account until you enable it again'),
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

// Next to the view's name: what is left and which account to use, else the account in use.
const description = () => summary.description() || t('current: {0}', accounts.selectedAccount().name);

/** @type {AccountsPanel | undefined} */
let shown;

class AccountsPanel extends Section {
  constructor() {
    super({ id: VIEW_ID, render, parts, model: () => viewModel(), description });
    /** @type {string | null} a tab a command asked for, sent with the next model the page can take */
    this.openTab = null;
    this.ready = false;
    this.spec.model = () => {
      const m = viewModel();
      if (this.openTab && this.ready) {
        Object.assign(m, { openTab: this.openTab });
        this.openTab = null;
      }
      return m;
    };
    shown = this;
  }

  /** @param {vscode.WebviewView} view */
  resolveWebviewView(view) {
    this.ready = false;
    super.resolveWebviewView(view);
  }

  /** @param {any} m */
  onMessage(m) {
    if (m && m.type === 'ready') this.ready = true;
    return super.onMessage(m);
  }

  /** @param {string} tab */
  showTab(tab) {
    if (!TABS.includes(tab)) return;
    this.openTab = tab;
    this.post();
  }
}

// Shows a tab of the view, e.g. Spend for "Show usage". The view is focused first by the caller.
/** @param {string} tab */
const showTab = (tab) => shown?.showTab(tab);

/** @param {string} cspSource @param {string} [lang] */
const html = (cspSource, lang) => page({ render, parts }, cspSource, lang);

module.exports = { VIEW_ID, TABS, AccountsPanel, viewModel, cardModel, html, showTab, ACTIONS };
