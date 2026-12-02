// First-run setup: a short settings panel shown the first time the app opens.
// Every control applies immediately through the same code as the Settings page,
// so the two never disagree. Closing it in any way counts as done.
(() => {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const S = window.stack;
  const modal = $('#setup-modal');

  // Mirrors a choice onto the Settings page control and lets its handler save it.
  const viaSettings = (id, on) => { const el = $(id); el.checked = on; el.dispatchEvent(new Event('change')); };

  async function open() {
    const [s, sv] = await Promise.all([S.getSettings(), S.saverGet().catch(() => null)]);
    const mode = window.currentThemeMode();
    $$('#setup-theme input').forEach(i => (i.checked = i.value === mode));
    $('#su-motion').checked = localStorage.getItem('bgMotion') !== 'off';
    $('#su-auto').checked = s.autoStartGateway;
    $('#su-login').checked = s.openAtLogin;
    $('#su-tray').checked = s.closeToTray;
    $('#su-freebuff').checked = !!s.freebuff;
    for (const k of ['concise', 'reuseCode', 'compact']) $(`#su-${k}`).checked = !!sv?.config?.[k];
    modal.classList.add('show');
    modal.querySelector('.setup-box').scrollTop = 0;
    setTimeout(() => $('#setup-done').focus({ preventScroll: true }), 50);
  }
  async function close() {
    if (!modal.classList.contains('show')) return;
    modal.classList.remove('show');
    await S.setupDone();
  }

  $$('#setup-theme input').forEach(i => i.addEventListener('change', () => window.applyTheme(i.value)));
  $('#su-motion').onchange = e => viaSettings('#set-motion', e.target.checked);
  $('#su-auto').onchange = e => viaSettings('#set-auto', e.target.checked);
  $('#su-login').onchange = e => viaSettings('#set-login', e.target.checked);
  $('#su-tray').onchange = e => viaSettings('#set-tray', e.target.checked);
  for (const k of ['concise', 'reuseCode', 'compact']) {
    $(`#su-${k}`).onchange = async e => { await S.saverSet({ [k]: e.target.checked }); window.stackSaver?.load(); };
  }
  // Turning Freebuff on shows its disclosure first; the box reflects the answer.
  $('#su-freebuff').onchange = async e => { e.target.checked = await window.stackFreebuff.set(e.target.checked); };

  $('#setup-done').onclick = () => { close(); setTimeout(() => $('#chat-input')?.focus(), 60); };
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && modal.classList.contains('show')) close(); });

  $('#btn-setup-again').onclick = open;
  window.stackSetup = { open };
  S.getSettings().then(s => { if (!s.setupDone) open(); });
})();
