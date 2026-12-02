'use strict';
// The Spend tab: today, the last 7 days or the last 30, said in words and by model and account, with what it
// would cost at the Claude API's list prices and a small chart of each day.
const { t } = require('../runtime');
const accounts = require('../accounts');
const usage = require('../usage');
const { modelName, PRICES_DATE } = require('../../lib/prices');
const f = require('./format');
const { colorOf } = require('./view');
const { chartModel } = require('./history');

/** @param {string} id */
function accountName(id) {
  if (id === usage.UNKNOWN) return t('no known account');
  return accounts.findAccount(id)?.name || id;
}

/**
 * @param {import('../usage').Totals | undefined} tot @param {'today' | 'week' | 'month'} period
 * @param {ReturnType<typeof chartModel>} chart
 */
function periodModel(tot, period, chart) {
  if (!tot || !tot.tokens) return null;
  const models = Object.entries(tot.models).sort(([, x], [, y]) => y.usd - x.usd || y.tokens - x.tokens);
  const cost = (/** @type {{ usd: number, priced: boolean }} */ a) => (a.priced ? f.usd(a.usd) : t('no price'));
  const items = models.map(([m, a]) => t('{0} in {1} ({2})', f.tokenWords(a.tokens), modelName(m), cost(a)));
  const list = f.list(items);
  const words = f.tokenWords(tot.tokens, true);
  const sentence =
    period === 'today'
      ? t('Today you used {0}: {1}. Total: {2}.', words, list, f.usd(tot.usd))
      : period === 'week'
        ? t('In 7 days you used {0}: {1}. Total: {2}.', words, list, f.usd(tot.usd))
        : t('In 30 days you used {0}: {1}. Total: {2}.', words, list, f.usd(tot.usd));
  const unknown = tot.accounts[usage.UNKNOWN];
  return {
    tokens: t('{0} tokens', f.tokens(tot.tokens)),
    usd: `≈ ${f.usd(tot.usd)}`,
    sentence,
    chart,
    models: models.map(([m, a]) => ({ name: modelName(m), tokens: f.tokens(a.tokens), usd: cost(a) })),
    accounts: Object.entries(tot.accounts)
      .sort(([, x], [, y]) => y.usd - x.usd)
      .map(([id, a]) => {
        const acc = accounts.findAccount(id);
        return {
          name: accountName(id),
          color: acc ? colorOf(acc) : 'var(--vscode-disabledForeground)',
          tokens: f.tokens(a.tokens),
          usd: f.usd(a.usd),
        };
      }),
    written: t('Written by Claude: {0} tokens. The rest is the conversation, read again and saved for each response.', f.tokens(tot.out)),
    unknown:
      unknown && unknown.tokens
        ? t(
            '{0} tokens ({1}) are from before the extension noted which account ran each conversation: their model is known, their account is not.',
            f.tokens(unknown.tokens),
            f.usd(unknown.usd)
          )
        : '',
  };
}

function viewModel(now = Date.now()) {
  const spend = usage.spendOf();
  const daily = spend?.daily || {};
  return {
    periods: {
      today: periodModel(spend?.today, 'today', chartModel(daily, now, 7, { small: true, onlyToday: true })),
      week: periodModel(spend?.week, 'week', chartModel(daily, now, 7, { small: true })),
      month: periodModel(spend?.month, 'month', chartModel(daily, now, usage.DAYS, { small: true })),
    },
    prices: t(
      'Claude API list prices of {0}. It is not what you pay: your plan covers it.',
      f.formatDate(Date.parse(`${PRICES_DATE}T12:00:00`), { day: 'numeric', month: 'short', year: 'numeric' })
    ),
    strings: {
      period: t('Period'),
      today: t('Today'),
      week: t('7 days'),
      month: t('30 days'),
      nothing: t('Nothing recorded yet in the session logs of this computer.'),
      model: t('Model'),
      account: t('Account'),
      tokens: t('Tokens'),
      cost: t('Cost'),
    },
  };
}

module.exports = { viewModel };
