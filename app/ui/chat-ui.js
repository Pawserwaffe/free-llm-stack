// Home chat: hero + ask box, streaming conversation, saved history.
// Extras: attachments (images, PDFs, text files), web search with sources,
// search your own documents, compare models side by side, saved assistants
// (/ commands), memory, edit and branch, code preview and voice input.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const uid = (p = 'c') => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const fmtSize = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`;

  let chat = { id: uid(), title: '', messages: [] };
  let busy = null;           // { ids: [...] } while answering
  let pending = [];          // files attached to the next message
  let ai = { assistants: [], memory: { on: false, facts: [] } };
  let assistant = null;      // active saved assistant for this chat
  let webOn = false, docsOn = false, compareOn = false, compareModels = [];
  let docsFolder = '';
  const deltaFns = new Map(); // stream id -> fn(delta)

  // ---------- Markdown (escape first, then a small safe subset) ----------
  function inline(t) {
    return t
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="#" data-ext="$2">$1</a>')
      .replace(/\[(D?\d{1,2})\](?!\()/g, '<sup class="cite" data-n="$1">$1</sup>');
  }
  const PREVIEWABLE = /^(html|svg|xml|js|javascript)$/i;
  function md(src) {
    const out = []; const blocks = [];
    const text = String(src).replace(/```([\w+-]*)\n?([\s\S]*?)(```|$)/g, (_, lang, code, end) => {
      const body = code.replace(/\n$/, '');
      const canPreview = end && (PREVIEWABLE.test(lang) || (!lang && /^\s*(<!doctype html|<html|<svg)/i.test(body)));
      blocks.push(`<pre class="code" data-lang="${esc(lang)}"><span class="code-bar">${lang ? `<span class="lang">${esc(lang)}</span>` : '<span></span>'}<span class="code-acts">${canPreview ? '<button data-code="preview">Preview</button>' : ''}<button data-code="copy">Copy</button></span></span><code>${esc(body)}</code></pre>`);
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
    <div class="cz-chips" id="cz-chips" hidden></div>
    <div class="cz-files" id="cz-files" hidden></div>
    <textarea id="chat-input" rows="1" placeholder="Ask anything, or type / for assistants" spellcheck="true"></textarea>
    <div class="slash" id="slash" hidden></div>
    <div class="composer-row">
      <button class="cz-btn" id="cz-attach" title="Attach images, PDFs or text files"><svg class="i"><use href="#i-clip"/></svg></button>
      <button class="cz-btn" id="cz-web" title="Search the web for this message"><svg class="i"><use href="#i-globe"/></svg><span>Web</span></button>
      <button class="cz-btn" id="cz-docs" title="Answer from a folder of your documents"><svg class="i"><use href="#i-book"/></svg><span>Docs</span></button>
      <button class="cz-btn" id="cz-compare" title="Ask several models at once and compare"><svg class="i"><use href="#i-columns"/></svg><span>Compare</span></button>
      <span id="chat-model-slot"></span>
      <span class="note" id="chat-note"></span>
      <button class="cz-btn" id="cz-mic" title="Speak instead of typing"><svg class="i"><use href="#i-mic"/></svg></button>
      <button class="send-btn" id="chat-send" title="Send (Enter)"><svg class="i"><use href="#i-arrow-up"/></svg></button>
    </div>
    <input type="file" id="cz-file" multiple hidden>`;
  const input = composer.querySelector('#chat-input');
  const sendBtn = composer.querySelector('#chat-send');
  const modelSel = window.createModelPicker();
  composer.querySelector('#chat-model-slot').replaceWith(modelSel.el);
  const C = s => composer.querySelector(s);

  function place() {
    const empty = chat.messages.length === 0;
    $('#hero').hidden = !empty;
    $('#chat-log').hidden = empty;
    $('#dock').hidden = empty;
    const host = empty ? $('#hero-composer') : $('#dock');
    if (composer.parentElement !== host) host.appendChild(composer);
    if (!empty && !$('#dock .dock-note')) $('#dock').insertAdjacentHTML('beforeend', '<div class="dock-note">Free models can make mistakes.</div>');
    if (!empty) $('#dock').appendChild($('#dock .dock-note'));
  }
  function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 220) + 'px'; }
  input.addEventListener('input', () => { autosize(); syncSend(); slashUpdate(); });
  input.addEventListener('keydown', e => {
    if (!C('#slash').hidden && slashKey(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  sendBtn.onclick = () => (busy ? stopAll() : send());

  const gatewayUp = () => ['running', 'external'].includes(document.body.dataset.gw);
  function syncSend() {
    sendBtn.innerHTML = `<svg class="i"><use href="#i-${busy ? 'stop' : 'arrow-up'}"/></svg>`;
    sendBtn.title = busy ? 'Stop' : 'Send (Enter)';
    sendBtn.disabled = !busy && ((!input.value.trim() && !pending.length) || !gatewayUp());
    $('#chat-note').textContent = gatewayUp() ? '' : 'Starting…';
  }
  const loadModels = () => modelSel.refresh();

  // ---------- chips: assistant, docs, compare ----------
  function renderChips() {
    const chips = [];
    if (assistant) chips.push(`<span class="cz-chip" data-chip="assistant"><svg class="i"><use href="#i-robot"/></svg>${esc(assistant.name)}<button title="Stop using this assistant"><svg class="i"><use href="#i-x"/></svg></button></span>`);
    if (docsOn && docsFolder) chips.push(`<span class="cz-chip" data-chip="docs"><svg class="i"><use href="#i-book"/></svg>${esc(docsFolder.split(/[\\/]/).pop())}<a href="#" data-chip-act="docs-change">change</a><button title="Stop using your documents"><svg class="i"><use href="#i-x"/></svg></button></span>`);
    if (compareOn) chips.push(`<span class="cz-chip" data-chip="compare"><svg class="i"><use href="#i-columns"/></svg>Comparing ${compareModels.length} models<a href="#" data-chip-act="compare-change">change</a><button title="Stop comparing"><svg class="i"><use href="#i-x"/></svg></button></span>`);
    C('#cz-chips').innerHTML = chips.join('');
    C('#cz-chips').hidden = !chips.length;
    C('#cz-web').classList.toggle('on', webOn);
    C('#cz-docs').classList.toggle('on', docsOn);
    C('#cz-compare').classList.toggle('on', compareOn);
    modelSel.el.style.display = compareOn ? 'none' : '';
  }
  C('#cz-chips').addEventListener('click', e => {
    const act = e.target.closest('[data-chip-act]');
    if (act) { e.preventDefault(); if (act.dataset.chipAct === 'docs-change') pickDocs(); else openComparePicker(); return; }
    if (!e.target.closest('button')) return;
    const chip = e.target.closest('[data-chip]').dataset.chip;
    if (chip === 'assistant') assistant = null;
    if (chip === 'docs') docsOn = false;
    if (chip === 'compare') compareOn = false;
    renderChips(); input.focus();
  });

  C('#cz-web').onclick = () => { webOn = !webOn; renderChips(); toast(webOn ? 'Web search on: answers will cite web pages' : 'Web search off'); input.focus(); };
  C('#cz-docs').onclick = async () => {
    if (docsOn) { docsOn = false; renderChips(); return; }
    if (!docsFolder) { await pickDocs(); return; }
    docsOn = true; renderChips(); indexDocs(false);
  };
  async function pickDocs() {
    const r = await S.docsPick(); if (!r.ok) return;
    docsFolder = r.folder; docsOn = true; renderChips(); indexDocs(true);
  }
  async function indexDocs(force) {
    const note = $('#chat-note');
    note.textContent = 'Reading your documents…';
    const r = await S.docsIndex(docsFolder, force);
    note.textContent = '';
    if (!r.ok) { toast(r.error, 'bad'); docsOn = false; renderChips(); return; }
    toast(r.files ? `Ready: ${r.files} file${r.files === 1 ? '' : 's'} from ${docsFolder.split(/[\\/]/).pop()}` : 'No readable files in that folder', r.files ? 'good' : 'bad');
  }
  S.onDocsProgress(p => { $('#chat-note').textContent = `Reading your documents… ${p.done}/${p.total}`; });

  // ---------- compare picker ----------
  C('#cz-compare').onclick = () => { if (compareOn) { compareOn = false; renderChips(); } else openComparePicker(); };
  function usableModels() {
    const M = window.stackModels, d = M?.data;
    if (!d?.models?.length || !M.group) return [];
    return M.sorted(M.group(d.models.filter(m => m.enabled && m.available && m.tier !== 'Special')), 'power')
      .map(g => ({ id: (g.rows.filter(r => r.available).sort((a, b) => a.speed - b.speed)[0] || g.rows[0]).id, name: g.name, tier: g.tier }));
  }
  function openComparePicker() {
    const list = usableModels();
    if (list.length < 2) { toast('Comparing needs at least 2 usable models. Add provider keys first.', 'bad'); return; }
    if (!compareModels.length) compareModels = list.slice(0, 3).map(m => m.id);
    showModal(`
      <h3>Compare models</h3>
      <p class="muted small">Pick 2 to 4 models. Each message goes to all of them at once, and you choose the answer to continue with.</p>
      <div class="cmp-list">${list.map(m => `<label class="cmp-row"><input type="checkbox" value="${esc(m.id)}" ${compareModels.includes(m.id) ? 'checked' : ''}><span class="tier t-${esc(m.tier)}">${esc(m.tier)}</span>${esc(m.name)}</label>`).join('')}</div>
      <div class="row end"><button class="ghost" data-close>Cancel</button><button class="primary" id="cmp-go">Compare</button></div>`, box => {
      const sync = () => {
        const on = [...box.querySelectorAll('input:checked')];
        box.querySelectorAll('input:not(:checked)').forEach(i => { i.disabled = on.length >= 4; });
        box.querySelector('#cmp-go').disabled = on.length < 2;
        box.querySelector('#cmp-go').textContent = `Compare ${on.length}`;
      };
      box.addEventListener('change', sync); sync();
      box.querySelector('#cmp-go').onclick = () => {
        compareModels = [...box.querySelectorAll('input:checked')].map(i => i.value);
        compareOn = true; closeModal(); renderChips(); input.focus();
      };
    });
  }

  // ---------- generic modal ----------
  function showModal(html, init) {
    let m = $('#ai-modal');
    if (!m) {
      m = document.createElement('div'); m.id = 'ai-modal'; m.className = 'modal';
      m.innerHTML = '<div class="modal-box ai-box"></div>';
      document.body.appendChild(m);
      m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) closeModal(); });
      document.addEventListener('keydown', e => { if (e.key === 'Escape' && m.classList.contains('show')) closeModal(); });
    }
    m.querySelector('.modal-box').innerHTML = html;
    m.classList.add('show');
    init?.(m.querySelector('.modal-box'));
  }
  const closeModal = () => $('#ai-modal')?.classList.remove('show');

  // ---------- attachments ----------
  C('#cz-attach').onclick = () => C('#cz-file').click();
  C('#cz-file').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
  composer.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); composer.classList.add('drop'); } });
  composer.addEventListener('dragleave', () => composer.classList.remove('drop'));
  composer.addEventListener('drop', e => { e.preventDefault(); composer.classList.remove('drop'); addFiles([...e.dataTransfer.files]); });
  input.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  const TEXTY = /\.(txt|md|markdown|csv|tsv|json|ya?ml|toml|ini|cfg|xml|html?|css|scss|m?js|cjs|jsx|tsx?|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|php|sh|ps1|bat|sql|lua|r|dart|vue|svelte|tex|log)$/i;

  function downscale(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const max = 1600, k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => reject(new Error('unreadable image'));
      // The page CSP allows data: images but not blob: URLs.
      const fr = new FileReader();
      fr.onload = () => { img.src = fr.result; };
      fr.onerror = () => reject(new Error('unreadable image'));
      fr.readAsDataURL(file);
    });
  }
  async function addFiles(files) {
    for (const f of files) {
      if (pending.length >= 8) { toast('Up to 8 files per message', 'bad'); break; }
      try {
        if (/^image\//.test(f.type)) {
          pending.push({ name: f.name || 'image.png', kind: 'image', size: f.size, dataUrl: await downscale(f) });
        } else if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          if (f.size > 40e6) { toast(`${f.name} is too big (40 MB max)`, 'bad'); continue; }
          $('#chat-note').textContent = `Reading ${f.name}…`;
          const r = await S.pdfText(await f.arrayBuffer());
          $('#chat-note').textContent = '';
          if (!r.ok) { toast(r.error, 'bad'); continue; }
          if (!r.text.trim()) { toast(`${f.name} has no text layer (it may be scanned images)`, 'bad'); continue; }
          pending.push({ name: f.name, kind: 'text', size: f.size, text: r.text.slice(0, 150000), note: `${r.pages} page${r.pages === 1 ? '' : 's'}` });
        } else if (/^text\//.test(f.type) || TEXTY.test(f.name)) {
          if (f.size > 2e6) { toast(`${f.name} is too big (2 MB max for text)`, 'bad'); continue; }
          pending.push({ name: f.name, kind: 'text', size: f.size, text: (await f.text()).slice(0, 150000) });
        } else toast(`${f.name}: only images, PDFs and text or code files can be attached`, 'bad');
      } catch (e) { toast(`${f.name}: ${e.message}`, 'bad'); }
    }
    renderFiles(); syncSend(); input.focus();
  }
  function fileChip(f, i, removable) {
    return `<span class="cz-file${f.kind === 'image' ? ' img' : ''}" title="${esc(f.name)}">${f.kind === 'image' ? `<img src="${f.dataUrl}" alt="">` : '<svg class="i"><use href="#i-file"/></svg>'}<span><b>${esc(f.name)}</b><em>${f.note ? esc(f.note) + ' · ' : ''}${fmtSize(f.size || 0)}</em></span>${removable ? `<button data-rm="${i}" title="Remove"><svg class="i"><use href="#i-x"/></svg></button>` : ''}</span>`;
  }
  function renderFiles() {
    C('#cz-files').innerHTML = pending.map((f, i) => fileChip(f, i, true)).join('');
    C('#cz-files').hidden = !pending.length;
  }
  C('#cz-files').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (b) { pending.splice(+b.dataset.rm, 1); renderFiles(); syncSend(); } });

  // ---------- voice ----------
  let rec = null, recChunks = [], recStart = 0, recTimer = null;
  C('#cz-mic').onclick = async () => {
    if (rec) { rec.stop(); return; }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { toast("Couldn't use the microphone. Check Windows privacy settings for microphone access.", 'bad'); return; }
    recChunks = [];
    rec = new MediaRecorder(stream, { mimeType: 'audio/webm' });
    rec.ondataavailable = e => e.data.size && recChunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      clearInterval(recTimer); C('#cz-mic').classList.remove('rec'); rec = null;
      const blob = new Blob(recChunks, { type: 'audio/webm' });
      if (blob.size < 2000) { $('#chat-note').textContent = ''; return; }
      $('#chat-note').textContent = 'Transcribing…';
      const r = await S.transcribe(await blob.arrayBuffer(), 'audio/webm');
      $('#chat-note').textContent = '';
      if (!r.ok) { toast(r.error, 'bad'); return; }
      input.value = (input.value ? input.value.trimEnd() + ' ' : '') + r.text;
      autosize(); syncSend(); input.focus();
    };
    rec.start(); recStart = Date.now();
    C('#cz-mic').classList.add('rec');
    recTimer = setInterval(() => {
      const s = Math.round((Date.now() - recStart) / 1000);
      $('#chat-note').textContent = `Listening… ${s}s · click the mic to stop`;
      if (s >= 120) rec?.stop();
    }, 250);
  };

  // ---------- assistants and / commands ----------
  const STARTERS = [
    { id: 'a-review', name: 'Code reviewer', model: 'auto:smart', instructions: 'You are a senior code reviewer. Point out bugs, security problems and unclear code first, then smaller style issues. Quote the exact lines, explain why, and show the fix. Be direct and skip praise.' },
    { id: 'a-translate', name: 'Translator', model: 'auto', instructions: 'Translate the user\'s text. If they name a language, translate into it; otherwise translate into English, or from English into the language they last used. Keep the meaning, tone and formatting. Reply with only the translation.' },
    { id: 'a-email', name: 'Email polisher', model: 'auto', instructions: 'Rewrite the user\'s draft email so it is clear, friendly and concise. Keep their meaning and any facts, names and dates exactly. Reply with the improved email only, then one line listing what you changed.' },
    { id: 'a-explain', name: 'Explain simply', model: 'auto', instructions: 'Explain things in plain, everyday language for someone new to the topic. Use a short example or analogy, avoid jargon (or define it), and keep it brief.' },
  ];
  async function loadAI() {
    try { ai = await S.aiGet(); } catch { return; }
    if (!ai.assistants.length && !localStorage.getItem('assistantsSeeded')) {
      localStorage.setItem('assistantsSeeded', '1');
      ai = await S.aiSet({ assistants: STARTERS });
    }
  }
  let slashItems = [], slashActive = 0;
  function slashUpdate() {
    const v = input.value;
    const m = v.match(/^\/(\S*)$/);
    if (!m) { C('#slash').hidden = true; return; }
    const q = m[1].toLowerCase();
    slashItems = [
      ...ai.assistants.filter(a => !q || a.name.toLowerCase().includes(q)).map(a => ({ kind: 'assistant', a, label: a.name, hint: a.instructions.slice(0, 80) })),
      ...(!q || 'remember'.startsWith(q) ? [{ kind: 'remember', label: 'remember', hint: 'Save a fact for future chats, e.g. /remember I use Python 3.12' }] : []),
      ...(!q || 'assistants'.startsWith(q) || 'manage'.startsWith(q) ? [{ kind: 'manage', label: 'Manage assistants…', hint: 'Create, edit or delete assistants' }] : []),
    ];
    if (!slashItems.length) { C('#slash').hidden = true; return; }
    slashActive = Math.min(slashActive, slashItems.length - 1);
    C('#slash').innerHTML = `<div class="slash-head">Assistants and commands</div>` + slashItems.map((it, i) => `<div class="slash-item${i === slashActive ? ' act' : ''}" data-i="${i}"><b>${it.kind === 'assistant' ? esc(it.label) : it.kind === 'remember' ? '/remember' : esc(it.label)}</b><span>${esc(it.hint)}</span></div>`).join('');
    C('#slash').hidden = false;
  }
  function slashKey(e) {
    if (e.key === 'ArrowDown') { slashActive = (slashActive + 1) % slashItems.length; slashUpdate(); e.preventDefault(); return true; }
    if (e.key === 'ArrowUp') { slashActive = (slashActive - 1 + slashItems.length) % slashItems.length; slashUpdate(); e.preventDefault(); return true; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); slashPick(slashItems[slashActive]); return true; }
    if (e.key === 'Escape') { C('#slash').hidden = true; e.preventDefault(); return true; }
    return false;
  }
  function slashPick(it) {
    C('#slash').hidden = true;
    if (!it) return;
    if (it.kind === 'assistant') { assistant = it.a; input.value = ''; if (it.a.model && it.a.model !== 'auto' && modelSel.has(it.a.model)) modelSel.value = it.a.model; renderChips(); toast(`Using ${it.a.name}`); }
    else if (it.kind === 'remember') input.value = '/remember ';
    else if (it.kind === 'manage') { input.value = ''; openAssistants(); }
    autosize(); syncSend(); input.focus();
  }
  C('#slash').addEventListener('mousedown', e => { const it = e.target.closest('.slash-item'); if (it) { e.preventDefault(); slashPick(slashItems[+it.dataset.i]); } });

  function openAssistants(editId) {
    const list = ai.assistants;
    const cur = list.find(a => a.id === editId);
    const models = usableModels();
    showModal(`
      <h3>Assistants</h3>
      <p class="muted small">Reusable instructions for a kind of task. Type <b>/</b> in the chat box to use one.</p>
      <div class="as-grid">
        <div class="as-list">
          ${list.map(a => `<button class="as-item${a.id === editId ? ' on' : ''}" data-edit="${esc(a.id)}"><b>${esc(a.name)}</b><span>${esc(a.instructions.slice(0, 70))}</span></button>`).join('') || '<p class="muted small">No assistants yet.</p>'}
          <button class="ghost sm" data-edit="">+ New assistant</button>
        </div>
        <div class="as-form">
          <label>Name<input type="text" id="as-name" maxlength="60" value="${esc(cur?.name || '')}" placeholder="e.g. SQL helper"></label>
          <label>Instructions<textarea id="as-ins" rows="8" placeholder="How should it behave? What should it focus on or avoid?">${esc(cur?.instructions || '')}</textarea></label>
          <label>Model<select id="as-model"><option value="auto">Auto (follow routing)</option><option value="auto:smart">Smartest available</option><option value="auto:fast">Fastest available</option>${models.map(m => `<option value="${esc(m.id)}">${esc(m.name)} (${esc(m.tier)})</option>`).join('')}</select></label>
          <div class="row end">${cur ? '<button class="ghost danger" id="as-del">Delete</button>' : ''}<button class="ghost" data-close>Close</button><button class="primary" id="as-save">${cur ? 'Save' : 'Create'}</button></div>
        </div>
      </div>`, box => {
      const sel = box.querySelector('#as-model');
      if (cur?.model && ![...sel.options].some(o => o.value === cur.model)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(cur.model)}">${esc(cur.model)}</option>`);
      sel.value = cur?.model || 'auto';
      box.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openAssistants(b.dataset.edit));
      box.querySelector('#as-save').onclick = async () => {
        const name = box.querySelector('#as-name').value.trim(), ins = box.querySelector('#as-ins').value.trim();
        if (!name || !ins) { toast('Give it a name and instructions', 'bad'); return; }
        const a = { id: cur?.id || uid('a-'), name, instructions: ins, model: sel.value };
        ai = await S.aiSet({ assistants: cur ? list.map(x => x.id === cur.id ? a : x) : [...list, a] });
        if (assistant?.id === a.id) { assistant = a; renderChips(); }
        toast(cur ? 'Saved' : `Created ${name}`, 'good'); openAssistants(a.id);
      };
      box.querySelector('#as-del')?.addEventListener('click', async () => {
        ai = await S.aiSet({ assistants: list.filter(x => x.id !== cur.id) });
        if (assistant?.id === cur.id) { assistant = null; renderChips(); }
        openAssistants();
      });
    });
  }

  // ---------- rendering ----------
  const cur = m => (m.versions && m.versions[m.vi ?? m.versions.length - 1]) || m;
  function sourcesHtml(sources) {
    if (!sources?.length) return '';
    return `<div class="msg-sources"><span>Sources</span>${sources.map(s => s.url
      ? `<a href="#" class="src" data-ext="${esc(s.url)}" title="${esc(s.url)}"><b>${s.n}</b>${esc(s.title || new URL(s.url).hostname)}</a>`
      : `<a href="#" class="src" data-file="${esc(s.file)}" title="${esc(s.file)}"><b>${String(s.n).replace(/^(\d)/, 'D$1')}</b>${esc(s.rel)}${s.line > 1 ? `:${s.line}` : ''}</a>`).join('')}</div>`;
  }
  function versionNav(m, kind) {
    if (!m.versions || m.versions.length < 2) return '';
    const i = m.vi ?? m.versions.length - 1;
    return `<span class="ver-nav"><button data-act="${kind}-prev" ${i === 0 ? 'disabled' : ''} title="Previous version">‹</button>${i + 1} / ${m.versions.length}<button data-act="${kind}-next" ${i === m.versions.length - 1 ? 'disabled' : ''} title="Next version">›</button></span>`;
  }
  function msgEl(m) {
    const el = document.createElement('div');
    el.className = `msg ${m.role}`;
    el._m = m;
    if (m.role === 'user') {
      el.innerHTML = `<div class="msg-ucol">
        ${m.files?.length ? `<div class="msg-files">${m.files.map(f => fileChip(f, 0, false)).join('')}</div>` : ''}
        ${m.content ? `<div class="msg-body">${esc(m.content)}</div>` : ''}
        ${m.assistantName ? `<div class="msg-as"><svg class="i"><use href="#i-robot"/></svg>${esc(m.assistantName)}</div>` : ''}
        <div class="msg-tools u">${versionNav(m, 'u')}<button class="ghost" data-act="edit" title="Edit and resend"><svg class="i"><use href="#i-edit"/></svg>Edit</button></div>
      </div>`;
      return el;
    }
    if (m.compare) {
      el.classList.add('cmp');
      el.innerHTML = `<div class="cmp-grid" style="--n:${m.compare.length}">${m.compare.map((c, i) => `
        <div class="cmp-col${m.picked === i ? ' picked' : ''}" data-col="${i}">
          <div class="cmp-head"><b>${esc(c.name || c.model)}</b>${c.streaming ? '<span class="typing"><i></i><i></i><i></i></span>' : ''}</div>
          <div class="msg-body">${c.content ? md(c.content) : c.streaming ? '' : `<p class="muted">${esc(c.meta || 'No answer')}</p>`}</div>
          ${!c.streaming && c.content ? `<div class="msg-meta">${esc(c.meta || '')}</div>${c.content ? `<button class="${m.picked === i ? 'primary' : 'ghost'} sm" data-pick="${i}">${m.picked === i ? 'Continuing with this' : 'Continue with this'}</button>` : ''}` : ''}
        </div>`).join('')}</div>`;
      return el;
    }
    const v = cur(m);
    el.innerHTML = `<div class="msg-body">${v.content ? md(v.content) : m.status ? `<span class="msg-status"><span class="typing"><i></i><i></i><i></i></span>${esc(m.status)}</span>` : '<span class="typing"><i></i><i></i><i></i></span>'}</div>`;
    if (v.sources?.length && !m.streaming) el.insertAdjacentHTML('beforeend', sourcesHtml(v.sources));
    if (v.meta) el.insertAdjacentHTML('beforeend', `<div class="msg-meta${v.error ? ' err' : ''}"${v.metaTip ? ` title="${esc(v.metaTip)}"` : ''}>${esc(v.meta)}</div>`);
    if (v.content && !m.streaming) {
      el.insertAdjacentHTML('beforeend', `<div class="msg-tools">${versionNav(m, 'a')}<button class="ghost" data-act="copy"><svg class="i"><use href="#i-copy"/></svg>Copy</button><button class="ghost" data-act="regen"><svg class="i"><use href="#i-refresh"/></svg>Regenerate</button></div>`);
    }
    return el;
  }
  function renderAll() {
    const log = $('#chat-log'); log.innerHTML = '';
    chat.messages.forEach(m => log.appendChild(msgEl(m)));
    place(); scrollDown();
  }
  const rerender = m => { const el = [...$('#chat-log').children].find(x => x._m === m); if (el) el.replaceWith(msgEl(m)); };
  const scrollDown = () => { const sc = $('#chat-scroll'); sc.scrollTop = sc.scrollHeight; };
  const nearBottom = () => { const sc = $('#chat-scroll'); return sc.scrollHeight - sc.scrollTop - sc.clientHeight < 200; };

  S.onPlayDelta(({ id, delta }) => deltaFns.get(id)?.(delta));

  // Clicks inside the conversation: message tools, code blocks, sources, compare.
  $('#chat-log').addEventListener('click', async e => {
    const el = e.target.closest('.msg'); const m = el?._m;
    const codeBtn = e.target.closest('[data-code]');
    if (codeBtn) {
      const pre = codeBtn.closest('pre'); const code = pre.querySelector('code').textContent;
      if (codeBtn.dataset.code === 'copy') { S.copy(code); toast('Code copied'); }
      else { S.canvasOpen(code, pre.dataset.lang); }
      return;
    }
    const src = e.target.closest('[data-file]');
    if (src) { e.preventDefault(); S.docsOpen(src.dataset.file); return; }
    const cite = e.target.closest('.cite');
    if (cite && m) { const v = cur(m); const s = v.sources?.find(x => String(x.n) === cite.dataset.n); if (s?.url) S.openExternal(s.url); else if (s?.file) S.docsOpen(s.file); return; }
    const pick = e.target.closest('[data-pick]');
    if (pick && m && !busy) { m.picked = +pick.dataset.pick; rerender(m); save(); toast('The conversation continues from this answer'); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act || !m) return;
    if (act === 'copy') { S.copy(cur(m).content); toast('Copied'); }
    if (act === 'regen') regenerate(m);
    if (act === 'edit') startEdit(el, m);
    if (act === 'a-prev' || act === 'a-next') { m.vi = Math.max(0, Math.min(m.versions.length - 1, (m.vi ?? m.versions.length - 1) + (act === 'a-next' ? 1 : -1))); syncVersion(m); rerender(m); save(); }
    if ((act === 'u-prev' || act === 'u-next') && !busy) switchUser(m, act === 'u-next' ? 1 : -1);
  });

  function syncVersion(m) { const v = cur(m); m.content = v.content; m.meta = v.meta; m.metaTip = v.metaTip; m.error = v.error; m.sources = v.sources; }

  // ---------- edit and branch ----------
  function startEdit(el, m) {
    if (busy) return;
    const body = el.querySelector('.msg-ucol');
    body.innerHTML = `<textarea class="edit-box" rows="3">${esc(m.content)}</textarea><div class="row end"><button class="ghost sm" data-e="cancel">Cancel</button><button class="primary sm" data-e="save">Send</button></div>`;
    const ta = body.querySelector('textarea'); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.style.height = Math.min(ta.scrollHeight + 4, 300) + 'px';
    body.addEventListener('click', ev => {
      const b = ev.target.closest('[data-e]'); if (!b) return;
      ev.stopPropagation();
      if (b.dataset.e === 'cancel') { rerender(m); return; }
      const t = ta.value.trim(); if (!t) return;
      const i = chat.messages.indexOf(m);
      if (!m.versions) m.versions = [{ content: m.content, files: m.files }];
      m.versions[m.vi ?? m.versions.length - 1].tail = chat.messages.slice(i + 1);
      m.versions.push({ content: t, files: m.files });
      m.vi = m.versions.length - 1;
      m.content = t;
      chat.messages = chat.messages.slice(0, i + 1);
      renderAll(); run();
    });
    ta.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); body.querySelector('[data-e=save]').click(); } if (ev.key === 'Escape') rerender(m); });
  }
  function switchUser(m, dir) {
    const i = chat.messages.indexOf(m);
    const vi = m.vi ?? m.versions.length - 1;
    const ni = Math.max(0, Math.min(m.versions.length - 1, vi + dir));
    if (ni === vi) return;
    m.versions[vi].tail = chat.messages.slice(i + 1);
    m.vi = ni; m.content = m.versions[ni].content; m.files = m.versions[ni].files;
    chat.messages = [...chat.messages.slice(0, i + 1), ...(m.versions[ni].tail || [])];
    renderAll(); save();
  }

  // ---------- building the request ----------
  // The app-facts note (~750 tokens) only goes along when the chat is about the app.
  const ABOUT_APP = /(this (app|program|tool)|the app|free llm stack|gateway|relay|ledger|providers?|api keys?|keys?|quotas?|free(ly)?|tokens?|judge|rout(ing|er)|freebuff|claude code|transparenw*|telemetry|privacy|installw*|settings?|themes?|ollama|rate limits?|limits?|cost|paid|pay|billed|sidebar|shared context|handoff|token saver)/i;
  const fmtTok = n => n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);
  const NAMES = { cache: 'reused answer', trim: 'trim whitespace', smartContext: 'app facts left out', reuseCode: 'repeated code', compact: 'compaction', history: 'history limit' };

  function apiContent(m) {
    if (m.role !== 'user') {
      if (m.compare) { const c = m.compare[m.picked ?? 0] || m.compare.find(x => x.content); return c?.content || ''; }
      return cur(m).content;
    }
    let text = m.content || '';
    const files = m.files || [];
    for (const f of files.filter(f => f.kind === 'text')) text += `\n\n--- Attached file: ${f.name} ---\n${f.text}`;
    const imgs = files.filter(f => f.kind === 'image');
    if (!imgs.length) return text;
    return [{ type: 'text', text: text || 'Describe this image.' }, ...imgs.map(f => ({ type: 'image_url', image_url: { url: f.dataUrl } }))];
  }

  async function buildMessages(lastUser, extraSystem) {
    const history = chat.messages.filter(x => !x.error && !x.streaming && (x.role === 'user' || cur(x).content || x.compare))
      .map(x => ({ role: x.role, content: apiContent(x) }))
      .filter(x => x.content && (typeof x.content !== 'string' || x.content.trim()));
    const sys = [];
    let contextSkipped = 0;
    if (window.appContext) {
      const cfg = (await S.saverGet().catch(() => null))?.config;
      const note = window.appContext();
      const relevant = chat.messages.some(x => x.role === 'user' && ABOUT_APP.test(x.content || ''));
      if (!cfg?.smartContext || relevant) sys.push(note);
      else contextSkipped = note.length;
    }
    if (assistant) sys.push(`Instructions for this chat (the "${assistant.name}" assistant):\n${assistant.instructions}`);
    if (ai.memory?.on && ai.memory.facts.length) sys.push(`Things the user asked you to remember about them. Use them when relevant; don't mention this list unless asked:\n${ai.memory.facts.map(f => `- ${f.text}`).join('\n')}`);
    if (extraSystem) sys.push(extraSystem);
    if (sys.length) history.unshift({ role: 'system', content: sys.join('\n\n---\n\n') });
    return { messages: history, contextSkipped };
  }

  // Web and document lookups for the newest message.
  async function lookups(m, userText) {
    const parts = [], sources = [];
    if (webOn) {
      m.status = 'Searching the web…'; rerender(m);
      const r = await S.webSearch(userText.slice(0, 300));
      if (r.ok && r.results.length) {
        r.results.forEach((x, i) => sources.push({ n: i + 1, title: x.title, url: x.url }));
        parts.push(`Web search results for the user's latest message (via ${r.provider}). Use them to answer, and cite them inline as [1], [2] etc. matching these numbers. If they don't answer the question, say so.\n\n` +
          r.results.map((x, i) => `[${i + 1}] ${x.title}\nURL: ${x.url}\n${(x.text || x.snippet || '').slice(0, 3500)}`).join('\n\n'));
      } else toast(`Web search didn't work: ${r.error || 'no results'}. Answering without it.`, 'bad');
    }
    if (docsOn && docsFolder) {
      m.status = 'Searching your documents…'; rerender(m);
      const r = await S.docsQuery(docsFolder, userText);
      if (r.ok && r.hits.length) {
        r.hits.forEach((h, i) => sources.push({ n: `D${i + 1}`, file: h.file, rel: h.rel, line: h.line }));
        parts.push(`Excerpts from the user's own documents (folder "${docsFolder.split(/[\\/]/).pop()}"). Answer from these where they're relevant, and cite them inline as [D1], [D2] etc. If they don't contain the answer, say so.\n\n` +
          r.hits.map((h, i) => `[D${i + 1}] ${h.rel} (line ${h.line})\n${h.text}`).join('\n\n'));
      } else if (r.ok) toast('Nothing in your documents matched this message', 'bad');
    }
    m.status = '';
    return { extra: parts.join('\n\n===\n\n'), sources };
  }

  // ---------- sending ----------
  function stream(id, onDelta) { deltaFns.set(id, onDelta); }
  function stopAll() { (busy?.ids || []).forEach(id => S.playStop(id)); }

  function metaOf(r) {
    const tok = r.usage ? ` · ${r.usage.completion_tokens ?? '?'} tokens` : '';
    const saved = r.savedTotal > 0 ? ` · saved ~${fmtTok(r.savedTotal)} tokens` : '';
    return {
      meta: r.cached ? `${r.served} · reused answer, no quota used${saved}` : `${r.served} · ${(r.totalMs / 1000).toFixed(1)}s${tok}${saved} · $0.00`,
      metaTip: r.fallback ? `No cloud model could answer, so a model running on this PC (Ollama) answered instead.\nReason: ${r.fallbackReason || 'unknown'}`
        : r.saved ? Object.entries(r.saved).filter(([, v]) => v > 0).map(([k, v]) => `${NAMES[k] || k}: ~${fmtTok(v)} tokens`).join('\n') : '',
    };
  }

  async function run(target, regen = false) {
    const lastUser = [...chat.messages].reverse().find(x => x.role === 'user');
    const userText = lastUser?.content || '';
    let m = target;
    if (!m) {
      m = { role: 'assistant', content: '', streaming: true };
      chat.messages.push(m);
      $('#chat-log').appendChild(msgEl(m));
    }
    m.streaming = true;
    place(); scrollDown();
    busy = { ids: [] }; syncSend();

    const { extra, sources } = await lookups(m, userText);
    const { messages, contextSkipped } = await buildMessages(lastUser, extra);

    if (compareOn && !target) {
      const names = Object.fromEntries(usableModels().map(x => [x.id, x.name]));
      m.compare = compareModels.map(id => ({ model: id, name: names[id] || id, content: '', streaming: true }));
      m.picked = undefined; rerender(m);
      await Promise.all(m.compare.map(async (c, i) => {
        const id = `p${Date.now()}${i}`; busy.ids.push(id);
        stream(id, d => {
          c.content += d;
          const col = [...$('#chat-log').children].find(x => x._m === m)?.querySelector(`[data-col="${i}"] .msg-body`);
          if (col) col.innerHTML = md(c.content);
          if (nearBottom()) scrollDown();
        });
        const r = await S.playSend({ id, model: c.model, messages, noCache: regen, contextSkipped });
        deltaFns.delete(id);
        c.streaming = false;
        if (r.ok) { c.content = r.text || c.content; c.meta = metaOf(r).meta; }
        else { c.content = r.text || c.content; c.meta = r.error; c.error = !c.content; }
        rerender(m);
      }));
      m.streaming = false; m.content = '';
      busy = null; syncSend(); save(); return;
    }

    const v = { content: '', sources };
    const id = `p${Date.now()}`; busy.ids.push(id);
    let el = null;
    stream(id, d => {
      v.content += d;
      el ||= [...$('#chat-log').children].find(x => x._m === m);
      const body = el?.querySelector('.msg-body');
      if (body) body.innerHTML = md(v.content);
      if (nearBottom()) scrollDown();
    });
    if (target) { if (!m.versions) m.versions = [{ content: m.content, meta: m.meta, metaTip: m.metaTip, sources: m.sources }]; m.versions.push(v); m.vi = m.versions.length - 1; }
    else { m.versions = undefined; }
    m.content = ''; m.status = ''; rerender(m);
    const model = assistant?.model && assistant.model !== 'auto' && modelSel.value === 'auto' ? assistant.model : modelSel.value;
    const r = await S.playSend({ id, model, messages, noCache: regen, contextSkipped });
    deltaFns.delete(id);
    busy = null; m.streaming = false;
    if (r.ok) Object.assign(v, { content: r.text || v.content }, metaOf(r));
    else { v.content = r.text || v.content; v.meta = r.error; v.error = !v.content; }
    if (m.versions) m.vi = m.versions.indexOf(v);
    Object.assign(m, { content: v.content, meta: v.meta, metaTip: v.metaTip, error: v.error, sources: v.sources });
    if (m.versions) m.versions[m.vi] = { content: v.content, meta: v.meta, metaTip: v.metaTip, error: v.error, sources: v.sources };
    rerender(m); syncSend(); if (nearBottom()) scrollDown(); save();
  }

  async function send(text) {
    const t = (text ?? input.value).trim();
    if ((!t && !pending.length) || busy || !gatewayUp()) return;
    const rem = t.match(/^\/remember\s+([\s\S]+)/i);
    if (rem) {
      const facts = [...(ai.memory.facts || []), { id: uid('f'), text: rem[1].trim().slice(0, 500) }];
      ai = await S.aiSet({ memory: { on: true, facts } });
      input.value = ''; autosize(); syncSend();
      toast('Remembered. Manage memory in Settings.', 'good');
      return;
    }
    input.value = ''; autosize(); C('#slash').hidden = true;
    if (!chat.title) chat.title = (t || pending[0]?.name || 'Attachment').replace(/\s+/g, ' ').slice(0, 60);
    const um = { role: 'user', content: t, files: pending.length ? pending : undefined, assistantName: assistant?.name };
    pending = []; renderFiles();
    chat.messages.push(um);
    if (chat.messages.length === 1) renderAll(); else { $('#chat-log').appendChild(msgEl(um)); place(); }
    run();
  }
  function regenerate(m) {
    if (busy) return;
    if (chat.messages[chat.messages.length - 1] !== m) {
      // Regenerating an earlier answer drops what came after it.
      chat.messages = chat.messages.slice(0, chat.messages.indexOf(m) + 1);
      renderAll();
    }
    run(m, true);
  }

  // ---------- history ----------
  const KEEP = ['role', 'content', 'meta', 'error', 'files', 'sources', 'versions', 'vi', 'compare', 'picked', 'assistantName'];
  const pack = m => Object.fromEntries(KEEP.filter(k => m[k] !== undefined).map(k => [k, k === 'versions' ? m.versions.map(v => ({ ...v, tail: v.tail?.map(pack) })) : m[k]]));
  async function save() {
    if (!chat.messages.length) return;
    await S.chatsSave({ id: chat.id, title: chat.title, model: modelSel.value, assistant: assistant?.id, messages: chat.messages.map(pack) });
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
    if (busy) stopAll();
    const c = await S.chatsGet(id); if (!c) return renderList();
    chat = { id: c.id, title: c.title, messages: c.messages };
    if (c.model && modelSel.has(c.model)) modelSel.value = c.model;
    assistant = ai.assistants.find(a => a.id === c.assistant) || null;
    compareOn = false; renderChips();
    document.querySelector('[data-page=home]').click();
    renderAll(); renderList();
  }
  function newChat() {
    if (busy) stopAll();
    chat = { id: uid(), title: '', messages: [] };
    assistant = null; compareOn = false; pending = []; renderFiles(); renderChips();
    renderAll(); renderList();
    document.querySelector('[data-page=home]').click();
    setTimeout(() => input.focus(), 30);
  }

  // A Quick Ask conversation, continued here.
  S.onQuickImport(p => {
    if (busy) stopAll();
    chat = { id: uid(), title: (p.messages[0]?.content || 'Quick Ask').replace(/\s+/g, ' ').slice(0, 60), messages: p.messages.map(m => ({ role: m.role, content: m.content, meta: m.meta })) };
    renderAll(); save();
    document.querySelector('[data-page=home]').click();
    setTimeout(() => input.focus(), 30);
  });

  $('#new-chat').onclick = newChat;
  document.addEventListener('keydown', e => { if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newChat(); } });
  $('#suggests').querySelectorAll('button').forEach(b => b.onclick = () => send(b.textContent));
  S.onState(s => { syncSend(); if (s.state === 'running' || s.state === 'external') loadModels(); });

  window.stackChat = { newChat, refreshList: renderList, openAssistants: () => openAssistants(), reloadAI: async () => { await loadAI(); } };
  place(); renderList(); syncSend(); renderChips();
  loadAI();
  S.getSettings().then(s => { docsFolder = s.docsFolder || ''; }).catch(() => {});
  S.status().then(s => setTimeout(() => { syncSend(); if (['running', 'external'].includes(s.state)) loadModels(); }, 400));
  setTimeout(() => input.focus(), 100);
})();
