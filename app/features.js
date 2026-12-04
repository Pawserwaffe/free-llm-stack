// AI features for the chat: web search, PDF text, your-documents search,
// code canvas preview, speech-to-text, saved assistants and memory, and the
// Quick Ask hotkey window. Everything runs on this PC; the only network calls
// are to the local gateway, and to the web for search when the user turns it on.
const fs = require('fs');
const os = require('os');
const path = require('path');

const strip = html => String(html)
  .replace(/<(script|style|noscript|svg|head|nav|footer|form)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
  .replace(/[ \t\r]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

async function fetchText(url, ms = 7000, max = 1_500_000) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,text/plain' }, signal: AbortSignal.timeout(ms), redirect: 'follow' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const type = r.headers.get('content-type') || '';
  if (!/text\/|html|xml|json/.test(type)) throw new Error('not a web page');
  const buf = Buffer.from(await r.arrayBuffer()).subarray(0, max);
  return buf.toString('utf8');
}

// ---------- web search ----------
async function searchGateway(base, key, query) {
  const r = await fetch(`${base}/v1/search`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, max_results: 6 }), signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`gateway search ${r.status}`);
  const j = await r.json();
  const results = (j.results || []).map(x => ({ title: x.title || x.url, url: x.url, snippet: x.content || x.snippet || '' })).filter(x => /^https?:/.test(x.url || ''));
  if (!results.length) throw new Error('no results');
  return { provider: j.engine || j.provider || 'gateway', results };
}

