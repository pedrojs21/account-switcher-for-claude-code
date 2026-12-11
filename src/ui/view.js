'use strict';
// The webview view of the Claude Accounts sidebar: one view with tabs (Accounts, Spend, History) drawn in the
// page. It posts its model whenever something changes, runs only the actions it knows (each a registered
// command), and shows a short summary in its header. The page's script is built from the functions in ./client,
// so it can be linted like the rest.
const vscode = require('vscode');
const crypto = require('crypto');
const { changed, COLORS } = require('../runtime');
const accounts = require('../accounts');
const { boot } = require('./client/lib');

/** Actions a view may ask for, and the command each one runs (with the account id as argument where needed). */
const ACTIONS = {
  switch: 'claudeAccounts.switch',
  login: 'claudeAccounts.login',
  terminal: 'claudeAccounts.openTerminal',
  continue: 'claudeAccounts.continueInPanel',
  newChat: 'claudeAccounts.newChatAs',
  manage: 'claudeAccounts.manage',
  add: 'claudeAccounts.add',
  refresh: 'claudeAccounts.refresh',
  refreshAccount: 'claudeAccounts.refreshAccount',
  enable: 'claudeAccounts.enable',
  disable: 'claudeAccounts.disable',
  reload: 'workbench.action.reloadWindow',
};
const NEEDS_ACCOUNT = new Set(['switch', 'login', 'terminal', 'continue', 'newChat', 'manage', 'refreshAccount', 'enable', 'disable']);

