'use strict';
// "Tokens and cost" view of the Claude Accounts sidebar: today or the last 7 days, said in words and by model
// and account, with what it would cost at the Claude API's list prices.
const { t } = require('../runtime');
const accounts = require('../accounts');
const usage = require('../usage');
const { modelName, PRICES_DATE } = require('../../lib/prices');
const f = require('./format');
const { Section, colorOf } = require('./view');
const { render } = require('./client/cost');

const VIEW_ID = 'claudeAccounts.cost';

/** @param {string} id */
function accountName(id) {
  if (id === usage.UNKNOWN) return t('no known account');
  return accounts.findAccount(id)?.name || id;
}

/**
 * @param {import('../usage').Totals | undefined} tot @param {'today' | 'week'} period
 */
function periodModel(tot, period) {
  if (!tot || !tot.tokens) return null;
  const models = Object.entries(tot.models).sort(([, x], [, y]) => y.usd - x.usd || y.tokens - x.tokens);
  const cost = (/** @type {{ usd: number, priced: boolean }} */ a) => (a.priced ? f.usd(a.usd) : t('no price'));
  const items = models.map(([m, a]) => t('{0} in {1} ({2})', f.tokenWords(a.tokens), modelName(m), cost(a)));
  const list = f.list(items);
  const sentence =
    period === 'today'
      ? t('Today you used {0}: {1}. Total: {2}.', f.tokenWords(tot.tokens, true), list, f.usd(tot.usd))
      : t('In 7 days you used {0}: {1}. Total: {2}.', f.tokenWords(tot.tokens, true), list, f.usd(tot.usd));
  return {
    tokens: t('{0} tokens', f.tokens(tot.tokens)),
    usd: `≈ ${f.usd(tot.usd)}`,
    sentence,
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
  };
}

function viewModel() {
  const spend = usage.spendOf();
  return {
    periods: { today: periodModel(spend?.today, 'today'), week: periodModel(spend?.week, 'week') },
    prices: t(
      'Claude API list prices of {0}. It is not what you pay: your plan covers it.',
      f.formatDate(Date.parse(`${PRICES_DATE}T12:00:00`), { day: 'numeric', month: 'short', year: 'numeric' })
    ),
    strings: {
      period: t('Period'),
      today: t('Today'),
      week: t('7 days'),
      nothing: t('Nothing recorded yet in the session logs of this computer.'),
      model: t('Model'),
      account: t('Account'),
      tokens: t('Tokens'),
      cost: t('Cost'),
    },
  };
}

function description() {
  const spend = usage.spendOf();
  return spend && spend.week.tokens ? t('7 days · ≈ {0}', f.usd(spend.week.usd)) : undefined;
}

class CostView extends Section {
  constructor() {
    super({ id: VIEW_ID, render, model: viewModel, description });
  }
}

module.exports = { VIEW_ID, CostView, viewModel };
