'use strict';
// Small formatting helpers shared by the status bar, pickers and tree.
const vscode = require('vscode');
const { t, cfg, COLORS, DEFAULT_ID } = require('../runtime');
const accounts = require('../accounts');
const quota = require('../quota');
const { isCodiconId } = require('../../lib/names');

/** @typedef {import('../accounts').Account} Account */

/** @param {string | undefined} c */
const themeColor = (c) => (c && COLORS.includes(c) ? new vscode.ThemeColor(`claudeAccounts.${c}`) : undefined);

/** @param {Account} a */
const isEmojiIcon = (a) => !!a.icon && !isCodiconId(a.icon);

/** @param {Account} a */
const iconText = (a) => (isEmojiIcon(a) ? /** @type {string} */ (a.icon) : `$(${a.icon || 'account'})`);

// Short name: "default" for the Default account unless it was renamed.
/** @param {Account} a */
const shortName = (a) => (a.id === DEFAULT_ID && !accounts.getMeta()[DEFAULT_ID]?.name ? t('default') : a.name);

/** @param {number} ms */
function relative(ms, now = Date.now()) {
  const mins = Math.max(0, Math.round((ms - now) / 60e3));
  if (mins < 60) return t('in {0} min', mins);
  const h = Math.floor(mins / 60);
  if (h < 48) return t('in {0} h {1} min', h, mins % 60);
  return t('in {0} days', Math.round(h / 24));
}

// The UI language as a locale Intl accepts (pseudo-locales and unknown tags fall back to the default).
function locale() {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(vscode.env.language)[0];
  } catch {
    return undefined;
  }
}

/** @param {number} ms @param {Intl.DateTimeFormatOptions} opts */
const formatDate = (ms, opts) => new Date(ms).toLocaleString(locale(), opts);

// "Thu 00:57": a moment that may be days away, always with its weekday.
/** @param {number} ms */
const when = (ms) => `${formatDate(ms, { weekday: 'short' })} ${formatDate(ms, { hour: '2-digit', minute: '2-digit' })}`;

// "14:30", or "Thu 14:30" (in the UI language's own format) when it is more than 20 hours away, before or after.
/** @param {number} ms */
const clock = (ms) => (Math.abs(ms - Date.now()) > 20 * 3600e3 ? when(ms) : formatDate(ms, { hour: '2-digit', minute: '2-digit' }));

// "5h 42% · 7d 10%" from live quota, or ''.
/** @param {string} id */
function quotaLine(id) {
  const q = quota.quotaOf(id);
  if (!q) return '';
  const parts = [];
  if (q.fiveHour) parts.push(t('5h {0}%', Math.round(q.fiveHour.usedPct)));
  if (q.sevenDay) parts.push(t('7d {0}%', Math.round(q.sevenDay.usedPct)));
  return parts.join(' · ');
}

// "limit reached, resets 14:30" or ''.
/** @param {string} id */
function limitLine(id) {
  const l = accounts.activeLimit(id);
  if (!l) return '';
  return l.estimated ? t('usage limit reached') : t('usage limit reached, resets {0}', clock(l.until));
}

// When a window runs out at its pace, or ''.
/** @param {import('../../lib/pace').Pace | null} p */
function paceLine(p) {
  if (!p) return '';
  return p.runsOut && p.hitAt ? t('At this pace it runs out at {0}', clock(p.hitAt)) : t('At this pace it lasts until it resets');
}

/** @param {number} n @param {number} [digits] */
const number = (n, digits = 0) =>
  n.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: /** @type {any} */ ('always') });

// "$571.25" ("US$ 571,25" in Spanish); "less than $0.01" for a cost that rounds to nothing.
/** @param {number} n */
function usd(n) {
  if (n > 0 && n < 0.005) return t('less than {0}', t('${0}', number(0.01, 2)));
  return t('${0}', number(n, 2));
}

// "1,506 M", "4.2 M", "33 k": token counts, in the UI language's number format.
/** @param {number} n */
function tokens(n) {
  if (n >= 999.5e3) return `${number(n / 1e6, n >= 99.95e6 ? 0 : 1)} M`;
  if (n >= 1e3) return `${number(Math.round(n / 1e3))} k`;
  return number(n);
}

// "1,506 million", "33 thousand" (with `noun`: "1,506 million tokens"): token counts in a sentence.
/** @param {number} n @param {boolean} [noun] */
function tokenWords(n, noun = false) {
  const millions = number(n / 1e6, n >= 99.95e6 ? 0 : 1);
  const thousands = number(Math.round(n / 1e3));
  if (noun) {
    if (n >= 999.5e3) return t('{0} million tokens', millions);
    if (n >= 1e3) return t('{0} thousand tokens', thousands);
    return t('{0} tokens', number(n));
  }
  if (n >= 999.5e3) return t('{0} million', millions);
  if (n >= 1e3) return t('{0} thousand', thousands);
  return number(n);
}

// "a, b and c" in the UI language.
/** @param {string[]} items */
function list(items) {
  try {
    return new Intl.ListFormat(locale(), { type: 'conjunction' }).format(items);
  } catch {
    return items.join(', ');
  }
}

// "Nov 25", in the UI language's own format.
/** @param {number} ms */
const day = (ms) => formatDate(ms, { day: 'numeric', month: 'short' });

// Escapes user-provided text for a MarkdownString.
/** @param {string} s */
const md = (s) => String(s).replace(/[\\`*_{}[\]()#+\-.!|<>~$]/g, '\\$&');

/** @returns {boolean} */
const showQuota = () => cfg('showQuota') !== false;

module.exports = {
  locale,
  formatDate,
  number,
  usd,
  tokens,
  tokenWords,
  when,
  list,
  day,
  themeColor,
  isEmojiIcon,
  iconText,
  shortName,
  relative,
  clock,
  quotaLine,
  limitLine,
  paceLine,
  md,
  showQuota,
};