const BASE_CSS = `
body{padding:4px 10px 10px;color:var(--vscode-foreground);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);line-height:1.4}
.banner{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:6px 8px;margin-bottom:8px;border-radius:4px;background:var(--vscode-inputValidation-warningBackground);border:1px solid var(--vscode-inputValidation-warningBorder)}
ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
h3{margin:0;font-size:1em;font-weight:600}
.muted,.note{color:var(--vscode-descriptionForeground)}
.note{font-size:.92em;margin-top:2px;overflow-wrap:anywhere}
.small{font-size:.88em}
.strong{font-weight:600}
.warn-text{color:var(--vscode-editorWarning-foreground,var(--vscode-charts-yellow))}
.limit{color:var(--vscode-errorForeground);font-size:.92em;margin-top:2px}
.stack{display:flex;flex-direction:column;gap:6px}
.row{display:flex;align-items:center;gap:6px}
.row.top{align-items:flex-start}
.spread{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
.grow{flex:1;min-width:0}
.swatch{display:inline-block;width:8px;height:8px;border-radius:2px;flex:none}
.bar{height:5px;border-radius:3px;background:var(--vscode-editorWidget-background,rgba(128,128,128,.2));overflow:hidden;border:1px solid var(--vscode-widget-border,transparent)}
.fill{height:100%;background:var(--vscode-charts-blue,var(--vscode-progressBar-background))}
.fill.warn{background:var(--vscode-charts-yellow)}
.fill.crit{background:var(--vscode-charts-red)}
.sep{border-top:1px solid var(--vscode-widget-border,var(--vscode-panel-border));padding-top:6px;margin-top:2px}
svg{width:14px;height:14px;flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
svg.filled{fill:currentColor;stroke:none}
button{font:inherit;font-size:.92em;border:1px solid var(--vscode-button-border,var(--vscode-widget-border,transparent));border-radius:2px;padding:2px 8px;cursor:pointer;color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}
button:hover{background:var(--vscode-button-secondaryHoverBackground)}
button.primary{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
button.primary:hover{background:var(--vscode-button-hoverBackground)}
button.link{border-color:transparent;background:transparent;color:var(--vscode-textLink-foreground);padding:1px 0;display:inline-flex;align-items:center;gap:4px}
button.link:hover{color:var(--vscode-textLink-activeForeground);background:transparent}
button.icon{display:flex;padding:3px;border-color:transparent;background:transparent;color:var(--vscode-icon-foreground,var(--vscode-foreground))}
button.icon:hover{background:var(--vscode-toolbar-hoverBackground,var(--vscode-button-secondaryHoverBackground))}
button.icon.busy{cursor:default}
button.icon.busy svg{animation:spin 1s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){button.icon.busy svg{animation:none;opacity:.5}}
.vscode-reduce-motion button.icon.busy svg{animation:none;opacity:.5}
button:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:1px}
.actions{display:flex;flex-wrap:wrap;gap:4px}
.toggle{display:inline-flex;border:1px solid var(--vscode-widget-border,var(--vscode-panel-border));border-radius:3px;overflow:hidden}
.toggle button{border:0;border-radius:0;padding:1px 9px}
.toggle button[aria-pressed="true"]{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
table{width:100%;border-collapse:collapse;font-size:.92em}
th,td{padding:2px 0;text-align:left;border-bottom:1px solid var(--vscode-widget-border,transparent);font-weight:400}
th{color:var(--vscode-descriptionForeground)}
th.num,td.num,span.num{text-align:right;padding-left:10px;white-space:nowrap;font-variant-numeric:tabular-nums}
tr.muted td{color:var(--vscode-descriptionForeground)}
tr.total td{font-weight:600;border-bottom:0}
.empty{color:var(--vscode-descriptionForeground);margin:6px 0}
.big{font-size:1.25em;font-weight:600}
.badge{font-size:.85em;padding:0 6px;border-radius:8px;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground)}
.card{border:1px solid var(--vscode-widget-border,var(--vscode-panel-border));border-radius:4px;padding:6px 8px;background:var(--vscode-editorWidget-background,var(--vscode-sideBar-background))}
.card.current{border-color:var(--vscode-focusBorder)}
.card.off{border-style:dashed;background:transparent}
.card.off .name{color:var(--vscode-descriptionForeground)}
.card .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card .age{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rows{display:grid;grid-template-columns:auto minmax(0,1fr) 2.8em auto;column-gap:6px;row-gap:3px;align-items:center;font-size:.88em;color:var(--vscode-descriptionForeground);margin-top:4px}
.rows .pct{text-align:right;color:var(--vscode-foreground);font-variant-numeric:tabular-nums}
.rows .when{text-align:right;white-space:nowrap}
.segs{display:flex;gap:3px;height:8px}
.seg{flex:1 1 0;display:flex;background:var(--vscode-editorWidget-background,rgba(128,128,128,.2));border:1px solid var(--vscode-widget-border,transparent);border-radius:3px;overflow:hidden}
.legend{display:grid;grid-template-columns:10px minmax(0,1fr) auto;column-gap:6px;row-gap:2px;align-items:center}
.box{border:1px solid var(--vscode-widget-border,var(--vscode-panel-border));background:var(--vscode-editorWidget-background,transparent);border-radius:4px;padding:6px 8px;gap:4px}
.headline{font-size:1.15em;font-weight:600}
.headline svg{width:16px;height:16px;color:var(--vscode-textLink-foreground)}
.chart{display:flex;flex-direction:column;gap:3px}
.cols{display:grid;align-items:end;height:90px;border-top:1px dashed var(--vscode-widget-border,var(--vscode-panel-border));border-bottom:1px solid var(--vscode-widget-border,var(--vscode-panel-border))}
.cols.small{height:56px}
.col{display:flex;flex-direction:column-reverse;height:100%}
.col.dim{opacity:.35}
.col .seg{flex:none;border:0;border-radius:0}
.col .seg:last-child{border-radius:2px 2px 0 0}
.col .mark{flex:none;align-self:center;width:0;height:0;margin-bottom:2px;border-left:4px solid transparent;border-right:4px solid transparent;border-top:5px solid var(--vscode-charts-red)}
.labels{display:grid;font-size:.78em;color:var(--vscode-descriptionForeground)}
.labels span{display:flex;justify-content:center;white-space:nowrap}
.key{display:flex;flex-wrap:wrap;gap:4px 12px}
.key .mark{display:inline-block;width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-top:5px solid var(--vscode-charts-red)}
.blocks{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:8px;row-gap:1px}
.tabs{display:flex;gap:16px;position:sticky;top:0;z-index:1;margin:0 -10px 10px;padding:0 10px;background:var(--vscode-sideBar-background,var(--vscode-editor-background));border-bottom:1px solid var(--vscode-widget-border,var(--vscode-panel-border))}
.tabs button{font-size:1em;padding:6px 0 4px;margin-bottom:-1px;border:0;border-bottom:2px solid transparent;border-radius:0;background:transparent;color:var(--vscode-descriptionForeground)}
.tabs button:hover{background:transparent;color:var(--vscode-foreground)}
.tabs button[aria-selected="true"]{color:var(--vscode-foreground);border-bottom-color:var(--vscode-panelTitle-activeBorder,var(--vscode-focusBorder))}
`;