async function searchDuck(query) {
  const r = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `q=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(12000),
  });
  const html = await r.text();
  const results = [];
  const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
  for (const m of html.matchAll(re)) {
    let url = m[1].replace(/&amp;/g, '&');
    const u = url.match(/[?&]uddg=([^&]+)/); if (u) url = decodeURIComponent(u[1]);
    if (url.startsWith('//')) url = 'https:' + url;
    if (!/^https?:/.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    results.push({ title: strip(m[2]), url, snippet: strip(m[3] || '') });
    if (results.length >= 6) break;
  }
  if (!results.length) throw new Error('No search results. The search service may be busy; try again.');
  return { provider: 'DuckDuckGo', results };
}

async function webSearch({ base, key, query }) {
  let out;
  try { out = key ? await searchGateway(base, key, query) : null; } catch { out = null; }
  if (!out) out = await searchDuck(query);
  // Read the top pages so the model answers from them, not just the snippets.
  const top = out.results.slice(0, 4);
  await Promise.all(top.map(async r => {
    try { r.text = strip(await fetchText(r.url)).slice(0, 3500); } catch { r.text = ''; }
  }));
  return { provider: out.provider, results: out.results.slice(0, 6) };
}

// ---------- PDF text ----------
let pdfParse = null;
async function pdfText(buf) {
  pdfParse ||= require('pdf-parse/lib/pdf-parse.js');
  const d = await pdfParse(Buffer.from(buf), { max: 200 });
  return { text: String(d.text || '').replace(/[ \t]+\n/g, '\n').trim(), pages: d.numpages };
}

// ---------- your documents (local keyword index, BM25) ----------
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', 'venv', '.venv', '__pycache__', 'target', '.idea', '.vscode', 'coverage', 'bin', 'obj', '.cache']);
const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.rst', '.adoc', '.csv', '.tsv', '.json', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.xml', '.html', '.htm', '.css', '.scss', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.swift', '.c', '.h', '.cpp', '.hpp', '.cs', '.php', '.sh', '.ps1', '.bat', '.sql', '.lua', '.r', '.dart', '.vue', '.svelte', '.tex', '.log', '.env.example']);
const STOP = new Set('the a an and or of to in on for is are was were be been it this that with as at by from what how why when where which who does do did can could should would i you we they he she my your our their me us them not no yes if then so than but about into over under any all some'.split(' '));
const tokens = s => String(s).toLowerCase().split(/[^a-z0-9_]+/).filter(w => w.length > 1 && !STOP.has(w));
const indexes = new Map();

async function buildIndex(folder, onProgress) {
  const files = [];
  const walk = dir => {
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (files.length >= 4000) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(p); }
      else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (TEXT_EXT.has(ext) || ext === '.pdf') files.push(p);
      }
    }
  };
  walk(folder);
  const chunks = [], df = new Map();
  let done = 0;
  for (const f of files) {
    let text = '';
    try {
      const st = fs.statSync(f);
      if (path.extname(f).toLowerCase() === '.pdf') { if (st.size <= 25e6) text = (await pdfText(fs.readFileSync(f))).text; }
      else if (st.size <= 1e6) text = fs.readFileSync(f, 'utf8');
    } catch { /* unreadable: skip */ }
    if (text && !text.includes('\u0000')) {
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i += 40) {
        const body = lines.slice(i, i + 40).join('\n').trim();
        if (body.length < 20) continue;
        const tf = new Map();
        const toks = tokens(body + ' ' + path.basename(f));
        for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
        for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
        chunks.push({ file: f, line: i + 1, text: body.slice(0, 2400), tf, len: toks.length });
      }
    }
    if (++done % 50 === 0) onProgress?.({ done, total: files.length });
  }
  const avg = chunks.reduce((a, c) => a + c.len, 0) / Math.max(1, chunks.length);
  const idx = { folder, files: files.length, chunks, df, avg, built: Date.now() };
  indexes.set(folder, idx);
  return idx;
}

function queryIndex(idx, q, k = 6) {
  const qt = [...new Set(tokens(q))];
  if (!qt.length) return [];
  const N = idx.chunks.length;
  const scored = [];
  for (const c of idx.chunks) {
    let s = 0;
    for (const t of qt) {
      const f = c.tf.get(t); if (!f) continue;
      const n = idx.df.get(t) || 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * c.len / idx.avg));
    }
    if (s > 0) scored.push([s, c]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  const seen = new Map(), out = [];
  const floor = (scored[0]?.[0] || 0) * 0.25; // drop weak matches next to a strong one
  for (const [score, c] of scored) {
    if (score < floor) break;
    const n = seen.get(c.file) || 0;
    if (n >= 2) continue; // at most two passages per file
    seen.set(c.file, n + 1);
    out.push({ file: c.file, rel: path.relative(idx.folder, c.file), line: c.line, text: c.text, score: +score.toFixed(2) });
    if (out.length >= k) break;
  }
  return out;
}

// ---------- register ----------
function registerFeatures(o) {
  const { ipcMain, BrowserWindow, dialog, shell, clipboard, globalShortcut, session, app, BASE, getKey, getSettings, saveSettings, scheduleSync, log, getMainWindow, preload, icon } = o;

  ipcMain.handle('web:search', async (_e, query) => {
    try { return { ok: true, ...(await webSearch({ base: BASE, key: await getKey(), query: String(query).slice(0, 400) })) }; }
    catch (e) { return { ok: false, error: e.message }; }
  });

  ipcMain.handle('files:pdf', async (_e, buf) => {
    try { return { ok: true, ...(await pdfText(buf)) }; } catch (e) { return { ok: false, error: `Couldn't read this PDF (${e.message}).` }; }
  });

  ipcMain.handle('docs:pick', async () => {
    const r = await dialog.showOpenDialog(getMainWindow(), { title: 'Choose a folder of documents', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { ok: false };
    const s = getSettings(); s.docsFolder = r.filePaths[0]; saveSettings(s);
    return { ok: true, folder: r.filePaths[0] };
  });
  ipcMain.handle('docs:index', async (e, folder, force) => {
    if (!folder || !fs.existsSync(folder)) return { ok: false, error: 'That folder no longer exists.' };
    let idx = indexes.get(folder);
    if (!idx || force || Date.now() - idx.built > 10 * 60000) idx = await buildIndex(folder, p => e.sender.send('docs:progress', p));
    return { ok: true, folder, files: idx.files, chunks: idx.chunks.length };
  });
  ipcMain.handle('docs:query', async (_e, folder, q) => {
    try {
      let idx = indexes.get(folder);
      if (!idx) idx = await buildIndex(folder);
      return { ok: true, hits: queryIndex(idx, q) };
    } catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('docs:open', (_e, file) => {
    if (typeof file !== 'string' || ![...indexes.values()].some(i => i.chunks.some(c => c.file === file))) return false;
    shell.showItemInFolder(file); return true;
  });

  // Code canvas: a separate, sandboxed window with no access to the app or your files.
  let canvasWin = null;
  ipcMain.handle('canvas:open', async (_e, { code, lang }) => {
    const l = String(lang || '').toLowerCase();
    let html = String(code || '');
    if (l === 'svg' || (/^\s*<svg[\s>]/i.test(html) && !/<html/i.test(html))) html = `<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#fff">${html}</body>`;
    else if (['js', 'javascript'].includes(l)) html = `<!doctype html><meta charset="utf-8"><body style="font:14px system-ui;padding:16px"><pre id="out"></pre><script>const o=document.getElementById('out');const w=(...a)=>o.textContent+=a.map(x=>typeof x==='object'?JSON.stringify(x,null,2):String(x)).join(' ')+'\\n';console.log=w;console.error=w;window.onerror=m=>w('Error: '+m);<\/script><script>${html.replace(/<\/script/gi, '<\\/script')}<\/script></body>`;
    else if (!/<html|<!doctype/i.test(html)) html = `<!doctype html><meta charset="utf-8">${html}`;
    const file = path.join(os.tmpdir(), 'free-llm-stack-canvas.html');
    fs.writeFileSync(file, html);
    if (!canvasWin || canvasWin.isDestroyed()) {
      const ses = session.fromPartition('canvas');
      ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
      canvasWin = new BrowserWindow({
        width: 900, height: 700, title: 'Preview', icon, autoHideMenuBar: true,
        webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: true },
      });
      canvasWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      canvasWin.webContents.on('will-navigate', ev => ev.preventDefault());
    }
    await canvasWin.loadFile(file);
    canvasWin.show(); canvasWin.focus();
    return true;
  });

  ipcMain.handle('stt:transcribe', async (_e, buf, mime) => {
    const key = await getKey();
    if (!key) return { ok: false, error: 'Start the gateway first.' };
    try {
      const fd = new FormData();
      const ext = /ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : /mp4|m4a/.test(mime) ? 'm4a' : 'webm';
      fd.append('file', new Blob([Buffer.from(buf)], { type: mime || 'audio/webm' }), `speech.${ext}`);
      fd.append('model', 'auto');
      fd.append('response_format', 'json');
      const r = await fetch(`${BASE}/v1/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd, signal: AbortSignal.timeout(60000) });
      const j = await r.json().catch(() => null);
      if (!r.ok) {
        const code = j?.error?.code;
        if (r.status === 503 || code === 'no_transcription_models') return { ok: false, error: 'No speech-to-text model is set up. Add a Groq or Cloudflare key under Providers & keys.' };
        const msg = j?.error?.message || `HTTP ${r.status}`;
        if (r.status === 429 || /429|rate.?limit/i.test(msg)) return { ok: false, error: 'Speech-to-text is rate-limited right now. Try again in a minute, or add another provider key.' };
        return { ok: false, error: msg.length > 200 ? `${msg.slice(0, 200)}…` : msg };
      }
      return { ok: true, text: String(j?.text || '').trim() };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // Saved assistants and memory live in settings, so they sync with preferences.
  const aiGet = () => {
    const s = getSettings();
    return { assistants: Array.isArray(s.assistants) ? s.assistants : [], memory: { on: !!s.memory?.on, facts: Array.isArray(s.memory?.facts) ? s.memory.facts : [] }, quickAsk: { on: s.quickAsk?.on !== false, key: s.quickAsk?.key || 'Control+Shift+Space' } };
  };
  ipcMain.handle('ai:get', () => aiGet());
  ipcMain.handle('ai:set', (_e, patch = {}) => {
    const s = getSettings();
    const clean = v => String(v ?? '').slice(0, 8000);
    if (Array.isArray(patch.assistants)) s.assistants = patch.assistants.slice(0, 100).map(a => ({ id: clean(a.id).slice(0, 40), name: clean(a.name).slice(0, 60), instructions: clean(a.instructions), model: clean(a.model).slice(0, 120) || 'auto' })).filter(a => a.id && a.name);
    if (patch.memory) s.memory = { on: !!patch.memory.on, facts: (patch.memory.facts || []).slice(0, 200).map(f => ({ id: clean(f.id).slice(0, 40), text: clean(f.text).slice(0, 500) })).filter(f => f.text) };
    if (patch.quickAsk) { s.quickAsk = { on: !!patch.quickAsk.on, key: s.quickAsk?.key || 'Control+Shift+Space' }; registerQuick(); }
    saveSettings(s); scheduleSync();
    return aiGet();
  });

  ipcMain.handle('clip:read', async () => String((await clipboard.readText()) ?? '').slice(0, 20000));

  // ---------- Quick Ask ----------
  let quickWin = null;
  function showQuick() {
    if (!quickWin || quickWin.isDestroyed()) {
      quickWin = new BrowserWindow({
        width: 680, height: 132, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false,
        transparent: true, backgroundColor: '#00000000', icon,
        webPreferences: { preload, contextIsolation: true },
      });
      quickWin.loadFile(path.join(__dirname, 'ui', 'quick.html'));
      quickWin.on('blur', () => { if (!quickWin.webContents.isDevToolsOpened()) quickWin.hide(); });
      quickWin.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
    }
    const { screen } = require('electron');
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    quickWin.setBounds({ x: Math.round(d.x + (d.width - 680) / 2), y: Math.round(d.y + d.height * 0.18), width: 680, height: quickWin.getBounds().height });
    quickWin.show(); quickWin.focus();
    quickWin.webContents.send('quick:shown');
  }
  ipcMain.handle('quick:resize', (_e, h) => { if (quickWin && !quickWin.isDestroyed()) { const b = quickWin.getBounds(); quickWin.setBounds({ ...b, height: Math.max(120, Math.min(640, Math.round(h))) }); } });
  ipcMain.handle('quick:hide', () => quickWin?.hide());
  ipcMain.handle('quick:toApp', (_e, payload) => {
    quickWin?.hide();
    const w = getMainWindow(); if (!w) return;
    w.show(); w.focus(); w.webContents.send('quick:import', payload);
  });
  function registerQuick() {
    const s = getSettings();
    const key = s.quickAsk?.key || 'Control+Shift+Space';
    try { globalShortcut.unregister(key); } catch {}
    if (s.quickAsk?.on === false) return;
    try { if (!globalShortcut.register(key, showQuick)) log?.(`Quick Ask: ${key} is in use by another app`); } catch (e) { log?.(`Quick Ask: ${e.message}`); }
  }
  app.on('will-quit', () => globalShortcut.unregisterAll());
  return { registerQuick };
}

module.exports = { registerFeatures, webSearch, queryIndex, buildIndex, strip };
