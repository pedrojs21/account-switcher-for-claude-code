'use strict';
// Token usage and usage-limit detection from Claude Code's local session logs (projects/**/*.jsonl).
// The transcript format is internal to Claude Code and changes between versions
// (https://code.claude.com/docs/en/sessions), so every field is read defensively.
const fs = require('fs');
const path = require('path');

// Claude Code stores sessions in projects/<cwd with every non-alphanumeric char replaced by "-">.
// Long names are truncated and hashed, so callers must not rely on this alone.
/** @param {string} cwd */
const encodeProjectDir = (cwd) => String(cwd).replace(/[^a-zA-Z0-9]/g, '-');

/** @param {any} o */
function entryText(o) {
  const content = o && o.message && Array.isArray(o.message.content) ? o.message.content : [];
  return content.map((/** @type {any} */ c) => (c && typeof c.text === 'string' ? c.text : '')).join(' ');
}

// Messages from https://code.claude.com/docs/en/errors plus the older "Claude AI usage limit reached|<epoch>".
const LIMIT_TEXT =
  /hit your (session|5-hour|weekly|opus|sonnet|monthly spend|usage) limit|usage limit reached|rate limit reached|request rejected \(429\)/i;

/** @type {Record<string, string>} */
const WINDOW_KINDS = {
  five_hour: 'session',
  seven_day: 'weekly',
  seven_day_overage_included: 'weekly',
  seven_day_opus: 'model',
  seven_day_sonnet: 'model',
  overage: 'spend',
};

// The rejected window and its reset time, which newer versions of Claude Code (2.1.3xx) add to the entry.
// A window with any other status says nothing about this error.
/** @param {any} o @returns {{ kind: string | null, resetAt: number | null }} */
function rejectedWindow(o) {
  const q = o.quotaLimits || (o.apiErrorParams && o.apiErrorParams.rate_limit_info);
  if (!q || typeof q !== 'object' || q.status !== 'rejected') return { kind: null, resetAt: null };
  return {
    kind: Object.prototype.hasOwnProperty.call(WINDOW_KINDS, q.rateLimitType) ? WINDOW_KINDS[q.rateLimitType] : null,
    resetAt: typeof q.resetsAt === 'number' && q.resetsAt > 0 ? (q.resetsAt < 1e12 ? q.resetsAt * 1000 : q.resetsAt) : null,
  };
}

// Returns { kind, resetAt } when the entry reports that the account hit a usage limit, otherwise null.
// kind: 'session' | 'weekly' | 'model' | 'spend' | 'unknown'; resetAt: epoch ms or null.
/** @param {any} o */
function limitInfo(o) {
  if (!o || typeof o !== 'object') return null;
  const text = entryText(o);
  const legacy = /^Claude AI usage limit reached(?:\|(\d{9,13}))?/i.exec(text.trim());
  let hit = !!legacy;
  if (!hit && o.isApiErrorMessage === true) {
    const status = String(o.apiErrorStatus ?? '');
    const code = `${o.error ?? ''} ${o.apiErrorCode ?? ''}`;
    hit = status === '429' || /rate_limit|usage_limit|overage|spend_limit/i.test(code) || LIMIT_TEXT.test(text);
  }
  if (!hit) return null;
  const reported = rejectedWindow(o);
  let kind = 'unknown';
  if (reported.kind) kind = reported.kind;
  else if (/weekly/i.test(text)) kind = 'weekly';
  else if (/opus|sonnet/i.test(text)) kind = 'model';
  else if (/spend/i.test(text)) kind = 'spend';
  else if (/session|5-hour|usage limit reached/i.test(text)) kind = 'session';
  let resetAt = reported.resetAt;
  if (legacy && legacy[1]) {
    const n = Number(legacy[1]);
    resetAt = n < 1e12 ? n * 1000 : n;
  }
  return { kind, resetAt };
}

/** @param {any} o */
const isRateLimitEntry = (o) => limitInfo(o) !== null;

/** @param {string} dir @param {number} since */
async function listJsonl(dir, since) {
  /** @type {{ file: string, mtimeMs: number, size: number }[]} */
  const out = [];
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    let st;
    try {
      st = await fs.promises.stat(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) out.push(...(await listJsonl(p, since)));
    else if (e.name.endsWith('.jsonl') && st.mtimeMs >= since) out.push({ file: p, mtimeMs: st.mtimeMs, size: st.size });
  }
  return out;
}

