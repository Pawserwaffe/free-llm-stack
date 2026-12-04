<p align="center">
  <img src="docs/img/banner.png" alt="Free LLM Stack: the transparent, 100% free LLM aggregator" width="100%">
</p>

<p align="center">
  <a href="https://github.com/Pawserwaffe/free-llm-stack/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Pawserwaffe/free-llm-stack?style=flat-square&color=1d1d1f"></a>
  <a href="https://github.com/Pawserwaffe/free-llm-stack/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/Pawserwaffe/free-llm-stack/total?style=flat-square&color=0071e3"></a>
  <img alt="Windows 10/11" src="https://img.shields.io/badge/platform-Windows%2010%2F11-6e6e73?style=flat-square">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-248a3d?style=flat-square"></a>
  <img alt="Cost $0.00" src="https://img.shields.io/badge/cost-%240.00-a35cf0?style=flat-square">
</p>

<p align="center">
  <b><a href="https://github.com/Pawserwaffe/free-llm-stack/releases/latest">Download for Windows</a></b>
  &nbsp;·&nbsp; <a href="https://pawserwaffe.github.io/free-llm-stack/">Website</a>
  &nbsp;·&nbsp; <a href="#the-promise-and-how-you-can-check-it">Transparency</a>
  &nbsp;·&nbsp; <a href="#build-it-yourself">Build from source</a>
</p>

A Windows desktop app that pools the free tiers of dozens of model providers into one local endpoint, gives you a simple chat on top, saves every request on your PC, and never charges you anything.

<p align="center">
  <img src="docs/img/chat-light.jpg" alt="Chat with any free model" width="90%">
</p>

## Highlights

| | |
|---|---|
| **💬 Chat with any free model** | A clean chat with saved history, markdown, copy and regenerate. |
| **⚡ Smart routing** | Big models for hard prompts, small fast ones for the rest, with automatic fallback when a quota runs out. |
| **📊 Ranked models** | Every free model sorted from most to least powerful, with side-by-side comparison. |
| **⚖️ AI Judge** | Runs the same task through several models, has a judge model score them blind, and builds a per-task leaderboard. |
| **🔁 Shared context** | Switch AIs mid-project. The next one picks up where the last left off, via a handoff file, a relay, MCP or the clipboard. |
| **🔑 Dozens of sources** | Built-in providers, extra free sources and your own custom endpoints (Ollama, LM Studio, any OpenAI-compatible API). |
| **⌨️ Coding agents** | Install and open Claude Code, Codex CLI, OpenCode, Qwen Code or Aider on the free pool, side by side in any folder. They share the project handoff. Freebuff is optional (off by default). |
| **🔄 Optional sync** | Sign in with GitHub, Google or email to carry chats, preferences, project handoffs and AI Judge results to another PC. End-to-end encrypted with a passphrase only you know; keys never sync. |
| **🧩 Plugins (MCP)** | Turn on tools every agent gets: shared context, files, memory, step-by-step thinking, library docs, a browser, or your own MCP server. Passed in at launch, so the agents' own settings are never changed. |
| **♻️ Token saver** | Reuses identical answers, trims whitespace and only sends app facts when needed, automatically. Optional: send repeated code once, compact long chats into a summary, a history limit, short answers, reply length cap. Each feature explains how it works and shows what it saved, with a before/after total and the last compaction. |
| **🧾 Every request saved locally** | Provider, model, tokens, speed and cost ($0.00) for each call, with CSV export. |

<table>
  <tr>
    <td width="50%"><img src="docs/img/models-light.jpg" alt="Models ranked by power"><p align="center"><sub><b>Models</b>, ranked and comparable</sub></p></td>
    <td width="50%"><img src="docs/img/judge-light.jpg" alt="AI Judge"><p align="center"><sub><b>AI Judge</b>, blind-scored per task</sub></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/img/providers-light.jpg" alt="Providers and keys"><p align="center"><sub><b>Providers &amp; keys</b>, plus custom endpoints</sub></p></td>
    <td width="50%"><img src="docs/img/trust-light.jpg" alt="Transparency page"><p align="center"><sub><b>Transparency</b>, checked live</sub></p></td>
  </tr>
</table>

### Three themes

<table>
  <tr>
    <td width="33%"><img src="docs/img/home-light.jpg" alt="Light marble theme"><p align="center"><sub>Light marble (default)</sub></p></td>
    <td width="33%"><img src="docs/img/home-dark.jpg" alt="Dark marble theme"><p align="center"><sub>Dark marble</sub></p></td>
    <td width="33%"><img src="docs/img/home-hacker.jpg" alt="Hacker theme"><p align="center"><sub>Hacker</sub></p></td>
  </tr>
</table>

## Install

