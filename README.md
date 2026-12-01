# Free LLM Stack

**The transparent, 100% free LLM aggregator.** A Windows desktop app that pools the free tiers of dozens of model providers into one local endpoint, shows you every request it makes, and never charges you anything.

**Install it:** download `FreeLLMStack-Setup-1.12.0.exe` from the [latest release](https://github.com/Pawserwaffe/free-llm-stack/releases/latest) and run it. It's self-contained: it bundles its own Node runtime, the gateway engine and Freebuff. Claude Code is the only thing it uses from your PC. Your data lives in `%APPDATA%\Free LLM Stack`. The installer is unsigned, so SmartScreen warns on first run: choose **More info → Run anyway**.

**Build it yourself:** you need Node.js 20–24 and Git. Clone this repo, then clone the engine into it and build:

```powershell
git clone https://github.com/tashfeenahmed/freellmapi.git freellmapi
cd freellmapi; npm ci; cd ..\app; npm ci
npm run stage
npm run dist
```

The installer lands in `dist\`.

## The promise, and how you can check it

| Promise | Where to verify it |
|---|---|
| 100% free: no paid plan, no paid routes, no checkout | Transparency → Free-only check (runs live against your keys and ledger) |
| Every request saved locally | Ledger: provider, model, app, tokens, speed, result and cost ($0.00) for each call; CSV export |
| Everything that leaves your PC is listed | Transparency → What leaves your PC: every outside destination, what is sent, and how to turn it off |
| No telemetry | The app has no analytics, tracking or account |
| Keys stay local | Stored encrypted (AES-256-GCM) in the local gateway database; the gateway and relay listen on this PC only |
| Open source | Transparency → licenses for every component |

**Honest limits:**
- "Free" depends on your provider accounts. If you add a payment method to a provider that also sells paid usage (Google, Mistral, Groq, Cloudflare and others), that provider could bill usage beyond its free quota. Keep those accounts card-free; the Free-only check names the providers this applies to.
- Free tiers are paid for somehow. Some providers log prompts or train on them. The Transparency page shows what is documented and marks the rest "not verified".

## What's in the app

| Page | What it does |
|---|---|
| Chat (home) | ChatGPT-style chat with any free model: saved history, markdown, copy and regenerate |
| Coding agents | Launch Claude Code (free pool) or Freebuff in any folder |
| Shared context | Per-project memory shared by every AI: activity log, handoff briefing, four ways to connect any AI |
| Models | Every free model ranked from most to least powerful, with side-by-side comparison |
| AI Judge | Same task through several models, blind-scored by a judge model; per-task leaderboard |
| Smart routing | Routing mode, quota stretching, Claude Code model tiers |
| Providers & keys | Add, check, enable and remove provider keys |
| Tokens | Free allowance, usage, the "10.1B" explanation, more ways to get free tokens |
| Ledger | Every request, live |
| Transparency | Promises, free-only check, data flow, provider data practices, export and delete your data, licenses |
| Settings | Gateway controls and log, light marble (default) / dark marble / hacker / system theme, connection snippets, startup behaviour |

**Shortcuts:** Ctrl+K opens the command palette, Ctrl+1 to Ctrl+9 switch pages, Ctrl+, opens Settings and Ctrl+Shift+L toggles light/dark.

## Connect any AI

- **Coding agents in a folder:** `.ai-context/HANDOFF.md`, plus marked pointer sections in `AGENTS.md` and `CLAUDE.md` (opt-in per project).
- **Relay:** `http://localhost:3002/v1` (OpenAI) or `http://localhost:3002` (Anthropic). Any placeholder key works. The relay adds the handoff and records each exchange.
- **MCP server:** `shared-context`, with the tools `get_project_context`, `save_context_note` and `list_recent_activity`.
- **Clipboard:** for web chats.

## How it's built

- `app/`: the Electron app. `npm start` runs it in development.
- `freellmapi/`: the gateway engine, [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) (MIT), driven through its local API.
- `build/stage.ps1`: stages the gateway, a Node runtime and Freebuff for the installer, and smoke-tests the staged gateway.
- Fonts: Geist and Geist Mono (SIL OFL 1.1), bundled in `app/ui/fonts`.

## License

MIT, see [LICENSE](LICENSE). Bundled components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
