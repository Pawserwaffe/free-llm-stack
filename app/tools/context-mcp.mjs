#!/usr/bin/env node
// Shared-context MCP server (stdio). Any MCP-capable AI can read the handoff
// left by previous AIs and record what it did for the next one.
//   node context-mcp.mjs <context store dir>
// The project is the AI's working directory unless a tool call names a folder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';

const STORE = process.argv[2];
const idFor = f => crypto.createHash('sha1').update(path.resolve(f).replace(/[\\/]+$/, '').toLowerCase()).digest('hex').slice(0, 12);
const dirOf = id => path.join(STORE, id);
const read = (p, d = '') => { try { return fs.readFileSync(p, 'utf8'); } catch { return d; } };

function workspaceFor(folder) {
  const f = folder || process.cwd();
  // Use the nearest enclosing folder that has a workspace (the AI may run in a subfolder).
  let cur = path.resolve(f);
  for (;;) {
    if (fs.existsSync(path.join(dirOf(idFor(cur)), 'workspace.json'))) return { id: idFor(cur), folder: cur };
    const up = path.dirname(cur); if (up === cur) break; cur = up;
  }
  return { id: idFor(f), folder: path.resolve(f), fresh: true };
}
function ensure(ws) {
  const dir = dirOf(ws.id);
  if (!fs.existsSync(path.join(dir, 'workspace.json'))) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify({
      id: ws.id, folder: ws.folder, name: path.basename(ws.folder), writeFiles: null, inject: true, autoHandoff: true, created: Date.now(), lastHandoffAt: 0,
    }, null, 2));
  }
}
function events(id, limit) {
  return read(path.join(dirOf(id), 'events.jsonl')).split('\n').filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).slice(-limit);
}
const fmtEvent = e => {
  const when = new Date(e.ts).toISOString().replace('T', ' ').slice(0, 16);
  if (e.note) return `- ${when} note from ${e.agent || 'an AI'}: ${e.note.slice(0, 600)}`;
  if (e.kind === 'launch') return `- ${when} ${e.agent} was started`;
  return `- ${when} ${e.agent || e.source}${e.model ? ` (${e.model})` : ''}: asked "${(e.user || '').slice(0, 160).replace(/\s+/g, ' ')}"`;
};

const TOOLS = [
  {
    name: 'get_project_context',
    description: 'Get the handoff briefing and recent activity left by previous AI assistants (any tool or model) for this project. Call this at the start of a task.',
    inputSchema: { type: 'object', properties: { folder: { type: 'string', description: 'Project folder. Defaults to the current working directory.' } } },
  },
  {
    name: 'save_context_note',
    description: 'Record what you did, decided, or learned, so the next AI assistant on this project can continue. Use after finishing meaningful work: one or a few sentences.',
    inputSchema: { type: 'object', required: ['note'], properties: {
      note: { type: 'string', description: 'What was done/decided and anything the next assistant must know.' },
      agent: { type: 'string', description: 'Your name, e.g. "Claude Code" or "Codex".' },
      folder: { type: 'string', description: 'Project folder. Defaults to the current working directory.' },
    } },
  },
  {
    name: 'list_recent_activity',
    description: 'List recent activity by AI assistants on this project (newest last).',
    inputSchema: { type: 'object', properties: { folder: { type: 'string' }, limit: { type: 'number', description: 'Default 20' } } },
  },
];

function callTool(name, args = {}) {
  const ws = workspaceFor(args.folder);
  if (name === 'get_project_context') {
    const handoff = read(path.join(dirOf(ws.id), 'handoff.md'));
    const recent = events(ws.id, 12).map(fmtEvent).join('\n');
    if (!handoff && !recent) return `No shared context recorded yet for ${ws.folder}. You are the first AI here; use save_context_note when you finish something.`;
    return `${handoff || '(No handoff briefing written yet.)'}\n\n## Most recent activity\n${recent || '(none)'}`;
  }
  if (name === 'save_context_note') {
    if (!args.note || !String(args.note).trim()) throw new Error('note is required');
    ensure(ws);
    fs.appendFileSync(path.join(dirOf(ws.id), 'events.jsonl'),
      JSON.stringify({ ts: Date.now(), source: 'mcp', kind: 'note', agent: args.agent || 'AI via MCP', note: String(args.note).slice(0, 4000) }) + '\n');
    return `Saved. The next AI working in ${ws.folder} will see it.`;
  }
  if (name === 'list_recent_activity') {
    return events(ws.id, Math.min(100, args.limit || 20)).map(fmtEvent).join('\n') || 'No activity recorded yet.';
  }
  throw new Error(`Unknown tool: ${name}`);
}

const send = msg => process.stdout.write(JSON.stringify(msg) + '\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  let msg; try { msg = JSON.parse(line.replace(/^﻿/, '')); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined) return; // notifications
  try {
    if (method === 'initialize') {
      send({ jsonrpc: '2.0', id, result: {
        protocolVersion: params?.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'shared-context', version: '1.0.0' },
        instructions: 'Shared memory between AI assistants on this project. Call get_project_context before starting work, and save_context_note after finishing meaningful work.',
      } });
    } else if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    } else if (method === 'tools/call') {
      try {
        const text = callTool(params.name, params.arguments);
        send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
      } catch (e) {
        send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: e.message }], isError: true } });
      }
    } else if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
    } else {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (e) {
    send({ jsonrpc: '2.0', id, error: { code: -32603, message: e.message } });
  }
});
