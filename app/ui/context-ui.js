// Shared context page: projects, handoff, activity, and ways to connect AIs.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ago = ts => { const s = (Date.now() - ts) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
  let selected = null; let active = null; let busy = false;

  async function loadList() {
    const r = await S.ctxList();
    active = r.active;
    if (!selected || !r.workspaces.some(w => w.id === selected)) selected = r.active;
    $('#ctx-list').innerHTML = r.workspaces.map(w => `
      <button class="ctx-item ${w.id === selected ? 'sel' : ''}" data-id="${w.id}">
        <div class="ctx-item-top"><b>${esc(w.name)}</b>${w.id === active ? '<span class="badge green">active</span>' : ''}</div>
        <div class="muted small">${esc(w.folder || 'Playground, relay and apps without a folder')}</div>
        <div class="muted small">${w.events} event${w.events === 1 ? '' : 's'}${w.lastActivity ? ' · ' + ago(w.lastActivity) : ''}${w.hasHandoff ? ' · handoff ready' : ''}</div>
      </button>`).join('');
    $('#ctx-list').querySelectorAll('.ctx-item').forEach(b => b.onclick = () => { selected = b.dataset.id; loadList(); loadMain(); });
  }

  const SRC = { relay: 'API', playground: 'PLAY', launch: 'RUN', mcp: 'MCP', app: 'YOU' };
  function eventHtml(e) {
    const head = `<span class="ev-src">${SRC[e.source] || '•'}</span><b>${esc(e.agent || e.source)}</b>${e.model ? `<span class="muted small"> · ${esc(e.model)}</span>` : ''}<span class="muted small ev-time">${ago(e.ts)}</span>`;
    if (e.kind === 'launch') return `<div class="ev launch">${head}<div class="muted small">started in this project</div></div>`;
    if (e.note) return `<div class="ev note">${head}<div class="ev-text">${esc(e.note)}</div></div>`;
    return `<details class="ev">
      <summary>${head}<div class="ev-text">${esc((e.user || '').slice(0, 200))}</div></summary>
      <div class="ev-full"><div class="muted small">You / app asked:</div><pre>${esc(e.user || '')}</pre><div class="muted small">AI answered:</div><pre>${esc(e.assistant || '')}</pre></div>
    </details>`;
  }

  async function loadMain() {
    const d = await S.ctxGet(selected);
    if (!d) return;
    const w = d.workspace;
    const pending = d.newActivity ? `<span class="warn small">New activity since the last handoff${d.claudeMessages ? ` (incl. ${d.claudeMessages} Claude Code messages)` : ''}</span>` : d.handoff ? '<span class="muted small">Up to date</span>' : '<span class="muted small">No activity yet</span>';
    $('#ctx-main').innerHTML = `
      <div class="card">
        <div class="ctx-head">
          <div><h2>${esc(w.name)}</h2><div class="muted small">${esc(w.folder || 'For the Playground, relay and apps not tied to a folder')}</div></div>
          <div class="row">
            ${w.id !== active ? '<button class="ghost sm" id="ctx-activate">Make active</button>' : '<span class="badge green">Active project</span>'}
          </div>
        </div>
        <p class="muted small">The <b>active</b> project is the one apps on the relay and the Playground record to. Launching an agent from Home makes its folder active.</p>
        ${w.folder ? `<label class="toggle"><input type="checkbox" id="ctx-files" ${w.writeFiles ? 'checked' : ''}><span></span>Write context files into this project</label>
          <div class="muted small toggle-sub">Keeps <code>.ai-context/HANDOFF.md</code> and adds a small marked section to <code>AGENTS.md</code> and <code>CLAUDE.md</code>. Turning it off removes them.</div>` : ''}
        <label class="toggle"><input type="checkbox" id="ctx-inject" ${w.inject ? 'checked' : ''}><span></span>Give the handoff to apps connected through the relay</label>
        <label class="toggle"><input type="checkbox" id="ctx-auto" ${w.autoHandoff ? 'checked' : ''}><span></span>Refresh the handoff automatically before launching an agent</label>
      </div>

      <div class="card">
        <div class="logs-head"><h3>Handoff briefing</h3>
          <div class="row">${pending}
            <button class="ghost sm" id="ctx-copy">Copy for any AI</button>
            <button class="primary sm" id="ctx-gen">${d.handoff ? 'Update now' : 'Write first handoff'}</button></div></div>
        ${d.handoff ? `<pre class="handoff">${esc(d.handoff.replace(/^<!--[\s\S]*?-->\s*/, ''))}</pre>` : `<p class="muted">No handoff yet. Use any AI on this project (launch an agent, chat in the Playground, connect an app to the relay), then write one. The strongest available free model summarises the activity.</p>`}
        <p class="muted small">Writing a handoff sends the recent activity to a free model through your gateway. Many free providers may use prompts for training, so keep private work out.</p>
      </div>

      <div class="card">
        <div class="logs-head"><h3>Activity</h3><span class="muted small">${d.events.length} recent</span></div>
        <div class="row" style="margin-bottom:10px">
          <input type="text" id="ctx-note" placeholder="Add a note for the next AI, e.g. a decision, a preference, or what ChatGPT told you…" spellcheck="true">
          <button class="ghost sm" id="ctx-note-add">Add note</button>
        </div>
        <div class="evs">${d.events.length ? d.events.map(eventHtml).join('') : '<p class="muted small">Nothing recorded yet.</p>'}</div>
      </div>`;

    $('#ctx-activate')?.addEventListener('click', async () => { await S.ctxSetActive(selected); loadList(); loadMain(); });
    $('#ctx-files')?.addEventListener('change', async e => {
      await S.ctxUpdate(selected, { writeFiles: e.target.checked });
      toast(e.target.checked ? 'Context files written into the project' : 'Context files removed from the project', 'good');
    });
    $('#ctx-inject').onchange = e => S.ctxUpdate(selected, { inject: e.target.checked });
    $('#ctx-auto').onchange = e => S.ctxUpdate(selected, { autoHandoff: e.target.checked });
    $('#ctx-copy').onclick = copy;
    $('#ctx-gen').onclick = async () => {
      if (busy) return; busy = true;
      $('#ctx-gen').textContent = 'Writing…'; $('#ctx-gen').disabled = true;
      const r = await S.ctxHandoff(selected);
      busy = false;
      toast(r.ok ? 'Handoff updated' : `Couldn't write the handoff: ${r.error}`, r.ok ? 'good' : 'bad');
      loadList(); loadMain();
    };
    const addNote = async () => {
      const v = $('#ctx-note').value.trim(); if (!v) return;
      await S.ctxNote(selected, v); $('#ctx-note').value = ''; toast('Note saved', 'good'); loadMain();
    };
    $('#ctx-note-add').onclick = addNote;
    $('#ctx-note').addEventListener('keydown', e => { if (e.key === 'Enter') addNote(); });
  }

  async function copy() {
    const ok = await S.ctxCopy(selected);
    toast(ok ? 'Copied. Paste it as your first message in any AI chat.' : 'No handoff yet. Write one first.', ok ? 'good' : 'bad');
  }

  async function loadMcp() {
    const m = await S.ctxMcp();
    $('#mcp-json').textContent = m.json;
    $('#mcp-copy').onclick = () => { S.copy(m.json); toast('MCP config copied'); };
  }
  $('#mcp-claude').onclick = async () => {
    $('#mcp-claude').disabled = true; $('#mcp-claude').textContent = 'Connecting…';
    const r = await S.ctxConnectClaude();
    $('#mcp-claude').disabled = false; $('#mcp-claude').textContent = 'Connect to Claude Code';
    toast(r.ok ? 'Connected. New Claude Code sessions will have the shared-context tools.' : r.error, r.ok ? 'good' : 'bad');
  };
  $('#ctx-copy2').onclick = copy;
  $('#ctx-add').onclick = async () => { const id = await S.ctxAddFolder(); if (id) { selected = id; loadList(); loadMain(); } };

  S.onCtxChanged(id => {
    if (!document.querySelector('#page-context').classList.contains('active')) return;
    loadList(); if (id === selected && !busy) loadMain();
  });
  S.onCtxStatus(s => { if (s.busy) toast(s.text); });
  document.querySelector('[data-page=context]').addEventListener('click', () => { loadList().then(loadMain); loadMcp(); });
})();
