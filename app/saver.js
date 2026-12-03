// Token saver: shrinks requests before they reach the gateway and reuses
// answers it has already paid for (in quota). Used by the in-app chat and by
// the relay on :3002. Every saving is an estimate (about 4 characters per
// token) and is counted in saver-stats.json so the app can show it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULTS = {
  cache: true,          // reuse identical answers (auto)
  trim: true,           // strip trailing spaces and runs of blank lines (auto)
  smartContext: true,   // chat: send the app-facts note only when the question is about the app (auto)
  reuseCode: false,     // drop repeated code blocks, ask for changed parts only
  compact: false,       // summarise older turns once a conversation gets long
  compactAt: 6000,      // estimated tokens before compaction starts
  concise: false,       // ask for short answers
  maxOutput: 0,         // cap reply length when the client doesn't set one (0 = off)
  historyLimit: 0,      // send only the last N messages of a conversation (0 = off)
};
const CACHE_TTL = 24 * 3600e3;
const CACHE_MAX = 300;
const KEEP_TAIL = 6;    // messages always sent verbatim when compacting
const STEP = 8;         // the compaction cut moves in steps, so one summary serves several turns

const est = s => Math.ceil(String(s || '').length / 4);
const sha = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
const TAG = '[Free LLM Stack · token saver]';

