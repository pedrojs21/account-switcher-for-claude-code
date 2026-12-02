// @ts-nocheck
/* global document, window, acquireVsCodeApi */
'use strict';
// Runs inside a webview of the Claude Accounts sidebar (its source is put in the page, see ../view.js):
// helpers shared by the views, and the loop that draws a view's model. Everything is built with DOM calls,
// never from HTML strings.

/**
 * @param {(model: any, ui: any) => Node} render
 * @param {Record<string, (model: any, ui: any) => Node>} [parts] what `render` draws with, as `ui.parts`
 */
function boot(render, parts) {
  const vscode = acquireVsCodeApi();
  const root = document.getElementById('root');
  const banner = document.getElementById('banner');
  const saved = vscode.getState() || {};
  let model = null;
  let shownBanner = null;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  };
  const button = (label, action, id, opts) => {
    const b = el('button', opts && opts.primary ? 'primary' : '', label);
    b.type = 'button';
    b.dataset.key = action + ':' + (id || '');
    if (opts && opts.title) b.title = opts.title;
    b.addEventListener('click', () => {
      if (!opts || !opts.busy) vscode.postMessage({ type: 'action', action, id });
    });
    return b;
  };
  const NS = 'http://www.w3.org/2000/svg';
  const icon = (paths, opts) => {
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    if (opts && opts.fill) svg.setAttribute('class', 'filled');
    for (const d of paths) {
      const p = document.createElementNS(NS, d.startsWith('c:') ? 'circle' : 'path');
      if (d.startsWith('c:')) {
        const [cx, cy, r] = d.slice(2).split(',');
        p.setAttribute('cx', cx);
        p.setAttribute('cy', cy);
        p.setAttribute('r', r);
      } else p.setAttribute('d', d);
      svg.append(p);
    }
    return svg;
  };
  const ICONS = {
    refresh: ['M13.5 8a5.5 5.5 0 1 1-1.7-4', 'M13.5 1.5v3h-3'],
    more: ['c:3.5,8,1.1', 'c:8,8,1.1', 'c:12.5,8,1.1'],
    arrow: ['M2 8h10', 'M8.5 4.5 12 8l-3.5 3.5'],
    warning: ['M8 1.8 14.6 13.5H1.4Z', 'M8 6v3.6', 'c:8,11.6,0.5'],
    chevron: ['m6 3.5 4.5 4.5L6 12.5'],
  };
  // A button with only an icon; `toggle` makes it show and remember an open state instead of posting.
  const iconButton = (name, label, action, id, opts) => {
    const b = el('button', 'icon' + (opts && opts.busy ? ' busy' : ''));
    b.type = 'button';
    b.dataset.key = action + ':' + (id || '');
    b.title = label;
    b.setAttribute('aria-label', label);
    if (opts && opts.expanded !== undefined) b.setAttribute('aria-expanded', String(opts.expanded));
    // Not "disabled": that would take the keyboard focus away from it.
    if (opts && opts.busy) b.setAttribute('aria-disabled', 'true');
    b.append(icon(ICONS[name], { fill: name === 'more' }));
    b.addEventListener('click', () => {
      if (opts && opts.onClick) opts.onClick();
      else if (!opts || !opts.busy) vscode.postMessage({ type: 'action', action, id });
    });
    return b;
  };
  // A thin bar filled to `pct`, coloured by how close it is to the limit unless a colour is given.
  const bar = (pct, label, color) => {
    const b = el('div', 'bar');
    b.setAttribute('role', 'progressbar');
    b.setAttribute('aria-valuemin', '0');
    b.setAttribute('aria-valuemax', '100');
    b.setAttribute('aria-valuenow', String(Math.round(pct)));
    b.setAttribute('aria-label', label);
    const f = el('div', 'fill' + (color ? '' : pct >= 95 ? ' crit' : pct >= 80 ? ' warn' : ''));
    f.style.width = Math.max(0, Math.min(100, pct)) + '%';
    if (color) f.style.background = color;
    b.append(f);
    return b;
  };
  const swatch = (color) => {
    const s = el('span', 'swatch');
    s.setAttribute('aria-hidden', 'true');
    s.style.background = color;
    return s;
  };
  const keep = (key, value) => {
    saved[key] = value;
    vscode.setState(saved);
  };
  const remember = (key, value) => {
    keep(key, value);
    draw();
  };

  const ui = { saved, el, button, icon, iconButton, bar, swatch, remember, ICONS, parts: parts || {} };

  function draw() {
    if (!model) return;
    // Updates arrive every minute and on every change: keep the keyboard focus where it was.
    const active = document.activeElement;
    const focused = active && active.dataset ? active.dataset.key : undefined;
    // The banner lives outside the content and changes only when its text does, so a screen reader announces
    // it once instead of on every update.
    const text = (model.banner && model.banner.text) || null;
    if (text !== shownBanner) {
      shownBanner = text;
      banner.replaceChildren();
      if (text) {
        const b = el('div', 'banner');
        b.append(el('span', '', text), button(model.banner.button, model.banner.action, undefined, { primary: true }));
        banner.append(b);
      }
    }
    root.replaceChildren(render(model, ui));
    if (focused) {
      const again = Array.from(document.querySelectorAll('[data-key]')).find((b) => b.dataset.key === focused);
      if (again) again.focus();
    }
  }

  window.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'state') {
      model = e.data.model;
      // A command asked for a tab ("Show usage" opens Spend): once, then the user's own choice again.
      if (model && model.openTab) {
        keep('tab', model.openTab);
        delete model.openTab;
      }
      draw();
    }
  });
  vscode.postMessage({ type: 'ready' });
}

module.exports = { boot };
