// Account page: sign in (GitHub, Google, emailed code), the sync passphrase,
// and sync status.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ago = t => { if (!t) return 'never'; const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  const PROVIDER = { github: 'GitHub', google: 'Google', email: 'email' };
  let st = null, emailSent = '', busy = '', confirmDelete = false, hasPass = null;

  function nav() {
    const el = $('#nav-sync'); if (!el) return;
    el.className = `nav-sync${st?.signedIn && st.unlocked ? (st.lastError ? ' err' : ' on') : ''}`;
    el.title = !st?.signedIn ? '' : !st.unlocked ? 'Enter your sync passphrase' : st.lastError ? `Sync problem: ${st.lastError}` : `Synced ${ago(st.lastSync)}`;
  }

  function view() {
    if (!st.configured) return `
      <h3>Accounts aren't set up in this build</h3>
      <p class="muted">This copy of the app has no account server configured. You can still use everything else; nothing changes locally.
      To sync anyway, connect your own free Supabase project below.</p>`;
    if (!st.signedIn) return `
      <h3>Sign in</h3>
      <p class="muted small">New here? Signing in creates your account. Free LLM Stack only uses it to sync the items listed below. By signing in you agree to the <a href="#" data-ext="https://pawserwaffe.github.io/free-llm-stack/terms.html">Terms</a> and <a href="#" data-ext="https://pawserwaffe.github.io/free-llm-stack/privacy.html">Privacy Policy</a>.</p>
      <div class="acct-btns">
        <button class="primary" data-provider="github" ${busy ? 'disabled' : ''}>Continue with GitHub</button>
        <button class="primary" data-provider="google" ${busy ? 'disabled' : ''}>Continue with Google</button>
      </div>
      ${busy === 'oauth' ? '<p class="small acct-wait">Finish signing in in your browser… <a href="#" id="acct-cancel">Cancel</a></p>' : ''}
      <div class="acct-or"><span>or with email</span></div>
      ${!emailSent ? `
        <div class="acct-row"><input type="email" id="acct-email" placeholder="you@example.com" spellcheck="false"><button class="ghost" id="acct-send" ${busy ? 'disabled' : ''}>Email me a code</button></div>`
      : `
        <p class="small">We sent a sign-in code to <b>${esc(emailSent)}</b>. It can take a minute; check spam too.</p>
        <div class="acct-row"><input type="text" id="acct-code" placeholder="6-digit code" inputmode="numeric" autocomplete="one-time-code" maxlength="10"><button class="primary" id="acct-verify" ${busy ? 'disabled' : ''}>Sign in</button></div>
        <p class="small"><a href="#" id="acct-other">Use a different email</a></p>`}`;
    const name = (st.user.name || '').trim().length > 1 ? st.user.name.trim() : '';
    const who = `<div class="acct-who"><div class="acct-avatar">${esc((name || st.user.email || '?')[0].toUpperCase())}</div>
      <div><b>${esc(name || st.user.email || 'Signed in')}</b><div class="muted small">${st.user.email && name ? `${esc(st.user.email)} · ` : ''}via ${PROVIDER[st.user.provider] || esc(st.user.provider)}</div></div>
      <button class="ghost sm" id="acct-out">Sign out</button></div>`;
    if (!st.unlocked) {
      const first = hasPass === false;
      return `${who}
        <h3>${first ? 'Choose a sync passphrase' : 'Enter your sync passphrase'}</h3>
        <p class="muted small">${first
          ? "Your data is encrypted with this before it leaves this PC. You'll type it once on each PC you sign in on. <b>It can't be reset:</b> if you forget it, synced copies can't be read (your local data is fine)."
          : 'Use the passphrase you chose on your first PC. It unlocks your synced data on this one.'}</p>
        <div class="acct-row"><input type="password" id="acct-pass" placeholder="At least 8 characters" autocomplete="new-password">
        ${first ? '<input type="password" id="acct-pass2" placeholder="Type it again" autocomplete="new-password">' : ''}
        <button class="primary" id="acct-unlock" ${busy ? 'disabled' : ''}>${busy === 'unlock' ? 'Checking…' : first ? 'Turn on sync' : 'Unlock'}</button></div>`;
    }
    return `${who}
      <div class="acct-status">
        <div><b>${st.syncing || busy === 'sync' ? 'Syncing…' : st.lastError ? 'Sync problem' : 'Sync is on'}</b>
          <span class="muted small">${st.lastError ? esc(st.lastError) : `Last synced ${ago(st.lastSync)} · ${st.items} item${st.items === 1 ? '' : 's'} · end-to-end encrypted`}</span></div>
        <button class="ghost sm" id="acct-sync" ${st.syncing ? 'disabled' : ''}>Sync now</button>
      </div>
      <p class="muted small">Syncs a few seconds after you change something, and every 5 minutes. Sign in with the same account on another PC and enter the same passphrase.</p>
      <div class="acct-danger">
        <button class="ghost sm danger" id="acct-delete">${confirmDelete ? 'Click again to delete your account and all synced data' : 'Delete my account'}</button>
        <span class="muted small">Removes the account and everything synced from the server. Data on this PC stays.</span>
      </div>`;
  }

  async function load() {
    try { st = await S.syncStatus(); } catch { return; }
    if (st.signedIn && !st.unlocked && hasPass === null) hasPass = await S.syncHasPassphrase();
    $('#acct-main').innerHTML = view();
    nav();
    if (st.customProject) { $('#acct-url').value = st.projectUrl; }
  }

  $('#acct-main').addEventListener('click', async e => {
    const t = e.target.closest('button, a'); if (!t) return;
    if (t.tagName === 'A') e.preventDefault();
    if (t.dataset.ext) { S.openExternal(t.dataset.ext); return; }
    if (t.dataset.provider) {
      busy = 'oauth'; await load();
      const r = await S.syncSignIn(t.dataset.provider);
      busy = '';
      if (r.ok) { toast('Signed in', 'good'); hasPass = null; } else if (r.error !== 'Cancelled.') toast(r.error, 'bad');
      load(); return;
    }
    if (t.id === 'acct-cancel') { S.syncCancel(); return; }
    if (t.id === 'acct-send') {
      const email = $('#acct-email').value.trim();
      busy = 'email'; t.disabled = true;
      const r = await S.syncEmailStart(email);
      busy = '';
      if (r.ok) { emailSent = email; toast('Code sent', 'good'); } else toast(r.error, 'bad');
      await load(); $('#acct-code')?.focus(); return;
    }
    if (t.id === 'acct-other') { emailSent = ''; load(); return; }
    if (t.id === 'acct-verify') {
      busy = 'verify'; t.disabled = true;
      const r = await S.syncEmailVerify(emailSent, $('#acct-code').value);
      busy = '';
      if (r.ok) { emailSent = ''; hasPass = null; toast('Signed in', 'good'); } else toast(r.error, 'bad');
      load(); return;
    }
    if (t.id === 'acct-unlock') {
      const p = $('#acct-pass').value;
      if ($('#acct-pass2') && $('#acct-pass2').value !== p) { toast("The two passphrases don't match", 'bad'); return; }
      busy = 'unlock'; t.disabled = true; t.textContent = 'Checking…';
      const r = await S.syncUnlock(p);
      busy = '';
      if (r.ok) toast(r.created ? 'Sync is on' : 'Unlocked. Syncing…', 'good'); else toast(r.error, 'bad');
      load(); return;
    }
    if (t.id === 'acct-sync') {
      busy = 'sync'; await load();
      const r = await S.syncNow();
      busy = '';
      if (r.ok) toast(r.pulled || r.pushed ? `Synced: ${r.pulled} received, ${r.pushed} sent` : 'Already up to date', 'good'); else toast(r.error, 'bad');
      load(); return;
    }
    if (t.id === 'acct-out') { await S.syncSignOut(); hasPass = null; confirmDelete = false; toast('Signed out. Your data on this PC stays.'); load(); return; }
    if (t.id === 'acct-delete') {
      if (!confirmDelete) { confirmDelete = true; load(); setTimeout(() => { confirmDelete = false; load(); }, 6000); return; }
      confirmDelete = false;
      const r = await S.syncDeleteAccount();
      if (r.ok) toast('Account and synced data deleted', 'good'); else toast(r.error, 'bad');
      hasPass = null; load();
    }
  });
  $('#acct-main').addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const map = { 'acct-email': '#acct-send', 'acct-code': '#acct-verify', 'acct-pass': '#acct-unlock', 'acct-pass2': '#acct-unlock' };
    const b = map[e.target.id]; if (b) $(b)?.click();
  });

  $('#acct-save').onclick = async () => {
    const r = await S.syncSetProject($('#acct-url').value, $('#acct-anon').value);
    if (!r.ok) { toast(r.error, 'bad'); return; }
    await S.syncSignOut(); hasPass = null; $('#acct-anon').value = '';
    toast('Saved. Sign in to your own project.', 'good'); load();
  };
  $('#acct-reset').onclick = async () => { await S.syncSetProject('', ''); await S.syncSignOut(); hasPass = null; $('#acct-url').value = ''; toast('Using the built-in project'); load(); };
  $('#acct-privacy').onclick = e => { e.preventDefault(); S.openExternal('https://pawserwaffe.github.io/free-llm-stack/privacy.html'); };
  $('#acct-guide').onclick = e => { e.preventDefault(); S.openExternal('https://github.com/Pawserwaffe/free-llm-stack/blob/main/docs/accounts-setup.md'); };

  // Changes from another PC: refresh what's on screen.
  S.onSyncEvent(async ev => {
    if (ev.type === 'signedOut') { toast(ev.reason, 'bad'); hasPass = null; }
    if (ev.type === 'changed') {
      if (ev.kinds.includes('chats')) window.stackChat?.refreshList?.();
      if (ev.kinds.includes('prefs')) {
        const s = await S.getSettings();
        if (s.theme && s.theme !== window.currentThemeMode()) window.applyTheme?.(s.theme);
        window.reloadSettings?.(); window.stackSaver?.load();
      }
    }
    load();
  });

  document.querySelector('[data-page=account]').addEventListener('click', load);
  window.stackAccount = { load };
  load();
})();
