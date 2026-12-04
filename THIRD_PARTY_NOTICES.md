# Third-party notices

Free LLM Stack bundles or uses the following open-source components. Their
license texts ship with the app as noted.

| Component | Version | License | Where the license text is |
|---|---|---|---|
| FreeLLMAPI (gateway engine), © 2026 Tashfeen Ahmed | bundled build | MIT | `resources/gateway/LICENSE-FreeLLMAPI.txt` |
| FreeLLMAPI's npm dependencies | as locked | various (mostly MIT, ISC, Apache-2.0, BSD) | each package's own file in `resources/gateway/node_modules/*/` |
| Freebuff CLI (Codebuff) | 0.2.38 | MIT (per its package.json) | see below |
| Electron | 45.5.0 | MIT | `LICENSE.electron.txt` |
| Chromium and its components | bundled with Electron | various | `LICENSES.chromium.html` |
| Node.js runtime | 24.21.0 | MIT, plus bundled third-party components | https://github.com/nodejs/node/blob/v24.21.0/LICENSE |
| pdf-parse (reads text from attached PDFs) | 1.1.1 | MIT | inside the app at `node_modules/pdf-parse/LICENSE` |
| PDF.js, © Mozilla Foundation (bundled by pdf-parse) | 1.10.100 | Apache-2.0 | header of `node_modules/pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js` |
| Geist and Geist Mono fonts, © 2023 Vercel | variable | SIL Open Font License 1.1 | `ui/fonts/OFL-Geist.txt` (inside the app) |

## Freebuff

Freebuff is a separate, ad-supported coding agent by Codebuff
(https://github.com/CodebuffAI/freebuff). Only its small MIT-licensed npm
launcher is bundled; when you start it, it downloads and runs Codebuff's own
client, which talks to Codebuff's service under Codebuff's terms. It may send
anonymous error reports.

MIT License — Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including without
limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom
the Software is furnished to do so, subject to the following conditions: The
above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS
IS", WITHOUT WARRANTY OF ANY KIND.

## Trademarks

Names of AI providers, models and tools (for example Claude Code, Google
Gemini, Groq, NVIDIA, OpenRouter, GitHub) belong to their owners. Free LLM
Stack is not affiliated with or endorsed by any of them.
