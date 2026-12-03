// Home chat: hero + ask box, streaming conversation, saved history.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const uid = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

  let chat = { id: uid(), title: '', messages: [] };
  let busyId = null;
  let streamEl = null;

  // ---------- Markdown (escape first, then a small safe subset) ----------
  function inline(t) {
    return t
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="#" data-ext="$2">$1</a>');
  }
  function md(src) {
    const out = []; const blocks = [];
    // pull out fenced code first
    const text = String(src).replace(/```([\w+-]*)\n?([\s\S]*?)(```|$)/g, (_, lang, code) => {
      blocks.push(`<pre class="code">${lang ? `<span class="lang">${esc(lang)}</span>` : ''}${esc(code.replace(/\n$/, ''))}</pre>`);
      return `\u0000${blocks.length - 1}\u0000`;
    });
    const lines = esc(text).split('\n');
    let list = null, para = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join('<br>'))}</p>`); para = []; } };
    const flushList = () => { if (list) { out.push(`<${list.t}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.t}>`); list = null; } };
    for (const raw of lines) {
      const line = raw.trimEnd();
      const code = line.match(/^\u0000(\d+)\u0000$/);
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      const ul = line.match(/^\s*[-*•]\s+(.*)$/);
      const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
      const bq = line.match(/^&gt;\s?(.*)$/);
      if (code) { flushPara(); flushList(); out.push(blocks[Number(code[1])]); }
      else if (!line.trim()) { flushPara(); flushList(); }
      else if (h) { flushPara(); flushList(); out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`); }
      else if (ul || ol) { flushPara(); const t = ul ? 'ul' : 'ol'; if (!list || list.t !== t) { flushList(); list = { t, items: [] }; } list.items.push((ul || ol)[1]); }
      else if (bq) { flushPara(); flushList(); out.push(`<blockquote>${inline(bq[1])}</blockquote>`); }
      else { flushList(); para.push(line); }
    }
    flushPara(); flushList();
    return out.join('').replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[Number(i)]);
  }

  // ---------- composer (one instance, moved between hero and dock) ----------
  const composer = document.createElement('div');
  composer.className = 'composer';
  composer.innerHTML = `
    <textarea id="chat-input" rows="1" placeholder="Ask anything" spellcheck="true"></textarea>
    <div class="composer-row">
      <select id="chat-model" title="Model"><option value="auto">Auto</option></select>
      <span class="note" id="chat-note"></span>
      <button class="send-btn" id="chat-send" title="Send (Enter)"><svg class="i"><use href="#i-arrow-up"/></svg></button>
    </div>`;
  const input = composer.querySelector('#chat-input');
  const sendBtn = composer.querySelector('#chat-send');
  const modelSel = composer.querySelector('#chat-model');

  function place() {
    const empty = chat.messages.length === 0;
    $('#hero').hidden = !empty;
    $('#chat-log').hidden = empty;
    $('#dock').hidden = empty;
    const host = empty ? $('#hero-composer') : $('#dock');
    if (composer.parentElement !== host) host.appendChild(composer);
    if (!empty && !$('#dock .dock-note')) $('#dock').insertAdjacentHTML('beforeend', '<div class="dock-note">Free models can make mistakes.</div>');
  }
  function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 220) + 'px'; }
  input.addEventListener('input', () => { autosize(); syncSend(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  sendBtn.onclick = () => (busyId ? S.playStop(busyId) : send());

  const gatewayUp = () => ['running', 'external'].includes(document.body.dataset.gw);
  function syncSend() {
    sendBtn.innerHTML = `<svg class="i"><use href="#i-${busyId ? 'stop' : 'arrow-up'}"/></svg>`;
    sendBtn.title = busyId ? 'Stop' : 'Send (Enter)';
    sendBtn.disabled = !busyId && (!input.value.trim() || !gatewayUp());
    $('#chat-note').textContent = gatewayUp() ? '' : 'Starting…';
  }

  async function loadModels() {
    const cur = modelSel.value || 'auto';
    const r = await S.api('GET', '/v1/models');
    const list = r.ok ? (r.data.data || []).filter(m => m.available && !/^(auto|fusion|claude-)/.test(m.id)) : [];
    modelSel.innerHTML = `<option value="auto">Auto</option><option value="auto:smart">Smartest</option><option value="auto:fast">Fastest</option>`
      + (list.length ? `<optgroup label="Models">${list.map(m => `<option value="${esc(m.id)}">${esc(m.name || m.id)}</option>`).join('')}</optgroup>` : '');
    modelSel.value = [...modelSel.options].some(o => o.value === cur) ? cur : 'auto';
  }

  // ---------- rendering ----------
  function msgEl(m) {
    const el = document.createElement('div');
    el.className = `msg ${m.role}`;
    if (m.role === 'user') el.innerHTML = `<div class="msg-body">${esc(m.content)}</div>`;
    else {
      el.innerHTML = `<div class="msg-body">${m.content ? md(m.content) : '<span class="typing"><i></i><i></i><i></i></span>'}</div>`;
      if (m.meta) el.insertAdjacentHTML('beforeend', `<div class="msg-meta${m.error ? ' err' : ''}"${m.metaTip ? ` title="${esc(m.metaTip)}"` : ''}>${esc(m.meta)}</div>`);
      if (m.content && !m.streaming) {
        el.insertAdjacentHTML('beforeend', `<div class="msg-tools"><button class="ghost" data-act="copy"><svg class="i"><use href="#i-copy"/></svg>Copy</button><button class="ghost" data-act="regen"><svg class="i"><use href="#i-refresh"/></svg>Regenerate</button></div>`);
        el.querySelector('[data-act=copy]').onclick = () => { S.copy(m.content); toast('Copied'); };
        el.querySelector('[data-act=regen]').onclick = () => regenerate(m);
      }
    }
    return el;
  }
  function renderAll() {
    const log = $('#chat-log'); log.innerHTML = '';
    chat.messages.forEach(m => log.appendChild(msgEl(m)));
    place(); scrollDown();
  }
  const scrollDown = () => { const sc = $('#chat-scroll'); sc.scrollTop = sc.scrollHeight; };

  S.onPlayDelta(({ id, delta }) => {
    if (id !== busyId || !streamEl) return;
    streamEl._m.content += delta;
    streamEl.querySelector('.msg-body').innerHTML = md(streamEl._m.content);
    const sc = $('#chat-scroll'); if (sc.scrollHeight - sc.scrollTop - sc.clientHeight < 200) scrollDown();
  });

  // ---------- sending ----------
  // The app-facts note (~750 tokens) only goes along when the chat is about the app.
  const ABOUT_APP = /(this (app|program|tool)|the app|free llm stack|gateway|relay|ledger|providers?|api keys?|keys?|quotas?|free(ly)?|tokens?|judge|rout(ing|er)|freebuff|claude code|transparenw*|telemetry|privacy|installw*|settings?|themes?|ollama|rate limits?|limits?|cost|paid|pay|billed|sidebar|shared context|handoff|token saver)/i;
  const fmtTok = n => n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);

  async function run(regen = false) {
    const m = { role: 'assistant', content: '', streaming: true };
    chat.messages.push(m);
    streamEl = msgEl(m); streamEl._m = m;
    $('#chat-log').appendChild(streamEl); place(); scrollDown();
    busyId = `p${Date.now()}`; syncSend();
    const history = chat.messages.filter(x => x !== m && !x.error).map(x => ({ role: x.role, content: x.content }));
    let contextSkipped = 0;
    if (window.appContext) {
      const cfg = (await S.saverGet().catch(() => null))?.config;
      const note = window.appContext();
      const relevant = history.some(x => x.role === 'user' && ABOUT_APP.test(x.content));
      if (!cfg?.smartContext || relevant) history.unshift({ role: 'system', content: note });
      else contextSkipped = note.length;
    }
    const r = await S.playSend({ id: busyId, model: modelSel.value, messages: history, noCache: regen, contextSkipped });
    busyId = null; m.streaming = false;
    if (r.ok) {
      m.content = r.text || m.content;
      const tok = r.usage ? ` · ${r.usage.completion_tokens ?? '?'} tokens` : '';
      const saved = r.savedTotal > 0 ? ` · saved ~${fmtTok(r.savedTotal)} tokens` : '';
      const NAMES = { cache: 'reused answer', trim: 'trim whitespace', smartContext: 'app facts left out', reuseCode: 'repeated code', compact: 'compaction', history: 'history limit' };
      m.metaTip = r.saved ? Object.entries(r.saved).filter(([, v]) => v > 0).map(([k, v]) => `${NAMES[k] || k}: ~${fmtTok(v)} tokens`).join('\n') : '';
      m.meta = r.cached ? `${r.served} · reused answer, no quota used${saved}` : `${r.served} · ${(r.totalMs / 1000).toFixed(1)}s${tok}${saved} · $0.00`;
    } else {
      m.content = r.text || m.content;
      m.meta = r.error; m.error = !m.content;
    }
    streamEl.replaceWith(msgEl(m)); streamEl = null;
    syncSend(); scrollDown(); save();
  }
  function send(text) {
    const t = (text ?? input.value).trim();
    if (!t || busyId || !gatewayUp()) return;
    input.value = ''; autosize();
    if (!chat.title) chat.title = t.replace(/\s+/g, ' ').slice(0, 60);
    const um = { role: 'user', content: t };
    chat.messages.push(um);
    if (chat.messages.length === 1) renderAll(); else { $('#chat-log').appendChild(msgEl(um)); place(); }
    run();
  }
  function regenerate(m) {
    if (busyId) return;
    const i = chat.messages.indexOf(m);
    if (i < 0) return;
    chat.messages.splice(i, 1);
    renderAll(); run(true);
  }

  // ---------- history ----------
  async function save() {
    if (!chat.messages.length) return;
    await S.chatsSave({ id: chat.id, title: chat.title, model: modelSel.value, messages: chat.messages.map(({ role, content, meta, error }) => ({ role, content, meta, error })) });
    renderList();
  }
  async function renderList() {
    const list = await S.chatsList();
    const el = $('#chat-list');
    el.innerHTML = list.length ? list.slice(0, 50).map(c => `<div class="chat-item${c.id === chat.id && chat.messages.length ? ' active' : ''}" data-id="${esc(c.id)}" title="${esc(c.title)}"><span>${esc(c.title)}</span><button class="del" title="Delete chat"><svg class="i"><use href="#i-x"/></svg></button></div>`).join('')
      : '<div class="chat-empty">No chats yet</div>';
    el.querySelectorAll('.chat-item').forEach(it => {
      it.onclick = e => { if (!e.target.closest('.del')) open(it.dataset.id); };
      it.querySelector('.del').onclick = async () => {
        await S.chatsDelete(it.dataset.id);
        if (it.dataset.id === chat.id) newChat(); else renderList();
      };
    });
  }
  async function open(id) {
    if (busyId) S.playStop(busyId);
    const c = await S.chatsGet(id); if (!c) return renderList();
    chat = { id: c.id, title: c.title, messages: c.messages };
    if (c.model && [...modelSel.options].some(o => o.value === c.model)) modelSel.value = c.model;
    document.querySelector('[data-page=home]').click();
    renderAll(); renderList();
  }
  function newChat() {
    if (busyId) S.playStop(busyId);
    chat = { id: uid(), title: '', messages: [] };
    renderAll(); renderList();
    document.querySelector('[data-page=home]').click();
    setTimeout(() => input.focus(), 30);
  }

  $('#new-chat').onclick = newChat;
  document.addEventListener('keydown', e => { if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newChat(); } });
  $('#suggests').querySelectorAll('button').forEach(b => b.onclick = () => send(b.textContent));
  S.onState(s => { syncSend(); if (s.state === 'running' || s.state === 'external') loadModels(); });

  window.stackChat = { newChat, refreshList: renderList };
  place(); renderList(); syncSend();
  // The gateway may already be up before this script loads.
  S.status().then(s => setTimeout(() => { syncSend(); if (['running', 'external'].includes(s.state)) loadModels(); }, 400));
  setTimeout(() => input.focus(), 100);
})();