// Account colors as CSS: the account's own, else one of a few chart colors by position.
const FALLBACK = ['blue', 'orange', 'purple', 'green', 'yellow', 'red'];
/** @param {import('../accounts').Account} a */
function colorOf(a) {
  if (a.color && COLORS.includes(a.color)) return `var(--vscode-claudeAccounts-${a.color})`;
  const n = accounts.allAccounts().findIndex((x) => x.id === a.id);
  return `var(--vscode-charts-${FALLBACK[Math.max(0, n) % FALLBACK.length]})`;
}

/**
 * The page of a view: the shared look, the view's own, and a script made of the client helpers, its render
 * function and the parts it draws with (`ui.parts`). Locked down: no network, no inline handlers, a new nonce
 * each time.
 * @param {{ render: Function, parts?: Record<string, Function>, css?: string }} spec @param {string} cspSource
 * @param {string} [lang]
 */
function page(spec, cspSource, lang = 'en') {
  const nonce = crypto.randomBytes(16).toString('base64');
  const parts = Object.entries(spec.parts || {})
    .map(([name, fn]) => `${JSON.stringify(name)}: ${fn.toString()}`)
    .join(',\n');
  return `<!DOCTYPE html>
<html lang="${String(lang).replace(/[^\w-]/g, '')}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<style nonce="${nonce}">${BASE_CSS}${spec.css || ''}</style>
</head>
<body>
<div id="banner" role="status"></div>
<div id="root"></div>
<script nonce="${nonce}">
'use strict';
(${boot.toString()})(${spec.render.toString()}, {
${parts}
});
</script>
</body>
</html>`;
}

/** @implements {vscode.WebviewViewProvider} */
class Section {
  /**
   * @param {{ id: string, render: Function, parts?: Record<string, Function>, model: () => any,
   *   description?: () => string | undefined, css?: string }} spec
   */
  constructor(spec) {
    this.spec = spec;
    /** @type {vscode.WebviewView | undefined} */
    this.view = undefined;
    /** @type {NodeJS.Timeout | undefined} */
    this.timer = undefined;
    this.sub = changed.event(() => this.schedule());
  }

  /** @param {vscode.WebviewView} view */
  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.webview.html = page(this.spec, view.webview.cspSource, vscode.env.language);
    view.webview.onDidReceiveMessage((m) => this.onMessage(m));
    view.onDidChangeVisibility(() => view.visible && this.post());
    view.onDidDispose(() => (this.view = undefined));
    this.describe();
  }

  schedule() {
    if (!this.view || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.post();
    }, 100);
  }

  // The header text shown next to the view's name, also while it is collapsed.
  describe() {
    if (!this.view || !this.spec.description) return;
    const d = this.spec.description();
    if (this.view.description !== d) this.view.description = d;
  }

  post() {
    this.describe();
    if (this.view?.visible) this.view.webview.postMessage({ type: 'state', model: this.spec.model() }).then(undefined, () => undefined);
  }

  /** @param {any} m */
  onMessage(m) {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'ready') return this.post();
    if (m.type !== 'action' || !Object.prototype.hasOwnProperty.call(ACTIONS, m.action)) return;
    const command = ACTIONS[/** @type {keyof typeof ACTIONS} */ (m.action)];
    if (NEEDS_ACCOUNT.has(m.action)) {
      if (typeof m.id !== 'string' || !accounts.findAccount(m.id)) return;
      return vscode.commands.executeCommand(command, m.id);
    }
    return vscode.commands.executeCommand(command);
  }

  dispose() {
    this.sub.dispose();
    if (this.timer) clearTimeout(this.timer);
  }
}

module.exports = { ACTIONS, Section, page, colorOf };
