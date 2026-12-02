// @ts-nocheck
'use strict';
// Draws the Tokens and cost view in the webview (see ../cost.js for its model). Self-contained: its source is
// put in the page, so it may only use its arguments and the page's globals.

function renderCost(m, ui) {
  const { el, swatch, saved, remember } = ui;
  const s = m.strings;
  const wrap = el('div', 'stack');
  const period = saved.period === 'today' ? 'today' : 'week';
  const toggle = el('div', 'toggle');
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', s.period);
  for (const [key, label] of [
    ['today', s.today],
    ['week', s.week],
  ]) {
    const b = el('button', '', label);
    b.type = 'button';
    b.dataset.key = 'period:' + key;
    b.setAttribute('aria-pressed', String(key === period));
    b.addEventListener('click', () => remember('period', key));
    toggle.append(b);
  }
  const bar = el('div', 'row');
  bar.append(toggle);
  wrap.append(bar);

  const p = m.periods[period];
  if (!p) {
    wrap.append(el('p', 'empty', s.nothing));
    return wrap;
  }
  const head = el('div', 'spread');
  head.append(el('span', 'big', p.tokens), el('span', 'big', p.usd));
  wrap.append(head, el('div', 'small', p.sentence));

  const table = el('table');
  const thead = el('thead');
  const hr = el('tr');
  hr.append(el('th', '', s.model), el('th', 'num', s.tokens), el('th', 'num', s.cost));
  thead.append(hr);
  const tbody = el('tbody');
  for (const r of p.models) {
    const tr = el('tr');
    tr.append(el('td', '', r.name), el('td', 'num', r.tokens), el('td', 'num', r.usd));
    tbody.append(tr);
  }
  if (p.accounts.length) {
    const sub = el('tr');
    sub.append(el('th', '', s.account), el('th', ''), el('th', ''));
    tbody.append(sub);
  }
  for (const r of p.accounts) {
    const tr = el('tr', 'muted');
    const name = el('td', '');
    const inner = el('span', 'row');
    inner.append(swatch(r.color), el('span', '', r.name));
    name.append(inner);
    tr.append(name, el('td', 'num', r.tokens), el('td', 'num', r.usd));
    tbody.append(tr);
  }
  table.append(thead, tbody);
  wrap.append(table);
  if (p.written) wrap.append(el('div', 'small muted', p.written));
  wrap.append(el('div', 'small muted', m.prices));
  return wrap;
}

module.exports = { render: renderCost };
