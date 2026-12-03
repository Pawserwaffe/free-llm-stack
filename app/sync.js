// Accounts and sync. Signs in with Supabase (GitHub, Google or an emailed
// code) and syncs a small set of app data between PCs: chats, preferences,
// shared-context handoffs and AI Judge results. Never API keys.
//
// Everything is encrypted on this PC with a key derived from a sync
// passphrase only the user knows (scrypt + AES-256-GCM). The server stores
// opaque blobs: it can't read the data, or even the chat ids.
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');

const REDIRECT_PORT = 53682;
const REDIRECT = `http://127.0.0.1:${REDIRECT_PORT}/callback`;
const CHECK_TEXT = 'free-llm-stack-sync-v1';
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const PROVIDERS = ['github', 'google'];

const b64url = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
// Stable JSON so the same data always hashes the same.
const stable = v => Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`
  : JSON.stringify(v ?? null);

function encrypt(key, aad, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(zlib.gzipSync(Buffer.from(JSON.stringify(obj)))), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
function decrypt(key, aad, blob) {
  const raw = Buffer.from(blob, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(zlib.gunzipSync(Buffer.concat([d.update(raw.subarray(28)), d.final()])).toString('utf8'));
}

function createSync({ userData, configFile, getSettings, saveSettings, safeStorage, openExternal, adapters, log = () => {}, onEvent = () => {} }) {
  const stateFile = path.join(userData, 'sync-state.json');
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  let state = readJson(stateFile, null) || { cursor: null, hashes: {}, lastSync: 0, lastError: '' };
  const saveState = () => fs.writeFileSync(stateFile, JSON.stringify(state));
  const S = () => getSettings();

  // ---------- configuration ----------
  // The build ships the project's Supabase URL and public anon key; a user
  // can point the app at their own project instead.
  function config() {
    const built = readJson(configFile, {});
    const own = S().syncProject || {};
    const url = (own.url || built.supabaseUrl || '').replace(/\/+$/, '');
    const anon = own.anonKey || built.supabaseAnonKey || '';
    return { url, anon, custom: !!own.url, ready: !!(url && anon) };
  }

  // Secrets on disk are encrypted with Windows' per-user protection.
  const seal = v => v == null ? '' : safeStorage.encryptString(JSON.stringify(v)).toString('base64');
  const unseal = s => { if (!s) return null; try { return JSON.parse(safeStorage.decryptString(Buffer.from(s, 'base64'))); } catch { return null; } };
  let session = unseal(S().syncSession);
  let key = (() => { const k = unseal(S().syncKey); return k ? Buffer.from(k, 'base64') : null; })();
  const storeSession = s => { session = s; S().syncSession = seal(s); saveSettings(S()); };
  const storeKey = k => { key = k; S().syncKey = k ? seal(k.toString('base64')) : ''; saveSettings(S()); };

  // ---------- Supabase REST ----------
  async function api(pathname, { method = 'GET', body, auth = true, headers = {}, raw = false } = {}) {
    const c = config();
    if (!c.ready) throw new Error('Accounts are not set up in this build.');
    if (auth) await freshSession();
    const r = await fetch(`${c.url}${pathname}`, {
      method, signal: AbortSignal.timeout(30000),
      headers: { apikey: c.anon, 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${session.access_token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
    if (!r.ok) {
      const msg = json?.msg || json?.message || json?.error_description || json?.error || text || `HTTP ${r.status}`;
      const e = new Error(String(msg).slice(0, 300)); e.status = r.status; throw e;
    }
    return raw ? { json, headers: r.headers } : json;
  }

  function takeSession(j) {
    if (!j?.access_token) throw new Error('Sign-in did not return a session.');
    const u = j.user || {};
    storeSession({
      access_token: j.access_token, refresh_token: j.refresh_token,
      expires_at: j.expires_at ? j.expires_at * 1000 : Date.now() + (j.expires_in || 3600) * 1000,
      user: { id: u.id, email: u.email || u.user_metadata?.email || '', provider: u.app_metadata?.provider || 'email',
        name: u.user_metadata?.user_name || u.user_metadata?.full_name || u.user_metadata?.name || '' },
    });
  }
  async function freshSession() {
    if (!session) throw new Error('Not signed in.');
    if (Date.now() < session.expires_at - 60000) return;
    try {
      const j = await api('/auth/v1/token?grant_type=refresh_token', { method: 'POST', auth: false, body: { refresh_token: session.refresh_token } });
      takeSession(j);
    } catch (e) {
      if (e.status === 400 || e.status === 401) { storeSession(null); onEvent({ type: 'signedOut', reason: 'Your sign-in expired. Sign in again to keep syncing.' }); }
      throw e;
    }
  }

  // ---------- sign-in ----------
  // GitHub and Google: PKCE through the system browser, back to a one-shot
  // local page on 127.0.0.1.
  let pending = null;
  function signInWith(provider) {
    if (!PROVIDERS.includes(provider)) return Promise.resolve({ ok: false, error: 'Unknown sign-in method.' });
    const c = config(); if (!c.ready) return Promise.resolve({ ok: false, error: 'Accounts are not set up in this build.' });
    pending?.close();
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    return new Promise(resolve => {
      let done = false;
      const finish = (r) => { if (done) return; done = true; clearTimeout(timer); setTimeout(() => server.close(), 500); pending = null; resolve(r); };
      const page = (title, text) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;display:grid;place-items:center;height:90vh;background:#f5f5f7;color:#1d1d1f"><div style="text-align:center"><h2>${title}</h2><p>${text}</p></div>`;
      const server = http.createServer(async (req, res) => {
        const u = new URL(req.url, REDIRECT);
        if (u.pathname !== '/callback') { res.writeHead(404); res.end(); return; }
        const code = u.searchParams.get('code');
        const err = u.searchParams.get('error_description') || u.searchParams.get('error');
        if (!code) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page('Sign-in failed', 'You can close this tab and try again in Free LLM Stack.'));
          finish({ ok: false, error: err || 'Sign-in was cancelled.' }); return;
        }
        try {
          const j = await api('/auth/v1/token?grant_type=pkce', { method: 'POST', auth: false, body: { auth_code: code, code_verifier: verifier } });
          takeSession(j);
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page('Signed in', 'You can close this tab and go back to Free LLM Stack.'));
          finish({ ok: true });
        } catch (e) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page('Sign-in failed', 'You can close this tab and try again in Free LLM Stack.'));
          finish({ ok: false, error: e.message });
        }
      });
      const timer = setTimeout(() => finish({ ok: false, error: 'Sign-in timed out.' }), 5 * 60000);
      server.on('error', e => finish({ ok: false, error: e.code === 'EADDRINUSE' ? `Port ${REDIRECT_PORT} is busy. Close whatever uses it and try again.` : e.message }));
      server.listen(REDIRECT_PORT, '127.0.0.1', () => {
        pending = { close: () => finish({ ok: false, error: 'Cancelled.' }) };
        openExternal(`${c.url}/auth/v1/authorize?provider=${provider}&redirect_to=${encodeURIComponent(REDIRECT)}&code_challenge=${challenge}&code_challenge_method=s256`);
      });
    });
  }
  const cancelSignIn = () => { pending?.close(); return true; };

  // Email: a 6-digit code (or link) is emailed; the user types the code here.
  async function emailStart(email) {
    email = String(email || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'Enter a valid email address.' };
    try { await api('/auth/v1/otp', { method: 'POST', auth: false, body: { email, create_user: true } }); return { ok: true }; }
    catch (e) { return { ok: false, error: e.message }; }
  }
  async function emailVerify(email, code) {
    try {
      const j = await api('/auth/v1/verify', { method: 'POST', auth: false, body: { type: 'email', email: String(email).trim(), token: String(code).replace(/\s/g, '') } });
      takeSession(j); return { ok: true };
    } catch (e) { return { ok: false, error: e.status === 403 || /expired|invalid/i.test(e.message) ? 'That code is wrong or has expired.' : e.message }; }
  }

  async function signOut() {
    try { if (session) await api('/auth/v1/logout', { method: 'POST' }); } catch {}
    storeSession(null); storeKey(null);
    state = { cursor: null, hashes: {}, lastSync: 0, lastError: '' }; saveState();
    return true;
  }

  // ---------- passphrase ----------
  const derive = (pass, salt) => new Promise((res, rej) => crypto.scrypt(String(pass).normalize('NFKC'), Buffer.from(salt, 'base64'), 32, SCRYPT, (e, k) => e ? rej(e) : res(k)));
  async function keyRow() {
    const rows = await api(`/rest/v1/sync_keys?select=salt,check_blob&user_id=eq.${session.user.id}`);
    return rows?.[0] || null;
  }
  // First PC: creates the passphrase. Other PCs: checks it.
  async function unlock(pass) {
    if (!session) return { ok: false, error: 'Sign in first.' };
    if (String(pass || '').length < 8) return { ok: false, error: 'Use at least 8 characters.' };
    try {
      const row = await keyRow();
      if (!row) {
        const salt = crypto.randomBytes(16).toString('base64');
        const k = await derive(pass, salt);
        await api('/rest/v1/sync_keys', { method: 'POST', body: { user_id: session.user.id, salt, check_blob: encrypt(k, 'check', CHECK_TEXT) }, headers: { Prefer: 'return=minimal' } });
        storeKey(k);
        return { ok: true, created: true };
      }
      const k = await derive(pass, row.salt);
      try { if (decrypt(k, 'check', row.check_blob) !== CHECK_TEXT) throw 0; } catch { return { ok: false, error: "That passphrase doesn't match the one set on your other PC." }; }
      storeKey(k);
      return { ok: true, created: false };
    } catch (e) { return { ok: false, error: e.message }; }
  }
  async function hasPassphrase() { try { return !!(await keyRow()); } catch { return null; } }

  // ---------- sync ----------
  const itemId = (kind, id) => crypto.createHmac('sha256', key).update(`${kind}:${id}`).digest('hex').slice(0, 40);
  let running = null;

  async function pullAll() {
    const rows = [];
    const since = state.cursor ? new Date(new Date(state.cursor).getTime() - 5000).toISOString() : null;
    for (let offset = 0; ; offset += 500) {
      const q = `/rest/v1/sync_items?select=kind,item_id,blob,deleted,updated_at&order=updated_at.asc,item_id.asc&limit=500&offset=${offset}${since ? `&updated_at=gt.${encodeURIComponent(since)}` : ''}`;
      const page = await api(q);
      rows.push(...page);
      if (page.length < 500) break;
    }
    return rows;
  }

  async function syncNow() {
    if (running) return running;
    running = (async () => {
      if (!session || !key) return { ok: false, error: !session ? 'Not signed in.' : 'Locked.' };
      const changed = new Set();
      let pulled = 0, pushed = 0;
      try {
        // Local snapshot, before anything is applied.
        const local = {};
        for (const a of adapters) local[a.kind] = a.list();
        // 1. Pull. Remote wins unless this PC changed the same item too and its copy is newer.
        const rows = await pullAll();
        let cursor = state.cursor;
        for (const r of rows) {
          if (!cursor || r.updated_at > cursor) cursor = r.updated_at;
          const a = adapters.find(x => x.kind === r.kind); if (!a) continue;
          let item;
          try { item = decrypt(key, `${r.kind}:${r.item_id}`, r.blob); } catch { log(`Sync: skipped an item that couldn't be decrypted (${r.kind}).`); continue; }
          const sk = `${r.kind}:${item.id}`;
          const remoteHash = r.deleted ? 'deleted' : sha(stable(item.data));
          if (state.hashes[sk] === remoteHash) continue;                 // already have it
          const cur = local[r.kind].get(item.id);
          const curHash = cur === undefined ? 'deleted' : sha(stable(cur));
          if (curHash === remoteHash) { state.hashes[sk] = remoteHash; continue; }
          const localChanged = state.hashes[sk] !== undefined ? curHash !== state.hashes[sk] : cur !== undefined;
          if (localChanged && cur !== undefined && !r.deleted && (cur.updated || 0) > (item.data?.updated || 0)) continue; // keep ours; pushed below
          if (localChanged && cur !== undefined && r.deleted) continue;  // edited here after a delete elsewhere: keep it
          a.apply(item.id, r.deleted ? null : item.data);
          if (r.deleted) local[r.kind].delete(item.id); else local[r.kind].set(item.id, item.data);
          state.hashes[sk] = remoteHash; changed.add(r.kind); pulled++;
        }
        // 2. Push whatever differs from what was last synced.
        const out = [];
        for (const a of adapters) {
          const m = local[a.kind];
          for (const [id, data] of m) {
            const h = sha(stable(data)), sk = `${a.kind}:${id}`;
            if (state.hashes[sk] === h) continue;
            const iid = itemId(a.kind, id);
            out.push({ row: { user_id: session.user.id, kind: a.kind, item_id: iid, deleted: false, blob: encrypt(key, `${a.kind}:${iid}`, { id, data }) }, sk, h });
          }
          for (const sk of Object.keys(state.hashes)) {
            if (!sk.startsWith(`${a.kind}:`) || state.hashes[sk] === 'deleted') continue;
            const id = sk.slice(a.kind.length + 1);
            if (m.has(id)) continue;
            const iid = itemId(a.kind, id);
            out.push({ row: { user_id: session.user.id, kind: a.kind, item_id: iid, deleted: true, blob: encrypt(key, `${a.kind}:${iid}`, { id, data: null }) }, sk, h: 'deleted' });
          }
        }
        for (let i = 0; i < out.length; i += 50) {
          const batch = out.slice(i, i + 50);
          await api('/rest/v1/sync_items?on_conflict=user_id,kind,item_id', { method: 'POST', body: batch.map(x => x.row), headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
          for (const x of batch) state.hashes[x.sk] = x.h;
          pushed += batch.length;
        }
        state.cursor = cursor; state.lastSync = Date.now(); state.lastError = '';
        saveState();
        if (changed.size) onEvent({ type: 'changed', kinds: [...changed] });
        if (pulled || pushed) log(`Sync: ${pulled} received, ${pushed} sent.`);
        return { ok: true, pulled, pushed };
      } catch (e) {
        state.lastError = e.message; saveState();
        log(`Sync failed: ${e.message}`);
        return { ok: false, error: e.message };
      }
    })().finally(() => { running = null; onEvent({ type: 'status' }); });
    return running;
  }

  // Deletes everything this account stored on the server, and the account.
  async function deleteAccount() {
    if (!session) return { ok: false, error: 'Not signed in.' };
    try { await api('/rest/v1/rpc/delete_my_account', { method: 'POST', body: {} }); }
    catch (e) { return { ok: false, error: e.message }; }
    storeSession(null); storeKey(null);
    state = { cursor: null, hashes: {}, lastSync: 0, lastError: '' }; saveState();
    return { ok: true };
  }

  function status() {
    const c = config();
    return {
      configured: c.ready, customProject: c.custom, projectUrl: c.url,
      signedIn: !!session, user: session?.user || null, unlocked: !!key,
      lastSync: state.lastSync, lastError: state.lastError, items: Object.values(state.hashes).filter(h => h !== 'deleted').length,
      redirect: REDIRECT, syncing: !!running,
    };
  }
  function setProject(url, anonKey) {
    url = String(url || '').trim(); anonKey = String(anonKey || '').trim();
    if (url && !/^https:\/\/[^\s/]+/.test(url)) return { ok: false, error: 'The project URL should start with https://' };
    S().syncProject = url ? { url, anonKey } : null;
    saveSettings(S());
    return { ok: true };
  }

  return { status, signInWith, cancelSignIn, emailStart, emailVerify, signOut, unlock, hasPassphrase, syncNow, deleteAccount, setProject };
}

module.exports = { createSync, encrypt, decrypt, stable, REDIRECT };