1. Download `FreeLLMStack-Setup-1.16.0.exe` from the [latest release](https://github.com/Pawserwaffe/free-llm-stack/releases/latest). You can check it against `SHA256SUMS.txt` on the same page.
2. Run it. The installer is unsigned, so SmartScreen warns on first run: choose **More info → Run anyway**.
3. Add a few free provider keys under **Providers & keys**, then start chatting.

It's self-contained: it bundles its own Node runtime, the gateway engine and the optional Freebuff launcher. Coding agents and plugins are installed from inside the app when you want them (they need Node.js; Aider needs Python). Your data lives in `%APPDATA%\Free LLM Stack`.

## Optional accounts and sync

Accounts are off until you sign in on the **Account** page, with GitHub, Google or an emailed code. Only chats, preferences, shared-context handoffs and AI Judge results sync, and only after they're encrypted on your PC with a passphrase that never leaves it. API keys, request logs and project files never sync. Sign out any time; **Delete my account** removes everything from the server. Setting up the account server: [docs/accounts-setup.md](docs/accounts-setup.md).

See the [Privacy Policy](https://pawserwaffe.github.io/free-llm-stack/privacy.html) and [Terms of Service](https://pawserwaffe.github.io/free-llm-stack/terms.html).

## The promise, and how you can check it

| Promise | Where to verify it |
|---|---|
| 100% free: no paid plan, no paid routes, no checkout | Transparency → Free-only check (runs live against your keys and ledger) |
| Every request saved locally | Ledger: provider, model, app, tokens, speed, result and cost ($0.00) for each call; CSV export |
| Everything that leaves your PC is listed | Transparency → What leaves your PC: every outside destination, what is sent, and how to turn it off |
| No ads, no profit | Free LLM Stack shows no ads and earns nothing |
| No telemetry | The app has no analytics or tracking. An account is optional and only used for encrypted sync |
| Keys stay local | Stored encrypted (AES-256-GCM) in the local gateway database; the gateway and relay listen on this PC only |
| Open source | Transparency → licenses for every component |

<p align="center">
  <img src="docs/img/ledger-hacker.jpg" alt="The ledger in the hacker theme" width="90%">
</p>

**Honest limits:**
- **Freebuff is optional and off by default.** It is a separate free coding agent whose models are paid for by ads inside Freebuff's own app. Free LLM Stack only launches the official client and earns nothing from those ads, so it stays free to you. While you use it, your prompts go to Freebuff under its own terms.
- "Free" depends on your provider accounts. If you add a payment method to a provider that also sells paid usage (Google, Mistral, Groq, Cloudflare and others), that provider could bill usage beyond its free quota. Keep those accounts card-free; the Free-only check names the providers this applies to.
- Free tiers are paid for somehow. Some providers log prompts or train on them. The Transparency page shows what is documented and marks the rest "not verified".

## What's in the app

| Page | What it does |
|---|---|
| Chat (home) | Chat with any free model: attach images, PDFs and code files; web search with cited sources; ask questions about a folder of your own documents; compare 2 to 4 models side by side; saved assistants on "/"; memory you control; edit, regenerate and switch between versions; run HTML, SVG and JS in a sandboxed preview; voice input. If no cloud model can answer and Ollama is running on your PC, it answers locally instead |
| Coding agents | Install and open Claude Code, Codex CLI, OpenCode, Qwen Code and Aider on the free pool; MCP plugins for all of them; optional Freebuff |
| Shared context | Per-project memory shared by every AI: activity log, handoff briefing, four ways to connect any AI |
| Models | Every free model ranked from most to least powerful, with side-by-side comparison |
| AI Judge | Same task through several models, blind-scored by a judge model; per-task leaderboard |
| Smart routing | Routing mode, quota stretching, Claude Code model tiers |
| Providers & keys | Add, check, enable and remove provider keys; extra free sources; custom providers |
| Tokens | Free allowance, usage, token saver settings and savings, the "10.1B" explanation, more ways to get free tokens |
| Ledger | Every request, live |
| Transparency | Promises, free-only check, data flow, provider data practices, export and delete your data, licenses |
| Settings | Memory, assistants, Quick Ask, gateway controls and log, light marble (default) / dark marble / hacker / system theme, connection snippets, startup behaviour |

**Shortcuts:** Ctrl+Shift+Space opens Quick Ask over any app (it can also summarise, fix or translate your clipboard), Ctrl+K opens the command palette, Ctrl+1 to Ctrl+9 switch pages, Ctrl+, opens Settings and Ctrl+Shift+L toggles light/dark.

## Connect any AI

- **Coding agents in a folder:** `.ai-context/HANDOFF.md`, plus marked pointer sections in `AGENTS.md` and `CLAUDE.md` (opt-in per project).
- **Relay:** `http://localhost:3002/v1` (OpenAI) or `http://localhost:3002` (Anthropic). Any placeholder key works. The relay adds the handoff and records each exchange.
- **MCP server:** `shared-context`, with the tools `get_project_context`, `save_context_note` and `list_recent_activity`.
- **Clipboard:** for web chats.

## Build it yourself

You need Node.js 20–24 and Git. Clone this repo, then clone the engine into it and build:

```powershell
git clone https://github.com/tashfeenahmed/freellmapi.git freellmapi
cd freellmapi; npm ci; cd ..\app; npm ci
npm run stage
npm run dist
```

The installer lands in `dist\`.

### How it's built

- `app/`: the Electron app. `npm start` runs it in development.
- `freellmapi/`: the gateway engine, [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) (MIT), driven through its local API.
- `build/stage.ps1`: stages the gateway, a Node runtime and Freebuff for the installer, and smoke-tests the staged gateway.
- `docs/`: the [website](https://pawserwaffe.github.io/free-llm-stack/), served by GitHub Pages.
- Fonts: Geist and Geist Mono (SIL OFL 1.1), bundled in `app/ui/fonts`.

## Support

Free LLM Stack is free, with no ads, tracking or paid plan, and it stays that way. If it's useful to you, you can chip in towards a code-signing certificate, sync hosting and keeping up with providers on the [support page](https://pawserwaffe.github.io/free-llm-stack/support.html). Starring the repo and reporting broken providers help too.

## License

MIT, see [LICENSE](LICENSE). Bundled components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
