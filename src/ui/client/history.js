// @ts-nocheck
'use strict';
// Draws the History view in the webview (see ../history.js for its model). Self-contained: its source is put in
// the page, so it may only use its arguments and the page's globals.

function renderHistory(m, ui) {
  const { el, swatch } = ui;
  const s = m.strings;
  const wrap = el('div', 'stack');
  if (!m.days.length) {
    wrap.append(el('p', 'empty', s.nothing));
    return wrap;
  }

  const chart = el('div', 'chart');
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', m.chartLabel);
  const caption = el('div', 'spread small muted');
  caption.append(el('span', '', s.chart), el('span', '', m.maxLabel));
  const cols = el('div', 'cols');
  cols.style.gridTemplateColumns = 'repeat(' + m.days.length + ', minmax(0, 1fr))';
  const labels = el('div', 'labels');
  labels.style.gridTemplateColumns = cols.style.gridTemplateColumns;
  const HEIGHT = 90;
  for (const d of m.days) {
    const col = el('div', 'col');
    col.title = d.title;
    for (const g of d.segs) {
      const seg = el('div', 'seg');
      seg.style.height = (g.usd > 0 ? Math.max(1, Math.round((g.usd / (m.max || 1)) * HEIGHT)) : 0) + 'px';
      seg.style.background = g.color;
      col.append(seg);
    }
    cols.append(col);
    labels.append(el('span', '', d.label));
  }
  chart.append(caption, cols, labels);
  wrap.append(chart);

  const legend = el('div', 'row small');
  legend.style.flexWrap = 'wrap';
  legend.style.gap = '4px 12px';
  for (const l of m.legend) {
    const item = el('span', 'row');
    item.append(swatch(l.color), el('span', '', l.name));
    legend.append(item);
  }
  wrap.append(legend);

  if (m.blocks.length) {
    const blocks = el('div', 'blocks sep small');
    for (const b of m.blocks)
      blocks.append(el('span', 'strong', b.label), el('span', 'num', b.text), el('span', 'muted', b.accounts), el('span', ''));
    wrap.append(blocks);
  }

  if (m.plan) {
    const box = el('div', 'pick stack');
    box.append(el('div', 'strong', s.plan));
    for (const line of m.plan) box.append(el('div', 'small', line));
    wrap.append(box);
  }

  const weeks = el('div', 'stack sep');
  weeks.style.gap = '3px';
  weeks.append(el('h3', '', s.weeks));
  for (const w of m.weeks) weeks.append(el('div', 'small', w));
  if (!m.weeks.length) weeks.append(el('div', 'small muted', s.weeksSoon));
  weeks.append(el('div', 'small muted', m.gaps));
  wrap.append(weeks);

  if (m.models.length) {
    const sec = el('div', 'stack sep');
    const head = el('div', 'spread');
    head.append(el('h3', '', s.models), el('span', 'small muted', s.models30));
    sec.append(head);
    const table = el('table');
    const thead = el('thead');
    const hr = el('tr');
    hr.append(el('th', '', s.model), el('th', 'num', s.tokens), el('th', 'num', s.cost));
    thead.append(hr);
    const tbody = el('tbody');
    for (const r of m.models) {
      const tr = el('tr');
      tr.append(el('td', '', r.name), el('td', 'num', r.tokens), el('td', 'num', r.usd));
      tbody.append(tr);
    }
    const tr = el('tr', 'total');
    tr.append(el('td', '', s.total), el('td', 'num', m.total.tokens), el('td', 'num', m.total.usd));
    tbody.append(tr);
    table.append(thead, tbody);
    sec.append(table);
    if (m.unknown) sec.append(el('div', 'small muted', m.unknown));
    wrap.append(sec);
  }
  return wrap;
}

module.exports = { render: renderHistory };
