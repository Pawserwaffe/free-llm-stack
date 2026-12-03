// Quality of life: command palette, theme controls, shortcuts, last page,
// copy-ready connection snippets.
(() => {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const page = id => document.querySelector(`[data-page=${id}]`)?.click();

  // ---------- theme ----------
  function syncThemeUi() {
    const mode = window.currentThemeMode();
    const eff = document.documentElement.dataset.theme;
    $$('#theme-pick input').forEach(i => (i.checked = i.value === mode));
    $('#tb-theme use').setAttribute('href', eff === 'light' ? '#i-moon' : '#i-sun');
  }
  $$('#theme-pick input').forEach(i => i.addEventListener('change', () => window.applyTheme(i.value)));
  $('#set-motion').checked = localStorage.getItem('bgMotion') !== 'off';
  $('#set-motion').onchange = e => window.setBackgroundMotion(e.target.checked);
  const toggleTheme = () => window.applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  $('#tb-theme').onclick = toggleTheme;
  document.addEventListener('themechange', syncThemeUi);

  // ---------- remember last page ----------
  $$('.nav').forEach(b => b.addEventListener('click', () => localStorage.setItem('lastPage', b.dataset.page)));
  const last = localStorage.getItem('lastPage');
  // Always open on the chat; tools are one click away.

  // ---------- command palette ----------
  const pal = $('#palette'), input = $('#pal-input'), list = $('#pal-list');
  const commands = () => [
    ...$$('.nav').filter(b => !b.hidden).map(b => ({ t: `Go to ${b.textContent.trim()}`, k: 'Page', run: () => b.click() })),
    { t: 'Start gateway', k: 'Gateway', run: () => S.start() },
    { t: 'Restart gateway', k: 'Gateway', run: () => S.restart() },
    { t: 'Stop gateway', k: 'Gateway', run: () => S.stop() },
    { t: window.stackFreebuff?.on() ? 'Open Freebuff in a folder…' : 'Turn on Freebuff (optional)…', k: 'Agent', run: () => $('#btn-freebuff').click() },
    ...['claude:Claude Code', 'codex:Codex CLI', 'opencode:OpenCode', 'qwen:Qwen Code', 'aider:Aider'].map(x => { const [id, n] = x.split(':'); return { t: `Open ${n} (free pool) in a folder…`, k: 'Agent', run: () => window.stackAgents?.launch(id) }; }),
    { t: 'New chat', k: 'Chat', run: () => window.stackChat?.newChat() },
    { t: 'Check all provider keys', k: 'Keys', run: async () => { page('providers'); setTimeout(() => $('#prov-checkall')?.click(), 600); } },
    { t: 'Copy gateway endpoint (http://localhost:3001/v1)', k: 'Copy', run: () => { S.copy('http://localhost:3001/v1'); toast('Endpoint copied'); } },
    { t: 'Copy relay endpoint (http://localhost:3002/v1)', k: 'Copy', run: () => { S.copy('http://localhost:3002/v1'); toast('Relay endpoint copied'); } },
    { t: 'Copy unified API key', k: 'Copy', run: async () => toast((await S.copyKey()) ? 'Key copied' : 'Start the gateway first') },
    { t: 'Switch to light theme', k: 'Theme', run: () => window.applyTheme('light') },
    { t: 'Switch to dark theme', k: 'Theme', run: () => window.applyTheme('dark') },
    { t: 'Match Windows theme', k: 'Theme', run: () => window.applyTheme('system') },
    { t: 'Switch to hacker theme', k: 'Theme', run: () => window.applyTheme('hacker') },
    { t: 'Export all my data (JSON)', k: 'Trust', run: () => S.trustExport().then(r => r.ok && toast(`Exported to ${r.path}`, 'good')) },
    { t: 'Open data folder', k: 'Trust', run: () => S.openFolder() },
    { t: 'Open advanced console', k: 'System', run: () => S.openExternal('http://localhost:3001') },
  ];
  let items = [], sel = 0;
  function render() {
    const q = input.value.trim().toLowerCase();
    // simple fuzzy: every query word must appear
    items = commands().filter(c => q.split(/\s+/).every(w => `${c.t} ${c.k}`.toLowerCase().includes(w)));
    sel = Math.min(sel, Math.max(0, items.length - 1));
    list.innerHTML = items.map((c, i) => `<button class="pal-item ${i === sel ? 'sel' : ''}" data-i="${i}"><span>${esc(c.t)}</span><em>${esc(c.k)}</em></button>`).join('')
      || '<div class="pal-empty">No matching command</div>';
    list.querySelectorAll('.pal-item').forEach(b => {
      b.onmouseenter = () => { sel = Number(b.dataset.i); list.querySelectorAll('.pal-item').forEach((x, j) => x.classList.toggle('sel', j === sel)); };
      b.onclick = () => runSel();
    });
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  }
  function open() { pal.hidden = false; input.value = ''; sel = 0; render(); setTimeout(() => input.focus(), 10); }
  function close() { pal.hidden = true; }
  function runSel() { const c = items[sel]; close(); if (c) c.run(); }
  input.addEventListener('input', () => { sel = 0; render(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); runSel(); }
    else if (e.key === 'Escape') close();
  });
  pal.addEventListener('mousedown', e => { if (e.target === pal) close(); });
  $('#tb-palette').onclick = open;

  // ---------- global shortcuts ----------
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); pal.hidden ? open() : close(); }
    else if (e.ctrlKey && e.key === ',') { e.preventDefault(); page('settings'); }
    else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); toggleTheme(); }
    else if (e.key === 'Escape' && !pal.hidden) close();
  });

  // ---------- connection snippets ----------
  const SNIPS = [
    { t: 'OpenAI SDKs & most apps (environment variables)', relay: true, code: k => `OPENAI_BASE_URL=http://localhost:3002/v1\nOPENAI_API_KEY=${k}` },
    { t: 'Anthropic SDKs & Claude-compatible apps', relay: true, code: k => `ANTHROPIC_BASE_URL=http://localhost:3002\nANTHROPIC_API_KEY=${k}` },
    { t: 'Python (openai package)', relay: true, code: k => `from openai import OpenAI\nclient = OpenAI(base_url="http://localhost:3002/v1", api_key="${k}")\nr = client.chat.completions.create(model="auto", messages=[{"role": "user", "content": "Hello"}])\nprint(r.choices[0].message.content)` },
    { t: 'curl', relay: true, code: k => `curl http://localhost:3002/v1/chat/completions -H "Authorization: Bearer ${k}" -H "Content-Type: application/json" -d "{\\"model\\":\\"auto\\",\\"messages\\":[{\\"role\\":\\"user\\",\\"content\\":\\"Hello\\"}]}"` },
  ];
  function renderSnips() {
    const shown = 'any-key-works';
    $('#snips').innerHTML = SNIPS.map((s, i) => `<div class="snip"><div class="snip-head"><b>${s.t}</b><button class="ghost sm" data-snip="${i}"><svg class="i"><use href="#i-copy"/></svg>Copy</button></div><pre>${esc(s.code(shown))}</pre></div>`).join('')
      + '<p class="muted small">The relay accepts any placeholder key, so these snippets never contain your real one. To bypass the relay, use port 3001 with the unified key (Ctrl+K, then "Copy unified API key").</p>';
    $('#snips').querySelectorAll('[data-snip]').forEach(b => b.onclick = () => { S.copy(SNIPS[b.dataset.snip].code(shown)); toast('Copied', 'good'); });
  }
  renderSnips();
  syncThemeUi();
})();
