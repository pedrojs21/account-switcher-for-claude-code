'use strict';
// Disabled accounts: kept (login, folder, history) but never used. Nothing switches to one, checks it, counts
// it in the accounts as one or offers it at a usage limit, and a window that used it moves to the Default
// account.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { setup } = require('./helpers');

const env = setup({ reloadBehavior: 'never', switchWithoutReload: false });
const { context, home, write } = env;
test.after(env.dispose);
const dir = (id) => path.join(home, '.claude-accounts', id);
const DEFAULT_ID = '__default__';

// A reading Claude Code saved: `pct` used in both windows, which reset `resetsIn` ms from now (negative: they
// already did, so the account reads as unused).
const claudeJson = (id, pct, resetsIn) =>
  JSON.stringify({
    oauthAccount: { accountUuid: id, emailAddress: `${id}@x.com` },
    cachedUsageUtilization: {
      accountUuid: id,
      fetchedAtMs: Date.now() - 60e3,
      utilization: {
        five_hour: { utilization: pct, resets_at: new Date(Date.now() + resetsIn).toISOString() },
        seven_day: { utilization: pct, resets_at: new Date(Date.now() + resetsIn).toISOString() },
      },
    },
  });

test('setup', async () => {
  write(path.join(home, '.claude.json'), claudeJson('main', 40, 3 * 864e5));
  // a: busy. b: its last reading is old and its windows reset since, so it looks like the freest account,
  // which is what a subscription that ended looks like.
  write(path.join(dir('a'), '.claude.json'), claudeJson('a', 95, 2 * 3600e3));
  write(path.join(dir('b'), '.claude.json'), claudeJson('b', 70, -3600e3));
  await context.globalState.update('schemaVersion', 3);
  await context.globalState.update(
    'accounts',
    ['a', 'b'].map((id) => ({ id, dir: dir(id), mode: 'isolated' }))
  );
  await context.workspaceState.update('selectedAccount', 'b');
  env.respond = () => undefined;
  const ext = require('../../src/extension');
  ext.activate(context);
  await ext._internals.startupDone();
  const accounts = env.load('accounts');
  assert.strictEqual(accounts.selectedAccount().id, 'b');
  assert.deepStrictEqual(
    env
      .load('limits')
      .rankCandidates(accounts.findAccount('a'))
      .map((x) => x.id),
    ['b', DEFAULT_ID],
    'before: the account with an old reading is offered first'
  );
});

test('disabling the account in use asks first, then the window goes to the Default account', async () => {
  const accounts = env.load('accounts');
  const disable = env.commands.get('claudeAccounts.disable');
  env.respond = () => undefined; // the confirmation is dismissed: nothing changes
  await disable('b');
  assert.ok(!accounts.findAccount('b').disabled);
  assert.strictEqual(accounts.selectedAccount().id, 'b');

  env.messages.length = 0;
  env.respond = (_type, _text, items) => items[0];
  await disable('b');
  const confirm = env.messages.find((m) => m.text === 'Disable account "b"?');
  assert.ok(confirm && confirm.options?.modal, 'a modal confirmation');
  assert.deepStrictEqual(
    env.stored('accounts').find((r) => r.id === 'b'),
    { id: 'b', dir: dir('b'), mode: 'isolated', disabled: true },
    'kept, with its mark'
  );
  assert.strictEqual(accounts.selectedAccount().id, DEFAULT_ID);
  assert.strictEqual(env.load('environment').state.envAccountId, DEFAULT_ID, 'the window uses the Default account');
  assert.ok(fs.existsSync(dir('b')), 'its folder stays');
  assert.ok(env.messages.some((m) => /Claude Code account: Default.*\(b disabled\)/.test(m.text)));
});

