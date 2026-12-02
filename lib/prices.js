'use strict';
// What the tokens of a response would cost at the Claude API's list prices. A subscription does not bill per
// token: this is the equivalent cost, to put the usage in perspective. Source:
// https://platform.claude.com/docs/en/about-claude/pricing, as of PRICES_DATE.

const PRICES_DATE = '2026-12-01';

/**
 * US$ per million tokens: input, 5-minute cache write, 1-hour cache write, cache read, output.
 * @typedef {[number, number, number, number, number]} Rates
 * @typedef {{ name: string, rates: Rates, fast?: number, long?: number, geo?: boolean }} Price
 *   fast: multiplier in fast mode; long: multiplier for prompts over 100k tokens; geo: US-only inference costs 1.1x
 */

/** @type {Record<string, Price>} keyed by "<family>-<major>[-<minor>]" */
const PRICES = {
  'fable-5-2': { name: 'Fable 5.2', rates: [8, 10, 16, 0.2, 40], fast: 2, geo: true },
  'mythos-5-2': { name: 'Mythos 5.2', rates: [8, 10, 16, 0.2, 40], fast: 2, geo: true },
  'fable-5-1': { name: 'Fable 5.1', rates: [10, 12.5, 20, 0.25, 50], geo: true },
  'mythos-5-1': { name: 'Mythos 5.1', rates: [10, 12.5, 20, 0.25, 50], geo: true },
  'fable-5': { name: 'Fable 5', rates: [10, 12.5, 20, 1, 50], geo: true },
  'mythos-5': { name: 'Mythos 5', rates: [10, 12.5, 20, 1, 50], geo: true },
  'opus-5-5': { name: 'Opus 5.5', rates: [4, 5, 8, 0.2, 20], fast: 2, geo: true },
  'opus-5': { name: 'Opus 5', rates: [5, 6.25, 10, 0.5, 25], fast: 2, geo: true },
  'opus-4-8': { name: 'Opus 4.8', rates: [5, 6.25, 10, 0.5, 25], geo: true },
  'opus-4-7': { name: 'Opus 4.7', rates: [5, 6.25, 10, 0.5, 25], geo: true },
  'opus-4-6': { name: 'Opus 4.6', rates: [5, 6.25, 10, 0.5, 25], geo: true },
  'opus-4-5': { name: 'Opus 4.5', rates: [5, 6.25, 10, 0.5, 25] },
  'opus-4-1': { name: 'Opus 4.1', rates: [15, 18.75, 30, 1.5, 75] },
  'opus-4': { name: 'Opus 4', rates: [15, 18.75, 30, 1.5, 75] },
  'sonnet-5-5': { name: 'Sonnet 5.5', rates: [2, 2.5, 4, 0.1, 10], geo: true },
  'sonnet-5': { name: 'Sonnet 5', rates: [2, 2.5, 4, 0.2, 10], geo: true },
  'sonnet-4-6': { name: 'Sonnet 4.6', rates: [3, 3.75, 6, 0.3, 15], geo: true },
  'sonnet-4-5': { name: 'Sonnet 4.5', rates: [3, 3.75, 6, 0.3, 15] },
  'sonnet-4': { name: 'Sonnet 4', rates: [3, 3.75, 6, 0.3, 15] },
  'haiku-5-5': { name: 'Haiku 5.5', rates: [0.1, 0.125, 0.2, 0.01, 0.5], long: 5, geo: true },
  'haiku-4-5': { name: 'Haiku 4.5', rates: [1, 1.25, 2, 0.1, 5] },
};

const LONG_PROMPT = 100e3;
const GEO = 1.1;
const SEARCH_USD = 0.01; // $10 per 1,000 web searches

// "claude-opus-5-5", "claude-haiku-4-5-20251001", "us.anthropic.claude-opus-4-6-v1:0" → "opus-5-5", "haiku-4-5", "opus-4-6".
/** @param {unknown} model @returns {string | null} */
function modelKey(model) {
  const m = /claude-([a-z]+)-(\d{1,2})(?:-(\d)(?!\d))?(?!\d)/.exec(String(model || ''));
  return m ? `${m[1]}-${m[2]}${m[3] ? `-${m[3]}` : ''}` : null;
}

/** @param {unknown} v @returns {v is Rates} */
const validRates = (v) => Array.isArray(v) && v.length === 5 && v.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0);

/**
 * The price of a model, or null when it is not known. `overrides` (the claudeAccounts.modelPrices setting)
 * replaces the rates of a model, or adds one: { "opus-5-5": [4, 5, 8, 0.2, 20] }.
 * @param {unknown} model @param {Record<string, unknown>} [overrides]
 * @returns {Price | null}
 */
function priceOf(model, overrides = {}) {
  const key = modelKey(model);
  if (!key) return null;
  const own = overrides && Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : undefined;
  const base = Object.prototype.hasOwnProperty.call(PRICES, key) ? PRICES[key] : null;
  if (validRates(own)) return { ...(base || { name: modelName(model) }), rates: own };
  return base;
}

// "Opus 5.5" for a known model; otherwise a readable name made from the id, or the id itself.
/** @param {unknown} model */
function modelName(model) {
  const key = modelKey(model);
  if (key && Object.prototype.hasOwnProperty.call(PRICES, key)) return PRICES[key].name;
  if (!key) return String(model || '?');
  const [family, ...version] = key.split('-');
  return `${family[0].toUpperCase()}${family.slice(1)} ${version.join('.')}`;
}

/**
 * @typedef {{ model: string, input: number, w5: number, w1: number, read: number, out: number,
 *   speed?: string | null, geo?: string | null, searches?: number }} Tokens
 */

/**
 * The equivalent API cost of one response in US$, or null when its model has no known price.
 * @param {Tokens} r @param {Record<string, unknown>} [overrides]
 */
function costOf(r, overrides) {
  const p = priceOf(r.model, overrides);
  if (!p) return null;
  const prompt = r.input + r.w5 + r.w1 + r.read;
  const scale =
    (p.long && prompt > LONG_PROMPT ? p.long : 1) * (r.speed === 'fast' && p.fast ? p.fast : 1) * (r.geo === 'us' && p.geo ? GEO : 1);
  const [input, w5, w1, read, out] = p.rates;
  const tokens = input * r.input + w5 * r.w5 + w1 * r.w1 + read * r.read + out * r.out;
  return (scale * tokens) / 1e6 + SEARCH_USD * (r.searches || 0);
}

module.exports = { PRICES, PRICES_DATE, modelKey, modelName, priceOf, costOf, validRates };
