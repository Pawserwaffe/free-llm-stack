// The chat's model picker: an in-app menu with every model in the catalog,
// strongest first and grouped by tier, with search and keyboard control.
// Built from the same catalog as the Models page.
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const AUTO = [
    { id: 'auto', name: 'Auto', note: 'Follows your Smart routing mode' },
    { id: 'auto:smart', name: 'Smartest available', note: 'The strongest model with quota left' },
    { id: 'auto:fast', name: 'Fastest available', note: 'Quick answers from fast models' },
  ];
  const TIER_ORDER = ['S', 'A', 'B', 'C', 'D', 'Unrated'];
  const speedWord = s => s <= 4 ? 'Very fast' : s <= 10 ? 'Fast' : s <= 18 ? 'Medium' : 'Slow';
  const ctxText = n => !n ? '' : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M context` : `${Math.round(n / 1000)}K context`;

  function createModelPicker() {
    const M = () => window.stackModels;
    let value = 'auto', open = false, showLocked = false, active = -1, entries = [];
    let usable = [], locked = [];

    const wrap = document.createElement('div');
    wrap.className = 'mp';
    wrap.innerHTML = `
      <button type="button" class="mp-btn" aria-haspopup="listbox" aria-expanded="false" title="Model">
        <span class="mp-cur">Auto</span><svg viewBox="0 0 24 24" class="mp-chev"><path d="m7 10 5 5 5-5"/></svg>
      </button>
      <div class="mp-pop" role="listbox" hidden>
        <div class="mp-search"><svg class="i"><use href="#i-search"/></svg><input type="text" placeholder="Search models or providers…" spellcheck="false" autocomplete="off"></div>
        <div class="mp-list"></div>
      </div>`;
    const btn = wrap.querySelector('.mp-btn'), pop = wrap.querySelector('.mp-pop');
    const list = wrap.querySelector('.mp-list'), search = wrap.querySelector('input');

    // Rebuild the model lists from the catalog.
    function refresh() {
      const d = M()?.data; if (!d?.models?.length || !M().group) return;
      const chat = d.models.filter(m => m.enabled && m.tier !== 'Special');
      usable = M().sorted(M().group(chat.filter(m => m.available)), 'power');
      for (const g of usable) {
        // Send the request to the quickest provider that can serve it now.
        const best = g.rows.filter(r => r.available).sort((a, b) => a.speed - b.speed)[0] || g.rows[0];
        g.pick = best.id;
      }
      const have = new Set(usable.map(g => g.family || g.name));
      locked = M().sorted(M().group(chat.filter(m => !m.available)), 'power').filter(g => !have.has(g.family || g.name));
      label();
      if (open) render();
    }

    const find = id => AUTO.find(a => a.id === id) || usable.find(g => g.pick === id || g.rows.some(r => r.id === id));
    function label() {
      const f = find(value);
      wrap.querySelector('.mp-cur').textContent = !f ? value : f.pick ? f.name : f.id === 'auto' ? 'Auto' : f.name.replace(' available', '');
    }

    function item(o, i, isLocked) {
      const meta = o.note ? esc(o.note) : [
        speedWord(o.speed), ctxText(o.ctx),
        o.providers.length > 1 ? `${o.providers.length} providers` : esc(o.providers[0]),
        o.tools ? 'Tools' : '', o.vision ? 'Vision' : '',
      ].filter(Boolean).join(' · ');
      const id = o.pick || o.id;
      const sel = !isLocked && (id === value || (o.rows && o.rows.some(r => r.id === value)));
      return `<div class="mp-item${sel ? ' sel' : ''}${isLocked ? ' locked' : ''}" role="option" aria-selected="${sel}" ${isLocked ? 'aria-disabled="true"' : `data-id="${esc(id)}" data-i="${i}"`}>
        <div><b>${esc(o.name)}</b><span>${isLocked ? `Tier ${esc(o.tier)} · needs a key for ${esc(o.providers.join(' or '))}` : meta}</span></div>
        ${sel ? '<svg class="i mp-check"><use href="#i-check"/></svg>' : ''}
      </div>`;
    }

    function render() {
      const q = search.value.trim().toLowerCase();
      const match = o => !q || `${o.name} ${o.id || ''} ${(o.providers || []).join(' ')} ${(o.rows || []).map(r => r.id).join(' ')}`.toLowerCase().includes(q);
      entries = [];
      let html = '';
      const auto = AUTO.filter(match);
      if (auto.length) {
        html += '<div class="mp-head">Automatic</div>';
        for (const a of auto) { html += item(a, entries.length); entries.push(a.id); }
      }
      for (const t of TIER_ORDER) {
        const group = usable.filter(g => g.tier === t && match(g));
        if (!group.length) continue;
        html += `<div class="mp-head"><span class="tier t-${t}">${t}</span>${esc(M().TIER_INFO?.[t] || '')}</div>`;
        for (const g of group) { html += item(g, entries.length); entries.push(g.pick); }
      }
      if (!usable.length && !q) html += `<div class="mp-empty">${M()?.data?.models?.length ? 'No models are usable right now. Add provider keys under Providers & keys.' : 'Loading models…'}</div>`;
      const lockedMatch = locked.filter(match);
      if (lockedMatch.length) {
        html += `<button type="button" class="mp-more">${showLocked || q ? 'Hide' : 'Show'} ${lockedMatch.length} model${lockedMatch.length > 1 ? 's' : ''} that need${lockedMatch.length > 1 ? '' : 's'} a provider key</button>`;
        if (showLocked || q) html += lockedMatch.map(g => item(g, -1, true)).join('');
      }
      if (q && !entries.length && !lockedMatch.length) html += '<div class="mp-empty">No models match.</div>';
      list.innerHTML = html;
      if (active >= entries.length) active = entries.length - 1;
      highlight(false);
    }

    function highlight(scroll = true) {
      list.querySelectorAll('.mp-item.act').forEach(e => e.classList.remove('act'));
      const el = list.querySelector(`.mp-item[data-i="${active}"]`);
      if (el) { el.classList.add('act'); if (scroll) el.scrollIntoView({ block: 'nearest' }); }
    }

    function show() {
      if (open) return;
      refresh();
      open = true; pop.hidden = false; btn.setAttribute('aria-expanded', 'true');
      // Open towards whichever side of the window has more room.
      const r = btn.getBoundingClientRect();
      // Open downwards when there's room (the empty-chat hero), else upwards (the bottom dock).
      // Keep clear of the title bar at the top.
      const below = window.innerHeight - r.bottom - 16, above = r.top - 56;
      const up = below < 320 && above > below;
      pop.classList.toggle('up', up);
      pop.style.maxHeight = `${Math.max(200, Math.min(520, up ? above : below))}px`;
      search.value = ''; showLocked = false;
      render();
      active = Math.max(0, entries.indexOf(value)); highlight();
      setTimeout(() => search.focus(), 0);
    }
    function hide() {
      if (!open) return;
      open = false; pop.hidden = true; btn.setAttribute('aria-expanded', 'false');
    }
    function choose(id) {
      value = id; label(); hide(); btn.focus();
      wrap.dispatchEvent(new CustomEvent('change', { bubbles: true }));
    }

    btn.addEventListener('click', () => (open ? hide() : show()));
    search.addEventListener('input', () => { active = 0; render(); });
    search.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(entries.length - 1, active + 1); highlight(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); highlight(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (entries[active]) choose(entries[active]); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); btn.focus(); }
    });
    list.addEventListener('mousemove', e => { const it = e.target.closest('.mp-item[data-i]'); if (it && +it.dataset.i !== active) { active = +it.dataset.i; highlight(false); } });
    list.addEventListener('click', e => {
      if (e.target.closest('.mp-more')) { showLocked = !showLocked; render(); search.focus(); return; }
      const it = e.target.closest('.mp-item[data-id]'); if (it) choose(it.dataset.id);
    });
    document.addEventListener('mousedown', e => { if (open && !wrap.contains(e.target)) hide(); });
    window.addEventListener('blur', hide);
    document.addEventListener('models:loaded', refresh);
    refresh();

    return {
      el: wrap,
      get value() { return value; },
      set value(v) { value = v || 'auto'; label(); },
      // True for the automatic options and any model in the catalog.
      has: id => !!find(id) || (M()?.data?.models || []).some(m => m.id === id),
      refresh,
    };
  }

  window.createModelPicker = createModelPicker;
})();
