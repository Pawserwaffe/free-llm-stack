// Free LLM Stack: desktop app for the FreeLLMAPI gateway, Freebuff and
// Claude Code on the free pool.
//
// The gateway runs as a child process under a real Node binary (bundled in the
// installer, the system `node` in development), because its native SQLite
// module is built for that Node, not for Electron.
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog, nativeImage, safeStorage, clipboard, globalShortcut, session } = require('electron');
const { registerFeatures } = require('./features');
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');

const PACKAGED = app.isPackaged;
const DEV_ROOT = path.resolve(__dirname, '..');
const RES = PACKAGED ? process.resourcesPath : DEV_ROOT;
const GATEWAY_DIR = PACKAGED ? path.join(RES, 'gateway') : path.join(DEV_ROOT, 'freellmapi');
const SERVER_ENTRY = path.join(GATEWAY_DIR, 'server', 'dist', 'index.js');
const CLIENT_DIST = path.join(GATEWAY_DIR, 'client', 'dist');
const NODE = PACKAGED ? path.join(RES, 'node', 'node.exe') : 'node';
const FREEBUFF = PACKAGED ? path.join(RES, 'freebuff', 'index.js') : null;
const TOOLS = path.join(__dirname, 'tools').replace('app.asar', 'app.asar.unpacked');
const ICON = path.join(__dirname, 'assets', 'icon.png');
const PORT = 3001;
const BASE = `http://localhost:${PORT}`;

if (!app.requestSingleInstanceLock()) { app.quit(); }

let win = null;
let tray = null;
let gateway = null;            // child process we own
let state = 'stopped';         // stopped | starting | running | external | error
let startedAt = null;
let quitting = false;
const logLines = [];

// ---------- paths for the gateway's own data ----------
const dataDir = () => path.join(app.getPath('userData'), 'gateway');
const dbPath = () => path.join(dataDir(), 'freeapi.db');
const envPath = () => path.join(dataDir(), '.env');
const configPath = () => path.join(dataDir(), 'config.json');

// ---------- settings ----------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const defaults = {
  autoStartGateway: true, closeToTray: true, lastFolder: '', encKey: '',
  // Smart usage
  routing: 'decision',          // decision | smartest | balanced | fastest | reliable
  keyStrategy: 'least-remaining',
  claudeMain: 'auto:smart',
  claudeFast: 'auto:fast',
  freebuff: false,              // Freebuff is opt-in: nothing of it runs until the user turns it on
  setupDone: false,             // the first-run settings panel has been shown
};
function loadSettings() {
  try { return { ...defaults, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; }
  catch { return { ...defaults }; }
}
function saveSettings(s) {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}
let settings = null;
function savedKey() {
  if (!settings.encKey) return '';
  try { return safeStorage.decryptString(Buffer.from(settings.encKey, 'base64')); } catch { return ''; }
}
// The unified key: a manually saved one wins; otherwise read it from the
// gateway through its local desktop session.
let detectedKey = '';
async function getUnifiedKey() {
  const manual = savedKey();
  if (manual) return manual;
  if (detectedKey) return detectedKey;
  if (state !== 'running' && state !== 'external') return '';
  try {
    const s = await (await fetch(`${BASE}/api/auth/desktop-session`, { method: 'POST' })).json();
    if (!s.token) return '';
    const k = await (await fetch(`${BASE}/api/settings/api-key`, { headers: { Authorization: `Bearer ${s.token}` } })).json();
    detectedKey = k.apiKey || '';
  } catch { detectedKey = ''; }
  return detectedKey;
}

// First run: an encryption key for stored provider keys, and the startup config.
function ensureGatewayFiles() {
  fs.mkdirSync(dataDir(), { recursive: true });
  if (!fs.existsSync(envPath())) {
    fs.writeFileSync(envPath(), [
      '# Created by Free LLM Stack. Losing ENCRYPTION_KEY makes stored provider keys unreadable.',
      `ENCRYPTION_KEY=${crypto.randomBytes(32).toString('hex')}`,
      `PORT=${PORT}`,
      'HOST=127.0.0.1',
      '',
    ].join('\n'), { mode: 0o600 });
  }
  writeGatewayConfig();
}
// Applied by the gateway at every start (declarative config).
function writeGatewayConfig() {
  const cfg = {
    keys: [
      { platform: 'kilo', label: 'keyless' },
      { platform: 'ovh', label: 'keyless' },
      { platform: 'aihorde', label: 'keyless' },
    ],
    routing: { strategy: settings.routing, keySelectionStrategy: settings.keyStrategy },
  };
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2));
}

// ---------- logging / state ----------
function log(line) {
  const text = String(line).replace(/\r/g, '').trimEnd();
  if (!text) return;
  for (const l of text.split('\n')) {
    logLines.push(l);
    if (logLines.length > 500) logLines.shift();
    send('log', l);
  }
}
function setState(s) {
  state = s;
  if (s === 'running' && !startedAt) startedAt = Date.now();
  if (s !== 'running' && s !== 'external') startedAt = null;
  send('state', status());
  refreshTray();
}
function status() { return { state, startedAt, base: BASE, owned: !!gateway }; }
function send(ch, payload) { if (win && !win.isDestroyed()) win.webContents.send(ch, payload); }