const num = (/** @type {unknown} */ v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * One response as the usage logs record it: who ran it (session), with which model, and its tokens by kind.
 * @typedef {{ key: string | null, ts: number, session: string | null, model: string, input: number, w5: number,
 *   w1: number, read: number, out: number, speed: string | null, geo: string | null, searches: number }} UsageRecord
 *   w5 / w1: tokens written to the 5-minute / 1-hour cache; read: tokens read from the cache
 */

/** @param {any} o @param {number} since @returns {UsageRecord | null} */
function recordOf(o, since) {
  const u = o && o.type === 'assistant' && o.message && o.message.usage;
  if (!u || typeof u !== 'object') return null;
  const ts = Date.parse(o.timestamp);
  const model = String(o.message.model || '');
  if (!(ts >= since) || model === '<synthetic>') return null;
  const written = num(u.cache_creation_input_tokens);
  const w1 = Math.min(written, num(u.cache_creation && u.cache_creation.ephemeral_1h_input_tokens));
  return {
    key: o.message.id ? `${o.message.id}:${o.requestId || ''}` : null,
    ts,
    session: typeof o.sessionId === 'string' ? o.sessionId : null,
    model,
    input: num(u.input_tokens),
    w5: written - w1,
    w1,
    read: num(u.cache_read_input_tokens),
    out: num(u.output_tokens),
    speed: typeof u.speed === 'string' ? u.speed : null,
    geo: typeof u.inference_geo === 'string' ? u.inference_geo : null,
    searches: num(u.server_tool_use && u.server_tool_use.web_search_requests),
  };
}

/** @param {UsageRecord} r */
const recordTokens = (r) => r.input + r.w5 + r.w1 + r.read + r.out;

const emptyTotals = () => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, messages: 0 });
/** @typedef {ReturnType<typeof emptyTotals>} Totals */
/** @param {Totals} t @param {UsageRecord} r */
function addUsage(t, r) {
  t.input += r.input;
  t.output += r.out;
  t.cacheWrite += r.w5 + r.w1;
  t.cacheRead += r.read;
  t.messages++;
}
/** @param {Totals} t */
const totalTokens = (t) => t.input + t.output + t.cacheWrite + t.cacheRead;

// Calls onLine with each complete line from byte `start` that contains `needle` (the rest are not even
// decoded: most of a log is file contents and tool output). Returns the offset after the last complete line,
// so a line still being written is read whole next time.
/** @param {string} file @param {number} start @param {string} needle @param {(line: string) => void} onLine */
async function scanLines(file, start, needle, onLine) {
  const stream = fs.createReadStream(file, { start });
  /** @type {Buffer[]} */
  let pending = [];
  let end = start;
  try {
    for await (const chunk of stream) {
      let from = 0;
      for (let nl = chunk.indexOf(0x0a, from); nl >= 0; nl = chunk.indexOf(0x0a, from)) {
        const part = chunk.subarray(from, nl);
        const line = pending.length ? Buffer.concat([...pending, part]) : part;
        pending = [];
        end += line.length + 1;
        if (line.includes(needle)) onLine(line.toString('utf8'));
        from = nl + 1;
      }
      if (from < chunk.length) pending.push(chunk.subarray(from));
    }
  } catch {
    /* removed or unreadable while reading: keep what was read */
  } finally {
    stream.destroy();
  }
  return end;
}

// The usage of every response in a projects folder (subagents included), kept per file. Claude Code only
// appends to its logs, so a file that grew is read from where the last read stopped; one that changed
// otherwise is read again.
class UsageIndex {
  constructor() {
    /** @type {Map<string, { mtimeMs: number, size: number, end: number, since: number, records: UsageRecord[] }>} */
    this.files = new Map();
  }

