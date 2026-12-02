// @ts-nocheck
'use strict';
// Draws the Spend tab in the webview (see ../cost.js for its model): today, 7 days or 30 days, in words, a small
// chart of each day, and by model and account. Self-contained: its source is put in the page, so it may only use
// its arguments and the page's globals.

function renderCost(m, ui) {
  const { el, swatch, saved, remember, parts } = ui;
  const c = m.cost;
  const s = c.strings;
  const wrap = el('div', 'stack');
  wrap.style.gap = '10px';
  const keys = ['today', 'week', 'month'];
  const period = keys.includes(saved.period) ? saved.period : 'week';
  const toggle = el('div', 'toggle');
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', s.period);
  for (const key of keys) {
    const b = el('button', '', s[key]);
    b.type = 'button';
    b.dataset.key = 'period:' + key;
    b.setAttribute('aria-pressed', String(key === period));
    b.addEventListener('click', () => remember('period', key));
    toggle.append(b);
  }
  const top = el('div', 'row');
  top.append(toggle);
  wrap.append(top);

  const p = c.periods[period];
  if (!p) {
    wrap.append(el('p', 'empty', s.nothing));
    return wrap;
  }
  const head = el('div', 'stack');
  head.style.gap = '2px';
  const figures = el('div', 'row');
  figures.style.alignItems = 'baseline';
  figures.style.flexWrap = 'wrap';
  figures.style.gap = '4px 8px';
  figures.append(el('span', 'big', p.usd), el('span', 'small muted', p.tokens));
  head.append(figures, el('div', 'small', p.sentence));
  wrap.append(head);
  if (p.chart) wrap.append(parts.chart(p.chart, ui));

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
  const notes = el('div', 'stack small muted');
  notes.style.gap = '3px';
  if (p.written) notes.append(el('div', '', p.written));
  if (p.unknown) notes.append(el('div', '', p.unknown));
  notes.append(el('div', '', c.prices));
  wrap.append(notes);
  return wrap;
}

module.exports = { render: renderCost };
