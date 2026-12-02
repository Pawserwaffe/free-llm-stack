const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const S = window.stack;
let current = { state: 'stopped' };
let hasKey = false;
let settings = {};
let modelsLoadedOnce = false;

// ---------- navigation ----------
function go(page) {
  $$('.nav').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  $$('.page').forEach(p => p.classList.toggle('active', p.id === `page-${page}`));
  if ((page === 'models' || page === 'smart') && !modelsLoadedOnce) { modelsLoadedOnce = true; window.stackModels.load(); }
}
$$('.nav').forEach(b => b.addEventListener('click', () => go(b.dataset.page)));
// Ctrl+1…9 jumps between pages in sidebar order.
document.addEventListener('keydown', e => {
  if (!e.ctrlKey || e.altKey || e.metaKey || !/^[1-9]$/.test(e.key)) return;
  const btn = $$('.nav')[Number(e.key) - 1];
  if (btn) { e.preventDefault(); btn.click(); }
});
document.addEventListener('click', e => {
  const g = e.target.closest('[data-goto]');
  if (g) { e.preventDefault(); go(g.dataset.goto); }
  const x = e.target.closest('[data-ext]');
  if (x) { e.preventDefault(); S.openExternal(x.dataset.ext); }
  const c = e.target.closest('[data-copy]');
  if (c) { S.copy(c.dataset.copy); toast(`Copied ${c.dataset.copy}`); }
});

