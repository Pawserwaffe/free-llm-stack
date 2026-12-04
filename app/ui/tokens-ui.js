const EXT_ICON = ' <svg class="i"><use href="#i-ext"/></svg>';
// Tokens page: live allowance, usage, potential, and more ways to get tokens.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = n => n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${Math.round(n / 1e6)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n || 0));
  const api = async (m, p, b) => { const r = await S.api(m, p, b); if (!r.ok) throw new Error(r.error); return r.data; };

  async function load() {
    let freeTier, keys, summary, providers, potential, hw, ollama;
    try {
      [freeTier, keys, summary, providers] = await Promise.all([
        api('GET', '/api/free-tier'), api('GET', '/api/keys'),
        api('GET', '/api/analytics/summary?range=30d'), api('GET', '/api/keys/providers'),
      ]);
    } catch (e) {
      $('#tok-hero').innerHTML = `<div class="card muted">${esc(e.message)} Start the gateway on the Home page.</div>`;
      return;
    }
    [potential, hw, ollama] = await Promise.all([S.budgetPotential(), S.hardware(), S.ollamaDetect()]);
    const pot = potential.byPlatform || {};
    const nameOf = p => providers.providers.find(x => x.platform === p)?.name || p;

    // What you have now (documented, pool-deduplicated, scaled by key count).
    const have = freeTier.pools.reduce((a, p) => a + (p.documentedBudget || 0), 0);
    const reqLimited = freeTier.pools.filter(p => !p.documentedBudget).map(p => p.platform);
    // What the curated checklist could add.
    const curated = window.PROVIDER_GROUPS.flatMap(g => g.items.map(i => i.p));
    const possible = curated.reduce((a, p) => a + (pot[p]?.tokens || 0), 0);
    const usedMonth = keys.reduce((a, k) => a + (k.monthlyUsage?.tokens || 0), 0);
    const used30 = (summary.totalInputTokens || 0) + (summary.totalOutputTokens || 0);

    $('#tok-hero').innerHTML = `
      <div class="hero-stat"><span>Free allowance now</span><b>${fmt(have)}</b><em>tokens/month documented${reqLimited.length ? `, plus ${new Set(reqLimited).size} request-limited providers` : ''}</em></div>
      <div class="hero-stat"><span>If you connect the whole checklist</span><b>≈${fmt(possible)}+</b><em>documented, plus request-limited ones (realistic total: a few hundred million to ~1B)</em></div>
      <div class="hero-stat"><span>Used this month</span><b>${fmt(usedMonth)}</b><em>${fmt(used30)} in the last 30 days · ${summary.totalRequests || 0} requests</em></div>`;

    const byProv = {};
    for (const k of keys) byProv[k.platform] = (byProv[k.platform] || 0) + (k.monthlyUsage?.tokens || 0);
    const top = Object.entries(byProv).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const max = top[0]?.[1] || 1;
    $('#tok-usage').innerHTML = `
      <div class="ustats">
        <div><b>${summary.totalRequests || 0}</b><span>requests · 30d</span></div>
        <div><b>${fmt(summary.totalInputTokens)}</b><span>input tokens</span></div>
        <div><b>${fmt(summary.totalOutputTokens)}</b><span>output tokens</span></div>
        <div><b>${summary.totalRequests ? Math.round((summary.successRate || 0) * (summary.successRate <= 1 ? 100 : 1)) + '%' : '—'}</b><span>succeeded</span></div>
      </div>
      ${top.length ? top.map(([p, v]) => `<div class="ubar"><span>${esc(nameOf(p))}</span><div><i style="width:${(v / max) * 100}%"></i></div><b>${fmt(v)}</b></div>`).join('')
        : '<p class="muted small">No usage yet this month.</p>'}`;

    const pools = freeTier.pools.slice().sort((a, b) => (b.documentedBudget || 0) - (a.documentedBudget || 0));
    const grouped = {};
    for (const p of pools) (grouped[p.platform] ||= []).push(p);
    $('#tok-pools').innerHTML = Object.keys(grouped).length ? `<table class="ptable">${Object.entries(grouped).map(([plat, ps]) => {
      const sum = ps.reduce((a, p) => a + (p.documentedBudget || 0), 0);
      const label = ps.find(p => p.bestLabel)?.bestLabel || '';
      return `<tr><td><b>${esc(nameOf(plat))}</b>${ps.length > 1 ? ` <span class="muted">(${ps.length} pools)</span>` : ''}</td><td class="num">${sum ? fmt(sum) + '/mo' : '<span class="muted">request-limited</span>'}</td><td class="muted">${esc(label)}</td></tr>`;
    }).join('')}</table>` : '<p class="muted">No providers connected yet.</p>';

    renderWays({ hw, ollama, possible, have, connected: new Set(keys.filter(k => k.enabled && !k.keyless).map(k => k.platform)).size, curatedCount: curated.length });
  }

  function renderWays({ hw, ollama, possible, have, connected, curatedCount }) {
    const weakPc = !hw.discreteGpu;
    const ways = [
      { t: 'Connect more providers', tag: 'Free', d: `You've connected ${connected} of the ${curatedCount} providers on the checklist. Finishing it adds roughly ${fmt(Math.max(0, possible - have))} documented tokens a month, plus the request-limited ones.`, btn: ['Open Providers & keys', () => document.querySelector('[data-page=providers]').click()] },
      { t: 'Freebuff (optional)', tag: 'Free, ad-supported by Freebuff', d: `A separate free coding agent with its own hosted models (DeepSeek, MiMo, MiniMax). It doesn't use your gateway quota, so it's extra capacity. The ads are Freebuff's own: Free LLM Stack only launches it and earns nothing from them. ${window.stackFreebuff?.on() ? 'It is on.' : 'It is off until you turn it on.'}`, btn: window.stackFreebuff?.on() ? ['Open Freebuff', () => document.querySelector('#btn-freebuff').click()] : ['Turn on Freebuff…', () => window.stackFreebuff?.set(true)] },
      { t: 'Local models (Ollama)', tag: 'Unlimited', d: `Runs models on your own PC: no quota, nothing leaves your machine. ${weakPc ? `Your PC (${esc(hw.gpu)}, ${hw.ramGb} GB RAM) has no dedicated graphics card, so only small models (about 1–4B) will run, slowly on the CPU. They're fine for the "small stuff" lane, not for real coding.` : `Your PC has ${esc(hw.gpu)}, so mid-size coding models may run well.`} When it is running, chat uses it automatically if no cloud model can answer or you are offline. ${ollama.running ? `Ollama is running with ${ollama.models.length} model${ollama.models.length === 1 ? '' : 's'}.` : ollama.installed ? 'Ollama is installed but not running.' : ''}`,
        btn: ollama.running && ollama.models.length ? ['Connect Ollama to the gateway', connectOllama] : ['Get Ollama ' + EXT_ICON, () => S.openExternal('https://ollama.com/download')] },
      { t: 'OpenRouter one-time top-up', tag: 'Not free · optional', d: 'The only paid option we mention, labelled so you know. Everything else here is free. OpenRouter\'s free models allow 50 requests a day; buying $10 of credit once (which you don\'t have to spend) raises that to 1,000 a day. Free LLM Stack doesn\'t need it and gets nothing from it.', btn: ['OpenRouter credits ' + EXT_ICON, () => S.openExternal('https://openrouter.ai/settings/credits')] },
      { t: 'Gemini CLI / Google\'s coding agent', tag: 'Free, check terms', d: 'Google\'s terminal coding agent was free with a personal Google account (about 1,000 requests a day). Reports say it was rebranded in June 2026 and its free tier may have changed, so check the current terms before relying on it.', btn: ['Search current terms ' + EXT_ICON, () => S.openExternal('https://github.com/google-gemini/gemini-cli')] },
      { t: 'GitHub Copilot Free', tag: 'Free', d: 'Inside VS Code: about 2,000 code completions and 50 chat requests a month on a free GitHub account. Small, but a different pool from everything else.', btn: ['Copilot Free ' + EXT_ICON, () => S.openExternal('https://github.com/features/copilot')] },
      { t: 'Sign-up trial credits', tag: 'One-time', d: 'Some providers give one-time credit when you sign up. Useful for a burst of work, but it runs out and doesn\'t renew. The free-llm-api-resources list tracks them.', btn: ['See the list ' + EXT_ICON, () => S.openExternal('https://github.com/cheahjs/free-llm-api-resources')] },
      { t: 'Make it last: Smart usage + AI Judge', tag: 'Free', d: 'Routing small jobs to fast models saves top-tier quota for the hard work. The AI Judge shows which free models are actually good at each task, so you stop wasting requests on weak ones.', btn: ['Open Smart usage', () => document.querySelector('[data-page=smart]').click()] },
      { t: 'Don\'t: multiple accounts per provider', tag: 'Avoid', bad: true, d: 'Creating extra accounts at the same provider breaks almost every provider\'s terms and gets keys banned, often all of them at once.' },
    ];
    const el = $('#tok-ways');
    el.innerHTML = ways.map((w, i) => `<div class="way ${w.bad ? 'bad' : ''}"><div class="way-head"><b>${w.t}</b><span class="badge ${w.bad ? 'red' : w.tag.startsWith('Free') || w.tag === 'Unlimited' ? 'green' : 'violet'}">${w.tag}</span></div><p>${w.d}</p>${w.btn ? `<button class="ghost sm" data-way="${i}">${w.btn[0]}</button>` : ''}</div>`).join('');
    el.querySelectorAll('[data-way]').forEach(b => b.onclick = () => ways[b.dataset.way].btn[1]());
  }

  async function connectOllama() {
    const o = await S.ollamaDetect();
    if (!o.running || !o.models.length) return toast('Start Ollama and pull a model first (e.g. "ollama pull qwen3.5:4b")', 'bad');
    const r = await S.api('POST', '/api/keys/custom', {
      baseUrl: 'http://127.0.0.1:11434/v1', label: 'Ollama (local)', groupLabel: 'Local',
      models: o.models,
    });
    if (r.ok) { toast(`Connected ${o.models.length} local model${o.models.length > 1 ? 's' : ''}`, 'good'); window.stackModels?.load(); load(); }
    else toast(r.error, 'bad');
  }

  window.stackTokens = { load };
  $('#tok-refresh').onclick = load;
  document.querySelector('[data-page=tokens]').addEventListener('click', load);
})();
