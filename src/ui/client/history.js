// @ts-nocheck
'use strict';
// Draws the History tab in the webview (see ../history.js for its model): cost per day, week by week, the plan,
// and how each week ended. Self-contained: its source is put in the page, so it may only use its arguments and
// the page's globals.

function renderHistory(m, ui) {
  const { el, parts } = ui;
  const h = m.history;
  const s = h.strings;
  const wrap = el('div', 'stack');
  wrap.style.gap = '12px';
  if (!h.chart) {
    wrap.append(el('p', 'empty', s.nothing));
    return wrap;
  }
  wrap.append(parts.chart(h.chart, ui));

  if (h.blocks.length) {
    const sec = el('div', 'stack');
    sec.style.gap = '3px';
    sec.append(el('h3', '', h.blocksTitle));
    const blocks = el('div', 'blocks small');
    for (const b of h.blocks)
      blocks.append(el('span', '', b.label), el('span', 'num strong', b.accounts), el('span', 'muted', b.text), el('span', ''));
    sec.append(blocks);
    wrap.append(sec);
  }

  if (h.plan) {
    const box = el('div', 'box stack');
    box.append(el('div', 'strong', h.planTitle));
    for (const line of h.plan) box.append(el('div', 'small', line));
    wrap.append(box);
  }

  const weeks = el('div', 'stack sep');
  weeks.style.gap = '3px';
  weeks.append(el('h3', '', s.weeks));
  for (const w of h.weeks) weeks.append(el('div', 'small', w));
  if (!h.weeks.length) weeks.append(el('div', 'small muted', s.weeksSoon));
  weeks.append(el('div', 'small muted', h.gaps));
  wrap.append(weeks);
  return wrap;
}

module.exports = { render: renderHistory };
