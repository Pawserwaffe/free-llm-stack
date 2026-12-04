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
    await renderAccount();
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

  // ---------- optional sign-in ----------
  // Sign-in happens right here; choosing the sync passphrase happens on the
  // Account page afterwards, where it can be explained properly.
  let acct = null, acctBusy = false;
  async function renderAccount() {
    acct = await S.syncStatus().catch(() => null);
    const sec = $('#su-acct-sec');
    sec.hidden = !acct?.configured;
    $('#setup-optional').classList.toggle('one', sec.hidden);
    if (sec.hidden) return;
    const st = $('#su-acct-status'), btns = $('#su-acct-btns');
    const who = acct.user && (acct.user.email || acct.user.name);
    btns.hidden = !!acct.signedIn;
    $$('#su-acct-btns button').forEach(b => (b.disabled = acctBusy));
    st.hidden = !acct.signedIn && !acctBusy;
    if (acctBusy) st.innerHTML = 'Finish signing in in your browser… <a href="#" id="su-acct-cancel">Cancel</a>';
    else if (acct.signedIn) st.innerHTML = acct.unlocked
      ? `<span class="su-ok">✓</span> Signed in as <b>${esc(who)}</b>. Sync is on.`
      : `<span class="su-ok">✓</span> Signed in as <b>${esc(who)}</b>. You'll pick a sync passphrase next.`;
    $('#setup-done').textContent = acct.signedIn && !acct.unlocked ? 'Continue to sync setup' : 'Start chatting';
  }
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  $('#su-acct-sec').addEventListener('click', async e => {
    const t = e.target.closest('button, a'); if (!t) return;
    if (t.tagName === 'A') e.preventDefault();
    if (t.id === 'su-acct-cancel') { S.syncCancel(); return; }
    if (t.id === 'su-acct-email') { await close(); window.goPage?.('account'); setTimeout(() => $('#acct-email')?.focus(), 150); return; }
    if (t.dataset.suProvider) {
      acctBusy = true; await renderAccount();
      const r = await S.syncSignIn(t.dataset.suProvider);
      acctBusy = false;
      if (!r.ok && r.error !== 'Cancelled.') toast(r.error, 'bad');
      await renderAccount(); window.stackAccount?.load();
    }
  });

  $('#setup-done').onclick = async () => {
    const toSync = acct?.signedIn && !acct.unlocked;
    await close();
    if (toSync) { window.goPage?.('account'); setTimeout(() => $('#acct-pass')?.focus(), 150); }
    else setTimeout(() => $('#chat-input')?.focus(), 60);
  };
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && modal.classList.contains('show')) close(); });

  $('#btn-setup-again').onclick = open;
  window.stackSetup = { open };
  S.getSettings().then(s => { if (!s.setupDone) open(); });
})();
