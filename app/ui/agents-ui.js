// Coding agents page: one card per agent (install or open), plus MCP plugins.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let data = null, plugins = null, waiting = new Set();

  function render() {
    if (!data) return;
    document.querySelectorAll('.ag-card').forEach(c => c.remove());
    const fb = $('#fb-card');
    const ready = !!window.agentsReady;
    for (const a of data.agents) {
      const card = document.createElement('div');
      card.className = 'card ag-card';
      const pending = waiting.has(a.id) && !a.installed;
      card.innerHTML = `
        <div class="agent-icon"><svg class="i"><use href="#i-terminal"/></svg></div>
        <h3>${esc(a.name)} <span class="badge${a.installed ? ' green' : ''}">${a.installed ? 'Installed' : 'Not installed'}</span></h3>
        <p>${esc(a.blurb)}</p>
        ${a.installed
          ? `<button class="primary" data-open="${a.id}" ${ready ? '' : 'disabled'}><svg class="i"><use href="#i-folder"/></svg>Open in a folder…</button>`
          : `<button class="${pending ? 'ghost' : 'primary'}" data-install="${a.id}" ${a.canInstall ? '' : 'disabled'}>${pending ? 'Installing… check again' : 'Install'}</button>`}
        <div class="hint ag-hint">${a.installed
          ? `${a.mcp ? 'Gets your plugins · ' : 'No plugin support · '}<a href="#" data-docs="${esc(a.docs)}">Docs</a>`
          : a.canInstall ? `Installs in a terminal window with:<code>${esc(a.install)}</code>` : 'Needs Node.js (npm) first: <a href="#" data-docs="https://nodejs.org">nodejs.org</a>'}</div>`;
      $('#ag-grid').insertBefore(card, fb);
    }
  }

  async function load() {
    try { data = await S.agentsList(); } catch { return; }
    for (const a of data.agents) if (a.installed) waiting.delete(a.id);
    render();
  }

  async function launch(id) {
    const r = await S.agentLaunch(id);
    const name = data?.agents.find(a => a.id === id)?.name || id;
    if (r.ok) { toast(`${name} opened in ${r.folder}${r.plugins?.length ? ` with ${r.plugins.length} plugin${r.plugins.length > 1 ? 's' : ''}` : ''}`, 'good'); localStorage.setItem('launched', '1'); }
    else if (r.reason === 'nokey') { toast('Add your unified key in Settings first', 'bad'); window.goPage?.('settings'); }
    else if (r.reason === 'gateway') toast('Start the gateway first', 'bad');
    else if (r.reason === 'notinstalled') { toast(`${name} isn't installed yet`, 'bad'); window.goPage?.('agents'); load(); }
    else if (r.reason) toast(r.reason, 'bad');
  }

  $('#ag-grid').addEventListener('click', async e => {
    const docs = e.target.closest('[data-docs]');
    if (docs) { e.preventDefault(); S.openExternal(docs.dataset.docs); return; }
    const open = e.target.closest('[data-open]');
    if (open) { launch(open.dataset.open); return; }
    const inst = e.target.closest('[data-install]');
    if (inst) {
      const id = inst.dataset.install;
      if (waiting.has(id)) { await load(); if (waiting.has(id)) toast('Not installed yet. Wait for the terminal to finish.'); return; }
      const r = await S.agentInstall(id);
      if (r.ok) { waiting.add(id); toast('Installing in a terminal window. This page updates when it finishes.'); render(); }
      else toast(r.reason || 'Could not start the install', 'bad');
    }
  });

  // ---------- plugins ----------
  function renderPlugins() {
    if (!plugins) return;
    $('#pl-list').innerHTML = plugins.plugins.map(p => `
      <div class="sv-row pl-row">
        <label class="toggle sv-tog"><input type="checkbox" data-pl="${esc(p.id)}" ${p.enabled ? 'checked' : ''}><span></span></label>
        <div class="sv-body">
          <div class="sv-title"><b>${esc(p.name)}</b>
            <span class="badge${p.builtin ? ' green' : ''}">${p.builtin ? 'Built in' : p.custom ? 'Yours' : p.installed ? `Installed${p.version ? ` · ${esc(p.version)}` : ''}` : 'Downloads on first use'}</span>
            <span class="sv-num">${p.custom ? `<button class="ghost sm" data-plrm="${esc(p.id)}">Remove</button>`
              : p.pkg ? (p.installed ? `<button class="ghost sm" data-plun="${esc(p.id)}">Uninstall</button>`
                : `<button class="ghost sm" data-plin="${esc(p.id)}" ${plugins.npm ? '' : 'disabled'}>Install</button>`) : ''}</span></div>
          <div class="sv-short muted small">${p.custom ? `<code>${esc(p.blurb)}</code>` : esc(p.blurb)}</div>
        </div>
      </div>`).join('') + `<p class="muted small pl-note">Plugins that aren't installed are fetched with npx the first time an agent starts, which takes a moment. Install them to start instantly and work offline.</p>`;
  }
  async function loadPlugins() { try { plugins = await S.pluginsList(); renderPlugins(); } catch {} }

  $('#pl-list').addEventListener('change', async e => {
    const t = e.target.closest('[data-pl]'); if (!t) return;
    await S.pluginSet(t.dataset.pl, t.checked);
    toast(t.checked ? 'Plugin on for agents you open from now' : 'Plugin off');
    loadPlugins();
  });
  $('#pl-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-plin],[data-plun],[data-plrm]'); if (!b) return;
    if (b.dataset.plrm) { await S.pluginRemoveCustom(b.dataset.plrm); toast('Plugin removed'); }
    else {
      const r = b.dataset.plin ? await S.pluginInstall(b.dataset.plin) : await S.pluginUninstall(b.dataset.plun);
      if (!r.ok) { toast(r.reason || 'Could not start npm', 'bad'); return; }
      toast('Running npm in a terminal window. Refresh when it finishes.');
    }
    loadPlugins();
  });
  $('#pl-addbtn').onclick = async () => {
    const r = await S.pluginAddCustom($('#pl-name').value, $('#pl-cmd').value);
    if (!r.ok) { toast(r.reason, 'bad'); return; }
    $('#pl-name').value = ''; $('#pl-cmd').value = '';
    toast('Plugin added and turned on', 'good');
    loadPlugins();
  };

  const refresh = () => { load(); loadPlugins(); };
  $('#ag-refresh').onclick = refresh;
  document.querySelector('[data-page=agents]').addEventListener('click', refresh);
  // An install finishes in another window: check again when the app gets focus.
  window.addEventListener('focus', () => { if (waiting.size || document.querySelector('#page-agents.active')) refresh(); });
  window.stackAgents = { render, load, launch };
  refresh();
})();