function createSaver({ dir, gatewayBase, getKey, log = () => {} }) {
  const cfgFile = path.join(dir, 'saver.json');
  const statsFile = path.join(dir, 'saver-stats.json');
  const cacheFile = path.join(dir, 'saver-cache.json');
  const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  let cfg = { ...DEFAULTS, ...read(cfgFile, {}) };
  const blankStats = () => ({
    since: Date.now(), requests: 0, cacheHits: 0,
    saved: { cache: 0, trim: 0, reuseCode: 0, compact: 0, smartContext: 0, history: 0 },
    spent: { compact: 0, instructions: 0 },
    // What requests would have cost without the saver, and what was actually sent.
    totals: { before: 0, sent: 0 },
    // How often each feature actually changed a request.
    hits: { cache: 0, trim: 0, reuseCode: 0, compact: 0, smartContext: 0, history: 0 },
    lastCompact: null,
  });
  function loadStats() {
    const b = blankStats(), r = read(statsFile, {});
    return { ...b, ...r, saved: { ...b.saved, ...r.saved }, spent: { ...b.spent, ...r.spent }, totals: { ...b.totals, ...r.totals }, hits: { ...b.hits, ...r.hits } };
  }
  let stats = loadStats();
  let cache = read(cacheFile, {});
  let dirty = new Set(), timer = null;
  const flush = () => {
    timer = null;
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (dirty.has('stats')) fs.writeFileSync(statsFile, JSON.stringify(stats));
      if (dirty.has('cache')) fs.writeFileSync(cacheFile, JSON.stringify(cache));
    } catch (e) { log(`Token saver could not save: ${e.message}`); }
    dirty.clear();
  };
  const persist = what => { dirty.add(what); if (!timer) timer = setTimeout(flush, 1500); };

  // ---------- message helpers ----------
  const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.map(p => (p && (p.type === 'text' || p.text != null)) ? p.text || '' : '').join('\n') : '';
  const isPlain = m => (m.role === 'user' || m.role === 'assistant') && !m.tool_calls &&
    (typeof m.content === 'string' || (Array.isArray(m.content) && m.content.every(p => p && p.type === 'text')));
  // Applies fn to every piece of text in a message, in place.
  function mapText(m, fn) {
    if (typeof m.content === 'string') m.content = fn(m.content);
    else if (Array.isArray(m.content)) for (const p of m.content) if (p && p.type === 'text' && typeof p.text === 'string') p.text = fn(p.text);
  }
  const size = body => est(JSON.stringify(body.messages || [])) + est(JSON.stringify(body.system || ''));

  function addSystem(body, text, format) {
    if (format === 'anthropic') {
      if (Array.isArray(body.system)) body.system.push({ type: 'text', text });
      else body.system = body.system ? `${body.system}\n\n${text}` : text;
      return;
    }
    const msgs = body.messages;
    let i = 0; while (i < msgs.length && msgs[i].role === 'system') i++;
    const last = msgs[i - 1];
    if (last && typeof last.content === 'string') last.content += `\n\n${text}`;
    else msgs.splice(i, 0, { role: 'system', content: text });
  }

  // ---------- the individual savers ----------
  const trimText = s => s.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');

  // A code block repeated later in the conversation is sent once: the latest copy stays.
  function dedupeCode(msgs) {
    const FENCE = /```[^\n]*\n([\s\S]*?)```/g;
    const lastSeen = new Map();
    msgs.forEach((m, i) => { if (m.role !== 'system') for (const x of textOf(m.content).matchAll(FENCE)) if (x[1].trim().length >= 200) lastSeen.set(x[1].trim(), i); });
    msgs.forEach((m, i) => {
      if (m.role === 'system') return;
      mapText(m, t => t.replace(FENCE, (all, code) => lastSeen.get(code.trim()) > i ? '```\n[identical code omitted here; it appears again later in the conversation]\n```' : all));
    });
  }

  async function summarise(prev, msgs) {
    const key = await getKey();
    if (!key) throw new Error('no key');
    const convo = msgs.map(m => `${m.role.toUpperCase()}: ${textOf(m.content)}`).join('\n\n').slice(0, 60000);
    const prompt = `Summarise the earlier part of a conversation so an assistant can continue it without the original messages. Keep every fact, decision, name, number, file and code identifier, open question and stated user preference. Drop pleasantries and repetition. At most 250 words. Output only the summary.${prev ? `\n\nSUMMARY OF WHAT CAME BEFORE:\n${prev}` : ''}\n\nCONVERSATION TO ADD:\n${convo}`;
    const r = await fetch(`${gatewayBase}/v1/chat/completions`, {
      method: 'POST', signal: AbortSignal.timeout(45000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: 'auto:fast', messages: [{ role: 'user', content: prompt }], max_tokens: 600, temperature: 0.2, stream: false }),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const text = j.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error('empty summary');
    stats.spent.compact += (j.usage?.total_tokens) || (est(prompt) + est(text));
    return text;
  }

  // Replaces older turns with a running summary. Summaries are cached by the
  // exact messages they cover, and extended incrementally.
  async function compact(body, format) {
    const msgs = body.messages;
    let first = 0; if (format !== 'anthropic') while (first < msgs.length && msgs[first].role === 'system') first++;
    const conv = msgs.slice(first);
    if (size(body) < cfg.compactAt || conv.length <= KEEP_TAIL + 2) return 0;
    let cut = Math.floor((conv.length - KEEP_TAIL) / STEP) * STEP;
    while (cut > 0 && conv[cut].role !== 'user') cut--;
    if (cut < 2) return 0;
    const prefix = conv.slice(0, cut);
    if (!prefix.every(isPlain)) return 0; // never split tool calls from their results
    const hashes = []; let h = '';
    for (const m of prefix) { h = sha(h + m.role + textOf(m.content)); hashes.push(h); }
    let from = 0, prev = '';
    for (let j = cut; j > 0; j--) { const c = cache[`sum:${hashes[j - 1]}`]; if (c) { from = j; prev = c.text; break; } }
    let summary = prev;
    if (from < cut) {
      try { summary = await summarise(prev, prefix.slice(from)); }
      catch (e) { log(`Token saver: compaction skipped (${e.message})`); return 0; }
      cache[`sum:${hashes[cut - 1]}`] = { t: Date.now(), text: summary }; persist('cache');
    }
    const before = size(body);
    body.messages = [...msgs.slice(0, first), ...conv.slice(cut)];
    addSystem(body, `${TAG} Earlier messages in this conversation were replaced by this summary to save tokens:\n${summary}`, format);
    const after = size(body);
    stats.lastCompact = { at: Date.now(), messages: cut, kept: conv.length - cut, before, after, summary: est(summary), fresh: from < cut };
    return Math.max(0, before - after);
  }

  // Keeps only the last N conversation messages. The cut always lands on a
  // user message, so a tool result is never separated from its call.
  function limitHistory(body, format) {
    const msgs = body.messages;
    let first = 0; if (format !== 'anthropic') while (first < msgs.length && msgs[first].role === 'system') first++;
    const conv = msgs.slice(first);
    if (conv.length <= cfg.historyLimit) return 0;
    let cut = conv.length - cfg.historyLimit;
    while (cut < conv.length && conv[cut].role !== 'user') cut++;
    if (cut >= conv.length - 1) return 0;
    const before = size(body);
    body.messages = [...msgs.slice(0, first), ...conv.slice(cut)];
    return Math.max(0, before - size(body));
  }

  // ---------- cache ----------
  function cacheKey(body, format) {
    if (!cfg.cache || body.tools || body.functions || (body.n && body.n > 1)) return null;
    const { stream, stream_options, user, metadata, ...rest } = body;
    return sha(JSON.stringify({ format, rest, flags: [cfg.concise, cfg.reuseCode, cfg.maxOutput, cfg.historyLimit] }));
  }
  function prune() {
    const now = Date.now();
    const entries = Object.entries(cache).filter(([, v]) => now - v.t < CACHE_TTL);
    entries.sort((a, b) => b[1].t - a[1].t);
    cache = Object.fromEntries(entries.slice(0, CACHE_MAX));
  }

  /**
   * Shrinks a chat request. Returns { body, key, hit, saved } where hit is a
   * cached answer ({ text, model, usage }) if one exists.
   * format: 'openai' (chat/completions) or 'anthropic' (messages).
   */
  async function prepare(original, { format = 'openai', noCache = false, extraSaved = 0 } = {}) {
    const body = JSON.parse(JSON.stringify(original));
    const saved = { trim: 0, reuseCode: 0, compact: 0, smartContext: extraSaved, cache: 0, history: 0 };
    const would = size(original) + extraSaved;
    stats.requests++; stats.totals.before += would;
    if (extraSaved) { stats.saved.smartContext += extraSaved; stats.hits.smartContext++; }
    const key = noCache ? null : cacheKey(original, format);
    if (key && cache[key] && Date.now() - cache[key].t < CACHE_TTL) {
      const hit = cache[key];
      saved.cache = size(body) + (hit.usage?.completion_tokens || est(hit.text));
      stats.cacheHits++; stats.hits.cache++; stats.saved.cache += saved.cache; persist('stats');
      return { body, key, hit, saved };
    }
    if (!Array.isArray(body.messages)) { stats.totals.sent += size(body); persist('stats'); return { body, key, hit: null, saved }; }
    let n = size(body);
    if (cfg.trim) {
      body.messages.forEach(m => mapText(m, trimText));
      if (typeof body.system === 'string') body.system = trimText(body.system);
      const m = size(body); saved.trim = Math.max(0, n - m); n = m;
    }
    if (cfg.reuseCode) {
      dedupeCode(body.messages);
      const m = size(body); saved.reuseCode = Math.max(0, n - m); n = m;
    }
    if (cfg.compact) saved.compact = await compact(body, format);
    if (cfg.historyLimit > 0) saved.history = limitHistory(body, format);
    const notes = [];
    if (cfg.reuseCode) notes.push('When you change code that already appears in this conversation, show only the changed parts (the changed functions, or a unified diff) with enough context to find them, not the whole file again, unless the user asks for the full file.');
    if (cfg.concise) notes.push('Answer concisely: lead with the answer, skip preamble, recaps and repetition. Go into detail only when the user asks for it.');
    if (notes.length && !JSON.stringify(body.system || body.messages[0] || '').includes(TAG)) {
      const text = `${TAG} ${notes.join(' ')}`;
      addSystem(body, text, format); stats.spent.instructions += est(text);
    }
    if (cfg.maxOutput > 0 && format === 'openai' && body.max_tokens == null && body.max_completion_tokens == null) body.max_tokens = cfg.maxOutput;
    for (const k of ['trim', 'reuseCode', 'compact', 'history']) { stats.saved[k] += saved[k]; if (saved[k] > 0) stats.hits[k]++; }
    stats.totals.sent += size(body);
    persist('stats');
    return { body, key, hit: null, saved };
  }

  function store(key, { text, model, usage }) {
    if (!key || !text || text.length > 200000) return;
    cache[key] = { t: Date.now(), text, model, usage: usage || null };
    if (Object.keys(cache).length > CACHE_MAX + 20) prune();
    persist('cache');
  }

  // ---------- replaying a cached answer in the client's format ----------
  function replay(res, hit, { format, stream, model }) {
    const id = `cache-${Date.now().toString(36)}`;
    const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    const headers = { 'x-freellm-cache': 'hit', 'x-freellm-routing-strategy': 'cache' };
    if (format === 'anthropic') {
      const msg = { id, type: 'message', role: 'assistant', model: hit.model || model, content: [{ type: 'text', text: hit.text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } };
      if (!stream) { res.writeHead(200, { ...headers, 'Content-Type': 'application/json' }); return res.end(JSON.stringify(msg)); }
      res.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev('message_start', { message: { ...msg, content: [], stop_reason: null } });
      ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: hit.text } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 0 } });
      ev('message_stop', {});
      return res.end();
    }
    const created = Math.floor(Date.now() / 1000), m = hit.model || model;
    if (!stream) {
      res.writeHead(200, { ...headers, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ id, object: 'chat.completion', created, model: m, choices: [{ index: 0, message: { role: 'assistant', content: hit.text }, finish_reason: 'stop' }], usage }));
    }
    res.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const chunk = (delta, finish) => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: m, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    chunk({ role: 'assistant', content: hit.text }, null);
    chunk({}, 'stop');
    res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: m, choices: [], usage })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  }

  return {
    prepare, store, replay,
    config: () => ({ ...cfg }),
    setConfig(patch) {
      for (const k of ['cache', 'trim', 'smartContext', 'reuseCode', 'compact', 'concise']) if (k in patch) cfg[k] = !!patch[k];
      if ('compactAt' in patch) cfg.compactAt = Math.min(100000, Math.max(1500, Number(patch.compactAt) || DEFAULTS.compactAt));
      if ('maxOutput' in patch) cfg.maxOutput = Math.min(32000, Math.max(0, Math.round(Number(patch.maxOutput) || 0)));
      if ('historyLimit' in patch) cfg.historyLimit = [0, 10, 20, 40, 80].includes(Number(patch.historyLimit)) ? Number(patch.historyLimit) : 0;
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
      return { ...cfg };
    },
    stats: () => {
      prune();
      return { ...stats, cacheEntries: Object.keys(cache).filter(k => !k.startsWith('sum:')).length, summaries: Object.keys(cache).filter(k => k.startsWith('sum:')).length };
    },
    resetStats() { stats = blankStats(); persist('stats'); },
    clearCache() { cache = {}; persist('cache'); },
    flush,
  };
}

module.exports = { createSaver, DEFAULTS };
