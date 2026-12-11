// @ts-nocheck
'use strict';
// Draws the Accounts tab in the webview (see ../panel.js and ../summary.js for its model): which account to use
// and why, the week of all the accounts, one compact card per account and when they run out. Self-contained:
// its source is put in the page, so it may only use its arguments and the page's globals.

function renderAccounts(m, ui) {
  const { el, button, iconButton, bar, icon, swatch, saved, remember, ICONS } = ui;
  const s = m.strings;
  const sm = m.summary && m.summary.ready ? m.summary : null;
  const open = saved.more || {};
  const out = el('div', 'stack');
  out.style.gap = '10px';

  if (sm && sm.pick) {
    const box = el('div', 'stack');
    box.style.gap = '4px';
    const title = el('div', 'row headline');
    title.append(icon(ICONS.arrow), el('span', '', sm.pick.title));
    box.append(title);
    for (const line of sm.pick.lines) box.append(el('div', 'small', line));
    const actions = el('div', 'actions');
    if (sm.pick.switchId) actions.append(button(sm.pick.switchLabel, 'switch', sm.pick.switchId, { primary: true }));
    if (sm.pick.newChatId) actions.append(button(sm.pick.newChatLabel, 'newChat', sm.pick.newChatId));
    if (actions.childNodes.length) box.append(actions);
    out.append(box);
  } else if (!sm && m.cards.length > 1 && m.summary) out.append(el('div', 'note', m.summary.empty));

  if (sm) {
    const week = el('div', 'stack');
    week.style.gap = '4px';
    const top = el('div', 'spread small');
    top.append(el('span', 'muted', sm.week.used), el('span', 'strong', sm.week.left));
    const segs = el('div', 'segs');
    segs.setAttribute('role', 'img');
    segs.setAttribute('aria-label', sm.week.aria);
    for (const g of sm.week.segments) {
      const box = el('div', 'seg');
      const fill = el('div', 'fill');
      fill.style.width = Math.max(0, Math.min(100, g.pct)) + '%';
      fill.style.background = g.color;
      box.append(fill);
      segs.append(box);
    }
    week.append(top, segs);
    out.append(week);
  }

  function card(c) {
    const li = el('li', 'card' + (c.current ? ' current' : '') + (c.disabled ? ' off' : ''));
    li.setAttribute('aria-label', c.name + (c.current ? ' (' + s.current + ')' : c.disabled ? ' (' + s.disabled + ')' : ''));
    const head = el('div', 'row');
    // The same colour as in the week bar and the charts.
    head.append(swatch(c.accent));
    if (c.emoji) head.append(el('span', '', c.emoji));
    head.append(el('span', 'name strong', c.name));
    if (c.current) head.append(el('span', 'badge', s.current));
    if (c.disabled) head.append(el('span', 'badge', s.disabled));
    head.append(el('span', 'age grow small muted', c.age || ''));
    // A disabled account offers only to be enabled: switching to it is what it is kept from.
    if (c.disabled) head.append(button(s.enable, 'enable', c.id));
    else if (c.loggedOut) head.append(button(s.login, 'login', c.id, { primary: true }));
    else if (!c.current) head.append(button(s.switch, 'switch', c.id, { primary: true }));
    if (c.canRefresh) {
      const label = (c.checking ? s.refreshing : s.refresh) + ' (' + c.name + ')';
      head.append(iconButton('refresh', label, 'refreshAccount', c.id, { busy: c.checking }));
    }
    const isOpen = !!open[c.id];
    head.append(
      iconButton('more', s.more + ' (' + c.name + ')', 'more', c.id, {
        expanded: isOpen,
        onClick: () => {
          const next = Object.assign({}, saved.more || {});
          if (next[c.id]) delete next[c.id];
          else next[c.id] = true;
          remember('more', next);
        },
      })
    );
    li.append(head);
    if (c.windows.length) {
      const rows = el('div', 'rows');
      for (const w of c.windows)
        rows.append(el('span', '', w.label), bar(w.pct, w.aria), el('span', 'pct', w.text), el('span', 'when', w.when));
      li.append(rows);
    }
    if (c.limit) li.append(el('div', 'limit', c.limit));
    if (c.empty) li.append(el('div', 'note', c.empty));
    if (isOpen) {
      const more = el('div', 'sep stack');
      more.style.marginTop = '6px';
      for (const line of c.details) more.append(el('div', 'note', line));
      const actions = el('div', 'actions');
      if (!c.current && !c.disabled) actions.append(button(s.continue, 'continue', c.id, { title: s.continueTitle }));
      if (c.newChat) actions.append(button(s.newChat, 'newChat', c.id, { title: s.newChatTitle }));
      if (!c.disabled) actions.append(button(s.terminal, 'terminal', c.id, { title: s.terminalTitle }));
      actions.append(button(s.manage, 'manage', c.id));
      if (c.canDisable) actions.append(button(s.disable, 'disable', c.id, { title: s.disableTitle }));
      more.append(actions);
      li.append(more);
    }
    return li;
  }

  const list = el('ul');
  for (const c of m.cards) list.append(card(c));
  out.append(list);
  if (m.cards.length < 2) out.append(el('p', 'empty', s.empty));

  if (sm && sm.forecast) {
    const f = el('div', 'stack sep small');
    f.style.gap = '3px';
    if (sm.forecast.gap) {
      const g = el('div', 'row top warn-text strong');
      g.append(icon(ICONS.warning), el('span', '', sm.forecast.gap));
      f.append(g);
    }
    f.append(el('div', 'muted', sm.forecast.line));
    out.append(f);
  }

  const footer = el('div', 'actions');
  footer.append(button(s.add, 'add', undefined, { primary: m.cards.length < 2 }));
  out.append(footer);
  return out;
}

module.exports = { render: renderAccounts };