test('a disabled account is never switched to, checked, counted or offered', async () => {
  const accounts = env.load('accounts');
  const quota = env.load('quota');
  const b = accounts.findAccount('b');

  assert.deepStrictEqual(
    env
      .load('limits')
      .rankCandidates(accounts.findAccount('a'))
      .map((x) => x.id),
    [DEFAULT_ID],
    'not offered at a usage limit'
  );
  assert.strictEqual(quota.checkable(b), false, 'its usage is not checked');
  assert.deepStrictEqual(
    env
      .load('combined')
      .inputs()
      .map((x) => x.id)
      .sort(),
    [DEFAULT_ID, 'a'],
    'not counted in the accounts as one'
  );

  await assert.rejects(env.load('switching').selectAccount(b), /"b" is disabled/);
  // With a conversation to carry, nothing is copied to it before it is refused.
  const { encodeProjectDir } = require('../../lib/usage');
  write(
    path.join(env.claude, 'projects', encodeProjectDir(home), '11111111-2222-4333-8444-555555555555.jsonl'),
    JSON.stringify({ type: 'user', sessionId: '11111111-2222-4333-8444-555555555555', cwd: home }) + '\n'
  );
  await assert.rejects(env.load('handoff').continueInPanel(b), /"b" is disabled/);
  await assert.rejects(env.load('handoff').continueInTerminal(b), /"b" is disabled/);
  assert.ok(!fs.existsSync(path.join(dir('b'), 'projects')), 'no conversation copied to it');
  assert.strictEqual(await env.load('api').createApi().switchAccount('b'), false);
  assert.strictEqual(env.load('perChat').eligible(b), false);
  const terminals = env.terminals.length;
  await assert.rejects(env.load('commands').cmdOpenTerminal('b'), /"b" is disabled/);
  assert.strictEqual(env.terminals.length, terminals, 'no terminal as it');

  // The switch list leaves it out; "Manage accounts" still lists it.
  env.messages.length = 0;
  env.pickQuick = () => undefined;
  await env.commands.get('claudeAccounts.switch')();
  const list = env.messages.find((m) => m.type === 'quickPick');
  assert.ok(!list.items.some((i) => i.account?.id === 'b'));
  assert.ok(list.items.some((i) => i.account?.id === 'a'));

  // A repository default and a rule that name it are skipped.
  const repo = env.load('repo');
  repo.detectRepos();
  await repo.saveRepoDefaults({ [repo.getRepos()[0].key]: { id: 'b' } });
  assert.strictEqual(repo.resolveDefault(), null);
  await repo.saveRepoDefaults({});

  // A window whose remembered account is the disabled one starts with the Default account.
  await context.workspaceState.update('selectedAccount', 'b');
  assert.strictEqual(accounts.selectedAccount().id, DEFAULT_ID);
  assert.strictEqual(env.load('switching').startupAccount().account.id, DEFAULT_ID);
  await context.workspaceState.update('selectedAccount', DEFAULT_ID);
});

test('a project whose default account was disabled opens with another account', async () => {
  const repo = env.load('repo');
  const switching = env.load('switching');
  repo.detectRepos();
  const key = repo.getRepos()[0].key;
  // The project had "b" as its default, applied and remembered here before "b" was disabled.
  await repo.saveRepoDefaults({ [key]: { id: 'b' } });
  await context.workspaceState.update('lastAppliedRepoDefault', 'b');
  await context.workspaceState.update('selectedAccount', 'b');
  const start = switching.startupAccount();
  assert.strictEqual(start.account.id, DEFAULT_ID, 'opened again: the Default account');
  assert.strictEqual(start.autoApplied, null, 'and no default is announced for it');
  await switching.autoApply(); // folders added or settings changed: still nothing switches to it
  assert.notStrictEqual(env.load('environment').state.envAccountId, 'b');

  // A rule that also covers the project, for an account in use, wins then.
  env.settings.claudeAccounts.rules = [{ pattern: home, account: 'a' }];
  assert.strictEqual(switching.startupAccount().account.id, 'a', 'the rule decides');
  env.settings.claudeAccounts.rules = [];
  await repo.saveRepoDefaults({});
  await context.workspaceState.update('lastAppliedRepoDefault', undefined);
  await context.workspaceState.update('selectedAccount', DEFAULT_ID);
});

