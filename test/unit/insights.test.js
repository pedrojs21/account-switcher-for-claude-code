'use strict';
// The accounts as one: what each response would cost, what the logs say each account used, which account to
// use now, when they run out, the usage history, and the four views of the sidebar.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { setup } = require('./helpers');
const { forecast } = require('../../lib/pace');
const { UsageIndex, recordOf } = require('../../lib/usage');
const { modelKey, modelName, priceOf, costOf } = require('../../lib/prices');
const combined = require('../../lib/combined');
const { liveSessions } = require('../../lib/sessions');

const env = setup({ shareHistory: true, forecast: 'both' });
const { context, home, write, vscode } = env;
test.after(env.dispose);

const dir = (id) => (id === '__default__' ? path.join(home, '.claude') : path.join(home, '.claude-accounts', id));
const MIN = 60e3;
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const T0 = Date.now();
const iso = (ms) => new Date(ms).toISOString();
// The Default account's name (it says where its folder is when that is not the usual one).
const dn = () => env.load('accounts').findAccount('__default__').name;
const near = (actual, expected, msg) => assert.ok(Math.abs(actual - expected) < 1e-6, `${msg || ''} ${actual} ≠ ${expected}`);

// ───────── one window's forecast ─────────

test('forecast: the recent pace when there are readings, the average otherwise', () => {
  const opts = { at: T0, lengthMs: 5 * HOUR, minSpanMs: 10 * MIN, recentMs: 45 * MIN };
  const w = { usedPct: 50, resetsAt: T0 + 4 * HOUR };
  assert.deepStrictEqual(forecast(w, opts), { runsOut: true, hitAt: T0 + HOUR }, '50% in the first hour');
  const samples = [
    { at: T0 - 50 * MIN, pct: 1 }, // too old
    { at: T0 - 40 * MIN, pct: 46 },
    { at: T0 - 5 * MIN, pct: 49 }, // too close
  ];
  assert.deepStrictEqual(forecast(w, { ...opts, samples }), { runsOut: false, hitAt: T0 + 500 * MIN }, '4% in 40 minutes');
  assert.deepStrictEqual(forecast(w, { ...opts, samples: [{ at: T0 - 30 * MIN, pct: 50 }] }), { runsOut: false, hitAt: null }, 'idle');
  assert.strictEqual(forecast({ usedPct: 5, resetsAt: T0 + 5 * HOUR - MIN }, opts), null, 'just started');
  for (const x of [null, { usedPct: 100, resetsAt: T0 + HOUR }, { usedPct: 0, resetsAt: T0 + HOUR }, { usedPct: 50, resetsAt: null }])
    assert.strictEqual(forecast(x, opts), null);
});

// ───────── prices ─────────

test('prices: models by family and version, the list prices and their modifiers, own prices', () => {
  assert.deepStrictEqual(
    [
      'claude-opus-5-5',
      'claude-haiku-4-5-20251001',
      'claude-opus-4-20250514',
      'us.anthropic.claude-opus-4-6-v1:0',
      'claude-sonnet-5',
      'claude-3-5-sonnet-20241022',
      '<synthetic>',
    ].map(modelKey),
    ['opus-5-5', 'haiku-4-5', 'opus-4', 'opus-4-6', 'sonnet-5', null, null]
  );
  assert.deepStrictEqual(
    [modelName('claude-opus-5-5'), modelName('claude-zeta-9-1'), modelName('gpt-x')],
    ['Opus 5.5', 'Zeta 9.1', 'gpt-x']
  );
  const r = (model, o = {}) => ({ model, input: 0, w5: 0, w1: 0, read: 0, out: 0, ...o });
  near(costOf(r('claude-opus-5-5', { input: 1e6, w5: 1e6, w1: 1e6, read: 1e6, out: 1e6 })), 4 + 5 + 8 + 0.2 + 20, 'Opus 5.5 per million');
  near(costOf(r('claude-haiku-5-5', { input: 200000, out: 1000 })), 0.1025, 'Haiku 5.5 over 100k tokens costs 5x');
  near(
    costOf(r('claude-opus-5-5', { input: 1e6, speed: 'fast', geo: 'us', searches: 3 })),
    8.83,
    'fast 2x, US-only 1.1x, $10 per 1,000 searches'
  );
  near(costOf(r('claude-sonnet-5-5', { input: 1e6, speed: 'fast' })), 2, 'no fast price, no multiplier');
  near(costOf(r('claude-opus-4-5', { input: 1e6, geo: 'us' })), 5, 'before 4.6, no US-only price');
  assert.strictEqual(costOf(r('claude-zeta-9-1', { out: 1e6 })), null, 'unknown: no price rather than a made-up one');
  // What Claude Code itself recorded for one conversation (cost-state): $26.2761.
  const cc = costOf(r('claude-opus-5-5', { input: 4211, out: 239758, read: 77741979, w5: 502, w1: 739143 }));
  assert.ok(Math.abs(cc - 26.2761) < 0.001, String(cc));
  assert.deepStrictEqual(priceOf('claude-opus-5-5', { 'opus-5-5': [1, 1, 1, 1, 1] }).rates, [1, 1, 1, 1, 1]);
  assert.strictEqual(priceOf('claude-opus-5-5', { 'opus-5-5': [1, 1] }).rates[0], 4, 'a malformed override is ignored');
  assert.deepStrictEqual(priceOf('claude-zeta-9-1', { 'zeta-9-1': [1, 2, 3, 4, 5] }), { name: 'Zeta 9.1', rates: [1, 2, 3, 4, 5] });
});

