// Coding agents (install, detect, launch on the free pool) and MCP plugins
// that every launched agent gets. Nothing is written to the agents' own
// settings: each launch gets its own config file under userData/agents, or
// command-line flags, so the user's setup stays exactly as it was.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const AGENTS = [
  { id: 'claude', name: 'Claude Code', bin: 'claude', npm: '@anthropic-ai/claude-code', by: 'Anthropic', mcp: true,
    blurb: "Anthropic's terminal coding agent, pointed at your free pool.", docs: 'https://docs.anthropic.com/en/docs/claude-code' },
  { id: 'codex', name: 'Codex CLI', bin: 'codex', npm: '@openai/codex', by: 'OpenAI', mcp: true,
    blurb: "OpenAI's terminal coding agent, using the gateway as its model provider.", docs: 'https://github.com/openai/codex' },
  { id: 'opencode', name: 'OpenCode', bin: 'opencode', npm: 'opencode-ai', by: 'SST', mcp: true,
    blurb: 'An open-source coding agent with a full-screen terminal UI.', docs: 'https://opencode.ai/docs' },
  { id: 'qwen', name: 'Qwen Code', bin: 'qwen', npm: '@qwen-code/qwen-code', by: 'Qwen', mcp: true,
    blurb: 'A terminal coding agent tuned for Qwen models, works with any.', docs: 'https://qwenlm.github.io/qwen-code-docs' },
  { id: 'aider', name: 'Aider', bin: 'aider', pip: true, by: 'Aider', mcp: false,
    blurb: 'Pair programming in your terminal that edits files and makes git commits.', docs: 'https://aider.chat/docs' },
];

const PLUGINS = [
  { id: 'shared-context', name: 'Shared context', builtin: true,
    blurb: 'Lets the agent read and add to the project handoff, so every AI knows what the last one did.' },
  { id: 'filesystem', name: 'Files', pkg: '@modelcontextprotocol/server-filesystem', args: folder => [folder],
    blurb: 'Read, search and edit files, limited to the folder you open the agent in.' },
  { id: 'memory', name: 'Memory', pkg: '@modelcontextprotocol/server-memory',
    blurb: 'A small knowledge graph the agent can remember facts in, shared by every agent and kept on this PC.' },
  { id: 'sequential-thinking', name: 'Step-by-step thinking', pkg: '@modelcontextprotocol/server-sequential-thinking',
    blurb: 'Gives the agent a scratchpad for breaking hard problems into steps. Helps smaller free models most.' },
  { id: 'context7', name: 'Library docs', pkg: '@upstash/context7-mcp',
    blurb: 'Looks up current documentation for libraries and frameworks, so code matches the version you use.' },
  { id: 'playwright', name: 'Browser', pkg: '@playwright/mcp',
    blurb: 'Lets the agent open web pages, click and take screenshots, to test what it builds.' },
];

