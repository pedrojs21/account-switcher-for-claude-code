// @ts-nocheck
/* global document */
'use strict';
// Draws the Claude Accounts view in the webview (see ../panel.js for its model): the tabs, and the chosen one
// drawn by its part (ui.parts). Self-contained: its source is put in the page, so it may only use its arguments
// and the page's globals.

function renderPanel(m, ui) {
  const { el, saved, remember, parts } = ui;
  const keys = ['accounts', 'cost', 'history'];
  const tab = keys.includes(saved.tab) ? saved.tab : 'accounts';
  const out = document.createDocumentFragment();

  const bar = el('div', 'tabs');
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', m.tabs.label);
  for (const key of keys) {
    const b = el('button', '', m.tabs[key]);
    b.type = 'button';
    b.id = 'tab-' + key;
    b.dataset.key = 'tab:' + key;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(key === tab));
    b.setAttribute('aria-controls', 'tabpanel');
    b.tabIndex = key === tab ? 0 : -1;
    b.addEventListener('click', () => remember('tab', key));
    bar.append(b);
  }
  // Arrow keys move between the tabs, as in any tab list.
  bar.addEventListener('keydown', (e) => {
    const i = keys.indexOf(tab);
    const next =
      e.key === 'ArrowRight'
        ? keys[(i + 1) % keys.length]
        : e.key === 'ArrowLeft'
          ? keys[(i + keys.length - 1) % keys.length]
          : e.key === 'Home'
            ? keys[0]
            : e.key === 'End'
              ? keys[keys.length - 1]
              : null;
    if (!next) return;
    e.preventDefault();
    remember('tab', next);
    const b = document.getElementById('tab-' + next);
    if (b) b.focus();
  });

  const panel = el('div');
  panel.id = 'tabpanel';
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', 'tab-' + tab);
  panel.append(parts[tab](m, ui));
  out.append(bar, panel);
  return out;
}

module.exports = { render: renderPanel };