// ───────── what each response used ─────────

const response = (
  session,
  ts,
  { out = 0, read = 0, write1h = 0, write5m = 0, input = 0, id, side = false, model = 'claude-opus-5-5' } = {}
) =>
  JSON.stringify({
    type: 'assistant',
    sessionId: session,
    timestamp: iso(ts),
    isSidechain: side,
    requestId: 'r',
    message: {
      id: id || `${session}-${ts}`,
      model,
      usage: {
        input_tokens: input,
        output_tokens: out,
        cache_read_input_tokens: read,
        cache_creation_input_tokens: write1h + write5m,
        cache_creation: { ephemeral_1h_input_tokens: write1h, ephemeral_5m_input_tokens: write5m },
      },
    },
  }) + '\n';

test('records: tokens by kind, and only responses of real models in the period', () => {
  const o = JSON.parse(response('s1', T0, { input: 1, out: 2, read: 3, write1h: 4, write5m: 5, id: 'm' }));
  assert.deepStrictEqual(recordOf(o, T0 - HOUR), {
    key: 'm:r',
    ts: T0,
    session: 's1',
    model: 'claude-opus-5-5',
    input: 1,
    w5: 5,
    w1: 4,
    read: 3,
    out: 2,
    speed: null,
    geo: null,
    searches: 0,
  });
  assert.strictEqual(recordOf(o, T0 + 1), null, 'older than asked');
  assert.strictEqual(recordOf({ ...o, type: 'user' }, 0), null);
  assert.strictEqual(recordOf(JSON.parse(response('s1', T0, { model: '<synthetic>' })), 0), null);
  assert.strictEqual(recordOf(null, 0), null);
});

test('usage index: reads only what was appended, waits for a line to be whole, counts each response once', async () => {
  const d = path.join(home, 'index');
  const f = path.join(d, 'p', 's1.jsonl');
  const line = (id, ts, o) => response('s1', ts, { out: 1, id, ...o });
  write(
    f,
    line('m1', T0 - HOUR) + JSON.stringify({ type: 'user', message: { content: 'hi' } }) + '\nnot json\n' + line('m2', T0 - 2 * HOUR)
  );
  const index = new UsageIndex();
  await index.refresh(d, T0, 30);
  const c = index.files.get(f);
  assert.strictEqual(c.records.length, 2);
  const end = c.end;
  fs.appendFileSync(f, line('m3', T0 - MIN).trimEnd());
  await index.refresh(d, T0, 30);
  assert.strictEqual(index.files.get(f), c, 'the same entry, grown');
  assert.deepStrictEqual([c.records.length, c.end], [2, end], 'half a line waits for the rest');
  fs.appendFileSync(f, '\n');
  await index.refresh(d, T0, 30);
  assert.strictEqual(c.records.length, 3);
  // A resumed conversation copies its history into another file.
  write(path.join(d, 'p', 's2.jsonl'), line('m1', T0 - HOUR) + line('m4', T0 - MIN, { model: '<synthetic>' }));
  await index.refresh(d, T0, 30);
  assert.deepStrictEqual(
    index
      .records(T0 - DAY)
      .map((r) => r.key)
      .sort(),
    ['m1:r', 'm2:r', 'm3:r']
  );
  // A file written again (shorter) is read from the start.
  write(f, line('m9', T0 - MIN));
  await index.refresh(d, T0, 30);
  assert.deepStrictEqual(
    index.files.get(f).records.map((r) => r.key),
    ['m9:r']
  );
  assert.deepStrictEqual(
    index.records(T0 - 30 * MIN).map((r) => r.key),
    ['m9:r']
  );
  fs.rmSync(d, { recursive: true });
  await index.refresh(d, T0, 30);
  assert.strictEqual(index.files.size, 0, 'deleted files leave the index');
});

// ───────── the accounts as one ─────────