// PowerShell 5.1 mangles native arguments that contain double quotes (and
// splits them at spaces), so the arguments are written as a ready-made
// Windows command line after the stop-parsing token --%, quoted the
// C-runtime way, which PowerShell hands over verbatim.
const psq = s => `'${String(s).replace(/'/g, "''")}'`;
const winArg = s => {
  s = String(s);
  if (s && !/[\s"]/.test(s)) return s;
  return `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
};
const nativeCall = (bin, args) => !args.length ? `& ${psq(bin)}`
  : bin.toLowerCase().endsWith('.ps1') ? `& ${psq(bin)} ${args.map(psq).join(' ')}`
  : `& ${psq(bin)} --% ${args.map(winArg).join(' ')}`;
const toml = v => JSON.stringify(v);
const tomlTable = o => `{${Object.entries(o).map(([k, v]) => `${k}=${toml(v)}`).join(',')}}`;
// Splits a typed command line, honouring double quotes.
const splitCmd = s => (String(s).match(/"[^"]*"|\S+/g) || []).map(x => x.replace(/^"|"$/g, ''));

function createAgents(d) {
  const { userData, BASE, getKey, getSettings, saveSettings, openTerminal, pickFolder, prepareFolder, mcpCommand, nodeCmd, gatewayUp, log } = d;
  const dir = path.join(userData, 'agents');
  const cfg = () => getSettings();
  const pluginDir = path.join(userData, 'plugins');

  const run = (cmd, args, opts = {}) => new Promise(res => execFile(cmd, args, { windowsHide: true, timeout: 20000, ...opts }, (err, out) => res(err ? null : String(out))));

  // The runnable file for a command, preferring .exe/.cmd over .ps1 and never
  // the extension-less shell script npm also writes.
  async function resolveBin(bin) {
    const out = await run('where.exe', [bin]);
    const found = (out || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const extra = [
      path.join(process.env.APPDATA || '', 'npm', `${bin}.cmd`),
      path.join(process.env.USERPROFILE || '', '.local', 'bin', `${bin}.exe`),
    ];
    const all = [...found, ...extra.filter(f => fs.existsSync(f))];
    for (const ext of ['.exe', '.cmd', '.bat', '.ps1']) { const f = all.find(x => x.toLowerCase().endsWith(ext)); if (f) return f; }
    return null;
  }

  let npmRootCache = null;
  async function npmRoot() {
    if (npmRootCache && fs.existsSync(npmRootCache)) return npmRootCache;
    const out = await run('cmd.exe', ['/d', '/c', 'npm', 'root', '-g']);
    npmRootCache = out ? out.trim().split(/\r?\n/).pop() : null;
    return npmRootCache;
  }
  const hasNpm = async () => !!(await resolveBin('npm'));

  // ---------- agents ----------
  async function list() {
    const npm = await hasNpm();
    const out = [];
    for (const a of AGENTS) {
      const bin = await resolveBin(a.bin);
      out.push({ id: a.id, name: a.name, by: a.by, blurb: a.blurb, docs: a.docs, mcp: a.mcp, installed: !!bin, path: bin,
        install: a.pip ? 'python -m pip install aider-install; aider-install' : `npm install -g ${a.npm}`,
        canInstall: a.pip ? true : npm });
    }
    return { agents: out, npm, model: cfg().claudeMain };
  }

  async function install(id) {
    const a = AGENTS.find(x => x.id === id); if (!a) return { ok: false, reason: 'Unknown agent.' };
    if (!a.pip && !(await hasNpm())) return { ok: false, reason: 'npm was not found. Install Node.js from nodejs.org first, then try again.' };
    const home = process.env.USERPROFILE || userData;
    const cmd = a.pip
      ? `Write-Host 'Installing Aider…'; python -m pip install aider-install; if ($?) { aider-install }; Write-Host ''; Write-Host 'Done. Go back to Free LLM Stack and choose Open in a folder.'`
      : `Write-Host 'Installing ${a.name}…'; npm install -g ${a.npm}; Write-Host ''; if ($?) { Write-Host 'Done. Go back to Free LLM Stack and choose Open in a folder.' } else { Write-Host 'Install failed. See the messages above.' }`;
    openTerminal(home, `Install ${a.name}`, {}, cmd);
    return { ok: true };
  }

  // Writes a config file used for this launch only.
  function writeConf(name, data) {
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, name);
    fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
    return f;
  }

  async function launch(id) {
    const a = AGENTS.find(x => x.id === id); if (!a) return { ok: false, reason: 'Unknown agent.' };
    const key = await getKey();
    if (!key) return { ok: false, reason: 'nokey' };
    if (!gatewayUp()) return { ok: false, reason: 'gateway' };
    const bin = await resolveBin(a.bin);
    if (!bin) return { ok: false, reason: 'notinstalled' };
    const folder = await pickFolder(); if (!folder) return { ok: false };
    await prepareFolder(folder, `${a.name} (free pool)`);
    const servers = a.mcp ? await serverSpecs(folder) : [];
    const model = cfg().claudeMain || 'auto:smart';
    const v1 = `${BASE}/v1`;
    let env = {}, args = [];

    if (a.id === 'claude') {
      env = {
        ANTHROPIC_API_KEY: null, ANTHROPIC_BASE_URL: BASE, ANTHROPIC_AUTH_TOKEN: key,
        ANTHROPIC_MODEL: model, ANTHROPIC_DEFAULT_OPUS_MODEL: model, ANTHROPIC_DEFAULT_SONNET_MODEL: model,
        ANTHROPIC_DEFAULT_HAIKU_MODEL: cfg().claudeFast || 'auto:fast',
        CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: '1', CLAUDE_CODE_AUTO_MODE_SERVER: '0',
      };
      if (servers.length) {
        const f = writeConf('claude-mcp.json', { mcpServers: Object.fromEntries(servers.map(s => [s.name, { command: s.command, args: s.args, env: s.env }])) });
        args.push('--mcp-config', f);
      }
    } else if (a.id === 'codex') {
      env = { FREELLMAPI_API_KEY: key };
      args = [
        '-c', 'model_provider="freellmapi"', '-c', `model=${toml(model)}`,
        '-c', 'model_providers.freellmapi.name="Free LLM Stack"',
        '-c', `model_providers.freellmapi.base_url=${toml(v1)}`,
        '-c', 'model_providers.freellmapi.wire_api="responses"',
        '-c', 'model_providers.freellmapi.env_key="FREELLMAPI_API_KEY"',
        '-c', 'model_providers.freellmapi.requires_openai_auth=false',
      ];
      for (const s of servers) {
        args.push('-c', `mcp_servers.${s.name}.command=${toml(s.command)}`, '-c', `mcp_servers.${s.name}.args=${toml(s.args)}`);
        if (Object.keys(s.env).length) args.push('-c', `mcp_servers.${s.name}.env=${tomlTable(s.env)}`);
      }
    } else if (a.id === 'opencode') {
      const f = writeConf('opencode.json', {
        $schema: 'https://opencode.ai/config.json',
        model: `freellmapi/${model}`,
        small_model: `freellmapi/${cfg().claudeFast || 'auto:fast'}`,
        provider: { freellmapi: {
          npm: '@ai-sdk/openai-compatible', name: 'Free LLM Stack',
          options: { baseURL: v1, apiKey: '{env:FREELLMAPI_API_KEY}' },
          models: { [model]: { name: model }, [cfg().claudeFast || 'auto:fast']: { name: cfg().claudeFast || 'auto:fast' } },
        } },
        mcp: Object.fromEntries(servers.map(s => [s.name, { type: 'local', command: [s.command, ...s.args], environment: s.env, enabled: true }])),
      });
      env = { FREELLMAPI_API_KEY: key, OPENCODE_CONFIG: f };
    } else if (a.id === 'qwen') {
      const f = writeConf('qwen-settings.json', {
        model: { name: model },
        modelProviders: { openai: { protocol: 'openai', models: [{ id: model, name: model, envKey: 'FREELLMAPI_API_KEY', baseUrl: v1 }] } },
        security: { auth: { selectedType: 'openai' } },
        mcpServers: Object.fromEntries(servers.map(s => [s.name, { command: s.command, args: s.args, env: s.env }])),
      });
      env = { FREELLMAPI_API_KEY: key, OPENAI_API_KEY: key, OPENAI_BASE_URL: v1, OPENAI_MODEL: model, QWEN_CODE_SYSTEM_SETTINGS_PATH: f };
    } else if (a.id === 'aider') {
      env = { OPENAI_API_BASE: v1, OPENAI_API_KEY: key };
      args = ['--model', `openai/${model}`, '--no-show-model-warnings'];
      // Aider doesn't read AGENTS.md by itself, so hand it the briefing.
      if (fs.existsSync(path.join(folder, '.ai-context', 'HANDOFF.md'))) args.push('--read', '.ai-context/HANDOFF.md');
    }

    openTerminal(folder, `${a.name} (free pool)`, env, nativeCall(bin, args));
    log(`Opened ${a.name} in ${folder}${servers.length ? ` with plugins: ${servers.map(s => s.name).join(', ')}` : ''}`);
    return { ok: true, folder, plugins: servers.map(s => s.name) };
  }

  // ---------- MCP plugins ----------
  const pstate = () => {
    if (!cfg().plugins || typeof cfg().plugins !== 'object') cfg().plugins = { enabled: ['shared-context'], custom: [] };
    cfg().plugins.enabled = Array.isArray(cfg().plugins.enabled) ? cfg().plugins.enabled : [];
    cfg().plugins.custom = Array.isArray(cfg().plugins.custom) ? cfg().plugins.custom : [];
    return cfg().plugins;
  };
  const allPlugins = () => [...PLUGINS, ...pstate().custom.map(c => ({ ...c, custom: true, blurb: c.commandLine }))];

  async function installedPkg(pkg) {
    const root = await npmRoot();
    if (!root) return null;
    const dirp = path.join(root, ...pkg.split('/'));
    try { return { dir: dirp, json: JSON.parse(fs.readFileSync(path.join(dirp, 'package.json'), 'utf8')) }; } catch { return null; }
  }

  async function pluginList() {
    const st = pstate();
    const out = [];
    for (const p of allPlugins()) {
      const inst = p.pkg ? await installedPkg(p.pkg) : null;
      out.push({ id: p.id, name: p.name, blurb: p.blurb, pkg: p.pkg || null, builtin: !!p.builtin, custom: !!p.custom,
        installed: p.builtin || p.custom ? true : !!inst, version: inst?.json?.version || null, enabled: st.enabled.includes(p.id) });
    }
    return { plugins: out, npm: await hasNpm() };
  }

  async function serverSpecs(folder) {
    const st = pstate();
    const specs = [];
    for (const p of allPlugins().filter(x => st.enabled.includes(x.id))) {
      try {
        if (p.builtin) { const c = await mcpCommand(); specs.push({ name: p.id, command: c.command, args: c.args, env: {} }); continue; }
        if (p.custom) { const [command, ...args] = splitCmd(p.commandLine); if (command) specs.push(/.exe$/i.test(command) ? { name: p.id, command, args, env: {} } : { name: p.id, command: 'cmd', args: ['/c', command, ...args], env: {} }); continue; }
        const extra = p.args ? p.args(folder) : [];
        const env = {};
        if (p.id === 'memory') { fs.mkdirSync(pluginDir, { recursive: true }); env.MEMORY_FILE_PATH = path.join(pluginDir, 'memory.json'); }
        const inst = await installedPkg(p.pkg);
        const binRel = inst && (typeof inst.json.bin === 'string' ? inst.json.bin : inst.json.bin && Object.values(inst.json.bin)[0]);
        if (binRel) specs.push({ name: p.id, command: await nodeCmd(), args: [path.join(inst.dir, binRel), ...extra], env });
        else specs.push({ name: p.id, command: 'cmd', args: ['/c', 'npx', '-y', p.pkg, ...extra], env });
      } catch (e) { log(`Plugin ${p.id} skipped: ${e.message}`); }
    }
    return specs;
  }

  function pluginSet(id, on) {
    const st = pstate();
    st.enabled = st.enabled.filter(x => x !== id);
    if (on && allPlugins().some(p => p.id === id)) st.enabled.push(id);
    saveSettings(cfg());
    return st.enabled;
  }
  async function pluginInstall(id, remove = false) {
    const p = PLUGINS.find(x => x.id === id && x.pkg); if (!p) return { ok: false, reason: 'Unknown plugin.' };
    if (!(await hasNpm())) return { ok: false, reason: 'npm was not found. Install Node.js from nodejs.org first, then try again.' };
    npmRootCache = null;
    const verb = remove ? 'uninstall' : 'install';
    openTerminal(process.env.USERPROFILE || userData, `${remove ? 'Remove' : 'Install'} ${p.name} plugin`, {},
      `npm ${verb} -g ${p.pkg}; Write-Host ''; if ($?) { Write-Host 'Done. You can close this window.' } else { Write-Host 'That failed. See the messages above.' }`);
    if (!remove) pluginSet(id, true);
    return { ok: true };
  }
  function pluginAddCustom(name, commandLine) {
    name = String(name || '').trim(); commandLine = String(commandLine || '').trim();
    if (!name || !commandLine) return { ok: false, reason: 'Give the plugin a name and a command.' };
    const id = `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'plugin'}`;
    if (allPlugins().some(p => p.id === id)) return { ok: false, reason: 'A plugin with that name already exists.' };
    pstate().custom.push({ id, name, commandLine });
    pluginSet(id, true);
    return { ok: true, id };
  }
  function pluginRemoveCustom(id) {
    const st = pstate();
    st.custom = st.custom.filter(c => c.id !== id);
    st.enabled = st.enabled.filter(x => x !== id);
    saveSettings(cfg());
    return true;
  }

  return { list, install, launch, pluginList, pluginSet, pluginInstall, pluginAddCustom, pluginRemoveCustom, serverSpecs };
}

module.exports = { createAgents, AGENTS, PLUGINS, nativeCall, splitCmd };
