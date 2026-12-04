// Ledger (every request) and Transparency (promises, data flow, free-only check).
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n || 0);
  const money = v => v < 0.01 && v > 0 ? `$${v.toFixed(4)}` : `$${(v || 0).toFixed(2)}`;
  const api = async (m, p) => { const r = await S.api(m, p); if (!r.ok) throw new Error(r.error); return r.data; };
  const isActive = id => document.querySelector(`#page-${id}`)?.classList.contains('active');

  // Price per request at the provider's list price (what it would cost without the free tier).
  function listValue(row) {
    const m = (window.stackModels?.data?.models || []).find(x => x.platform === row.platform && x.id === row.modelId);
    if (!m || (!m.paidIn && !m.paidOut)) return 0;
    return (row.inputTokens * m.paidIn + row.outputTokens * m.paidOut) / 1e6;
  }
  const appName = r => {
    const a = r.clientAgent && r.clientAgent !== 'unknown' ? r.clientAgent : '';
    if (a) return a;
    const ua = String(r.clientUserAgent || '');
    if (/claude-cli|claude-code/i.test(ua)) return 'Claude Code';
    if (/^node$/i.test(ua)) return 'This app / relay';
    return ua.split(/[\s/]/)[0] || 'unknown';
  };

  // ---------------- Ledger ----------------
  let rows = [];
  async function loadLedger() {
    const range = $('#led-range').value, status = $('#led-status').value;
    try {
      const d = await api('GET', `/api/analytics/requests?range=${range}&limit=500${status ? `&status=${status}` : ''}`);
      rows = d.rows; renderLedger(d.total);
    } catch (e) {
      $('#led-table').innerHTML = `<tbody><tr><td class="empty">${esc(e.message)} Start the gateway on Home.</td></tr></tbody>`;
      $('#led-stats').innerHTML = '';
    }
  }
  function renderLedger(total) {
    const q = $('#led-search').value.trim().toLowerCase();
    const list = rows.filter(r => !q || `${r.platform} ${r.modelId} ${appName(r)}`.toLowerCase().includes(q));
    const ok = rows.filter(r => r.status === 'success').length;
    const tin = rows.reduce((a, r) => a + (r.inputTokens || 0), 0), tout = rows.reduce((a, r) => a + (r.outputTokens || 0), 0);
    const value = rows.reduce((a, r) => a + listValue(r), 0);
    $('#led-stats').innerHTML = `
      <div><b>${total}</b><span>requests in range</span></div>
      <div><b>${rows.length ? Math.round((ok / rows.length) * 100) : 0}%</b><span>succeeded</span></div>
      <div><b>${fmt(tin + tout)}</b><span>tokens in + out</span></div>
      <div class="paid"><b>$0.00</b><span>you paid</span></div>
      <div><b>${money(value)}</b><span>list-price value</span></div>`;
    $('#led-table').innerHTML = `<thead><tr><th>Time</th><th>App</th><th>Provider</th><th>Model</th><th>Tokens in / out</th><th>Speed</th><th>Result</th><th>Cost</th></tr></thead>
      <tbody>${list.map(r => {
        const v = listValue(r);
        const t = new Date(r.createdAt);
        return `<tr>
          <td class="num small" title="${esc(t.toLocaleString())}">${t.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })} ${t.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })}</td>
          <td>${esc(appName(r))}</td>
          <td><span class="prov on">${esc(r.platform)}</span></td>
          <td class="m-id led-model" title="${esc(r.modelId)}${r.requestedModel ? ` (asked for ${esc(r.requestedModel)})` : ''}">${esc(r.modelId)}</td>
          <td class="num">${fmt(r.inputTokens)} / ${fmt(r.outputTokens)}</td>
          <td class="num">${(r.latencyMs / 1000).toFixed(1)}s</td>
          <td>${r.attemptCount > 1 ? `<span class="cap" title="Failed over ${r.attemptCount - 1} time(s) before this answer">${r.attemptCount}×</span>` : ''}${r.status === 'success' ? '<span class="res ok">ok</span>' : `<span class="res bad" title="${esc(r.error || '')}">${esc(r.status)}</span>`}</td>
          <td class="num cost" title="${v ? `Would cost ${money(v)} at the provider's list price` : 'No list price published'}">$0.00${v ? `<em>${money(v)} value</em>` : ''}</td>
        </tr>`;
      }).join('') || '<tr><td colspan="8" class="empty">No requests in this range yet.</td></tr>'}</tbody>`;
  }
  function exportCsv() {
    const head = ['time', 'app', 'provider', 'model', 'requested_model', 'input_tokens', 'output_tokens', 'latency_ms', 'status', 'error', 'cost_usd', 'list_price_value_usd'];
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [head.join(','), ...rows.map(r => [r.createdAt, appName(r), r.platform, r.modelId, r.requestedModel, r.inputTokens, r.outputTokens, r.latencyMs, r.status, r.error, '0.00', listValue(r).toFixed(6)].map(q).join(','))];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' }));
    a.download = `free-llm-stack-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`Exported ${rows.length} requests`, 'good');
  }
  ['#led-range', '#led-status'].forEach(s => $(s).addEventListener('change', loadLedger));
  $('#led-search').addEventListener('input', () => renderLedger(rows.length));
  $('#led-refresh').onclick = loadLedger;
  $('#led-csv').onclick = exportCsv;
  setInterval(() => { if (isActive('ledger') && $('#led-live').checked) loadLedger(); }, 5000);
  document.querySelector('[data-page=ledger]').addEventListener('click', loadLedger);

  // ---------------- Transparency ----------------
  // Only practices backed by the engine's provider notes are marked "documented".
  const KNOWN_PRACTICES = {
    kilo: { v: true, t: 'Prompts and outputs on its anonymous free routes are logged and may be used for training (per the gateway engine\'s provider notes).' },
    aihorde: { v: true, t: 'Requests are processed by volunteer-run machines in a public queue (per the gateway engine\'s provider notes). Don\'t send anything private.' },
    halx: { v: false, t: 'Used only for Smart-auto routing decisions: it receives short excerpts of each request. Its data policy isn\'t verified here.' },
    aisense: { v: false, t: 'Used only for Smart-auto routing decisions: it receives short excerpts of each request. Its data policy isn\'t verified here.' },
  };
  const NOT_MODEL_PROVIDERS = new Set(['halx', 'aisense', 'tanod', 'classifierdev', 'keenable', 'parallel']);
  const PAID_PATTERN = /402|payment|billing|insufficient (balance|funds|credit)|credit balance/i;

  async function loadTrust() {
    const facts = await S.trustFacts();
    let keys = [], providers = [], errs = [], total = 0;
    try {
      [keys, providers] = await Promise.all([api('GET', '/api/keys'), api('GET', '/api/keys/providers').then(d => d.providers)]);
      const failed = await api('GET', '/api/analytics/requests?range=30d&limit=500&status=error');
      errs = failed.rows.filter(r => PAID_PATTERN.test(r.error || ''));
      total = (await api('GET', '/api/analytics/requests?range=all&limit=1')).total;
    } catch {}
    const models = window.stackModels?.data?.models || [];
    const nameOf = p => providers.find(x => x.platform === p)?.name || p;
    const onPlatforms = [...new Set(keys.filter(k => k.enabled).map(k => k.platform))];
    const realKeyPlatforms = [...new Set(keys.filter(k => k.enabled && !k.keyless).map(k => k.platform))];
    const smartAuto = facts.routing === 'decision';

    // Free-only check
    const withPaidTier = realKeyPlatforms.map(p => {
      const ms = models.filter(m => m.platform === p && (m.paidIn || m.paidOut));
      return ms.length ? { p, maxIn: Math.max(...ms.map(m => m.paidIn)), maxOut: Math.max(...ms.map(m => m.paidOut)) } : null;
    }).filter(Boolean);
    const checks = [
      { ok: true, t: 'This app never charges you', d: 'Free and open source (MIT). There is no paid plan or checkout anywhere in it, and the optional account is free.' },
      { ok: true, t: 'Only free-tier routes are used', d: `The engine's catalog lists only free-tier routes and recurring free credits (${models.filter(m => m.enabled).length} enabled right now). Paid-only models are never added.` },
      { ok: errs.length === 0, t: errs.length ? `${errs.length} request${errs.length > 1 ? 's' : ''} hit a payment or credit limit (last 30 days)` : 'No request hit a payment or credit limit (last 30 days)',
        d: errs.length ? `Providers involved: ${[...new Set(errs.map(e => nameOf(e.platform)))].join(', ')}. The gateway fails over to other free routes when this happens.` : 'Checked against the ledger.' },
      { ok: withPaidTier.length === 0, warn: true,
        t: withPaidTier.length ? 'Check billing on these provider accounts' : 'No connected provider can bill you through this app',
        d: withPaidTier.length
          ? `These providers also sell paid usage. If you have added a payment method to your account there, they could bill usage beyond the free quota. This app never adds payment methods, but it can't see your provider's billing settings. Keep these accounts card-free to stay at $0: ${withPaidTier.map(x => `<b>${esc(nameOf(x.p))}</b> (list price up to $${x.maxIn}/$${x.maxOut} per 1M tokens in/out)`).join(', ')}.`
          : 'You only use no-key providers or providers without a paid tier.' },
    ];
    $('#guard').innerHTML = checks.map(c => `<div class="check-row ${c.ok ? 'c-ok' : c.warn ? 'c-warn' : 'c-bad'}"><span class="ck"></span><div><b>${c.t}</b><p>${c.d}</p></div></div>`).join('');
    const passing = checks.filter(c => c.ok).length;
    $('#guard-sum').textContent = `${passing} of ${checks.length} checks clear`;

    // Promises
    const promises = [
      { t: '100% free', d: 'No paid plan, no paid routes, no checkout. The only optional spend we ever mention (OpenRouter\'s top-up) is labelled as not free.', ok: true },
      { t: 'No ads, no profit', d: 'Free LLM Stack shows no ads and earns nothing. Optional Freebuff is ad-supported by Freebuff itself; we only launch it and get nothing from its ads.', ok: true },
      { t: 'No telemetry', d: 'The app sends no analytics, usage pings or crash reports. Signing in is optional and only used for end-to-end encrypted sync.', ok: true },
      { t: 'Every request saved locally', d: `${total} request${total === 1 ? '' : 's'} saved on this PC so far, all visible in the Ledger and exportable as CSV.`, ok: true, go: 'ledger' },
      { t: 'Keys stay on this PC', d: 'Provider keys are stored encrypted (AES-256-GCM) in the local gateway database. The gateway and relay listen only on this PC.', ok: true },
      { t: 'You see what leaves', d: 'Every outside destination is listed below, with exactly what is sent and how to turn it off.', ok: true },
      { t: 'Open source', d: 'Every component and its license is listed at the bottom of this page.', ok: true },
    ];
    $('#trust-promise').innerHTML = promises.map(p => `<div class="promise-card"${p.go ? ` data-goto="${p.go}"` : ''}><span class="pc-mark"><svg class="i"><use href="#i-shield"/></svg></span><b>${p.t}</b><p>${p.d}</p></div>`).join('');

    // Data flow
    const flow = [
      { dest: `Model providers you use${onPlatforms.filter(p => !NOT_MODEL_PROVIDERS.has(p)).length ? `: ${onPlatforms.filter(p => !NOT_MODEL_PROVIDERS.has(p)).map(nameOf).join(', ')}` : ''}`, when: 'Each request an app sends', what: 'The prompt and conversation, plus your key for that provider', ctl: 'Turn keys off on Providers & keys' },
      { dest: 'Routing decision models (HAL-X, AI SENSE, Cloudflare Clef and similar)', when: smartAuto ? 'Once per user turn: Smart auto is ON' : 'Not used: Smart auto is off', what: 'Up to the first 400 characters of the system prompt and 1,600 of the latest message', ctl: smartAuto ? '<button class="ghost sm" data-goto="smart">Change routing mode</button>' : 'Off', hot: smartAuto },
      { dest: 'api.freellmapi.co (model catalog)', when: 'About every 12 hours', what: 'Nothing about you or your prompts. It downloads the signed list of free models.', ctl: 'Built into the engine' },
      { dest: 'Provider status checks', when: 'Key checks about every 5 minutes; quota, cooldown and model-list checks less often', what: 'Validation, quota or model-list calls to your own providers using your key. Never your prompts.', ctl: 'Disable or remove the key' },
      { dest: 'GitHub (engine release check)', when: 'Off by default', what: 'Only asks GitHub for the latest engine version, and only if you turn it on in the advanced console', ctl: 'Off' },
      { dest: 'Handoff briefings (through your gateway)', when: 'When a handoff is written for a project', what: 'That project\'s recent AI activity, sent to a free model', ctl: 'Per-project switches on Shared context' },
      { dest: 'Web search (your gateway\'s search engines, or DuckDuckGo), then the top result pages', when: 'Only for chat messages sent with Web switched on', what: 'The text of that message as the search query. The app then downloads the top few pages like a browser would, without cookies.', ctl: 'Leave Web off in the chat box' },
      { dest: 'Speech-to-text provider (through your gateway)', when: 'Only when you use the microphone button', what: 'The recording, to turn it into text', ctl: 'Don\'t use the microphone' },
      { dest: 'Your documents (Docs in chat)', when: 'Only for chat messages sent with Docs switched on', what: 'The folder is read and searched on this PC. Only the few matching excerpts are added to that message for the model.', ctl: 'Leave Docs off in the chat box' },
      { dest: 'Freebuff (optional coding agent)', when: window.stackFreebuff?.on() ? 'Only while you use it' : 'Never: Freebuff is off', what: 'Your prompts and code go to Freebuff\'s own service under its terms. Freebuff shows ads in its own app to pay for its free models; Free LLM Stack earns nothing from them. It sends anonymous error reports (PostHog). The first launch downloads its client.', ctl: window.stackFreebuff?.on() ? 'Turn it off in Settings' : 'Off (turn on in Settings)' },
      { dest: 'Your browser', when: 'When you click a "Get key" or other external link', what: 'Opens the page in your browser; the app sends nothing itself', ctl: 'Just don\'t click' },
    ];
    $('#trust-flow').innerHTML = `<thead><tr><th>Destination</th><th>When</th><th>What is sent</th><th>Control</th></tr></thead><tbody>${flow.map(f => `<tr class="${f.hot ? 'hot' : ''}"><td><b>${esc(f.dest)}</b></td><td>${esc(f.when)}</td><td>${esc(f.what)}</td><td class="small">${f.ctl.startsWith('<') ? f.ctl : esc(f.ctl)}</td></tr>`).join('')}
      <tr class="nothing"><td><b>Anywhere else</b></td><td>Never</td><td>The app has no analytics, tracking or update pings of its own</td><td class="small">—</td></tr></tbody>`;

    // Provider practices
    const shown = onPlatforms.filter(p => !['keenable', 'parallel'].includes(p));
    $('#trust-providers').innerHTML = shown.length ? `<div class="practices">${shown.map(p => {
      const url = window.PROVIDER_URLS?.[p]; const origin = url ? new URL(url).origin : '';
      const k = KNOWN_PRACTICES[p];
      return `<div class="practice"><div class="pr-head"><b>${esc(nameOf(p))}</b>${k?.v ? '<span class="badge">documented</span>' : '<span class="badge">not verified</span>'}</div>
        <p>${esc(k?.t || 'This app has no verified information about how this provider handles prompts. Assume free-tier prompts may be logged, and read their terms.')}</p>
        ${origin ? `<button class="ghost sm" data-ext="${esc(origin)}">Their site <svg class="i"><use href="#i-ext"/></svg></button>` : ''}</div>`;
    }).join('')}</div>` : '<p class="muted small">No providers are on yet.</p>';

    // Paths and licenses
    $('#trust-paths').innerHTML = Object.entries({ 'App data': facts.paths.app, 'Gateway database & keys': facts.paths.gateway, 'Shared context': facts.paths.context })
      .map(([k, v]) => `<div class="path"><span>${k}</span><code>${esc(v)}</code><button class="ghost sm" data-open="${esc(v)}">Open</button></div>`).join('');
    $('#trust-paths').querySelectorAll('[data-open]').forEach(b => b.onclick = () => S.openPath(b.dataset.open));
    $('#trust-licenses').innerHTML = facts.licenses.map(l => `<div class="lic"><b>${esc(l.name)}</b><span class="muted small">${esc(l.note)}</span><span class="badge">${esc(l.license)}</span>${l.url ? `<button class="ghost sm" data-ext="${esc(l.url)}">Source <svg class="i"><use href="#i-ext"/></svg></button>` : ''}</div>`).join('')
      + `<p class="muted small" style="margin-top:10px">Free LLM Stack ${esc(facts.version)} · Electron ${esc(facts.electron)}</p>`;
  }
  $('#trust-export').onclick = async () => { const r = await S.trustExport(); if (r.ok) toast(`Exported to ${r.path}`, 'good'); };
  $('#trust-wipe').onclick = async () => { const r = await S.trustWipe(); if (r.ok) { toast('Local history deleted', 'good'); loadTrust(); } };
  document.querySelector('[data-page=trust]').addEventListener('click', loadTrust);
  window.stackTrust = { loadTrust, loadLedger };
})();