test('the accounts as one: what is left between them, and which one to use and why', () => {
  const w = (usedPct, inHours) => ({ usedPct, resetsAt: T0 + inHours * HOUR });
  const a = { id: 'a', weekly: w(69, 96), fiveHour: w(40, 2) };
  const b = { id: 'b', weekly: w(38, 128), fiveHour: w(98, 1) };
  assert.deepStrictEqual(combined.pool([a, b]), { total: 200, used: 107, free: 93, usedPct: 53.5, freePct: 46.5 });
  assert.deepStrictEqual(
    combined.recommend([a, b], T0),
    { id: 'a', reason: 'resetsFirst', other: 'b', until: 0 },
    'what A has left is lost first'
  );
  assert.deepStrictEqual(
    combined.recommend(
      [
        { ...a, fiveHour: w(95, 2) },
        { ...b, fiveHour: w(10, 1) },
      ],
      T0
    ),
    { id: 'b', reason: 'fiveHour', other: 'a', until: 0 },
    'but not while its 5 hours are nearly used up'
  );
  assert.deepStrictEqual(combined.recommend([{ ...a, fiveHour: w(100, 2) }, b], T0), { id: 'b', reason: 'only', other: 'a', until: 0 });
  assert.deepStrictEqual(
    combined.recommend(
      [
        { ...a, weekly: w(100, 96) },
        { ...b, limitUntil: T0 + 3 * HOUR },
      ],
      T0
    ),
    {
      id: 'b',
      reason: 'none',
      other: null,
      until: T0 + 3 * HOUR,
    }
  );
  assert.strictEqual(combined.recommend([{ id: 'x', weekly: null, fiveHour: null }], T0), null);
});

test('the accounts as one: when they run out at a pace, with each week starting again at its reset', () => {
  const a = { id: 'a', weekly: { usedPct: 70, resetsAt: T0 + 100 * HOUR }, fiveHour: null };
  const b = { id: 'b', weekly: { usedPct: 40, resetsAt: T0 + 130 * HOUR }, fiveHour: null };
  // A point an hour: A's 30 last 30 hours, then B's 60 another 60, and nothing is left until A starts again.
  assert.deepStrictEqual(combined.forecastAll([a, b], { now: T0, perHour: 1 }), {
    runsOut: { a: T0 + 30 * HOUR, b: T0 + 90 * HOUR },
    gap: { from: T0 + 90 * HOUR, to: T0 + 100 * HOUR },
  });
  // Half as fast: B is still in use when its week starts again.
  assert.deepStrictEqual(combined.forecastAll([a, b], { now: T0, perHour: 0.5 }), { runsOut: { a: T0 + 60 * HOUR, b: null }, gap: null });
  // Fast: A runs out, B carries on until A's week starts again, and A runs out a second time. What counts is
  // when its current week runs out.
  const soon = { id: 'a', weekly: { usedPct: 70, resetsAt: T0 + 10 * HOUR }, fiveHour: null };
  const fresh = { id: 'b', weekly: { usedPct: 0, resetsAt: T0 + 150 * HOUR }, fiveHour: null };
  assert.deepStrictEqual(combined.forecastAll([soon, fresh], { now: T0, perHour: 10 }), {
    runsOut: { a: T0 + 3 * HOUR, b: T0 + 13 * HOUR },
    gap: { from: T0 + 23 * HOUR, to: T0 + 150 * HOUR },
  });
  assert.strictEqual(combined.forecastAll([a, b], { now: T0, perHour: 0 }), null);
  assert.strictEqual(
    combined
      .usdPerPoint([
        { usedPct: 69, usd: 224.42 },
        { usedPct: 38, usd: 114.41 },
      ])
      .toFixed(3),
    '3.167'
  );
  assert.strictEqual(combined.usdPerPoint([{ usedPct: 2, usd: 5 }]), null, 'too little of the week to tell');
  assert.strictEqual(
    combined.averagePace([{ id: 'a', weekly: { usedPct: 50, resetsAt: T0 + 118 * HOUR }, fiveHour: null }], T0),
    1,
    '50 points in the 50 hours since it started'
  );
});

// ───────── in the window ─────────

const sessionFile = (id, pid, session, startedAt) =>
  write(path.join(dir(id), 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: session, startedAt }));
// Each reading gets its own modification time: the file is read again only when that or its size changes,
// and on Windows that time can stay the same for about 15 ms.
let stamp = Date.now() - 3600e3;
const saved = (id, at, five, seven = 20, { fiveResets = T0 + HOUR, sevenResets = T0 + 2 * DAY } = {}) => {
  const json = id === '__default__' ? path.join(home, '.claude.json') : path.join(dir(id), '.claude.json');
  write(
    json,
    JSON.stringify({
      oauthAccount: { accountUuid: id, emailAddress: `${id}@x.com` },
      cachedUsageUtilization: {
        accountUuid: id,
        fetchedAtMs: at,
        utilization: {
          five_hour: { utilization: five, resets_at: iso(fiveResets) },
          seven_day: { utilization: seven, resets_at: iso(sevenResets) },
        },
      },
    })
  );
  stamp += 1000;
  fs.utimesSync(json, stamp / 1000, stamp / 1000);
};
const projects = path.join(dir('__default__'), 'projects');
const file = (project, ...rest) => path.join(projects, project, ...rest);

