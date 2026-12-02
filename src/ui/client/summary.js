// @ts-nocheck
'use strict';
// Draws the Summary view in the webview (see ../summary.js for its model). Self-contained: its source is put in
// the page, so it may only use its arguments and the page's globals.

function renderSummary(m, ui) {
  const { el, button, icon, swatch, ICONS } = ui;
  const wrap = el('div', 'stack');
  if (!m.ready) {
    wrap.append(el('p', 'empty', m.empty));
    return wrap;
  }
  const top = el('div', 'spread small muted');
  top.append(el('span', '', m.week.used), el('span', '', m.week.left));
  wrap.append(top);
  const segs = el('div', 'segs');
  segs.setAttribute('role', 'img');
  segs.setAttribute('aria-label', m.week.aria);
  for (const g of m.week.segments) {
    const box = el('div', 'seg');
    const fill = el('div', 'fill');
    fill.style.width = Math.max(0, Math.min(100, g.pct)) + '%';
    fill.style.background = g.color;
    box.append(fill);
    segs.append(box);
  }
  wrap.append(segs);
  const legend = el('div', 'legend small');
  for (const r of m.rows) legend.append(swatch(r.color), el('span', '', r.label), el('span', 'muted', r.resets));
  wrap.append(legend);
  if (m.fiveHour) wrap.append(el('div', 'small muted', m.fiveHour));

  if (m.pick) {
    const box = el('div', 'pick stack');
    const title = el('div', 'row strong');
    title.append(icon(ICONS.arrow), el('span', '', m.pick.title));
    box.append(title);
    for (const line of m.pick.lines) box.append(el('div', 'small', line));
    const actions = el('div', 'actions');
    if (m.pick.switchId) actions.append(button(m.pick.switchLabel, 'switch', m.pick.switchId, { primary: true }));
    if (m.pick.newChatId) actions.append(button(m.pick.newChatLabel, 'newChat', m.pick.newChatId));
    if (actions.childNodes.length) box.append(actions);
    wrap.append(box);
  }

  if (m.forecast) {
    const f = el('div', 'stack small');
    f.style.gap = '3px';
    f.append(el('div', '', m.forecast.line));
    if (m.forecast.gap) {
      const g = el('div', 'row top warn-text');
      g.append(icon(ICONS.warning), el('span', '', m.forecast.gap));
      f.append(g);
    }
    wrap.append(f);
  }

  if (m.spend) {
    const sp = el('div', 'sep stack');
    sp.style.gap = '3px';
    sp.append(el('div', 'small', m.spend));
    if (m.plan) sp.append(el('div', 'small muted', m.plan));
    const links = el('div', 'row');
    links.style.gap = '12px';
    for (const [label, action] of [
      [m.strings.cost, 'showCost'],
      [m.strings.history, 'showHistory'],
    ]) {
      const b = button(label, action);
      b.className = 'link small';
      b.prepend(icon(ICONS.chevron));
      links.append(b);
    }
    sp.append(links);
    wrap.append(sp);
  }
  return wrap;
}

module.exports = { render: renderSummary };
