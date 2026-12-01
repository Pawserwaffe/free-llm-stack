// Providers & keys, managed natively through the gateway's API.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtTok = n => n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n || 0);
  let providers = []; let keys = []; let potential = {};
  let showAll = false;
  let modelCount = {};
  let bulk = null; // detected keys awaiting confirmation

  async function api(method, path, body) {
    const r = await S.api(method, path, body);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  }

  async function load() {
    const root = $('#prov-root');
    try {
      const [p, k] = await Promise.all([api('GET', '/api/keys/providers'), api('GET', '/api/keys')]);
      providers = p.providers.filter(x => x.kind === 'chat');
      keys = k;
    } catch (e) {
      root.innerHTML = `<div class="card muted">${esc(e.message)} Start the gateway on the Home page.</div>`;
      return;
    }
    S.budgetPotential().then(b => { potential = b.byPlatform || {}; render(); });
    const countModels = () => {
      modelCount = {};
      for (const m of window.stackModels?.data?.models || []) if (m.enabled && m.tier !== 'Special') modelCount[m.platform] = (modelCount[m.platform] || 0) + 1;
    };
    if (!window.stackModels?.data?.models?.length) window.stackModels?.load().then(() => { countModels(); render(); });
    countModels();
    render();
  }

  const nameOf = p => providers.find(x => x.platform === p)?.name || p;
  const keysOf = p => keys.filter(k => k.platform === p);

  function statusOf(p) {
    const ks = keysOf(p).filter(k => k.enabled);
    if (!ks.length) return { cls: 'none', text: 'Not connected' };
    if (ks.some(k => k.status === 'healthy')) return { cls: 'ok', text: ks.every(k => k.keyless) ? 'Working (no key)' : 'Connected' };
    if (ks.some(k => k.status === 'unknown')) return { cls: 'wait', text: 'Not checked yet' };
    if (ks.some(k => k.cooldowns?.length)) return { cls: 'warn', text: 'Rate-limited for now' };
    return { cls: 'bad', text: 'Key problem' };
  }

  function budgetText(p) {
    const b = potential[p];
    if (!b) return '';
    return b.tokens ? `≈${fmtTok(b.tokens)} tokens/mo` : esc(b.label || '');
  }

  function card(p, detail, opts = {}) {
    const st = statusOf(p);
    const ks = keysOf(p);
    const url = window.PROVIDER_URLS?.[p];
    const skip = window.PROVIDER_SKIP?.[p];
    const used = ks.reduce((a, k) => a + (k.monthlyUsage?.tokens || 0), 0);
    return `<div class="kcard ${st.cls}" data-p="${esc(p)}">
      <div class="kc-top">
        <div class="kc-title"><span class="kdot ${st.cls}"></span><b>${esc(nameOf(p))}</b><span class="kstat">${st.text}</span></div>
        <div class="kc-budget muted small">${[modelCount[p] ? `${modelCount[p]} models` : '', budgetText(p)].filter(Boolean).join(' · ')}</div>
      </div>
      ${detail ? `<div class="kc-detail muted small">${esc(detail)}</div>` : ''}
      ${skip ? `<div class="kc-skip small">Caution: ${esc(skip)}</div>` : ''}
      ${ks.length ? `<div class="kc-keys">${ks.map(k => `
        <div class="krow" data-id="${k.id}">
          <code>${k.keyless ? 'no key' : esc(k.maskedKey)}</code>
          <span class="muted small">${k.status === 'healthy' ? 'valid' : k.status === 'unknown' ? 'unchecked' : esc((k.lastHealthError || k.status || '').slice(0, 80))}</span>
          <span class="muted small">${fmtTok(k.monthlyUsage?.tokens)} tokens this month</span>
          <label class="mini-toggle" title="Use this key"><input type="checkbox" data-act="toggle" ${k.enabled ? 'checked' : ''}><span></span></label>
          <button class="ghost sm" data-act="check">Check</button>
          ${k.keyless ? '' : '<button class="ghost sm danger" data-act="remove">Remove</button>'}
        </div>`).join('')}</div>` : ''}
      ${opts.keyless || skip ? '' : `<div class="kc-add">
        ${url ? `<button class="ghost sm" data-act="signup">Get key <svg class="i"><use href="#i-ext"/></svg></button>` : ''}
        <input type="password" placeholder="Paste ${esc(nameOf(p))} API key" spellcheck="false" autocomplete="off">
        <button class="ghost sm accent" data-act="add">${ks.some(k => !k.keyless) ? 'Add another' : 'Add key'}</button>
      </div>`}
      ${used ? `<div class="muted small">Used this month: ${fmtTok(used)} tokens</div>` : ''}
    </div>`;
  }

  // ---------- extra sources (custom endpoints) ----------
  const NOT_CHAT = /embed|whisper|tts|ocr|rerank|flux|image|video|kokoro|chatterbox|bge-|guard|kling|decider|harrier|speech/i;
  const extraKey = src => keys.find(k => k.platform === 'custom' && (k.baseUrl || '').replace(/\/$/, '') === src.base);
  function extraHtml() {
    const q = ($('#prov-search')?.value || '').trim().toLowerCase();
    const list = (window.EXTRA_SOURCES || []).filter(s => !q || `${s.name} ${s.id}`.toLowerCase().includes(q));
    if (!list.length) return '';
    return `<div class="pgroup"><div class="pgroup-head"><h3>Extra free sources</h3><span class="muted small">Not built into the engine; added for you.</span></div>
      <div class="kcards">${list.map(s => {
        const k = extraKey(s);
        const n = keys.filter(x => x.platform === 'custom' && (x.baseUrl || '').replace(/\/$/, '') === s.base).length;
        const st = k ? (k.status === 'healthy' ? { cls: 'ok', text: 'Connected' } : k.status === 'unknown' ? { cls: 'wait', text: 'Not checked yet' } : { cls: 'bad', text: 'Key problem' }) : { cls: 'none', text: 'Not connected' };
        return `<div class="kcard ${st.cls}" data-x="${esc(s.id)}">
          <div class="kc-top"><div class="kc-title"><span class="kdot ${st.cls}"></span><b>${esc(s.name)}</b><span class="kstat">${st.text}</span></div>
          <div class="kc-budget muted small">${k ? `${n} key${n > 1 ? 's' : ''}` : ''}</div></div>
          <div class="kc-detail muted small">${esc(s.detail)}</div>
          ${k ? `<div class="krow"><code>${esc(k.maskedKey)}</code><span class="muted small">${esc(k.status === 'healthy' ? 'valid' : k.status)}</span><button class="ghost sm danger" data-xact="remove" data-id="${k.id}">Remove</button></div>` : `
          <div class="kc-add"><button class="ghost sm" data-xact="signup">Get key <svg class="i"><use href="#i-ext"/></svg></button>
            <input type="password" placeholder="Paste ${esc(s.name)} key" spellcheck="false" autocomplete="off">
            <button class="ghost sm accent" data-xact="add">Add key</button></div>`}
        </div>`;
      }).join('')}</div></div>`;
  }
  // ---------- your own custom providers ----------
  const knownBases = () => new Set((window.EXTRA_SOURCES || []).map(s => s.base));
  function customHtml() {
    const mine = keys.filter(k => k.platform === 'custom' && !knownBases().has((k.baseUrl || '').replace(/\/$/, '')));
    return `<div class="pgroup"><div class="pgroup-head"><h3>Custom providers</h3><span class="muted small">Any OpenAI-compatible API, including local Ollama or LM Studio.</span></div>
      ${mine.length ? `<div class="kcards" style="margin-bottom:12px">${mine.map(k => `<div class="kcard ${k.status === 'healthy' ? 'ok' : k.status === 'unknown' ? 'wait' : 'bad'}">
        <div class="kc-top"><div class="kc-title"><span class="kdot ${k.status === 'healthy' ? 'ok' : k.status === 'unknown' ? 'wait' : 'bad'}"></span><b>${esc(k.label || 'Custom')}</b><span class="kstat">${k.status === 'healthy' ? 'Connected' : k.status === 'unknown' ? 'Not checked yet' : 'Problem'}</span></div>
        <div class="kc-budget muted small">${esc((k.models || []).length ? `${k.models.length} models` : '')}</div></div>
        <div class="kc-detail muted small"><code>${esc(k.baseUrl || '')}</code></div>
        <div class="row"><button class="ghost sm danger" data-cact="remove" data-id="${k.id}">Remove</button></div></div>`).join('')}</div>` : ''}
      <div class="card custom-form">
        <div class="cf-grid">
          <label>Name<input type="text" id="cf-name" placeholder="e.g. My Ollama" spellcheck="false"></label>
          <label>Base URL<input type="text" id="cf-url" placeholder="https://api.example.com/v1" spellcheck="false"></label>
          <label>API key<input type="password" id="cf-key" placeholder="Leave empty for local servers" spellcheck="false" autocomplete="off"></label>
          <label>Models to add<select id="cf-filter"><option value="all">All chat models</option><option value="suffix">Only ids ending in :free</option></select></label>
        </div>
        <div class="row" style="margin-top:12px"><button class="primary" id="cf-add">Add provider</button>
          <button class="ghost sm" data-fill="http://127.0.0.1:11434/v1|Ollama (local)">Ollama</button>
          <button class="ghost sm" data-fill="http://127.0.0.1:1234/v1|LM Studio (local)">LM Studio</button></div>
        <p class="muted small" style="margin-top:10px">Only add APIs you trust. Paid APIs may charge you; this app can't see their billing.</p>
      </div></div>`;
  }
  function wireCustom(root) {
    root.querySelectorAll('[data-fill]').forEach(b => b.onclick = () => { const [u, n] = b.dataset.fill.split('|'); $('#cf-url').value = u; $('#cf-name').value = n; });
    root.querySelectorAll('[data-cact=remove]').forEach(b => b.onclick = async () => {
      if (!confirm('Remove this custom provider and its models?')) return;
      await api('DELETE', `/api/keys/${b.dataset.id}`).catch(e => toast(e.message, 'bad'));
      toast('Removed'); load(); window.stackModels?.load();
    });
    $('#cf-add').onclick = () => {
      const name = $('#cf-name').value.trim(), base = $('#cf-url').value.trim().replace(/\/+$/, ''), key = $('#cf-key').value.trim();
      if (!/^https?:\/\/.+/i.test(base)) return toast('Enter a base URL starting with http:// or https://', 'bad');
      addExtra({ name: name || new URL(base).hostname, base, free: $('#cf-filter').value, group: 'Custom' }, key, $('#cf-add'));
    };
  }

  async function addExtra(src, key, btn) {
    btn.disabled = true; btn.textContent = 'Finding models…';
    try {
      const d = await api('POST', '/api/keys/custom/discover-models', { baseUrl: src.base, ...(key ? { apiKey: key } : {}) });
      let models = (d.models || []).filter(m => !NOT_CHAT.test(m.id));
      if (src.free === 'suffix') models = models.filter(m => /:free$/i.test(m.id));
      if (!models.length) throw new Error('No free chat models found with that key.');
      btn.textContent = 'Adding…';
      await api('POST', '/api/keys/custom', {
        baseUrl: src.base, ...(key ? { apiKey: key } : {}), label: src.name, groupLabel: src.group || 'Extra free sources',
        models: models.slice(0, 100).map(m => ({ model: m.id, ...(m.supportsTools != null ? { supportsTools: m.supportsTools } : {}), ...(m.supportsVision != null ? { supportsVision: m.supportsVision } : {}) })),
      });
      toast(`${src.name}: added ${Math.min(models.length, 100)} free models`, 'good');
      await api('POST', '/api/health/check-all').catch(() => {});
    } catch (e) { toast(`${src.name}: ${e.message}`, 'bad'); }
    await load(); window.stackModels?.load();
  }
  function wireExtra(root) {
    root.querySelectorAll('[data-x]').forEach(el => {
      const src = window.EXTRA_SOURCES.find(s => s.id === el.dataset.x);
      el.querySelector('[data-xact=signup]')?.addEventListener('click', () => S.openExternal(src.signup));
      const btn = el.querySelector('[data-xact=add]'), input = el.querySelector('.kc-add input');
      const go = () => { const v = input.value.trim(); if (!v) return toast('Paste the key first', 'bad'); addExtra(src, v, btn); };
      btn?.addEventListener('click', go);
      input?.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      el.querySelector('[data-xact=remove]')?.addEventListener('click', async e => {
        if (!confirm(`Remove ${src.name} and its models from the gateway?`)) return;
        await api('DELETE', `/api/keys/${e.target.dataset.id}`).catch(err => toast(err.message, 'bad'));
        toast(`${src.name} removed`); load(); window.stackModels?.load();
      });
    });
  }

  function bulkHtml() {
    const rows = bulk ? bulk.keys.map((k, i) => {
      const ok = k.detectedPlatform && !k.isDuplicate;
      const note = k.isDuplicate ? 'already added' : k.detectedPlatform ? '' : 'not recognised';
      return `<label class="bulk-row${ok ? '' : ' off'}"><input type="checkbox" data-i="${i}" ${ok ? 'checked' : 'disabled'}>
        <b>${esc(k.detectedPlatform ? nameOf(k.detectedPlatform) : 'Unknown')}</b><span class="muted small">${esc(k.keyName || '')}</span>
        <code>${esc(k.keyValue.slice(0, 4))}…${esc(k.keyValue.slice(-4))}</code><span class="muted small">${note}</span></label>`;
    }).join('') : '';
    return `<details class="card more bulk"${bulk ? ' open' : ''}>
      <summary>Paste many keys at once</summary>
      <p class="muted small">One per line, like <code>GROQ_API_KEY=gsk_…</code>. Providers are detected automatically.</p>
      <textarea id="bulk-text" rows="5" spellcheck="false" autocomplete="off" placeholder="GROQ_API_KEY=…&#10;GEMINI_API_KEY=…&#10;OPENROUTER_API_KEY=…"></textarea>
      <div class="row" style="margin-top:10px"><button class="ghost" id="bulk-preview">Detect keys</button>${bulk ? '<button class="primary" id="bulk-import">Add selected</button><button class="ghost" id="bulk-cancel">Cancel</button>' : ''}</div>
      ${bulk ? `<div class="bulk-list">${rows || '<p class="muted small">No keys found in that text.</p>'}${bulk.skipped?.length ? `<p class="muted small">${bulk.skipped.length} line(s) skipped.</p>` : ''}</div>` : ''}
    </details>`;
  }

  function wireBulk(root) {
    $('#bulk-preview').onclick = async () => {
      const text = $('#bulk-text').value;
      if (!text.trim()) return toast('Paste some keys first', 'bad');
      const r = await S.keysBulkPreview(text);
      if (!r.ok) return toast(r.error, 'bad');
      bulk = r.data; render();
      toast(`Found ${bulk.keys.length} key${bulk.keys.length === 1 ? '' : 's'}`);
    };
    $('#bulk-cancel')?.addEventListener('click', () => { bulk = null; render(); });
    $('#bulk-import')?.addEventListener('click', async () => {
      const picked = [...root.querySelectorAll('.bulk-list input:checked')].map(i => bulk.keys[Number(i.dataset.i)]);
      if (!picked.length) return toast('Nothing selected', 'bad');
      $('#bulk-import').disabled = true; $('#bulk-import').textContent = 'Adding…';
      try {
        const r = await api('POST', '/api/keys/import-selected', { keys: picked.map(k => ({ keyName: k.keyName, keyValue: k.keyValue, platform: k.detectedPlatform })) });
        bulk = null;
        toast(`Added ${r?.imported ?? picked.length} key${picked.length === 1 ? '' : 's'}. Checking them…`, 'good');
        await api('POST', '/api/health/check-all').catch(() => {});
      } catch (e) { toast(e.message, 'bad'); }
      await load(); window.stackModels?.load();
    });
  }

  function render() {
    const root = $('#prov-root');
    // keep anything the user has typed across re-renders
    const keep = {};
    root.querySelectorAll('input[id], textarea[id], select[id]').forEach(el => { if (el.id !== 'prov-search') keep[el.id] = el.value; });
    root.querySelectorAll('.kcard[data-p] .kc-add input, .kcard[data-x] .kc-add input').forEach(el => { const c = el.closest('.kcard'); keep[`card:${c.dataset.p || c.dataset.x}`] = el.value; });
    const restore = () => {
      for (const [id, v] of Object.entries(keep)) {
        if (id.startsWith('card:')) { const n = id.slice(5); const el = root.querySelector(`.kcard[data-p="${CSS.escape(n)}"] .kc-add input, .kcard[data-x="${CSS.escape(n)}"] .kc-add input`); if (el) el.value = v; }
        else { const el = document.getElementById(id); if (el && v) el.value = v; }
      }
    };
    queueMicrotask(restore);
    const q = ($('#prov-search')?.value || '').trim().toLowerCase();
    const curated = new Set(window.PROVIDER_GROUPS.flatMap(g => g.items.map(i => i.p)));
    const match = p => !q || `${p} ${nameOf(p)}`.toLowerCase().includes(q);
    const connected = providers.filter(p => keysOf(p.platform).some(k => k.enabled && !k.keyless)).length;
    const problems = keys.filter(k => k.enabled && !['healthy', 'unknown'].includes(k.status)).length;
    const others = providers.filter(p => !curated.has(p.platform) && match(p.platform))
      .sort((a, b) => (modelCount[b.platform] || 0) - (modelCount[a.platform] || 0) || a.name.localeCompare(b.name));

    root.innerHTML = `
      <div class="prov-bar">
        <div><b>${connected}</b> providers connected with your keys · <b>${keys.filter(k => k.keyless && k.enabled).length}</b> no-key providers on${problems ? ` · <span class="warn">${problems} key${problems > 1 ? 's' : ''} need attention</span>` : ''}</div>
        <div class="row"><input type="text" id="prov-search" placeholder="Search providers…" value="${esc(q)}" spellcheck="false"><button class="ghost sm" id="prov-checkall">Check all keys</button></div>
      </div>
      ${bulkHtml()}
      ${window.PROVIDER_GROUPS.map(g => {
        const items = g.items.filter(i => providers.some(p => p.platform === i.p) && match(i.p));
        if (!items.length) return '';
        return `<div class="pgroup"><div class="pgroup-head"><h3>${esc(g.title)}</h3><span class="muted small">${esc(g.note)}</span></div>
          <div class="kcards">${items.map(i => card(i.p, i.detail, { keyless: g.keyless })).join('')}</div></div>`;
      }).join('')}
      ${extraHtml()}
      ${customHtml()}
      <div class="pgroup"><div class="pgroup-head"><h3>All other providers (${others.length})</h3>
        <span class="muted small">Ranked by models in your catalog.</span>
        <button class="ghost sm" id="prov-toggle-all">${showAll || q ? 'Hide' : 'Show'}</button></div>
        ${showAll || q ? `<div class="kcards">${others.map(p => card(p.platform, '', { keyless: p.keyless })).join('')}</div>` : ''}
      </div>`;

    const search = $('#prov-search');
    search.oninput = () => { const pos = search.selectionStart; render(); const s2 = $('#prov-search'); s2.focus(); s2.setSelectionRange(pos, pos); };
    $('#prov-toggle-all').onclick = () => { showAll = !showAll; render(); };
    $('#prov-checkall').onclick = async () => {
      toast('Checking every key…');
      try { await api('POST', '/api/health/check-all'); } catch (e) { toast(e.message, 'bad'); }
      await load(); toast('Key check finished', 'good');
    };
    root.querySelectorAll('.kcard').forEach(el => wireCard(el));
    wireBulk(root);
    wireExtra(root);
    wireCustom(root);
    $('#step-keys')?.classList.toggle('done', connected > 0);
  }

  function wireCard(el) {
    const p = el.dataset.p;
    el.querySelector('[data-act=signup]')?.addEventListener('click', () => S.openExternal(window.PROVIDER_URLS[p]));
    const addBtn = el.querySelector('[data-act=add]');
    const input = el.querySelector('.kc-add input');
    const add = async () => {
      const key = input.value.trim();
      if (!key) return toast('Paste the key first', 'bad');
      addBtn.disabled = true; addBtn.textContent = 'Adding…';
      try {
        const created = await api('POST', '/api/keys', { platform: p, key });
        input.value = '';
        addBtn.textContent = 'Checking…';
        const chk = await api('POST', `/api/health/check/${created.id}`).catch(() => null);
        toast(chk?.status === 'healthy' ? `${nameOf(p)} key is valid` : `${nameOf(p)} key saved, but the check said: ${chk?.status || 'unknown'}`, chk?.status === 'healthy' ? 'good' : 'bad');
      } catch (e) { toast(e.message, 'bad'); }
      await load();
      window.stackModels?.load();
    };
    addBtn?.addEventListener('click', add);
    input?.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    el.querySelectorAll('.krow').forEach(row => {
      const id = row.dataset.id;
      row.querySelector('[data-act=check]').onclick = async () => {
        row.querySelector('[data-act=check]').textContent = '…';
        const r = await api('POST', `/api/health/check/${id}`).catch(e => ({ status: e.message }));
        toast(r.status === 'healthy' ? 'Key is valid' : `Check result: ${r.status}`, r.status === 'healthy' ? 'good' : 'bad');
        load();
      };
      row.querySelector('[data-act=toggle]').onchange = async e => {
        await api('PATCH', `/api/keys/${id}`, { enabled: e.target.checked }).catch(err => toast(err.message, 'bad'));
        load();
      };
      row.querySelector('[data-act=remove]')?.addEventListener('click', async () => {
        if (!confirm(`Remove this ${nameOf(p)} key from the gateway?`)) return;
        await api('DELETE', `/api/keys/${id}`).catch(err => toast(err.message, 'bad'));
        toast('Key removed'); load(); window.stackModels?.load();
      });
    });
  }

  window.stackKeys = { load };
  document.querySelector('[data-page=providers]').addEventListener('click', load);
  S.onState(s => { if (s.state === 'running' || s.state === 'external') load(); });
})();