  /** @param {string} projectsDir @param {number} [now] @param {number} [days] how far back */
  async refresh(projectsDir, now = Date.now(), days = 7) {
    const since = now - days * 864e5;
    const present = new Set();
    for (const f of await listJsonl(projectsDir, since)) {
      present.add(f.file);
      let c = this.files.get(f.file);
      if (c && c.size === f.size && c.mtimeMs === f.mtimeMs && c.since <= since) continue;
      if (!c || c.since > since || f.size <= c.end) {
        c = { mtimeMs: 0, size: 0, end: 0, since, records: [] };
        this.files.set(f.file, c);
      }
      const into = c.records;
      c.end = await scanLines(f.file, c.end, '"usage"', (line) => {
        let o;
        try {
          o = JSON.parse(line);
        } catch {
          return;
        }
        const r = recordOf(o, since);
        if (r) into.push(r);
      });
      c.mtimeMs = f.mtimeMs;
      c.size = f.size;
    }
    for (const k of [...this.files.keys()]) if (!present.has(k)) this.files.delete(k);
  }

  // Every response read since `since`, each once: the same response can be logged more than once, also in
  // another file (a resumed conversation copies its history). A subagent's file tells its parent's session.
  /** @param {number} since @returns {UsageRecord[]} */
  records(since) {
    const seen = new Set();
    /** @type {UsageRecord[]} */
    const out = [];
    for (const { records } of this.files.values()) {
      for (const r of records) {
        if (r.ts < since) continue;
        if (r.key) {
          if (seen.has(r.key)) continue;
          seen.add(r.key);
        }
        out.push(r);
      }
    }
    return out;
  }

  /** @param {string} projectsDir @param {number} [now] */
  async summarize(projectsDir, now = Date.now()) {
    await this.refresh(projectsDir, now, 7);
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const result = { today: emptyTotals(), week: emptyTotals() };
    for (const r of this.records(now - 7 * 864e5)) {
      addUsage(result.week, r);
      if (r.ts >= start.getTime()) addUsage(result.today, r);
    }
    return result;
  }
}

/** @param {string} projectsDir @param {number} [now] */
const summarizeUsage = (projectsDir, now = Date.now()) => new UsageIndex().summarize(projectsDir, now);

/** @param {number} n */
function formatTokens(n) {
  if (n >= 999.95e6) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 999.5e3) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return Math.round(n / 1e3) + 'k';
  return String(n);
}

// Reads only what was appended to each file since the last call. A file seen for the first time is
// read from its last `initialWindow` bytes, so a watcher can start without listing every file.
class TailReader {
  constructor(maxBytes = 4 * 1024 * 1024, initialWindow = 256 * 1024) {
    /** @type {Map<string, number>} */
    this.offsets = new Map();
    this.maxBytes = maxBytes;
    this.initialWindow = initialWindow;
  }

  /** @param {string} file */
  async prime(file) {
    try {
      this.offsets.set(file, (await fs.promises.stat(file)).size);
    } catch {
      /* ignore */
    }
  }

  /** @param {string} file */
  async readNew(file) {
    let fh;
    try {
      fh = await fs.promises.open(file, 'r');
    } catch {
      return [];
    }
    try {
      return await this.readFrom(fh, file);
    } finally {
      await fh.close();
    }
  }

  /** @param {import('fs').promises.FileHandle} fh @param {string} file */
  async readFrom(fh, file) {
    const size = (await fh.stat()).size;
    const prev = this.offsets.get(file);
    let startAt = prev !== undefined ? prev : Math.max(0, size - this.initialWindow);
    if (size < startAt) startAt = 0; // truncated or replaced
    if (size === startAt) return [];
    if (size - startAt > this.maxBytes) startAt = size - this.maxBytes;
    // Recorded offsets always follow a newline; any other start may cut a line in half.
    const aligned = startAt === 0 || startAt === prev;
    const buf = Buffer.alloc(size - startAt);
    await fh.read(buf, 0, buf.length, startAt);
    const lastNl = buf.lastIndexOf(0x0a);
    if (lastNl < 0) return []; // incomplete line; wait for more
    this.offsets.set(file, startAt + lastNl + 1);
    let body = buf.subarray(0, lastNl).toString('utf8');
    if (!aligned) {
      const before = Buffer.alloc(1);
      await fh.read(before, 0, 1, startAt - 1);
      if (before[0] !== 0x0a) body = body.slice(body.indexOf('\n') + 1);
    }
    const out = [];
    for (const line of body.split('\n')) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        /* partial or invalid */
      }
    }
    return out;
  }
}

module.exports = {
  encodeProjectDir,
  recordOf,
  recordTokens,
  isRateLimitEntry,
  limitInfo,
  summarizeUsage,
  UsageIndex,
  formatTokens,
  totalTokens,
  TailReader,
  listJsonl,
};