test('setup: two accounts that share their history, B selected', async () => {
  fs.mkdirSync(path.join(dir('b'), 'sessions'), { recursive: true });
  saved('__default__', T0 - 60 * MIN, 60);
  saved('b', T0 - 2 * MIN, 40, 90);
  await context.globalState.update('schemaVersion', 3);
  await context.globalState.update('accounts', [{ id: 'b', dir: dir('b'), mode: 'shared' }]);
  await context.globalState.update('accountMeta', { b: { name: 'B', icon: '2️⃣' } });
  await context.workspaceState.update('selectedAccount', 'b');
  env.respond = () => undefined;
  const ext = require('../../src/extension');
  ext.activate(context);
  await ext._internals.startupDone();
  const accounts = env.load('accounts');
  for (const id of ['__default__', 'b'])
    await accounts.setIdentity(id, { email: `${id}@x.com`, organization: null, plan: 'Pro', loggedIn: true });
  assert.strictEqual(accounts.selectedAccount().id, 'b');
});

test('pace: readings are remembered, for this window only', async () => {
  const quota = env.load('quota');
  const b = env.load('accounts').findAccount('b');
  await env.load('state').update('usageSamples', {
    b: [
      [T0 - 32 * MIN, 10, T0 + HOUR],
      [T0 - 31 * MIN, 99, T0 - HOUR],
    ],
  });
  saved('b', T0 - MIN, 70, 90);
  await quota.refreshQuota(b);
  await quota.refreshQuota(b);
  const stored = env.stored('usageSamples').b;
  assert.strictEqual(stored.filter((s) => s[0] === T0 - MIN).length, 1, 'once');
  const p = quota.paceOf('b', T0);
  assert.ok(p.fiveHour.runsOut, '60% in half an hour');
  assert.ok(Math.abs(p.fiveHour.hitAt - (T0 + 14.5 * MIN)) < MIN, new Date(p.fiveHour.hitAt).toISOString());
  assert.ok(p.sevenDay.runsOut, '90% with two days to go');
  assert.strictEqual(quota.paceOf('b', T0 + HOUR / 2).fiveHour, null, 'not from an old reading');
  assert.deepStrictEqual(quota.paceOf('nobody'), { fiveHour: null, sevenDay: null });
});

test('usage per account and model: by the account that ran each response, at API prices', async () => {
  const usage = env.load('usage');
  // s1 ran as Default and went on as B an hour and a half ago; s2 always ran as B. Nothing is known of s9.
  sessionFile('__default__', process.pid, 's1', T0 - 4 * HOUR);
  usage.noteSessions();
  fs.rmSync(path.join(dir('__default__'), 'sessions'), { recursive: true });
  sessionFile('b', process.pid, 's1', T0 - 90 * MIN);
  usage.noteSessions();
  // A process of the old account that is still closing does not take it back.
  sessionFile('__default__', process.pid, 's1', T0 - 4 * HOUR);
  usage.noteSessions();
  sessionFile('b', process.pid, 's2', T0 - 4 * HOUR);
  usage.noteSessions();
  assert.deepStrictEqual(env.stored('sessionAccounts').s1, [
    ['__default__', T0 - 4 * HOUR],
    ['b', T0 - 90 * MIN],
  ]);
  write(
    file('p-alpha', 's1.jsonl'),
    response('s1', T0 - 3 * HOUR, { out: 1000, read: 1e6 }) + response('s1', T0 - HOUR, { out: 1000, read: 1e6 })
  );
  write(
    file('p-alpha', 's1', 'subagents', 'x.jsonl'),
    response('s1', T0 - HOUR + MIN, { out: 100, side: true, model: 'claude-haiku-5-5' })
  );
  write(file('p-beta', 's2.jsonl'), response('s2', T0 - 2 * HOUR, { out: 2000, write1h: 1e5 }));
  write(file('p-beta', 's9.jsonl'), response('s9', T0 - 4 * HOUR, { out: 10, model: 'claude-zeta-9-1' }));
  await usage.refreshCurrentUsage();
  const week = usage.spendOf().week;
  // Each Opus 5.5 response of s1: 1,000 out at $20 + 1M cache reads at $0.20 = $0.22. s2: $0.04 + $0.80.
  near(week.accounts.__default__.usd, 0.22, 'Default');
  near(week.accounts.b.usd, 0.22 + 0.00005 + 0.84, 'B, with the subagent');
  near(week.accounts['?'].usd, 0, 'unknown account, unknown model');
  near(week.usd, 1.28005);
  assert.strictEqual(week.out, 4110);
  assert.deepStrictEqual(
    ['claude-opus-5-5', 'claude-haiku-5-5', 'claude-zeta-9-1'].map((m) => week.models[m].priced),
    [true, true, false]
  );
  assert.ok(usage.spendOf().today.tokens <= week.tokens);
  near(usage.usageOf('b').cycle.usd, 1.06005, 'since its week started');
  assert.strictEqual(usage.usageOf('nobody').cycle, null);
});