// ---------- gateway ----------
function httpGet(urlPath, timeout = 2000) {
  return new Promise(resolve => {
    const req = http.get(`${BASE}${urlPath}`, { timeout }, res => {
      let body = ''; res.on('data', d => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}
const probe = async () => !!(await httpGet('/v1/models'));

async function startGateway() {
  if (gateway || state === 'starting') return;
  if (await probe()) { log('A gateway is already running on port 3001 (started outside this app).'); setState('external'); return; }
  if (!fs.existsSync(SERVER_ENTRY)) {
    log(`Gateway files not found at ${SERVER_ENTRY}.`);
    setState('error'); return;
  }
  ensureGatewayFiles();
  setState('starting');
  log('Starting gateway…');
  gateway = spawn(NODE, [SERVER_ENTRY], {
    cwd: path.join(GATEWAY_DIR, 'server'),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      FREEAPI_ENV_PATH: envPath(),
      FREEAPI_DB_PATH: dbPath(),
      FREEAPI_CONFIG_PATH: configPath(),
      CLIENT_DIST,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      // Desktop mode: the dashboard signs itself in for requests from this
      // machine only, so there's no account to create and the app can read
      // the unified key itself.
      FREEAPI_DESKTOP: '1',
    },
    windowsHide: true,
  });
  gateway.stdout.on('data', d => log(d));
  gateway.stderr.on('data', d => log(d));
  gateway.on('error', err => { log(`Could not start the gateway: ${err.message}`); gateway = null; setState('error'); });
  gateway.on('exit', code => {
    log(`Gateway stopped${code != null ? ` (exit code ${code})` : ''}.`);
    gateway = null;
    setState(code && !quitting ? 'error' : 'stopped');
  });
  for (let i = 0; i < 80 && gateway; i++) {
    if (await probe()) { log(`Gateway ready at ${BASE}`); setState('running'); return; }
    await new Promise(r => setTimeout(r, 500));
  }
  if (gateway && state === 'starting') { log('Gateway did not answer within 40s.'); setState('error'); }
}

function stopGateway() {
  return new Promise(resolve => {
    if (!gateway) { if (state === 'external') log('That gateway was started outside this app; stop it there.'); resolve(); return; }
    const child = gateway;
    child.once('exit', () => resolve());
    execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {});
    setTimeout(resolve, 5000);
  });
}
async function restartGateway() { await stopGateway(); await startGateway(); }

// ---------- models ----------
function listModels() {
  return new Promise(resolve => {
    if (!fs.existsSync(dbPath())) { resolve({ models: [], keyedPlatforms: [], error: 'Start the gateway once to load the model catalog.' }); return; }
    execFile(NODE, ['--no-warnings', path.join(TOOLS, 'models.mjs'), dbPath()], { maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) { resolve({ models: [], keyedPlatforms: [], error: (stderr || err.message).slice(0, 400) }); return; }
      try { resolve(JSON.parse(stdout)); } catch (e) { resolve({ models: [], keyedPlatforms: [], error: e.message }); }
    });
  });
}

// ---------- gateway management API (local desktop session) ----------
let sessionToken = '';
async function newSession() {
  const s = await (await fetch(`${BASE}/api/auth/desktop-session`, { method: 'POST' })).json();
  sessionToken = s.token || '';
  return sessionToken;
}
// Only the gateway's own management and OpenAI routes, nothing else.
const API_ALLOWED = /^\/(api\/(keys|health|free-tier|analytics|fallback|models|settings\/api-key)|v1\/models)(\/|\?|$)/;
async function gatewayApi(method, urlPath, body) {
  if (!API_ALLOWED.test(urlPath)) throw new Error(`Not allowed: ${urlPath}`);
  if (state !== 'running' && state !== 'external') throw new Error('The gateway is not running.');
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = sessionToken || await newSession();
    const headers = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${BASE}${urlPath}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (res.status === 401 && attempt === 0) { sessionToken = ''; continue; }
    const text = await res.text();
    let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return data;
  }
}
ipcMain.handle('api', async (_e, { method = 'GET', path: p, body }) => {
  try { return { ok: true, data: await gatewayApi(method, p, body) }; }
  catch (e) { return { ok: false, error: e.message }; }
});

// Bulk key paste: the engine's own parser reads .env-style text
// (GROQ_API_KEY=..., one per line) and detects each provider.
ipcMain.handle('keys:bulkPreview', async (_e, text) => {
  try {
    if (state !== 'running' && state !== 'external') throw new Error('The gateway is not running.');
    const token = sessionToken || await newSession();
    const form = new FormData();
    form.append('files', new Blob([String(text || '')], { type: 'text/plain' }), 'keys.env');
    let res = await fetch(`${BASE}/api/keys/preview`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    if (res.status === 401) {
      const t2 = await newSession();
      const f2 = new FormData(); f2.append('files', new Blob([String(text || '')], { type: 'text/plain' }), 'keys.env');
      res = await fetch(`${BASE}/api/keys/preview`, { method: 'POST', headers: { Authorization: `Bearer ${t2}` }, body: f2 });
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return { ok: true, data };
  } catch (e) { return { ok: false, error: e.message }; }
});

// Potential budget if every provider had a key (pool-deduplicated).
ipcMain.handle('budget:potential', () => new Promise(resolve => {
  if (!fs.existsSync(dbPath())) { resolve({ byPlatform: {} }); return; }
  execFile(NODE, ['--no-warnings', path.join(TOOLS, 'budget.mjs'), dbPath(), path.join(GATEWAY_DIR, 'server', 'dist')],
    { maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, out, stderr) => {
      if (err) { resolve({ byPlatform: {}, error: (stderr || err.message).slice(0, 300) }); return; }
      try { resolve(JSON.parse(out)); } catch (e) { resolve({ byPlatform: {}, error: e.message }); }
    });
}));

// Hardware summary, for honest advice about running models locally.
let hwCache = null;
ipcMain.handle('sys:hardware', () => hwCache || new Promise(resolve => {
  const ramGb = Math.round(require('os').totalmem() / 1024 ** 3);
  execFile('powershell.exe', ['-NoProfile', '-Command', '(Get-CimInstance Win32_VideoController).Name -join "; "'], { windowsHide: true, timeout: 8000 }, (err, out) => {
    const gpu = (out || '').trim() || 'unknown graphics';
    const discreteGpu = /nvidia|geforce|rtx|gtx|radeon rx|radeon pro|arc a\d/i.test(gpu);
    hwCache = { gpu, ramGb, discreteGpu };
    resolve(hwCache);
  });
}));

// Local models: is Ollama running on this PC?
ipcMain.handle('ollama:detect', async () => {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1500) });
    const j = await r.json();
    return { running: true, models: (j.models || []).map(m => m.name) };
  } catch { return { running: false, installed: !!(await which('ollama')) }; }
});

