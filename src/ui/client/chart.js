// @ts-nocheck
'use strict';
// Draws a chart of cost per day by account in the webview (see chartModel in ../history.js): a column per day,
// a segment per account, a mark on the days an account used up its week. Used by the Spend and History tabs.
// Self-contained: its source is put in the page, so it may only use its arguments and the page's globals.

function renderChart(c, ui) {
  const { el, swatch } = ui;
  const chart = el('div', 'chart');
  const caption = el('div', 'spread small muted');
  caption.append(el('span', '', c.title), el('span', '', c.maxLabel));
  const cols = el('div', 'cols' + (c.small ? ' small' : ''));
  cols.setAttribute('role', 'img');
  cols.setAttribute('aria-label', c.label);
  const labels = el('div', 'labels');
  labels.setAttribute('aria-hidden', 'true');
  for (const g of [cols, labels]) {
    g.style.gridTemplateColumns = 'repeat(' + c.days.length + ', minmax(0, 1fr))';
    g.style.columnGap = c.days.length > 14 ? '1px' : '3px';
  }
  // Room left at the top for the mark.
  const HEIGHT = c.small ? 48 : 82;
  for (const d of c.days) {
    const col = el('div', 'col' + (d.dim ? ' dim' : ''));
    col.title = d.title;
    const heights = d.segs.map((g) => Math.round((g.usd / (c.max || 1)) * HEIGHT));
    // A day that cost something shows at least a line, in the colour of whoever spent most.
    if (!heights.some((h) => h > 0) && d.segs.some((g) => g.usd > 0)) {
      let top = 0;
      d.segs.forEach((g, i) => {
        if (g.usd > d.segs[top].usd) top = i;
      });
      heights[top] = 1;
    }
    d.segs.forEach((g, i) => {
      if (!heights[i]) return;
      const seg = el('div', 'seg');
      seg.style.height = heights[i] + 'px';
      seg.style.background = g.color;
      col.append(seg);
    });
    if (d.mark) col.append(el('span', 'mark'));
    cols.append(col);
    labels.append(el('span', '', d.label));
  }
  chart.append(caption, cols, labels);
  const key = el('div', 'key small muted');
  for (const l of c.legend) {
    const item = el('span', 'row');
    item.append(swatch(l.color), el('span', '', l.name));
    key.append(item);
  }
  if (c.markLabel) {
    const item = el('span', 'row');
    item.append(el('span', 'mark'), el('span', '', c.markLabel));
    key.append(item);
  }
  chart.append(key);
  return chart;
}

module.exports = { render: renderChart };