test('the views show it as disabled, last, without its old usage figures', () => {
  const { viewModel } = env.load('ui/panel');
  const m = viewModel();
  const card = m.cards[m.cards.length - 1];
  assert.strictEqual(card.id, 'b');
  assert.strictEqual(card.disabled, true);
  assert.deepStrictEqual(card.windows, []);
  assert.strictEqual(card.canRefresh, false);
  assert.strictEqual(card.canDisable, false);
  assert.strictEqual(card.empty, 'Not used, checked or counted until you enable it.');
  assert.strictEqual(m.cards.find((c) => c.id === 'a').canDisable, true);
  assert.strictEqual(m.cards.find((c) => c.id === DEFAULT_ID).canDisable, false, 'the Default account cannot be disabled');

  const { AccountsTree } = env.load('ui/tree');
  const tree = new AccountsTree();
  const item = tree.getTreeItem(env.load('accounts').findAccount('b'));
  assert.match(item.contextValue, /\.disabled\b/);
  assert.doesNotMatch(item.contextValue, /\.other\b/, 'the menus that use the account leave it out');
  assert.strictEqual(item.description, 'disabled');
  tree.dispose();

  // The view runs enable and disable, for a real account only.
  const { ACTIONS } = env.load('ui/view');
  assert.strictEqual(ACTIONS.enable, 'claudeAccounts.enable');
  assert.strictEqual(ACTIONS.disable, 'claudeAccounts.disable');
});

test('the mark survives other changes to the records; the Default account cannot be disabled', async () => {
  const accounts = env.load('accounts');
  await accounts.saveRecords(accounts.getRecords());
  assert.strictEqual(accounts.findAccount('b').disabled, true);
  await assert.rejects(env.load('commands').cmdDisable(DEFAULT_ID), /cannot be disabled/);
  // Nothing left to disable but "a": the picker offers only it.
  env.messages.length = 0;
  env.pickQuick = () => undefined;
  await env.load('commands').cmdDisable();
  const pick = env.messages.find((m) => m.type === 'quickPick');
  assert.deepStrictEqual(
    pick.items.map((i) => i.account.id),
    ['a']
  );
});

test('enabling it again brings it back everywhere', async () => {
  const accounts = env.load('accounts');
  env.messages.length = 0;
  env.respond = () => undefined; // "Switch to it" not chosen
  await env.commands.get('claudeAccounts.enable')('b');
  assert.ok(!accounts.findAccount('b').disabled);
  assert.deepStrictEqual(
    env.stored('accounts').find((r) => r.id === 'b'),
    { id: 'b', dir: dir('b'), mode: 'isolated' },
    'the mark is gone, not left as false'
  );
  assert.ok(env.messages.some((m) => m.text === 'Account "b" enabled.'));
  assert.strictEqual(env.load('quota').checkable(accounts.findAccount('b')), true);
  assert.ok(
    env
      .load('limits')
      .rankCandidates(accounts.findAccount('a'))
      .some((x) => x.id === 'b')
  );
  env.messages.length = 0;
  await env.commands.get('claudeAccounts.enable')();
  assert.ok(env.messages.some((m) => m.text === 'No account is disabled.'));
});

test('a window still using an account disabled elsewhere moves to the Default account when it gets focus', async () => {
  const accounts = env.load('accounts');
  const switching = env.load('switching');
  env.respond = () => undefined;
  await switching.selectAccount(accounts.findAccount('a'), undefined, { silent: true });
  assert.strictEqual(env.load('environment').state.envAccountId, 'a');
  await accounts.setDisabled('a', true); // as another window would
  env.messages.length = 0;
  await switching.leaveDisabled();
  assert.strictEqual(env.load('environment').state.envAccountId, DEFAULT_ID);
  assert.ok(env.messages.some((m) => /\(a disabled\)/.test(m.text)));
  env.messages.length = 0;
  await switching.leaveDisabled();
  assert.strictEqual(env.messages.length, 0, 'once only');
  await accounts.setDisabled('a', false);
});

test('removing a disabled account removes its mark with it', async () => {
  const accounts = env.load('accounts');
  await accounts.setDisabled('b', true);
  env.respond = (_type, text, items) => (text === 'Remove account "b"?' ? items[0] : undefined); // keep the folder
  await env.load('commands').cmdRemove('b');
  assert.ok(!env.stored('accounts').some((r) => r.id === 'b'));
  assert.ok(fs.existsSync(dir('b')));
});