// Playground: stream a chat completion, forwarding deltas to the window.
const playStreams = new Map();
ipcMain.handle('play:send', async (_e, { id, model, messages, noCache, contextSkipped = 0 }) => {
  const send = (ch, p) => { if (!_e.sender.isDestroyed()) _e.sender.send(ch, p); };
  const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(p => p?.type === 'text').map(p => p.text).join('\n') : '';
  const key = await getUnifiedKey();
  if (!key) return { ok: false, error: 'Start the gateway first.' };
  const ctrl = new AbortController();
  playStreams.set(id, ctrl);
  const start = Date.now();
  let first = null, served = model, usage = null, text = '', prep = null;
  const lastUser = [...messages].reverse().find(m => m.role === 'user');
  try {
    prep = await saver.prepare({ model, messages }, { noCache, extraSaved: Math.round(contextSkipped / 4) });
    const savedTotal = Object.values(prep.saved).reduce((a, b) => a + b, 0);
    if (prep.hit) {
      send('play:delta', { id, delta: prep.hit.text });
      return { ok: true, cached: true, served: prep.hit.model || model, usage: null, strategy: 'cache', ttfbMs: 0, totalMs: Date.now() - start, text: prep.hit.text, saved: prep.saved, savedTotal };
    }
    const res = await fetch(`${BASE}/v1/chat/completions`, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ ...prep.body, stream: true, stream_options: { include_usage: true } }),
    });
    if (!res.ok) {
      const t = await res.text(); let j; try { j = JSON.parse(t); } catch {}
      throw new Error(j?.error?.message || `HTTP ${res.status}`);
    }
    const strategy = res.headers.get('x-freellm-routing-strategy');
    const decoder = new TextDecoder(); let buf = '';
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        let j; try { j = JSON.parse(data); } catch { continue; }
        if (j.model) served = j.model;
        if (j.usage) usage = j.usage;
        const d = j.choices?.[0]?.delta?.content;
        if (d) { if (first === null) first = Date.now() - start; text += d; send('play:delta', { id, delta: d }); }
      }
    }
    ctx?.addEvent(ctx.activeId(), { source: 'playground', agent: 'Playground', model: served, user: textOf(lastUser?.content), assistant: text });
    saver.store(prep.key, { text, model: served, usage });
    return { ok: true, served, usage, strategy, ttfbMs: first, totalMs: Date.now() - start, text, saved: prep.saved, savedTotal };
  } catch (e) {
    if (e.name === 'AbortError') return { ok: false, error: 'Stopped', text };
    // Offline fallback: if no cloud route could answer and nothing streamed yet,
    // try a model running locally in Ollama, when one is available.
    if (!text && settings.ollamaFallback !== false) {
      const local = await ollamaFallback({ id, messages, send, signal: ctrl.signal, textOf }).catch(() => null);
      if (local?.text) {
        ctx?.addEvent(ctx.activeId(), { source: 'playground', agent: 'Playground', model: local.served, user: textOf(lastUser?.content), assistant: local.text });
        return { ok: true, served: local.served, usage: null, strategy: 'offline-fallback', fallback: true, fallbackReason: e.message, ttfbMs: local.ttfbMs, totalMs: Date.now() - start, text: local.text, saved: prep?.saved || {}, savedTotal: 0 };
      }
    }
    return { ok: false, error: e.message, text };
  } finally { playStreams.delete(id); }
});

// Picks a local chat model (not an embedding model) and streams the answer from Ollama.
async function ollamaFallback({ id, messages, send, signal, textOf }) {
  const tags = await (await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1500) })).json();
  const names = (tags.models || []).map(m => m.name).filter(n => !/embed|bge|minilm|nomic|rerank/i.test(n));
  if (!names.length) return null;
  const model = names[0];
  const start = Date.now();
  const res = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: true, messages: messages.map(m => ({ role: m.role, content: textOf(m.content) })) }),
  });
  if (!res.ok) return null;
  const decoder = new TextDecoder(); let buf = '', text = '', first = null;
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim(); if (data === '[DONE]') continue;
      let j; try { j = JSON.parse(data); } catch { continue; }
      const d = j.choices?.[0]?.delta?.content;
      if (d) { if (first === null) first = Date.now() - start; text += d; send('play:delta', { id, delta: d }); }
    }
  }
  return { text, served: `ollama/${model} (offline fallback)`, ttfbMs: first };
}
ipcMain.handle('play:stop', (_e, id) => { playStreams.get(id)?.abort(); return true; });