// ---------- toast ----------
let toastTimer;
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg; t.className = `toast show ${kind}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = 'toast'), 2800);
}
window.toast = toast;

// ---------- gateway state ----------
const LABEL = { stopped: 'Stopped', starting: 'Starting…', running: 'Running', external: 'Running (external)', error: 'Error' };
const MODE_LABEL = { decision: 'Smart auto', smartest: 'Always smartest', balanced: 'Balanced', fastest: 'Always fastest', reliable: 'Most reliable' };
function fmtUptime(ms) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
}
const isUp = () => current.state === 'running' || current.state === 'external';
function renderState(s) {
  const wasUp = isUp();
  current = s;
  const up = isUp();
  document.body.dataset.gw = s.state;
  $('#title-state').textContent = LABEL[s.state];
  const sg = $('#sys-gw'); sg.textContent = up ? 'Online' : LABEL[s.state];
  $('#gw-meta').textContent = s.state === 'running' && s.startedAt
    ? `Running · up ${fmtUptime(Date.now() - s.startedAt)}` : LABEL[s.state];
  $('#btn-start').disabled = up || s.state === 'starting';
  $('#btn-stop').disabled = !s.owned;
  $('#btn-restart').disabled = !s.owned;
  $('#btn-console').disabled = !up;
  $('#btn-claude').disabled = !up || !hasKey;
  $('#claude-hint').textContent = !up ? 'Start the gateway first.' : !hasKey ? 'Reading the gateway key…' : '';
  $('#step-gw')?.classList.toggle('done', up);
  $('#step-key')?.classList.toggle('done', !!localStorage.getItem('launched'));
  $('#step-judge')?.classList.toggle('done', !!Object.keys(window.judgeScores || {}).length);
  if (up && !wasUp) { loadSettings(); window.stackModels.load().then(renderStats); modelsLoadedOnce = true; }
}
setInterval(() => { if (current.state === 'running') renderState(current); }, 1000);

function renderStats() {
  const d = window.stackModels.data;
  if (!d || !d.models.length) { $('#gw-stats').innerHTML = ''; return; }
  const avail = d.models.filter(m => m.available).length;
  const top = d.models.filter(m => m.available && ['S', 'A'].includes(m.tier)).length;
  $('#gw-stats').innerHTML = `
    <div><b>${avail}</b><span>models usable</span></div>
    <div><b>${top}</b><span>top-tier usable</span></div>
    <div><b>${d.keyedPlatforms.length}</b><span>providers on</span></div>`;
}

S.onState(renderState);
$('#btn-start').onclick = () => S.start();
$('#btn-stop').onclick = () => S.stop();
$('#btn-restart').onclick = () => S.restart();
$('#btn-console').onclick = () => S.openExternal('http://localhost:3001');
$('#open-folder').onclick = () => S.openFolder();

// ---------- logs ----------
const logEl = $('#log');
function addLog(line) {
  const atBottom = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 8;
  const div = document.createElement('div');
  div.textContent = line;
  if (/error|fail|unable/i.test(line)) div.className = 'err';
  else if (/ready|running on|applied/i.test(line)) div.className = 'ok';
  logEl.appendChild(div);
  while (logEl.childElementCount > 500) logEl.firstChild.remove();
  if (atBottom) logEl.scrollTop = logEl.scrollHeight;
}
S.onLog(addLog);
$('#btn-clear').onclick = () => (logEl.innerHTML = '');

// ---------- agents ----------
function renderFreebuff() {
  const on = !!settings?.freebuff;
  $('#btn-freebuff').innerHTML = on ? '<svg class="i"><use href="#i-folder"/></svg>Open in a folder…' : 'Turn on Freebuff…';
  $('#btn-freebuff').className = on ? 'primary' : 'ghost';
  $('#fb-badge').textContent = on ? 'On' : 'Off · optional';
  $('#fb-badge').className = `badge${on ? ' green' : ''}`;
  $('#fb-hint').textContent = on ? 'Turn it off any time in Settings.' : 'Off until you turn it on. Nothing of Freebuff runs or downloads while it is off.';
  $('#set-freebuff').checked = on;
}
// In-app explanation shown before Freebuff is turned on. Resolves true only on "Turn on".
function confirmFreebuff() {
  const m = $('#fb-modal');
  return new Promise(resolve => {
    const done = ok => {
      m.classList.remove('show');
      m.onclick = null; document.removeEventListener('keydown', onKey, true);
      resolve(ok);
    };
    const onKey = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); done(false); } };
    $('#fb-ok').onclick = () => done(true);
    $('#fb-cancel').onclick = () => done(false);
    $('#fb-about').onclick = () => S.freebuffAbout();
    m.onclick = e => { if (e.target === m) done(false); };
    document.addEventListener('keydown', onKey, true);
    m.classList.add('show');
    setTimeout(() => $('#fb-cancel').focus(), 50);
  });
}
async function setFreebuff(on) {
  if (on && !settings?.freebuff && !(await confirmFreebuff())) { renderFreebuff(); return false; }
  settings.freebuff = await S.setFreebuff(on);
  renderFreebuff();
  if (on && settings.freebuff) toast('Freebuff is on', 'good');
  window.stackTokens?.load?.();
  return settings.freebuff;
}
window.stackFreebuff = { set: setFreebuff, on: () => !!settings?.freebuff };
$('#set-freebuff').onchange = e => setFreebuff(e.target.checked);
$('#btn-freebuff').onclick = async () => {
  if (!settings?.freebuff) { await setFreebuff(true); return; }
  const r = await S.launchFreebuff();
  if (r.reason === 'off') { settings.freebuff = false; renderFreebuff(); return; }
  if (r.ok) { toast(`Freebuff opened in ${r.folder}`, 'good'); localStorage.setItem('launched', '1'); }
  else if (r.reason) toast(r.reason, 'bad');
};
$('#btn-claude').onclick = async () => {
  const r = await S.launchClaude();
  if (r.ok) { toast(`Claude Code (free pool) opened in ${r.folder}`, 'good'); localStorage.setItem('launched', '1'); }
  else if (r.reason === 'nokey') { toast('Add your unified key in Settings first', 'bad'); go('settings'); }
  else if (r.reason === 'gateway') toast('Start the gateway first', 'bad');
  else if (r.reason) toast(r.reason, 'bad');
};

// ---------- smart usage ----------
function renderMode() {
  $('#mode-chip').textContent = (MODE_LABEL[settings.routing] || settings.routing).toLowerCase();
  $$('#routing-cards input').forEach(i => (i.checked = i.value === settings.routing));
  $$('#key-cards input').forEach(i => (i.checked = i.value === settings.keyStrategy));
}
async function applyRouting(patch) {
  settings = { ...settings, ...patch };
  renderMode();
  toast('Applying… the gateway will restart');
  await S.setRouting({ routing: settings.routing, keyStrategy: settings.keyStrategy });
  toast(`Routing: ${MODE_LABEL[settings.routing]}`, 'good');
}
$$('#routing-cards input').forEach(i => i.addEventListener('change', () => applyRouting({ routing: i.value })));
$$('#key-cards input').forEach(i => i.addEventListener('change', () => applyRouting({ keyStrategy: i.value })));
window.stackModels.onLoaded = () => { window.stackModels.fillPickers?.(settings.claudeMain, settings.claudeFast); renderStats(); };
$('#cc-main').onchange = e => { S.setSettings({ claudeMain: e.target.value }); settings.claudeMain = e.target.value; toast('Main model saved', 'good'); };
$('#cc-fast').onchange = e => { S.setSettings({ claudeFast: e.target.value }); settings.claudeFast = e.target.value; toast('Background model saved', 'good'); };

// ---------- settings ----------
async function loadSettings() {
  settings = await S.getSettings();
  hasKey = settings.hasKey;
  $('#set-auto').checked = settings.autoStartGateway;
  $('#set-tray').checked = settings.closeToTray;
  $('#set-login').checked = settings.openAtLogin;
  renderFreebuff();
  $('#key-state').textContent = settings.manualKey ? 'Using your pasted key.' : hasKey ? 'Using the key detected from the gateway.' : 'The key is read automatically once the gateway is running.';
  $('#ver').textContent = `v${settings.version}`;
  renderMode();
  window.stackModels.fillPickers?.(settings.claudeMain, settings.claudeFast);
  renderState(current);
}
$('#set-auto').onchange = e => S.setSettings({ autoStartGateway: e.target.checked });
$('#set-tray').onchange = e => S.setSettings({ closeToTray: e.target.checked });
$('#set-login').onchange = e => S.setSettings({ openAtLogin: e.target.checked });
$('#key-save').onclick = async () => {
  const v = $('#key-input').value.trim();
  if (!v) return toast('Paste the key first', 'bad');
  await S.setKey(v); $('#key-input').value = '';
  toast(v.startsWith('freellmapi-') ? 'Key saved' : 'Saved, but that doesn\'t look like a unified key', v.startsWith('freellmapi-') ? 'good' : 'bad');
  loadSettings();
};
$('#key-copy').onclick = async () => toast((await S.copyKey()) ? 'Key copied' : 'No key saved');
$('#key-clear').onclick = async () => { await S.setKey(''); toast('Key removed'); loadSettings(); };

// ---------- boot ----------
(async () => {
  (await S.logs()).forEach(addLog);
  await loadSettings();
  renderState(await S.status());
})();