test('usage history: days are saved and never shrink; how a week ended is remembered; stretches with no account', async () => {
  const history = env.load('history');
  const days = history.read().days;
  const key = env.load('usage').dayKey(T0 - 2 * HOUR);
  assert.ok(days[key].b['claude-opus-5-5'][6] >= 1, 'B used Opus 5.5 that day');
  const before = JSON.stringify(days[key]);
  history.saveDays({ [key]: { b: { 'claude-opus-5-5': [0, 0, 0, 0, 1, 0.01, 1] } } });
  assert.strictEqual(JSON.stringify(history.read().days[key]), before, 'the logs of its first hours may be gone: what was saved stays');

  history.noteWeek('x', { usedPct: 80, resetsAt: T0 + HOUR }, T0);
  history.noteWeek('x', { usedPct: 100, resetsAt: T0 + HOUR + 1000 }, T0 + MIN);
  history.noteWeek('x', { usedPct: 5, resetsAt: T0 + HOUR + 7 * DAY }, T0 + 2 * HOUR);
  assert.deepStrictEqual(
    history.read().weeks.x,
    [{ end: T0 + HOUR + 1000, peak: 100, hitAt: T0 + MIN }],
    'with the latest reset time read'
  );
  history.noteWeek('x', { usedPct: 9, resetsAt: T0 + HOUR + 9 * DAY }, T0 + 3 * HOUR);
  assert.strictEqual(history.read().weeks.x.length, 1, 'a reset time that moves while the week goes on is not a new week');
  assert.deepStrictEqual(history.read().open.x, { resetsAt: T0 + HOUR + 9 * DAY, peak: 9, hitAt: null });

  history.noteGap(true, T0);
  history.noteGap(true, T0 + MIN);
  history.noteGap(false, T0 + 2 * MIN);
  history.noteGap(true, T0 + HOUR);
  assert.strictEqual(history.read().gaps.length, 2);
  near(history.gapHours(T0 - DAY, T0 + 2 * HOUR), 1 / 60, 'one minute');
  const h = history.read();
  await env.load('state').update('usageHistory', {
    ...h,
    gaps: [
      [T0, T0 + HOUR],
      [T0 + 30 * MIN, T0 + 2 * HOUR],
    ],
  });
  near(history.gapHours(T0 - DAY, T0 + 3 * HOUR), 2, 'stretches noted by two windows overlap');
  await env.load('state').update('usageHistory', { ...h, gaps: [], weeks: {}, open: {} });
});

// ───────── the view and its tabs ─────────

/** A webview view as VS Code hands it over. */
function fakeView() {
  const view = {
    visible: true,
    description: undefined,
    posted: [],
    webview: {
      options: {},
      html: '',
      cspSource: 'vscode-webview://x',
      onDidReceiveMessage() {},
      postMessage: async (m) => view.posted.push(m),
    },
    onDidChangeVisibility() {},
    onDidDispose() {},
  };
  return view;
}

