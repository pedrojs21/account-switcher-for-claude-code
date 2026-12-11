'use strict';
// "Claude Accounts" view in the Explorer.
const vscode = require('vscode');
const { t, cfg, DEFAULT_ID, changed } = require('../runtime');
const accounts = require('../accounts');
const repo = require('../repo');
const identity = require('../identity');
const env = require('../environment');
const perChat = require('../perChat');
const f = require('./format');

/** @typedef {import('../accounts').Account} Account */

/** @implements {vscode.TreeDataProvider<Account>} */
class AccountsTree {
  constructor() {
    this.emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.emitter.event;
    this.sub = changed.event(() => this.emitter.fire(undefined));
  }

  getChildren(/** @type {Account | undefined} */ el) {
    return el ? [] : accounts.allAccounts();
  }

  /** @param {Account} a */
  getTreeItem(a) {
    const cur = accounts.selectedAccount();
    const item = new vscode.TreeItem(a.name, vscode.TreeItemCollapsibleState.None);
    item.id = a.id;
    const parts = [];
    if (a.id === cur.id) parts.push(t('current'));
    const id = accounts.getIdentity(a.id);
    // A disabled account's last usage figures are old news.
    const q = a.disabled ? '' : f.quotaLine(a.id);
    if (a.disabled) parts.push(t('disabled'));
    else {
      if (a.kind !== 'subscription') parts.push(accounts.kindLabel(a.kind));
      else if (accounts.isSignedIn(a) === false) parts.push(t('not logged in'));
      else if (cfg('showPlan') && id?.plan) parts.push(id.plan);
      if (q) parts.push(q);
      if (accounts.activeLimit(a.id)) parts.push(t('usage limit reached'));
    }
    item.description = parts.join(' · ');
    item.iconPath =
      identity.avatarUri(a) ||
      new vscode.ThemeIcon(
        a.id === cur.id ? 'pass-filled' : a.disabled ? 'circle-slash' : f.isEmojiIcon(a) ? 'account' : a.icon || 'account',
        f.themeColor(a.color)
      );
    // "disabled" takes the place of "other", so the menus that use the account leave it out.
    const flags = ['account'];
    flags.push(a.id === cur.id ? 'current' : a.disabled ? 'disabled' : 'other');
    if (a.id === DEFAULT_ID) flags.push('default');
    else flags.push(a.mode);
    if (a.kind === 'subscription') flags.push('login');
    if (perChat.eligible(a)) flags.push('perchat');
    item.contextValue = flags.join('.');

    const tip = new vscode.MarkdownString('', true);
    const line = (/** @type {string} */ s) => tip.appendMarkdown(`${s}  \n`);
    line(`**${f.md(a.name)}**${f.isEmojiIcon(a) ? ` ${f.md(/** @type {string} */ (a.icon))}` : ''}`);
    const idLine = identity.identityLine(a);
    if (idLine) line(f.md(idLine));
    line(f.md(t('Folder: {0}', accounts.configDirOf(a))));
    line(f.md(t('Mode: {0}', accounts.modeLabel(a.mode))));
    if (a.disabled) line(`$(circle-slash) ${f.md(t('Not used, checked or counted until you enable it.'))}`);
    if (q) line(f.md(q));
    const lim = a.disabled ? '' : f.limitLine(a.id);
    if (lim) line(`$(watch) ${f.md(lim)}`);
    const d = repo.resolveDefault();
    if (d && d.account.id === a.id) line(f.md(d.source === 'rule' ? t('default by rule') : t('repository default')));
    if (a.id === cur.id && env.reloadPending(a.id)) line(`$(sync) ${f.md(t('Reload pending.'))}`);
    item.tooltip = tip;
    return item;
  }

  dispose() {
    this.sub.dispose();
    this.emitter.dispose();
  }
}

module.exports = { AccountsTree };