// ---------- launching tools in a terminal ----------
function hasWindowsTerminal() {
  return fs.existsSync(path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'wt.exe'));
}
const psq = s => `'${String(s).replace(/'/g, "''")}'`;
// Writes a one-shot launcher script (deleted as soon as it starts), so secrets
// never appear on a command line and Windows Terminal's env hand-off can't drop them.
function openTerminal(folder, title, envVars, commandLine) {
  const dir = path.join(app.getPath('userData'), 'launch');
  fs.mkdirSync(dir, { recursive: true });
  const script = path.join(dir, `${crypto.randomBytes(6).toString('hex')}.ps1`);
  const lines = [
    'Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue',
    `$Host.UI.RawUI.WindowTitle = ${psq(title)}`,
    ...Object.entries(envVars).map(([k, v]) => v === null ? `Remove-Item Env:${k} -ErrorAction SilentlyContinue` : `$env:${k} = ${psq(v)}`),
    `Set-Location -LiteralPath ${psq(folder)}`,
    commandLine,
  ];
  fs.writeFileSync(script, lines.join('\r\n'), { mode: 0o600 });
  const args = ['-NoExit', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-File', script];
  if (hasWindowsTerminal()) {
    spawn('wt.exe', ['-w', 'new', '--title', title, '-d', folder, 'powershell.exe', ...args], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('cmd.exe', ['/c', 'start', '""', 'powershell.exe', ...args], { cwd: folder, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
}
async function pickFolder() {
  const r = await dialog.showOpenDialog(win, {
    title: 'Choose the project folder to work in',
    defaultPath: settings.lastFolder || app.getPath('documents'),
    properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.lastFolder = r.filePaths[0]; saveSettings(settings);
  return r.filePaths[0];
}
function which(cmd) {
  return new Promise(resolve => execFile('where.exe', [cmd], { windowsHide: true }, (err, out) => resolve(err ? null : out.split(/\r?\n/)[0])));
}

// ---------- window / tray ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 940, minHeight: 620,
    title: 'Free LLM Stack', icon: ICON, show: false,
    backgroundColor: (CHROME[settings.themeEffective] || CHROME.light).bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: (CHROME[settings.themeEffective] || CHROME.light).overlay, symbolColor: (CHROME[settings.themeEffective] || CHROME.light).symbols, height: 39 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('close', e => {
    if (!quitting && settings.closeToTray) { e.preventDefault(); win.hide(); }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}
function showWindow() { if (!win || win.isDestroyed()) createWindow(); win.show(); win.focus(); }

function refreshTray() {
  if (!tray) return;
  const label = { stopped: 'Stopped', starting: 'Starting…', running: 'Running', external: 'Running (external)', error: 'Error' }[state];
  tray.setToolTip(`Free LLM Stack: gateway ${label}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Gateway: ${label}`, enabled: false },
    { type: 'separator' },
    { label: 'Open Free LLM Stack', click: showWindow },
    { label: 'Open dashboard in browser', click: () => shell.openExternal(BASE), enabled: state === 'running' || state === 'external' },
    { type: 'separator' },
    { label: 'Start gateway', click: startGateway, enabled: state === 'stopped' || state === 'error' },
    { label: 'Stop gateway', click: stopGateway, enabled: !!gateway },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}

// ---------- IPC ----------
ipcMain.handle('status', () => status());
ipcMain.handle('logs', () => logLines.slice());
ipcMain.handle('gateway:start', () => startGateway());
ipcMain.handle('gateway:stop', () => stopGateway());
ipcMain.handle('gateway:restart', () => restartGateway());
ipcMain.handle('open:external', (_e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
ipcMain.handle('open:folder', () => shell.openPath(app.getPath('userData')));
ipcMain.handle('copy', (_e, text) => clipboard.writeText(String(text)));
ipcMain.handle('models:list', () => listModels());
// Donation options for the Support page: docs/support.json and its QR images,
// bundled into the installer. Only filled-in entries are returned.
ipcMain.handle('support:get', () => {
  const dir = PACKAGED ? path.join(RES, 'support') : path.join(DEV_ROOT, 'docs');
  const imgDir = PACKAGED ? path.join(RES, 'support', 'img') : path.join(DEV_ROOT, 'docs', 'img', 'support');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(dir, 'support.json'), 'utf8')); } catch { return { links: [], wallets: [] }; }
  const image = p => {
    if (!p || /^https?:/i.test(p)) return '';
    try { const ext = path.extname(p).slice(1).toLowerCase(); const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'svg' ? 'image/svg+xml' : ext === 'webp' ? 'image/webp' : 'image/png';
    return `data:${mime};base64,` + fs.readFileSync(path.join(imgDir, path.basename(p))).toString('base64'); } catch { return ''; }
  };
  return {
    goal: String(cfg.goal || ''),
    links: (cfg.links || []).filter(l => /^https:\/\//i.test(l.url || '')).map(l => ({ name: l.name, note: l.note || '', url: l.url })),
    wallets: (cfg.wallets || []).filter(w => (w.address || '').trim()).map(w => ({ name: w.name, symbol: w.symbol || '', network: w.network || '', address: w.address.trim(), note: w.note || '', qr: image(w.image) })),
  };
});
ipcMain.handle('auth:status', async () => {
  const r = await httpGet('/api/auth/status');
  try { return r ? JSON.parse(r.body) : null; } catch { return null; }
});
ipcMain.handle('settings:get', async () => ({
  autoStartGateway: settings.autoStartGateway,
  closeToTray: settings.closeToTray,
  openAtLogin: app.getLoginItemSettings().openAtLogin,
  hasKey: !!(await getUnifiedKey()),
  manualKey: !!savedKey(),
  lastFolder: settings.lastFolder,
  docsFolder: settings.docsFolder || '',
  routing: settings.routing,
  keyStrategy: settings.keyStrategy,
  claudeMain: settings.claudeMain,
  claudeFast: settings.claudeFast,
  theme: settings.theme || 'dark',
  freebuff: !!settings.freebuff,
  setupDone: !!settings.setupDone,
  version: app.getVersion(),
}));
ipcMain.handle('setup:done', () => { settings.setupDone = true; saveSettings(settings); return true; });
ipcMain.handle('settings:set', (_e, patch) => {
  for (const k of ['autoStartGateway', 'closeToTray']) if (k in patch) settings[k] = !!patch[k];
  for (const k of ['claudeMain', 'claudeFast']) if (typeof patch[k] === 'string' && patch[k].trim()) settings[k] = patch[k].trim();
  if ('openAtLogin' in patch) app.setLoginItemSettings({ openAtLogin: !!patch.openAtLogin, args: ['--hidden'] });
  saveSettings(settings); scheduleSync();
});
ipcMain.handle('routing:set', async (_e, { routing, keyStrategy }) => {
  const okR = ['decision', 'smartest', 'balanced', 'fastest', 'reliable'];
  const okK = ['auto', 'least-remaining', 'round-robin'];
  if (okR.includes(routing)) settings.routing = routing;
  if (okK.includes(keyStrategy)) settings.keyStrategy = keyStrategy;
  saveSettings(settings);
  ensureGatewayFiles();
  if (gateway) { log('Applying routing change: restarting gateway…'); await restartGateway(); }
  return true;
});
ipcMain.handle('key:set', (_e, key) => {
  const k = String(key || '').trim();
  settings.encKey = k ? safeStorage.encryptString(k).toString('base64') : '';
  saveSettings(settings);
  return !!k;
});
ipcMain.handle('key:copy', async () => { const k = await getUnifiedKey(); if (k) clipboard.writeText(k); return !!k; });
// Freebuff is a separate, ad-supported service. It stays off until the user
// has read what it is and turned it on.
const FREEBUFF_URL = 'https://github.com/CodebuffAI/freebuff';
// The app shows its own explanation panel before calling this with true.
ipcMain.handle('freebuff:set', (_e, on) => { settings.freebuff = !!on; saveSettings(settings); return settings.freebuff; });
ipcMain.handle('freebuff:about', () => shell.openExternal(FREEBUFF_URL));
ipcMain.handle('launch:freebuff', async () => {
  if (!settings.freebuff) return { ok: false, reason: 'off' };
  let cmd;
  if (FREEBUFF) cmd = `& ${psq(NODE)} ${psq(FREEBUFF)}`;
  else if (await which('freebuff')) cmd = 'freebuff';
  else return { ok: false, reason: 'Freebuff is not installed.' };
  const folder = await pickFolder(); if (!folder) return { ok: false };
  await prepareFolder(folder, 'Freebuff');
  openTerminal(folder, 'Freebuff', {}, cmd);
  return { ok: true, folder };
});
// Claude Code and the other coding agents launch through agents.js.
ipcMain.handle('launch:claude', () => agents.launch('claude'));

// ---------- chat history (local only) ----------
const chatsFile = () => path.join(app.getPath('userData'), 'chats.json');
function loadChats() { try { return JSON.parse(fs.readFileSync(chatsFile(), 'utf8')); } catch { return []; } }
function saveChats(list) { fs.writeFileSync(chatsFile(), JSON.stringify(list.slice(-300))); }
ipcMain.handle('chats:list', () => loadChats().map(c => ({ id: c.id, title: c.title, updated: c.updated })).sort((a, b) => b.updated - a.updated));
ipcMain.handle('chats:get', (_e, id) => loadChats().find(c => c.id === id) || null);
ipcMain.handle('chats:save', (_e, chat) => {
  if (!chat?.id || !Array.isArray(chat.messages)) return false;
  const list = loadChats().filter(c => c.id !== chat.id);
  list.push({ id: String(chat.id), title: String(chat.title || 'New chat').slice(0, 120), updated: Date.now(), model: chat.model, assistant: chat.assistant, messages: chat.messages.slice(-200) });
  saveChats(list); scheduleSync(); return true;
});
ipcMain.handle('chats:delete', (_e, id) => { saveChats(loadChats().filter(c => c.id !== id)); scheduleSync(); return true; });

// ---------- theme ----------
const CHROME = {
  dark: { bg: '#0a0a0c', overlay: '#00000000', symbols: '#d1d1d6' },
  light: { bg: '#f2f2f5', overlay: '#00000000', symbols: '#1d1d1f' },
  hacker: { bg: '#000000', overlay: '#00000000', symbols: '#00ff88' },
};
function applyChrome(effective) {
  const c = CHROME[effective] || CHROME.dark;
  if (win && !win.isDestroyed()) {
    try { win.setTitleBarOverlay({ color: c.overlay, symbolColor: c.symbols, height: 39 }); } catch {}
    win.setBackgroundColor(c.bg);
  }
}
ipcMain.handle('theme:set', (_e, { mode, effective }) => {
  scheduleSync();
  if (['dark', 'light', 'system', 'hacker'].includes(mode)) { settings.theme = mode; settings.themeEffective = effective; saveSettings(settings); }
  applyChrome(effective);
});

// ---------- transparency ----------
const LICENSES = [
  { name: 'Free LLM Stack', license: 'MIT', note: 'This app' },
  { name: 'FreeLLMAPI', license: 'MIT', note: 'Gateway engine', url: 'https://github.com/tashfeenahmed/freellmapi' },
  { name: 'Freebuff / Codebuff', license: 'MIT', note: 'Optional coding agent launcher, off by default', url: 'https://github.com/CodebuffAI/freebuff' },
  { name: 'Electron', license: 'MIT', note: 'App shell', url: 'https://github.com/electron/electron' },
  { name: 'Node.js', license: 'MIT', note: 'Runtime for the gateway', url: 'https://github.com/nodejs/node' },
  { name: 'Geist & Geist Mono', license: 'SIL OFL 1.1', note: 'Fonts by Vercel', url: 'https://github.com/vercel/geist-font' },
];
ipcMain.handle('trust:facts', () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  paths: { app: app.getPath('userData'), gateway: dataDir(), context: path.join(app.getPath('userData'), 'context') },
  routing: settings.routing,
  licenses: LICENSES,
}));
ipcMain.handle('trust:export', async () => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Export all your Free LLM Stack data',
    defaultPath: path.join(app.getPath('documents'), `free-llm-stack-export-${new Date().toISOString().slice(0, 10)}.json`),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false };
  const { encKey, syncSession, syncKey, ...safeSettings } = settings;   // never export saved secrets
  let requests = [];
  try { requests = (await gatewayApi('GET', '/api/analytics/requests?range=all&limit=500')).rows; } catch {}
  const context = ctx.listWorkspaces().map(w => ({ workspace: w, handoff: ctx.readHandoff(w.id), events: ctx.readEvents(w.id, { limit: 100000 }) }));
  const bundle = { exportedAt: new Date().toISOString(), app: `Free LLM Stack ${app.getVersion()}`, settings: safeSettings,
    chats: loadChats(), judgeRuns: loadRuns(), sharedContext: context, recentRequests: requests,
    note: 'Provider API keys are not included; they stay encrypted inside the gateway.' };
  fs.writeFileSync(r.filePath, JSON.stringify(bundle, null, 2));
  return { ok: true, path: r.filePath };
});
ipcMain.handle('trust:wipe', async () => {
  const r = await dialog.showMessageBox(win, {
    type: 'warning', title: 'Delete local history',
    message: 'Delete your local history?',
    detail: 'This permanently deletes the AI Judge results and every Shared context log and handoff stored by this app. Project files you allowed it to write (.ai-context, the marked sections in AGENTS.md / CLAUDE.md) are removed too. Provider keys, settings and the gateway\'s own request statistics are kept. This cannot be undone.' + (sync?.status().signedIn ? ' You are signed in to sync, so the synced copies are deleted from your account and your other PCs too.' : ''),
    buttons: ['Delete history', 'Cancel'], defaultId: 1, cancelId: 1,
  });
  if (r.response !== 0) return { ok: false };
  for (const w of ctx.listWorkspaces()) { if (w.writeFiles) ctx.removeProjectFiles(w.id); }
  fs.rmSync(path.join(app.getPath('userData'), 'context'), { recursive: true, force: true });
  fs.rmSync(judgeFile(), { force: true });
  fs.rmSync(chatsFile(), { force: true });
  fs.rmSync(pendingCtxFile(), { force: true });
  ctx = createContext({ storeDir: ctxStore(), gatewayBase: BASE, getKey: getUnifiedKey, log, saver, onChange: id => send('context:changed', id) });
  log('Local history deleted.'); scheduleSync(0);
  return { ok: true };
});
ipcMain.handle('open:path', (_e, p) => { if (typeof p === 'string' && p.startsWith(app.getPath('userData'))) shell.openPath(p); });

// ---------- token saver ----------
const { createSaver } = require('./saver');
let saver = null;
ipcMain.handle('saver:get', () => ({ config: saver.config(), stats: saver.stats() }));
ipcMain.handle('saver:set', (_e, patch) => { const r = saver.setConfig(patch || {}); scheduleSync(); return r; });
ipcMain.handle('saver:clearCache', () => { saver.clearCache(); return true; });
ipcMain.handle('saver:resetStats', () => { saver.resetStats(); return true; });

// ---------- shared context between AIs ----------
const { createContext } = require('./context');
const RELAY_PORT = 3002;
let ctx = null;
const MCP_SCRIPT = path.join(TOOLS, 'context-mcp.mjs');
const ctxStore = () => path.join(app.getPath('userData'), 'context');

// Before an agent starts in a folder: make it the active project, ask once
// whether to write context files there, refresh the handoff if there's new
// activity, and record the launch.
async function prepareFolder(folder, agent) {
  const ws = ctx.ensureWorkspace(folder);
  applySyncedHandoff(ws);
  ctx.setActive(ws.id);
  if (ws.writeFiles === null) {
    const r = await dialog.showMessageBox(win, {
      type: 'question', title: 'Share context in this folder?',
      message: `Let AIs in "${ws.name}" see what previous AIs did?`,
      detail: 'Free LLM Stack will keep a short handoff briefing in .ai-context/HANDOFF.md and add a small marked section to AGENTS.md and CLAUDE.md pointing to it. Claude Code, Codex, Freebuff, OpenCode, Cursor and others read those files. You can turn this off on the Shared context page, which removes the files again.',
      buttons: ['Share context here', 'Not for this folder'], defaultId: 0, cancelId: 1,
    });
    ctx.updateWorkspace(ws.id, { writeFiles: r.response === 0 });
  }
  const cur = ctx.getWorkspace(ws.id);
  if (cur.autoHandoff && ctx.hasNewActivity(ws.id)) {
    send('context:status', { id: ws.id, busy: true, text: 'Updating the handoff from the last session…' });
    try { await ctx.generateHandoff(ws.id); }
    catch (e) { log(`Handoff update failed: ${e.message}`); }
    send('context:status', { id: ws.id, busy: false });
  }
  if (cur.writeFiles) { try { ctx.writeProjectFiles(ws.id); } catch (e) { log(`Could not write context files: ${e.message}`); } }
  ctx.addEvent(ws.id, { source: 'launch', kind: 'launch', agent });
}

async function mcpCommand() {
  const nodeCmd = PACKAGED ? NODE : (await which('node')) || 'node';
  return { command: nodeCmd, args: [MCP_SCRIPT, ctxStore()] };
}

// ---------- coding agents and MCP plugins ----------
const { createAgents } = require('./agents');
const agents = createAgents({
  userData: app.getPath('userData'), BASE, getKey: getUnifiedKey, getSettings: () => settings, saveSettings,
  openTerminal, pickFolder, prepareFolder, log,
  mcpCommand, nodeCmd: async () => (PACKAGED ? NODE : (await which('node')) || 'node'),
  gatewayUp: () => state === 'running' || state === 'external',
});
ipcMain.handle('agents:list', () => agents.list());
ipcMain.handle('agents:install', (_e, id) => agents.install(id));
ipcMain.handle('agents:launch', (_e, id) => agents.launch(id));
ipcMain.handle('plugins:list', () => agents.pluginList());
ipcMain.handle('plugins:set', (_e, id, on) => { scheduleSync(); return agents.pluginSet(id, !!on); });
ipcMain.handle('plugins:install', (_e, id) => agents.pluginInstall(id));
ipcMain.handle('plugins:uninstall', (_e, id) => agents.pluginInstall(id, true));
ipcMain.handle('plugins:addCustom', (_e, name, cmd) => agents.pluginAddCustom(name, cmd));
ipcMain.handle('plugins:removeCustom', (_e, id) => agents.pluginRemoveCustom(id));

ipcMain.handle('ctx:list', () => ({ workspaces: ctx.listWorkspaces(), active: ctx.activeId(), relayPort: RELAY_PORT }));
ipcMain.handle('ctx:get', (_e, id) => {
  const ws = ctx.getWorkspace(id);
  if (!ws) return null;
  return { workspace: ws, handoff: ctx.readHandoff(id), events: ctx.readEvents(id, { limit: 80 }).reverse(),
    claudeMessages: ws.folder ? ctx.claudeTranscripts(ws.folder, ws.lastHandoffAt).length : 0, newActivity: ctx.hasNewActivity(id) };
});
ipcMain.handle('ctx:setActive', (_e, id) => ctx.setActive(id));
ipcMain.handle('ctx:addFolder', async () => {
  const folder = await pickFolder(); if (!folder) return null;
  const ws = ctx.ensureWorkspace(folder); ctx.setActive(ws.id); return ws.id;
});
ipcMain.handle('ctx:update', (_e, id, patch) => {
  const before = ctx.getWorkspace(id);
  const ws = ctx.updateWorkspace(id, patch);
  if ('writeFiles' in patch) {
    if (patch.writeFiles) ctx.writeProjectFiles(id);
    else if (before.writeFiles) ctx.removeProjectFiles(id);
  }
  return ws;
});
ipcMain.handle('ctx:handoff', async (_e, id) => {
  try { return { ok: true, text: await ctx.generateHandoff(id) }; } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('ctx:note', (_e, id, note) => { ctx.addEvent(id, { source: 'app', kind: 'note', agent: 'You', note }); return true; });
ipcMain.handle('ctx:copy', (_e, id) => { const t = ctx.clipboardText(id); if (t) clipboard.writeText(t); return !!t; });
ipcMain.handle('ctx:mcp', async () => {
  const c = await mcpCommand();
  return { ...c, json: JSON.stringify({ mcpServers: { 'shared-context': { command: c.command, args: c.args } } }, null, 2) };
});
ipcMain.handle('ctx:connectClaude', async () => {
  if (!(await which('claude'))) return { ok: false, error: 'Claude Code (the `claude` command) was not found.' };
  const c = await mcpCommand();
  const run = args => new Promise(res => execFile('claude', args, { shell: true, windowsHide: true, timeout: 30000 }, (err, out, errOut) => res({ err, out: `${out}${errOut}`.trim() })));
  await run(['mcp', 'remove', '--scope', 'user', 'shared-context']);   // replace any older entry
  const q = s => `"${s}"`;
  const r = await run(['mcp', 'add', '--scope', 'user', 'shared-context', '--', q(c.command), ...c.args.map(q)]);
  return r.err ? { ok: false, error: r.out || r.err.message } : { ok: true, output: r.out };
});

// ---------- accounts and sync ----------
// Only chats, preferences, shared-context handoffs and AI Judge results are
// synced, end-to-end encrypted. Keys never leave this PC.
const { createSync } = require('./sync');
let sync = null, syncTimer = null;
function scheduleSync(ms = 15000) {
  if (!sync) return;
  const s = sync.status(); if (!s.signedIn || !s.unlocked) return;
  clearTimeout(syncTimer); syncTimer = setTimeout(() => sync.syncNow(), ms);
}
const PREF_KEYS = ['theme', 'routing', 'keyStrategy', 'claudeMain', 'claudeFast', 'plugins', 'assistants', 'memory', 'quickAsk'];
const SAVER_KEYS = ['cache', 'trim', 'smartContext', 'reuseCode', 'compact', 'compactAt', 'concise', 'maxOutput', 'historyLimit'];
const pendingCtxFile = () => path.join(app.getPath('userData'), 'sync-context.json');
const readPendingCtx = () => { try { return JSON.parse(fs.readFileSync(pendingCtxFile(), 'utf8')); } catch { return {}; } };
const ctxKey = ws => ws.folder ? path.basename(ws.folder).toLowerCase() : 'general';
const handoffFile = ws => path.join(ctxStore(), ws.id, 'handoff.md');
// A handoff synced from another PC waits here until a folder of that name is opened.
function applySyncedHandoff(ws) {
  const p = readPendingCtx()[ctxKey(ws)];
  if (!p?.handoff || ctx.readHandoff(ws.id)) return;
  fs.writeFileSync(handoffFile(ws), p.handoff);
}
const syncAdapters = [
  { kind: 'chats',
    list: () => new Map(loadChats().map(c => [c.id, c])),
    apply: (id, data) => { const list = loadChats().filter(c => c.id !== id); if (data) list.push(data); list.sort((a, b) => a.updated - b.updated); saveChats(list); } },
  { kind: 'judge',
    list: () => new Map(loadRuns().filter(r => r.id).map(r => [r.id, r])),
    apply: (id, data) => { const runs = loadRuns().filter(r => r.id !== id); if (data) runs.push(data); runs.sort((a, b) => (a.ts || 0) - (b.ts || 0)); saveRuns(runs, true); } },
  { kind: 'prefs',
    list: () => {
      const cfg = saver.config();
      return new Map([['prefs', { ...Object.fromEntries(PREF_KEYS.filter(k => settings[k] !== undefined).map(k => [k, settings[k]])), saver: Object.fromEntries(SAVER_KEYS.map(k => [k, cfg[k]])) }]]);
    },
    apply: (_id, data) => {
      if (!data) return;
      const routingChanged = (data.routing && data.routing !== settings.routing) || (data.keyStrategy && data.keyStrategy !== settings.keyStrategy);
      for (const k of PREF_KEYS) if (data[k] !== undefined) settings[k] = data[k];
      saveSettings(settings);
      if (data.saver) saver.setConfig(data.saver);
      if (routingChanged) { ensureGatewayFiles(); if (gateway) restartGateway(); }
    } },
  { kind: 'context',
    list: () => {
      const m = new Map(Object.entries(readPendingCtx()));
      for (const ws of ctx.listWorkspaces()) { const h = ctx.readHandoff(ws.id); if (h) m.set(ctxKey(ws), { name: ws.name, handoff: h }); }
      return m;
    },
    apply: (key, data) => {
      const pend = readPendingCtx();
      if (data) pend[key] = data; else delete pend[key];
      fs.writeFileSync(pendingCtxFile(), JSON.stringify(pend));
      if (!data) return;
      for (const ws of ctx.listWorkspaces().filter(w => ctxKey(w) === key)) {
        fs.writeFileSync(handoffFile(ws), data.handoff);
        if (ws.writeFiles) { try { ctx.writeProjectFiles(ws.id); } catch {} }
      }
    } },
];
ipcMain.handle('sync:status', () => sync.status());
ipcMain.handle('sync:signIn', (_e, provider) => sync.signInWith(provider));
ipcMain.handle('sync:cancel', () => sync.cancelSignIn());
ipcMain.handle('sync:emailStart', (_e, email) => sync.emailStart(email));
ipcMain.handle('sync:emailVerify', (_e, email, code) => sync.emailVerify(email, code));
ipcMain.handle('sync:hasPassphrase', () => sync.hasPassphrase());
ipcMain.handle('sync:unlock', async (_e, pass) => { const r = await sync.unlock(pass); if (r.ok) sync.syncNow(); return r; });
ipcMain.handle('sync:now', () => sync.syncNow());
ipcMain.handle('sync:signOut', () => sync.signOut());
ipcMain.handle('sync:deleteAccount', () => sync.deleteAccount());
ipcMain.handle('sync:setProject', (_e, url, anon) => sync.setProject(url, anon));

// ---------- AI judge ----------
const judge = require('./judge');
const judgeFile = () => path.join(app.getPath('userData'), 'judge-results.json');
function loadRuns() { try { return JSON.parse(fs.readFileSync(judgeFile(), 'utf8')); } catch { return []; } }
function saveRuns(runs, fromSync = false) { fs.writeFileSync(judgeFile(), JSON.stringify(runs.slice(-500), null, 1)); if (!fromSync) scheduleSync(); }
let judgeCancel = false;
let judgeBusy = false;

// Routers, aliases and safety classifiers aren't models worth judging.
const NOT_CANDIDATES = /^(auto|fusion|claude-|kilo-auto|free-router|openrouter\/auto)|guard|moderation|embed/i;

ipcMain.handle('judge:tasks', () => Object.fromEntries(
  Object.entries(judge.TASKS).map(([k, t]) => [k, { label: t.label, rubric: t.rubric, prompts: t.prompts.map(p => ({ id: p.id, text: p.text, checked: !!p.check })) }]),
));
ipcMain.handle('judge:candidates', async () => {
  const key = await getUnifiedKey();
  if (!key) return { error: 'Start the gateway first.' };
  try {
    const res = await fetch(`${BASE}/v1/models`, { headers: { Authorization: `Bearer ${key}` } });
    const body = await res.json();
    return {
      models: (body.data || [])
        .filter(m => m.available && !NOT_CANDIDATES.test(m.id))
        .map(m => ({ id: m.id, name: m.name || m.id, ctx: m.context_window || null, tools: (m.supported_parameters || []).includes('tools') })),
    };
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('judge:history', () => loadRuns());
ipcMain.handle('judge:clear', () => { saveRuns([]); return true; });
ipcMain.handle('judge:cancel', () => { judgeCancel = true; return true; });
ipcMain.handle('judge:run', async (_e, { tasks = [], custom, candidates = [], judgeModel = 'auto:smart' }) => {
  if (judgeBusy) return { error: 'A judge run is already in progress.' };
  const key = await getUnifiedKey();
  if (!key) return { error: 'Start the gateway first.' };
  if (candidates.length < 2) return { error: 'Pick at least 2 models to compare.' };
  const jobs = [];
  if (custom && custom.text) jobs.push({ task: 'custom', prompt: { id: 'custom', text: custom.text } });
  for (const t of tasks) for (const p of (judge.TASKS[t]?.prompts || [])) jobs.push({ task: t, prompt: p });
  if (!jobs.length) return { error: 'Pick a task or write a prompt.' };

  judgeBusy = true; judgeCancel = false;
  const runs = loadRuns();
  const made = [];
  try {
    for (let i = 0; i < jobs.length && !judgeCancel; i++) {
      const { task, prompt } = jobs[i];
      send('judge:progress', { phase: 'job', index: i, total: jobs.length, task, promptId: prompt.id, text: prompt.text });
      const out = await judge.runPrompt({
        base: BASE, key, task, prompt, candidates, judgeModel,
        onProgress: p => send('judge:progress', { ...p, index: i, total: jobs.length }),
      });
      const run = { id: `${Date.now()}-${i}`, ts: Date.now(), task, promptId: prompt.id, prompt: prompt.text, judgeModel, ...out };
      runs.push(run); made.push(run);
      saveRuns(runs);
      send('judge:progress', { phase: 'jobdone', index: i, total: jobs.length, run });
    }
  } finally { judgeBusy = false; }
  return { runs: made, cancelled: judgeCancel };
});

// ---------- AI features (features.js) ----------
const features = registerFeatures({
  ipcMain, BrowserWindow, dialog, shell, clipboard, globalShortcut, session, app, BASE,
  getKey: () => getUnifiedKey(), getSettings: () => settings, saveSettings, scheduleSync: () => scheduleSync(), log,
  getMainWindow: () => (win && !win.isDestroyed() ? win : null), preload: path.join(__dirname, 'preload.js'), icon: ICON,
});

// ---------- lifecycle ----------
app.on('second-instance', showWindow);
app.whenReady().then(async () => {
  app.setAppUserModelId('com.freellmstack.app');
  settings = loadSettings();
  saver = createSaver({ dir: app.getPath('userData'), gatewayBase: BASE, getKey: getUnifiedKey, log });
  ctx = createContext({
    storeDir: ctxStore(), gatewayBase: BASE, getKey: getUnifiedKey, log, saver,
    onChange: id => send('context:changed', id),
  });
  ctx.startRelay(RELAY_PORT);
  sync = createSync({
    userData: app.getPath('userData'), configFile: path.join(__dirname, 'sync.config.json'),
    getSettings: () => settings, saveSettings, safeStorage, openExternal: url => shell.openExternal(url),
    adapters: syncAdapters, log, onEvent: ev => send('sync:event', ev),
  });
  setTimeout(() => scheduleSync(0), 8000);
  setInterval(() => scheduleSync(0), 5 * 60000);
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')));
  tray.on('click', showWindow);
  refreshTray();
  features.registerQuick();
  if (!process.argv.includes('--hidden')) createWindow();
  if (settings.autoStartGateway) startGateway();
  else if (await probe()) setState('external');
});
app.on('window-all-closed', () => { /* stay in tray */ });
app.on('before-quit', async e => {
  quitting = true;
  saver?.flush();
  if (gateway) { e.preventDefault(); await stopGateway(); app.quit(); }
});
