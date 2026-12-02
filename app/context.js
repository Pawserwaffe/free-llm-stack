// Shared context: lets any AI pick up where the last one left off.
//
// Per project folder ("workspace") we keep an append-only activity log and a
// handoff summary. Activity comes from: the relay endpoint (any app that talks
// to it), Claude Code's own transcripts, the Playground, launches, and notes
// saved by AIs through the MCP server. A handoff is a short briefing written by
// a strong model from that activity plus the project's git state. It reaches
// the next AI through project files (AGENTS.md / CLAUDE.md), the relay (as a
// system message), the MCP server, or the clipboard.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const http = require('http');
const { execFile } = require('child_process');

const MARK_START = '<!-- shared-context:start -->';
const MARK_END = '<!-- shared-context:end -->';
const INJECT_TAG = '[shared-context]';

function createContext({ storeDir, gatewayBase, getKey, saver = null, log = () => {}, onChange = () => {} }) {
  fs.mkdirSync(storeDir, { recursive: true });

  // ---------- workspaces ----------
  const norm = f => path.resolve(f).replace(/[\\/]+$/, '').toLowerCase();
  const idFor = folder => folder ? crypto.createHash('sha1').update(norm(folder)).digest('hex').slice(0, 12) : 'global';
  const dirOf = id => path.join(storeDir, id);
  const statePath = path.join(storeDir, 'state.json');
  const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };
  const state = readJson(statePath, { active: 'global' });
  const saveState = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 2));

  function ensureWorkspace(folder) {
    const id = idFor(folder);
    const dir = dirOf(id);
    fs.mkdirSync(dir, { recursive: true });
    const wp = path.join(dir, 'workspace.json');
    let ws = readJson(wp, null);
    if (!ws) {
      ws = {
        id, folder: folder || null,
        name: folder ? path.basename(folder) : 'General (no folder)',
        writeFiles: null,        // null = not asked yet
        inject: true,            // relay adds the handoff to requests
        autoHandoff: true,       // refresh the handoff before launching an agent
        created: Date.now(), lastHandoffAt: 0,
      };
      fs.writeFileSync(wp, JSON.stringify(ws, null, 2));
    }
    return ws;
  }
  ensureWorkspace(null);
  function getWorkspace(id) { return readJson(path.join(dirOf(id), 'workspace.json'), null); }
  function updateWorkspace(id, patch) {
    const ws = { ...getWorkspace(id), ...patch };
    fs.writeFileSync(path.join(dirOf(id), 'workspace.json'), JSON.stringify(ws, null, 2));
    onChange(id); return ws;
  }
  function listWorkspaces() {
    return fs.readdirSync(storeDir, { withFileTypes: true }).filter(d => d.isDirectory())
      .map(d => getWorkspace(d.name)).filter(Boolean)
      .map(ws => ({ ...ws, events: countEvents(ws.id), hasHandoff: fs.existsSync(path.join(dirOf(ws.id), 'handoff.md')), lastActivity: lastActivity(ws.id) }))
      .sort((a, b) => (b.lastActivity || b.created) - (a.lastActivity || a.created));
  }
  function setActive(id) { state.active = id; saveState(); onChange(id); }
  const activeId = () => (getWorkspace(state.active) ? state.active : 'global');

  // ---------- activity log ----------
  const eventsPath = id => path.join(dirOf(id), 'events.jsonl');
  function addEvent(id, ev) {
    const e = { ts: Date.now(), ...ev };
    for (const k of ['user', 'assistant', 'note']) if (typeof e[k] === 'string' && e[k].length > 8000) e[k] = e[k].slice(0, 8000) + ' …[truncated]';
    fs.appendFileSync(eventsPath(id), JSON.stringify(e) + '\n');
    onChange(id);
  }
  function readEvents(id, { since = 0, limit = 200 } = {}) {
    let lines = [];
    try { lines = fs.readFileSync(eventsPath(id), 'utf8').split('\n').filter(Boolean); } catch {}
    return lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e && e.ts > since).slice(-limit);
  }
  const countEvents = id => { try { return fs.readFileSync(eventsPath(id), 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };
  const lastActivity = id => { try { return fs.statSync(eventsPath(id)).mtimeMs; } catch { return 0; } };

  // ---------- Claude Code transcripts for a folder ----------
  function claudeTranscripts(folder, since) {
    const enc = path.resolve(folder).replace(/[^a-zA-Z0-9]/g, '-');
    const dir = path.join(os.homedir(), '.claude', 'projects', enc);
    let files = [];
    try { files = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).map(f => path.join(dir, f)); } catch { return []; }
    const out = [];
    for (const f of files) {
      if (fs.statSync(f).mtimeMs <= since) continue;
      // Only read the tail of big transcripts.
      const size = fs.statSync(f).size;
      const fd = fs.openSync(f, 'r');
      const len = Math.min(size, 3 * 1024 * 1024);
      const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd);
      for (const line of buf.toString('utf8').split('\n')) {
        let j; try { j = JSON.parse(line); } catch { continue; }
        const t = Date.parse(j.timestamp || '') || 0;
        if (t <= since || !j.message || j.isSidechain) continue;
        const c = j.message.content;
        let text = '';
        if (typeof c === 'string') text = c;
        else if (Array.isArray(c)) {
          text = c.map(p => p.type === 'text' ? p.text
            : p.type === 'tool_use' ? `[tool: ${p.name}${p.input?.file_path ? ' ' + p.input.file_path : p.input?.command ? ' `' + String(p.input.command).slice(0, 80) + '`' : ''}]`
            : '').filter(Boolean).join('\n');
        }
        if (text.trim() && !text.startsWith('<')) out.push({ ts: t, role: j.message.role, text: text.slice(0, 2000) });
      }
    }
    return out.sort((a, b) => a.ts - b.ts);
  }

  // ---------- project state from git (or recent files) ----------
  const run = (cmd, args, cwd) => new Promise(res => execFile(cmd, args, { cwd, windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024 }, (e, out) => res(e ? '' : out.trim())));
  async function projectState(folder, since) {
    if (!folder || !fs.existsSync(folder)) return '';
    const isGit = await run('git', ['rev-parse', '--is-inside-work-tree'], folder);
    if (isGit === 'true') {
      const [status, logs, stat] = await Promise.all([
        run('git', ['status', '--short'], folder),
        run('git', ['log', '--oneline', '-15', ...(since ? [`--since=${new Date(since).toISOString()}`] : [])], folder),
        run('git', ['diff', '--stat'], folder),
      ]);
      return `git status:\n${status.slice(0, 3000) || '(clean)'}\n\nrecent commits:\n${logs || '(none since last handoff)'}\n\nuncommitted diff:\n${stat.slice(0, 2000) || '(none)'}`;
    }
    // Not a repo: list recently modified files.
    const recent = [];
    const walk = (d, depth) => {
      if (depth > 4 || recent.length > 400) return;
      let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        // Skip dependencies, build output, and the context files this app maintains itself.
        if (/^(node_modules|\.git|dist|build|\.ai-context|__pycache__|\.venv|AGENTS\.md|CLAUDE\.md)$/i.test(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p, depth + 1);
        else { try { const m = fs.statSync(p).mtimeMs; if (m > (since || Date.now() - 7 * 864e5)) recent.push([m, path.relative(folder, p)]); } catch {} }
      }
    };
    walk(folder, 0);
    recent.sort((a, b) => b[0] - a[0]);
    return `recently modified files:\n${recent.slice(0, 40).map(r => r[1]).join('\n') || '(none)'}`;
  }

  // ---------- handoff ----------
  const handoffPath = id => path.join(dirOf(id), 'handoff.md');
  const readHandoff = id => { try { return fs.readFileSync(handoffPath(id), 'utf8'); } catch { return ''; } };

  function hasNewActivity(id) {
    const ws = getWorkspace(id); if (!ws) return false;
    if (readEvents(id, { since: ws.lastHandoffAt, limit: 1 }).length) return true;
    return !!(ws.folder && claudeTranscripts(ws.folder, ws.lastHandoffAt).length);
  }

  async function generateHandoff(id, { model = 'auto:smart' } = {}) {
    const ws = getWorkspace(id); if (!ws) throw new Error('Unknown workspace');
    const key = await getKey(); if (!key) throw new Error('The gateway is not running.');
    const since = ws.lastHandoffAt || 0;
    const prev = readHandoff(id);
    const events = readEvents(id, { since, limit: 120 });
    const cc = ws.folder ? claudeTranscripts(ws.folder, since) : [];
    const proj = await projectState(ws.folder, since);

    // Newest material is most useful; keep a bounded tail.
    const lines = [
      ...events.map(e => ({ ts: e.ts, text: e.note ? `[note from ${e.agent || 'user'}] ${e.note}`
        : e.kind === 'launch' ? `[${e.agent} was launched]`
        : `[${e.agent || e.source}${e.model ? ' / ' + e.model : ''}]\nUSER: ${e.user || ''}\nAI: ${e.assistant || ''}` })),
      ...cc.map(m => ({ ts: m.ts, text: `[Claude Code] ${m.role === 'user' ? 'USER' : 'AI'}: ${m.text}` })),
    ].sort((a, b) => a.ts - b.ts).map(x => x.text);
    let activity = lines.join('\n\n');
    if (activity.length > 40000) activity = '…(earlier activity omitted)…\n' + activity.slice(-40000);

    const prompt = `You maintain a handoff briefing so that the NEXT AI assistant working on this project can continue seamlessly, whichever AI that is.

Project: ${ws.name}${ws.folder ? ` (${ws.folder})` : ''}

## Previous handoff
${prev || '(none yet)'}

## Activity since then (chronological, may be truncated)
${activity || '(no recorded conversation)'}

## Project state
${proj || '(not available)'}

Write the UPDATED handoff in Markdown, at most 450 words, with exactly these sections:
## Goal (what the user is trying to achieve overall)
## Current state (what works, what doesn't, right now)
## Done recently (bullets; say which AI/tool did what when it matters)
## Decisions & reasons (things the next AI must not undo)
## Key files
## Next steps (ordered, concrete)
## Watch out for (gotchas, failed approaches, user preferences)

Merge with the previous handoff: keep what is still true, drop what is obsolete. Be strictly factual: only state what the activity or project state shows. If a reason for a decision was not stated, give the decision without a reason, and never guess at intentions. Leave a section as "Nothing recorded." rather than padding it. Output only the Markdown.`;

    const res = await fetch(`${gatewayBase}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], max_tokens: 1400, temperature: 0.2, stream: false }),
      signal: AbortSignal.timeout(150000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
    let md = body?.choices?.[0]?.message?.content?.trim() || '';
    md = md.replace(/^```(?:markdown|md)?\s*/i, '').replace(/```\s*$/, '').trim();
    if (!md) throw new Error('The model returned an empty handoff.');
    const stamped = `<!-- Updated ${new Date().toISOString()} by Free LLM Stack (written by ${body.model || model}) -->\n# Handoff: ${ws.name}\n\n${md}\n`;
    fs.mkdirSync(path.join(dirOf(id), 'history'), { recursive: true });
    if (prev) fs.writeFileSync(path.join(dirOf(id), 'history', `${Date.now()}.md`), prev);
    fs.writeFileSync(handoffPath(id), stamped);
    updateWorkspace(id, { lastHandoffAt: Date.now() });
    if (ws.writeFiles) writeProjectFiles(id);
    log(`Handoff updated for ${ws.name}`);
    return stamped;
  }

  // ---------- project files ----------
  function upsertBlock(file, block) {
    let cur = ''; try { cur = fs.readFileSync(file, 'utf8'); } catch {}
    const full = `${MARK_START}\n${block}\n${MARK_END}`;
    const re = new RegExp(`${MARK_START}[\\s\\S]*?${MARK_END}`);
    const next = re.test(cur) ? cur.replace(re, full) : (cur ? `${cur.replace(/\s*$/, '')}\n\n${full}\n` : `${full}\n`);
    if (next !== cur) fs.writeFileSync(file, next);
  }
  function writeProjectFiles(id) {
    const ws = getWorkspace(id);
    if (!ws?.folder || !fs.existsSync(ws.folder)) return false;
    const handoff = readHandoff(id);
    const ctxDir = path.join(ws.folder, '.ai-context');
    fs.mkdirSync(ctxDir, { recursive: true });
    fs.writeFileSync(path.join(ctxDir, 'HANDOFF.md'), handoff || '# Handoff\n\n(No handoff yet. It will be written after the first AI session.)\n');
    fs.writeFileSync(path.join(ctxDir, 'README.md'),
      'This folder is maintained by Free LLM Stack. HANDOFF.md is a briefing passed between AI assistants\n' +
      'so the next one can continue where the last stopped. Safe to delete; it is rewritten when needed.\n');
    // Codex, OpenCode, Cursor, Freebuff/Codebuff and others read AGENTS.md.
    upsertBlock(path.join(ws.folder, 'AGENTS.md'),
      '## Context from previous AI sessions\nBefore starting, read `.ai-context/HANDOFF.md`: it summarises what earlier AI assistants did on this project, decisions made, and next steps. When you finish a meaningful chunk of work, if a `save_context_note` tool is available, use it to record what you did.');
    // Claude Code reads CLAUDE.md and expands @imports.
    upsertBlock(path.join(ws.folder, 'CLAUDE.md'),
      '## Context from previous AI sessions\n@.ai-context/HANDOFF.md');
    return true;
  }
  function removeProjectFiles(id) {
    const ws = getWorkspace(id);
    if (!ws?.folder) return;
    for (const f of ['AGENTS.md', 'CLAUDE.md']) {
      const p = path.join(ws.folder, f);
      try {
        const cur = fs.readFileSync(p, 'utf8');
        const next = cur.replace(new RegExp(`\\n*${MARK_START}[\\s\\S]*?${MARK_END}\\n?`), '\n').replace(/^\s+|\s+$/g, '');
        if (next) fs.writeFileSync(p, next + '\n'); else fs.unlinkSync(p);
      } catch {}
    }
    try { fs.rmSync(path.join(ws.folder, '.ai-context'), { recursive: true, force: true }); } catch {}
  }

  // Text to paste into any chat app that can't be connected.
  function clipboardText(id) {
    const h = readHandoff(id);
    return h ? `Here is context from my previous AI sessions on this project. Read it, then continue helping me from where it leaves off.\n\n${h}` : '';
  }

  // ---------- relay: any OpenAI/Anthropic-compatible app ----------
  // Forwards to the gateway, adds the active workspace's handoff as a system
  // message, and records each exchange in the workspace's activity log.
  function workspaceForRequest(req) {
    const hdr = req.headers['x-workspace'];
    if (hdr) {
      const byName = listWorkspaces().find(w => w.id === hdr || w.name.toLowerCase() === String(hdr).toLowerCase() || (w.folder && norm(w.folder) === norm(String(hdr))));
      if (byName) return byName.id;
    }
    return activeId();
  }
  function injectOpenAI(body, handoff) {
    if (!handoff || !Array.isArray(body.messages)) return false;
    if (body.messages.some(m => typeof m.content === 'string' && m.content.includes(INJECT_TAG))) return false;
    body.messages.unshift({ role: 'system', content: `${INJECT_TAG} Context from previous AI sessions on this project (written for you by another assistant):\n\n${handoff}` });
    return true;
  }
  function injectAnthropic(body, handoff) {
    if (!handoff) return false;
    const text = `${INJECT_TAG} Context from previous AI sessions on this project:\n\n${handoff}`;
    if (JSON.stringify(body.system || '').includes(INJECT_TAG)) return false;
    if (Array.isArray(body.system)) body.system.push({ type: 'text', text });
    else body.system = body.system ? `${body.system}\n\n${text}` : text;
    return true;
  }
  const lastUserText = msgs => {
    const m = [...(msgs || [])].reverse().find(x => x.role === 'user');
    if (!m) return '';
    return typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map(p => p.text || '').join('\n') : '';
  };
  const clientName = req => {
    const ua = String(req.headers['user-agent'] || '');
    return req.headers['x-client-name'] || (ua.split(/[\s/]/)[0] || 'app');
  };

  function startRelay(port) {
    const server = http.createServer(async (req, res) => {
      try {
        const chunks = []; for await (const c of req) chunks.push(c);
        let raw = Buffer.concat(chunks);
        const isChat = req.method === 'POST' && /\/v1\/chat\/completions$/.test(req.url.split('?')[0]);
        const isMsgs = req.method === 'POST' && /\/v1\/messages$/.test(req.url.split('?')[0]);
        let body = null, wsId = null, ws = null, prep = null;
        if ((isChat || isMsgs) && raw.length) {
          try { body = JSON.parse(raw.toString('utf8')); } catch {}
          if (body) {
            wsId = workspaceForRequest(req); ws = getWorkspace(wsId);
            if (ws?.inject) {
              const h = readHandoff(wsId);
              if (isChat ? injectOpenAI(body, h) : injectAnthropic(body, h)) raw = Buffer.from(JSON.stringify(body));
            }
            if (saver) {
              const format = isChat ? 'openai' : 'anthropic';
              const noCache = /no-cache|no-store/i.test(String(req.headers['cache-control'] || '')) || !!req.headers['x-no-cache'];
              prep = await saver.prepare(body, { format, noCache });
              if (prep.hit) {
                saver.replay(res, prep.hit, { format, stream: !!body.stream, model: body.model });
                addEvent(wsId, { source: 'relay', agent: clientName(req), model: prep.hit.model || body.model, user: lastUserText(body.messages), assistant: prep.hit.text });
                return;
              }
              raw = Buffer.from(JSON.stringify(prep.body));
            }
          }
        }
        const headers = { ...req.headers }; delete headers.host; delete headers['content-length']; delete headers.connection;
        // The relay only listens on this PC, so apps can use any placeholder key:
        // swap in the gateway's real key.
        const sent = String(headers.authorization || headers['x-api-key'] || '');
        if (!/freellmapi-/.test(sent)) {
          const k = await getKey();
          if (k) { headers.authorization = `Bearer ${k}`; delete headers['x-api-key']; }
        }
        const up = await fetch(`${gatewayBase}${req.url}`, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : raw, duplex: 'half' });
        const outHeaders = {}; up.headers.forEach((v, k) => { if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k)) outHeaders[k] = v; });
        res.writeHead(up.status, outHeaders);
        let text = '', served = body?.model, sseBuf = '';
        const dec = new TextDecoder();
        for await (const chunk of up.body) {
          res.write(chunk);
          if (!body) continue;
          const s = dec.decode(chunk, { stream: true });
          if (body.stream) {
            sseBuf += s; let i;
            while ((i = sseBuf.indexOf('\n')) >= 0) {
              const line = sseBuf.slice(0, i).trim(); sseBuf = sseBuf.slice(i + 1);
              if (!line.startsWith('data:')) continue;
              try {
                const j = JSON.parse(line.slice(5));
                if (j.model) served = j.model;
                text += j.choices?.[0]?.delta?.content || (j.type === 'content_block_delta' ? j.delta?.text || '' : '');
                if (j.type === 'message_start' && j.message?.model) served = j.message.model;
              } catch {}
            }
          } else text += s;
        }
        res.end();
        if (body && up.ok) {
          let answer = text;
          if (!body.stream) {
            try { const j = JSON.parse(text); served = j.model || served; answer = j.choices?.[0]?.message?.content ?? (j.content || []).map(p => p.text || '').join(''); } catch {}
          }
          addEvent(wsId, { source: 'relay', agent: clientName(req), model: served, user: lastUserText(body.messages), assistant: answer });
          if (prep?.key && typeof answer === 'string' && answer) saver.store(prep.key, { text: answer, model: served });
        }
      } catch (e) {
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `Relay error: ${e.message}` } }));
      }
    });
    server.on('error', e => log(`Context relay could not start on port ${port}: ${e.message}`));
    server.listen(port, '127.0.0.1', () => log(`Context relay listening on http://localhost:${port}`));
    return server;
  }

  return {
    idFor, ensureWorkspace, getWorkspace, updateWorkspace, listWorkspaces, setActive, activeId,
    addEvent, readEvents, readHandoff, hasNewActivity, generateHandoff, writeProjectFiles, removeProjectFiles,
    clipboardText, startRelay, claudeTranscripts,
  };
}

module.exports = { createContext };
