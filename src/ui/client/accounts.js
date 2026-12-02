// @ts-nocheck
/* global document */
'use strict';
// Draws the Accounts view in the webview (see ../panel.js for its model). Self-contained: its source is put in
// the page, so it may only use its arguments and the page's globals.

function renderAccounts(m, ui) {
  const { el, button, iconButton, bar, saved, remember } = ui;
  const s = m.strings;
  const open = saved.more || {};
  const out = document.createDocumentFragment();

  function card(c) {
    const li = el('li', 'card' + (c.current ? ' current' : '') + (c.color ? ' c-' + c.color : ''));
    li.setAttribute('aria-label', c.name + (c.current ? ' (' + s.current + ')' : ''));
    // The same colour as in the Summary and the other views.
    if (!c.color && c.accent) li.style.borderLeftColor = c.accent;
    const head = el('div', 'row');
    if (c.emoji) head.append(el('span', '', c.emoji));
    head.append(el('span', 'name strong', c.name));
    if (c.current) head.append(el('span', 'badge', s.current));
    head.append(el('span', 'age grow small muted', c.age || ''));
    if (c.loggedOut) head.append(button(s.login, 'login', c.id, { primary: true }));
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
      if (!c.current) actions.append(button(s.continue, 'continue', c.id, { title: s.continueTitle }));
      if (c.newChat) actions.append(button(s.newChat, 'newChat', c.id, { title: s.newChatTitle }));
      actions.append(button(s.terminal, 'terminal', c.id, { title: s.terminalTitle }), button(s.manage, 'manage', c.id));
      more.append(actions);
      li.append(more);
    }
    return li;
  }

  const list = el('ul');
  for (const c of m.cards) list.append(card(c));
  out.append(list);
  if (m.cards.length < 2) out.append(el('p', 'empty', s.empty));
  const footer = el('div', 'actions');
  footer.style.marginTop = '8px';
  footer.append(button(s.add, 'add', undefined, { primary: m.cards.length < 2 }));
  out.append(footer);
  return out;
}

module.exports = { render: renderAccounts };
