// Models page, comparison, and the Smart-usage lane previews.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const TIER_ORDER = { S: 0, A: 1, B: 2, C: 3, D: 4, Unrated: 5, Special: 6 };
  const TIER_INFO = {
    S: 'Top frontier models', A: 'Frontier class', B: 'Strong large models', C: 'Mid-size, quick', D: 'Small or toy models',
    Unrated: 'Not ranked by the catalog yet', Special: 'Not for chat (OCR, safety, etc.)',
  };
  let data = { models: [], keyedPlatforms: [] };
  const selected = new Map(); // key -> row

  // Catalog ranks run ~1 (best) to ~200; spread them over 0-100.
  const power = r => Math.max(2, Math.min(100, Math.round(100 * (1 - (r.intel - 1) / 120))));
  const speedScore = r => Math.max(2, Math.min(100, Math.round(104 - r.speed * 4)));
  const fmtCtx = n => !n ? '—' : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}K`;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const limitText = r => r.budget || [r.rpd && `${r.rpd}/day`, r.rpm && `${r.rpm}/min`, r.tpd && `${Math.round(r.tpd / 1000)}K tok/day`].filter(Boolean).join(' · ') || '—';
  const keyOf = r => `${r.platform}/${r.id}`;

  function group(models) {
    const by = new Map();
    for (const m of models) {
      const g = by.get(m.family);
      if (!g) by.set(m.family, { ...m, name: m.family, providers: [m.platform], rows: [m] });
      else {
        g.rows.push(m);
        if (!g.providers.includes(m.platform)) g.providers.push(m.platform);
        if (m.intel < g.intel) { g.intel = m.intel; g.tier = m.tier; }
        if (m.speed < g.speed) g.speed = m.speed;
        g.ctx = Math.max(g.ctx || 0, m.ctx || 0) || null;
        g.tools ||= m.tools; g.vision ||= m.vision; g.available ||= m.available;
      }
    }
    return [...by.values()];
  }

  function sorted(list, mode) {
    const cmp = {
      power: (a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.intel - b.intel || a.speed - b.speed,
      speed: (a, b) => (a.tier === 'Special') - (b.tier === 'Special') || a.speed - b.speed || a.intel - b.intel,
      ctx: (a, b) => (b.ctx || 0) - (a.ctx || 0) || a.intel - b.intel,
    }[mode];
    return list.slice().sort(cmp);
  }

  function filtered() {
    const q = $('#m-search').value.trim().toLowerCase();
    let list = data.models.filter(m => m.enabled);
    if ($('#m-avail').checked) list = list.filter(m => m.available);
    if ($('#m-tools').checked) list = list.filter(m => m.tools);
    if ($('#m-vision').checked) list = list.filter(m => m.vision);
    if (q) list = list.filter(m => `${m.name} ${m.id} ${m.platform}`.toLowerCase().includes(q));
    if ($('#m-group').checked) list = group(list);
    return sorted(list, $('#m-sort').value);
  }

  // Score from the user's own AI Judge runs, if this model has been judged.
  function judgeBadge(r) {
    const j = window.judgeScores?.[(r.family || r.name).toLowerCase()];
    if (!j) return '';
    const detail = Object.entries(j.tasks).map(([t, v]) => `${t}: ${v.toFixed(1)}`).join(' · ');
    return `<span class="jbadge" title="Your AI Judge: ${esc(detail)} (${j.n} runs)">judge ${j.avg.toFixed(1)}</span>`;
  }

  function bar(v, cls) { return `<div class="bar ${cls}"><div style="width:${v}%"></div><span>${v}</span></div>`; }

  function render() {
    const list = filtered();
    const body = $('#m-body');
    const avail = data.models.filter(m => m.available).length;
    $('#m-summary').innerHTML = data.error
      ? `<span class="warn">${esc(data.error)}</span>`
      : `<b>${data.models.length}</b> free model endpoints in the catalog · <b class="ok">${avail}</b> usable now with your keys · <b>${data.keyedPlatforms.length}</b> providers connected`;
    let lastTier = null;
    const rows = list.slice(0, 400).map((r, i) => {
      const k = r.rows ? `g:${r.family}` : keyOf(r);
      const head = r.tier !== lastTier && $('#m-sort').value === 'power'
        ? `<tr class="tier-row"><td colspan="9"><span class="tier t-${r.tier}">${r.tier}</span> ${esc(TIER_INFO[r.tier])}</td></tr>` : '';
      lastTier = r.tier;
      const provs = (r.providers || [r.platform]);
      return `${head}<tr class="${r.available ? '' : 'dim'}" data-k="${esc(k)}">
        <td class="c-cmp"><input type="checkbox" ${selected.has(k) ? 'checked' : ''}></td>
        <td class="c-rank">${i + 1}</td>
        <td><div class="m-name"><span class="adot ${r.available ? 'on' : ''}" title="${r.available ? 'Usable now' : 'Needs a provider key'}"></span>${esc(r.name)}${judgeBadge(r)}</div>
            <div class="m-id">${esc(r.rows ? `${r.rows.length} endpoint${r.rows.length > 1 ? 's' : ''}` : r.id)}${r.size && !['—', 'Gateway'].includes(r.size) ? ` · ${esc(r.size)}` : ''}${r.tools ? '<span class="cap">tools</span>' : ''}${r.vision ? '<span class="cap">vision</span>' : ''}</div></td>
        <td><span class="tier t-${r.tier}">${r.tier}</span></td>
        <td>${bar(power(r), 'p')}</td>
        <td>${bar(speedScore(r), 's')}</td>
        <td class="num">${fmtCtx(r.ctx)}</td>
        <td class="lim" title="${esc(limitText(r))}">${esc(limitText(r))}</td>
        <td class="provs">${provs.slice(0, 2).map(p => `<span class="prov ${data.keyedPlatforms.includes(p) ? 'on' : ''}">${esc(p)}</span>`).join('')}${provs.length > 2 ? `<span class="more">+${provs.length - 2}</span>` : ''}</td>
      </tr>`;
    });
    body.innerHTML = rows.join('') || '<tr><td colspan="9" class="empty">No models match these filters.</td></tr>';
    body.querySelectorAll('tr[data-k]').forEach(tr => {
      const k = tr.dataset.k;
      const row = list.find(r => (r.rows ? `g:${r.family}` : keyOf(r)) === k);
      tr.querySelector('input').onchange = e => {
        if (e.target.checked) {
          if (selected.size >= 4) { e.target.checked = false; window.toast?.('You can compare up to 4 models'); return; }
          selected.set(k, row);
        } else selected.delete(k);
        renderCompareBar();
      };
    });
    renderCompareBar();
  }

  function renderCompareBar() {
    $('#compare-bar').classList.toggle('show', selected.size > 0);
    $('#compare-count').textContent = `${selected.size} selected`;
    $('#compare-open').disabled = selected.size < 2;
  }

  function bestUse(r) {
    if (r.tier === 'Special') return 'Specialised task, not general chat';
    if (['S', 'A'].includes(r.tier) && r.tools) return 'Hard coding, agents, deep reasoning';
    if (['S', 'A'].includes(r.tier)) return 'Hard reasoning and writing';
    if (r.tier === 'B') return 'Everyday chat and coding help';
    if (speedScore(r) >= 60) return 'Quick tasks, summaries, background steps';
    return 'Light tasks';
  }

  function openCompare() {
    const cols = [...selected.values()];
    const best = (f, dir = 1) => { const v = cols.map(f); const t = dir > 0 ? Math.max(...v) : Math.min(...v); return v.map(x => x === t && v.filter(y => y === t).length < v.length); };
    const pw = best(power), sp = best(speedScore), cx = best(r => r.ctx || 0);
    const line = (label, cells) => `<tr><th>${label}</th>${cells.join('')}</tr>`;
    const html = `<table class="ctable">
      <tr><th></th>${cols.map(r => `<td class="ch"><div class="ch-name">${esc(r.name)}</div><span class="tier t-${r.tier}">${r.tier}</span></td>`).join('')}</tr>
      ${line('Power', cols.map((r, i) => `<td class="${pw[i] ? 'win' : ''}">${bar(power(r), 'p')}</td>`))}
      ${line('Speed', cols.map((r, i) => `<td class="${sp[i] ? 'win' : ''}">${bar(speedScore(r), 's')}</td>`))}
      ${line('Context window', cols.map((r, i) => `<td class="${cx[i] ? 'win' : ''}">${fmtCtx(r.ctx)}</td>`))}
      ${line('Tool calling', cols.map(r => `<td>${r.tools ? '<span class="ok">yes</span>' : '<span class="muted">no</span>'}</td>`))}
      ${line('Vision', cols.map(r => `<td>${r.vision ? '<span class="ok">yes</span>' : '<span class="muted">no</span>'}</td>`))}
      ${line('Free limit', cols.map(r => `<td class="small">${esc(limitText(r))}</td>`))}
      ${line('Providers', cols.map(r => `<td class="small">${esc((r.providers || [r.platform]).join(', '))}</td>`))}
      ${line('Usable now', cols.map(r => `<td>${r.available ? '<span class="ok">Yes</span>' : '<span class="muted">Needs a key</span>'}</td>`))}
      ${line('Best for', cols.map(r => `<td class="small">${bestUse(r)}</td>`))}
      ${line('Use it as', cols.map(r => `<td><code class="small">${esc(r.rows ? r.rows[0].id : r.id)}</code></td>`))}
    </table>
    <p class="muted small">Power and speed come from the FreeLLMAPI catalog rankings. Green marks the winner in each row.</p>`;
    $('#compare-body').innerHTML = html;
    $('#compare-modal').classList.add('show');
  }

  // Smart-usage lane previews, built from what's usable right now.
  function renderLanes() {
    const pool = group(data.models.filter(m => m.available && m.enabled && m.tier !== 'Special'));
    const fill = (sel, list, empty) => {
      $(sel).innerHTML = list.length ? list.slice(0, 5).map(r => `<li><span>${esc(r.name)}</span><span class="tier t-${r.tier}">${r.tier}</span></li>`).join('')
        : `<li class="muted">${empty}</li>`;
    };
    const smart = sorted(pool.filter(r => ['S', 'A'].includes(r.tier)), 'power');
    const bal = sorted(pool.filter(r => ['A', 'B'].includes(r.tier)), 'speed');
    const fast = sorted(pool.filter(r => ['B', 'C', 'D', 'Unrated'].includes(r.tier)), 'speed');
    fill('#lane-smart', smart, 'Add Google, Cerebras, NVIDIA or OpenRouter keys');
    fill('#lane-bal', bal, 'Add a few provider keys');
    fill('#lane-fast', fast, 'Add Groq, Cerebras or Mistral keys');

    // Claude Code model pickers: aliases plus the strongest usable models.
    const opts = (sel, current, aliases) => {
      const top = sorted(pool.filter(r => r.tools), 'power').slice(0, 15);
      const el = $(sel);
      el.innerHTML = aliases.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')
        + (top.length ? `<optgroup label="Pin a specific model">${top.map(r => `<option value="${esc(r.rows[0].id)}">${esc(r.name)} (${r.tier})</option>`).join('')}</optgroup>` : '');
      if (![...el.options].some(o => o.value === current)) el.insertAdjacentHTML('beforeend', `<option value="${esc(current)}">${esc(current)}</option>`);
      el.value = current;
    };
    window.stackModels.fillPickers = (main, fast) => {
      opts('#cc-main', main, [['auto:smart', 'Smartest available (recommended)'], ['auto', 'Follow routing mode'], ['auto:balanced', 'Balanced']]);
      opts('#cc-fast', fast, [['auto:fast', 'Fastest available (recommended)'], ['auto:balanced', 'Balanced'], ['auto', 'Follow routing mode']]);
    };
    window.stackModels.onLoaded?.();
    document.dispatchEvent(new Event('models:loaded'));
  }

  async function load() {
    $('#m-summary').textContent = 'Loading catalog…';
    data = await S.listModels();
    render(); renderLanes();
  }

  $('#tier-legend').innerHTML = Object.entries(TIER_INFO).map(([t, d]) => `<span><span class="tier t-${t}">${t}</span>${d}</span>`).join('');
  ['#m-search', '#m-avail', '#m-tools', '#m-vision', '#m-group', '#m-sort'].forEach(s => $(s).addEventListener('input', render));
  $('#btn-reload-models').onclick = load;
  $('#compare-clear').onclick = () => { selected.clear(); render(); };
  $('#compare-open').onclick = openCompare;
  $('#compare-close').onclick = () => $('#compare-modal').classList.remove('show');
  $('#compare-modal').onclick = e => { if (e.target.id === 'compare-modal') e.target.classList.remove('show'); };

  window.stackModels = { load, rerender: () => data.models.length && render(), get data() { return data; }, group, sorted, TIER_INFO };
})();