test('the sidebar: one view whose tabs are drawn in a locked-down page', () => {
  const views = context.extension.packageJSON.contributes.views.claudeAccounts;
  assert.deepStrictEqual(
    views.map((v) => [v.id, v.visibility || 'visible']),
    [['claudeAccounts.panel', 'visible']]
  );
  assert.ok(env.webviews.get('claudeAccounts.panel'), 'registered');
  const html = env.load('ui/panel').html('vscode-webview://x', 'es');
  assert.match(html, /default-src 'none'; style-src vscode-webview:\/\/x 'nonce-[^']+'; script-src 'nonce-[^']+';/);
  const markup = html.replace(/<script[\s\S]*<\/script>/, '');
  assert.ok(!/\son[a-z]+=/i.test(markup), 'no inline event handlers');
  assert.ok(!/innerHTML|insertAdjacentHTML|eval\(/.test(html), 'no HTML built from strings');
  const script = html.match(/<script nonce="[^"]+">([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script));
  for (const part of [
    '"accounts": function renderAccounts',
    '"cost": function renderCost',
    '"history": function renderHistory',
    '"chart": function renderChart',
  ])
    assert.ok(script.includes(part), part);
  const m = env.load('ui/panel').viewModel(T0);
  assert.deepStrictEqual([m.tabs.accounts, m.tabs.cost, m.tabs.history], ['Accounts', 'Spend', 'History']);
  assert.deepStrictEqual(env.load('ui/panel').TABS, ['accounts', 'cost', 'history']);
  const { configuration } = context.extension.packageJSON.contributes;
  for (const gone of ['usageBreakdown', 'heavyConversationTokens']) assert.ok(!configuration.properties[`claudeAccounts.${gone}`], gone);
  assert.deepStrictEqual(configuration.properties['claudeAccounts.modelPrices'].default, {});
});

test('Accounts tab, on top: the week of both, the account to use and why, and when they run out', async () => {
  const quota = env.load('quota');
  saved('__default__', T0 - 5 * MIN, 40, 69, { fiveResets: T0 + 2 * HOUR, sevenResets: T0 + 96 * HOUR });
  saved('b', T0 - 5 * MIN, 98, 38, { fiveResets: T0 + HOUR, sevenResets: T0 + 128 * HOUR });
  await quota.refreshAllQuota();
  await env.load('usage').refreshCurrentUsage();
  const m = env.load('ui/summary').viewModel(T0);
  assert.strictEqual(m.ready, true);
  assert.deepStrictEqual([m.week.used, m.week.left], ['Week · 54% used', '46% left']);
  assert.deepStrictEqual(
    m.week.segments.map((g) => g.pct),
    [69, 38]
  );
  assert.strictEqual(m.week.aria, `${dn()}: 69% used, B: 38% used`);
  assert.strictEqual(m.pick.title, `Use ${dn()} now`);
  assert.match(m.pick.lines[0], /^B is at 98% of its 5 hours until /);
  assert.strictEqual(
    m.pick.lines[1].replace(/\(([^()]|\([^()]*\))*\)(?=:)/, '(…)'),
    `What ${dn()} has left runs out first (…): use it before it is lost.`
  );
  assert.deepStrictEqual([m.pick.switchId, m.pick.switchLabel], ['__default__', `Switch to ${dn()}`]);
  assert.ok(m.forecast.line.startsWith(`At your pace of the last 7 days: ${dn()} runs out `), m.forecast.line);
  assert.ok(m.forecast.line.endsWith(' and B lasts until it resets.'), m.forecast.line);
  const view = fakeView();
  env.webviews.get('claudeAccounts.panel').resolveWebviewView(view);
  assert.strictEqual(view.description, `46% left · use ${dn()}`, 'next to the name of the view, whatever the tab');
  assert.match(view.webview.html, /<html lang="en">/);

  // Default used up: B is the only one, and Default is back at its reset.
  saved('__default__', T0 - MIN, 40, 100, { fiveResets: T0 + 2 * HOUR, sevenResets: T0 + 96 * HOUR });
  await quota.refreshAllQuota();
  const only = env.load('ui/summary').viewModel(T0);
  assert.deepStrictEqual([only.pick.title, only.pick.switchId], ['Keep using B', null]);
  assert.ok(only.pick.lines[0].startsWith(`${dn()} cannot be used until `), only.pick.lines[0]);
  saved('__default__', T0 - 5 * MIN, 40, 69, { fiveResets: T0 + 2 * HOUR, sevenResets: T0 + 96 * HOUR });
  await quota.refreshAllQuota();
});

test('Spend tab: today, 7 or 30 days, in words, by model and by account, with a small chart of each day', async () => {
  const m = env.load('ui/cost').viewModel(T0);
  const week = m.periods.week;
  assert.match(week.sentence, /^In 7 days you used [\d.]+ million tokens: /);
  assert.ok(week.sentence.includes('in Opus 5.5 ($'), week.sentence);
  assert.ok(week.sentence.includes('in Zeta 9.1 (no price)'), week.sentence);
  assert.match(week.sentence, /\. Total: \$1\.28\.$/);
  assert.deepStrictEqual(
    week.models.map((r) => r.name),
    ['Opus 5.5', 'Haiku 5.5', 'Zeta 9.1']
  );
  assert.deepStrictEqual(
    week.accounts.map((r) => [r.name, r.usd]),
    [
      ['B', '$1.06'],
      [dn(), '$0.22'],
      ['no known account', '$0.00'],
    ]
  );
  assert.match(week.unknown, /^10 tokens \(\$0\.00\) are from before the extension noted/);
  assert.match(m.prices, /^Claude API list prices of Dec 1, 2026\. It is not what you pay/);
  assert.deepStrictEqual([m.strings.today, m.strings.week, m.strings.month], ['Today', '7 days', '30 days']);

  const month = m.periods.month;
  assert.match(month.sentence, /^In 30 days you used [\d.]+ million tokens: .+\. Total: \$1\.28\.$/);
  assert.deepStrictEqual(
    month.models.map((r) => r.name),
    ['Opus 5.5', 'Haiku 5.5', 'Zeta 9.1']
  );

  // The chart follows the period: up to 7 days, or 30; for today, the days before it are faded.
  assert.strictEqual(week.chart.small, true);
  assert.ok(week.chart.days.length >= 1 && week.chart.days.length <= 7);
  assert.ok(month.chart.days.length >= week.chart.days.length && month.chart.days.length <= 30);
  assert.deepStrictEqual(week.chart.legend.map((l) => l.name).sort(), ['B', dn(), 'no known account'].sort());
  const drawn = month.chart.days.reduce((s, d) => s + d.segs.reduce((x, g) => x + g.usd, 0), 0);
  near(drawn, env.load('usage').spendOf().month.usd, 'the chart adds up to the 30 days');
  if (m.periods.today) {
    const days = m.periods.today.chart.days;
    assert.deepStrictEqual(
      days.map((d) => d.dim),
      days.map((_, i) => i < days.length - 1)
    );
  }
  assert.strictEqual(
    week.chart.markLabel !== '',
    week.chart.days.some((d) => d.mark),
    'the key names the mark only when one is drawn'
  );

  // A response from 12 days ago counts in the 30 days, not in the 7, and its day is in the long chart only.
  write(file('p-gamma', 's7.jsonl'), response('s7', T0 - 12 * DAY, { out: 500 }));
  await env.load('usage').refreshCurrentUsage();
  const spend = env.load('usage').spendOf();
  near(spend.month.usd - spend.week.usd, 0.01, '500 Opus 5.5 tokens written 12 days ago');
  assert.strictEqual(spend.month.out - spend.week.out, 500);
  const later = env.load('ui/cost').viewModel(T0).periods;
  assert.strictEqual(later.month.chart.days.length, 13, 'from 12 days ago to today');
  assert.ok(later.week.chart.days.length <= 7);
});

test('History tab: cost per day of 30 days, week by week, whether the plan fits, and how the weeks ended', async () => {
  const m = env.load('ui/history').viewModel(T0);
  assert.ok(m.chart.days.length >= 1 && m.chart.days.length <= 30);
  assert.strictEqual(m.chart.small, false);
  assert.deepStrictEqual(m.chart.legend.map((l) => l.name).sort(), ['B', dn(), 'no known account'].sort());
  assert.ok(m.blocks.length >= 1 && m.blocks.length <= 4);
  assert.strictEqual(m.blocksTitle, 'Pro accounts a week');
  assert.strictEqual(m.planTitle, 'Are 2 accounts enough?');
  assert.ok(m.plan && m.plan.length >= 2, 'a plan recommendation from the weeks so far');
  assert.strictEqual(m.weeks.length, 0);
  assert.match(m.gaps, /: 0\.0$/);

  // A day on which an account used up its week is marked, whether the week ended or is still going on.
  const h = env.load('history').read();
  const last = m.chart.days.length - 1;
  const markedWith = async (weeks, open) => {
    await env.load('state').update('usageHistory', { ...h, weeks, open });
    return env.load('ui/history').viewModel(T0).chart;
  };
  const none = await markedWith({}, {});
  assert.ok(
    none.days.every((d) => !d.mark),
    'nothing used up'
  );
  assert.strictEqual(none.markLabel, '');
  for (const marked of [
    await markedWith({ b: [{ end: T0, peak: 100, hitAt: T0 }] }, {}),
    await markedWith({}, { b: { resetsAt: T0 + DAY, peak: 100, hitAt: T0 } }),
  ]) {
    assert.deepStrictEqual(
      marked.days.map((d) => d.mark),
      marked.days.map((_, i) => i === last)
    );
    assert.strictEqual(marked.markLabel, 'an account used up its week');
  }
  await env.load('state').update('usageHistory', h);
});

test('"Show usage" opens the Spend tab once the page can take it, then the tab is the user\'s again', async () => {
  const panel = env.webviews.get('claudeAccounts.panel');
  const view = fakeView();
  panel.resolveWebviewView(view);
  const sent = () => view.posted.filter((p) => p.type === 'state').map((p) => p.model.openTab);
  panel.showTab('cost');
  panel.showTab('nowhere');
  assert.deepStrictEqual(sent().filter(Boolean), [], 'not before the page is ready');
  await panel.onMessage({ type: 'ready' });
  panel.post();
  assert.deepStrictEqual(sent().filter(Boolean), ['cost'], 'sent once');
  const before = env.calls.executed.length;
  await env.load('commands').cmdShowUsage();
  assert.ok(env.calls.executed.slice(before).includes('claudeAccounts.panel.focus'));
  assert.deepStrictEqual(sent().filter(Boolean), ['cost', 'cost']);
});

test('Accounts tab: compact cards; the rest of each account behind More', () => {
  const card = (id) =>
    env
      .load('ui/panel')
      .viewModel()
      .cards.find((c) => c.id === id);
  const d = card('__default__');
  assert.deepStrictEqual(
    d.windows.map((w) => [w.label, w.pct]),
    [
      ['5 h', 40],
      ['wk', 69],
    ]
  );
  assert.strictEqual(d.age, 'Updated 5 min ago');
  assert.ok(
    d.details.some((x) => /^This week: .+ tokens · ≈ \$0\.22$/.test(x)),
    d.details.join(' | ')
  );
  assert.strictEqual(d.accent, 'var(--vscode-charts-blue)', 'the colour of its swatch, the week bar and the charts');
});

test('status bar: one window, both, or every account; a click on another account never switches', () => {
  const sb = env.load('ui/statusBar');
  const items = [];
  const orig = vscode.window.createStatusBarItem;
  vscode.window.createStatusBarItem = (id) => {
    const it = { id, show() {}, dispose: () => (it.disposed = true) };
    items.push(it);
    return it;
  };
  try {
    sb.create();
    const show = (mode) => {
      env.settings.claudeAccounts.statusBarUsage = mode;
      sb.update();
      return items.filter((i) => !i.disposed);
    };
    assert.match(show('window')[0].text, / · 98%/);
    assert.match(show('both')[0].text, / · 5h 98% · 7d 38%/);
    assert.strictEqual(show('both').length, 1);
    const [main, other] = show('all');
    assert.match(main.text, /5h 98% · 7d 38%/);
    assert.match(other.text, / 5h 40% · 7d 69%$/);
    assert.strictEqual(other.command, 'claudeAccounts.panel.focus');
    assert.match(other.tooltip.value, /weekly: 69%/);
    assert.match(other.tooltip.value, /At this pace/);
    if (env.load('usage').usageOf('b').today.tokens) assert.match(main.tooltip.value, /Today: .+ tokens · ≈ \\\$/);
    assert.strictEqual(show('all').length, 2, 'updated, not added again');
    assert.strictEqual(show('both').length, 1, 'and removed');
    show('all');
    sb.dispose();
    assert.strictEqual(items.filter((i) => !i.disposed).length, 1);
  } finally {
    vscode.window.createStatusBarItem = orig;
    env.settings.claudeAccounts.statusBarUsage = 'window';
  }
});

test('live sessions: only running ones', () => {
  assert.deepStrictEqual(
    liveSessions(dir('b'), () => false),
    []
  );
  assert.deepStrictEqual(liveSessions(path.join(home, 'nowhere')), []);
  write(path.join(dir('b'), 'sessions', '1.json'), '{');
  assert.strictEqual(liveSessions(dir('b')).length, 1);
});

// ───────── options ─────────

test('forecast: for both windows, only the weekly one, or none (then not in the Summary either)', () => {
  const quota = env.load('quota');
  saved('b', T0, 70, 90);
  const known = () => {
    const p = quota.paceOf('b', T0);
    return [!!p.fiveHour, !!p.sevenDay];
  };
  return quota.refreshQuota(env.load('accounts').findAccount('b')).then(() => {
    assert.deepStrictEqual(known(), [true, true]);
    env.settings.claudeAccounts.forecast = 'weekly';
    assert.deepStrictEqual(known(), [false, true]);
    env.settings.claudeAccounts.forecast = 'off';
    assert.deepStrictEqual(known(), [false, false]);
    assert.strictEqual(env.load('ui/summary').viewModel(T0).forecast, null);
    const { configuration } = context.extension.packageJSON.contributes;
    assert.strictEqual(configuration.properties['claudeAccounts.forecast'].default, 'weekly');
    env.settings.claudeAccounts.forecast = 'both';
  });
});

test('forecast: earlier readings are kept only when they are used', async () => {
  const quota = env.load('quota');
  const b = env.load('accounts').findAccount('b');
  const count = () => env.stored('usageSamples').b.length;
  const before = count();
  env.settings.claudeAccounts.forecast = 'weekly';
  saved('b', T0 + 1, 71, 90);
  await quota.refreshQuota(b);
  assert.strictEqual(count(), before);
  env.settings.claudeAccounts.forecast = 'both';
  await quota.refreshQuota(b);
  assert.strictEqual(count(), before + 1);
});

test('own prices: a setting corrects a model and the figures follow', async () => {
  env.settings.claudeAccounts.modelPrices = { 'zeta-9-1': [0, 0, 0, 0, 1e6] };
  await env.load('usage').refreshCurrentUsage();
  const week = env.load('usage').spendOf().week;
  assert.strictEqual(week.models['claude-zeta-9-1'].priced, true);
  near(week.models['claude-zeta-9-1'].usd, 10, '10 tokens at $1M per million');
  env.settings.claudeAccounts.modelPrices = {};
  await env.load('usage').refreshCurrentUsage();
});

test('the organization can be hidden', async () => {
  const identity = env.load('identity');
  const b = env.load('accounts').findAccount('b');
  await env.load('accounts').setIdentity('b', { email: 'x@x.com', organization: 'x@x.com Organization', plan: 'Pro', loggedIn: true });
  assert.match(identity.identityLine(b), /Organization$/);
  env.settings.claudeAccounts.showOrganization = false;
  assert.strictEqual(identity.identityLine(b), 'x@x.com · Pro');
  env.settings.claudeAccounts.showOrganization = true;
});
