// AI Judge: runs one task through several models, then has a judge model
// score the answers blind (anonymised labels, shuffled order). Tasks with a
// checkable answer are also verified mechanically, so the judge can't be
// fooled into rewarding a confident wrong answer.

const TASKS = {
  coding: {
    label: 'Coding',
    rubric: 'Correctness first (would it run and handle edge cases?), then clarity and idiomatic style. Penalise code that would not run, missing edge cases, and invented APIs.',
    prompts: [
      { id: 'c1', text: 'Write a JavaScript function parseDuration(str) that converts strings like "1h30m", "45s", "2h", "1h5m10s" into a total number of seconds. Return null for invalid input such as "", "10x", or "h5". Include a few example calls.' },
      { id: 'c2', text: 'This Python function should return the second largest distinct number in a list, but it has bugs. Find them and give a corrected version.\n\n```python\ndef second_largest(nums):\n    nums.sort()\n    return nums[-2]\n```\n\nIt must handle duplicates (e.g. [5, 5, 3] -> 3) and return None when there is no second distinct value.' },
    ],
  },
  reasoning: {
    label: 'Reasoning',
    rubric: 'Is the final answer right, and is the reasoning valid and easy to follow? A wrong final answer caps the score at 3.',
    prompts: [
      { id: 'r1', text: 'Three boxes are labelled "Apples", "Oranges" and "Mixed". Every label is wrong. You may take one fruit from one box without looking inside. Which box do you pick from, and how do you then label all three boxes correctly? Explain briefly.', check: { type: 'includes', any: ['mixed'] } },
      { id: 'r2', text: 'Alice is older than Bob. Carol is younger than Bob. Dave is older than Alice. Who is the second youngest? Answer with the name, then one sentence of reasoning.', check: { type: 'includes', any: ['bob'] } },
    ],
  },
  math: {
    label: 'Math',
    rubric: 'Is the final numeric answer exactly right? Is the working clear? A wrong final answer caps the score at 3.',
    prompts: [
      { id: 'm1', text: 'A shop sells pencils at 3 for $0.75 and pens at 2 for $1.30. Sam buys 12 pencils and 5 pens. How much does Sam spend in dollars? Show your working and end with "Answer: <number>".', check: { type: 'number', value: 6.25 } },
      { id: 'm2', text: 'A train leaves at 09:40 and travels 210 km at an average of 84 km/h. At what time does it arrive? End with "Answer: HH:MM".', check: { type: 'includes', any: ['12:10'] } },
    ],
  },
  writing: {
    label: 'Writing',
    rubric: 'Does it do exactly what was asked (tone, length, content kept)? Is it clear, natural and well organised?',
    prompts: [
      { id: 'w1', text: 'Rewrite this message to be polite, clear and under 70 words:\n\n"hey so the thing we talked about isnt gonna be ready friday because the data guy is out and also the server broke again so probably next wednesday maybe thursday, sorry, will update u"' },
      { id: 'w2', text: 'Write a 4-sentence product description for a reusable water bottle that keeps drinks cold for 24 hours. Make it appealing without exaggerated claims.' },
    ],
  },
  summarizing: {
    label: 'Summarizing',
    rubric: 'Accurate (no invented facts), captures the key points, and respects the length limit.',
    prompts: [
      { id: 's1', text: 'Summarise in at most 2 sentences:\n\nThe town council voted 6 to 3 on Tuesday to convert the old bus depot on Mill Street into a covered market. Supporters said the market would bring weekend foot traffic back to the high street, which has lost a third of its shops in five years. Opponents argued the £2.1 million cost would be better spent on road repairs, and two councillors raised concerns about parking. Construction is expected to start in March and finish by the end of next year, with the first stalls open to local traders at reduced rent for the first twelve months.' },
    ],
  },
  instructions: {
    label: 'Following instructions',
    rubric: 'Does the output follow every instruction exactly (format, count, constraints)? Any extra text or wrong format is a major fault.',
    prompts: [
      { id: 'i1', text: 'Return ONLY a JSON array (no prose, no code fence) of exactly 3 objects, each with keys "name" (a European capital city) and "letters" (the number of letters in that city name).', check: { type: 'json-array', length: 3 } },
      { id: 'i2', text: 'List exactly five animals, one per line, in alphabetical order, all lowercase, with no numbering or punctuation and nothing else.', check: { type: 'lines', count: 5 } },
    ],
  },
};

function shuffle(a) {
  const b = a.slice();
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
  return b;
}

async function chat(base, key, model, messages, { maxTokens = 1400, temperature = 0.2, timeoutMs = 120000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const start = Date.now();
  try {
    const res = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature, stream: false }),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let body; try { body = JSON.parse(text); } catch { body = null; }
    if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
    const msg = body?.choices?.[0]?.message;
    const content = (typeof msg?.content === 'string' ? msg.content : Array.isArray(msg?.content) ? msg.content.map(p => p.text || '').join('') : '') || '';
    return {
      content: content.trim(),
      servedBy: body?.model || model,
      latencyMs: Date.now() - start,
      tokens: body?.usage?.completion_tokens ?? null,
    };
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'Timed out' : e.message);
  } finally { clearTimeout(t); }
}

// Mechanical checks for prompts with a known answer.
function autoCheck(check, answer) {
  if (!check || !answer) return null;
  const a = answer.toLowerCase();
  if (check.type === 'includes') return check.any.some(s => a.includes(s));
  if (check.type === 'number') {
    const m = answer.match(/answer:\s*\$?\s*(-?[\d,]*\.?\d+)/i) || answer.match(/(-?[\d,]*\.?\d+)(?!.*\d)/s);
    return !!m && Math.abs(parseFloat(m[1].replace(/,/g, '')) - check.value) < 1e-6;
  }
  if (check.type === 'json-array') {
    try { const v = JSON.parse(answer.trim()); return Array.isArray(v) && v.length === check.length; } catch { return false; }
  }
  if (check.type === 'lines') {
    const lines = answer.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    return lines.length === check.count && lines.every(l => /^[a-z ]+$/.test(l)) && lines.join() === lines.slice().sort().join();
  }
  return null;
}

function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf('{'); const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Judge did not return JSON');
  return JSON.parse(raw.slice(start, end + 1));
}

async function judgeAnswers(base, key, judgeModel, task, promptText, reference, labelled) {
  const answers = labelled.map(x => `### Answer ${x.label}\n${x.answer.slice(0, 6000)}`).join('\n\n');
  const system = 'You are a strict, impartial evaluator of AI model answers. You do not know which model wrote which answer. Judge only the content. Reply with JSON only.';
  const user = `Task type: ${TASKS[task]?.label || 'Custom'}
Scoring rubric: ${TASKS[task]?.rubric || 'Helpfulness, correctness, clarity and following the request exactly.'}

## The request given to every model
${promptText}
${reference ? `\n## Facts you can rely on\n${reference}\n` : ''}
## Answers
${answers}

Score every answer from 1 (useless) to 10 (excellent) using the rubric. Be discriminating: do not give everyone the same score.
Reply with exactly this JSON shape and nothing else:
{"scores": {${labelled.map(x => `"${x.label}": {"score": <1-10>, "reason": "<one short sentence>"}`).join(', ')}}, "best": "<label>"}`;
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await chat(base, key, judgeModel, [{ role: 'system', content: system }, { role: 'user', content: user }], { maxTokens: 900, temperature: 0 });
      const j = extractJson(r.content);
      return { scores: j.scores || {}, best: j.best, judgeServedBy: r.servedBy };
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

/**
 * Run one prompt through each candidate, then judge.
 * onProgress({ phase, model, status, ... }) is called as things happen.
 */
async function runPrompt({ base, key, task, prompt, candidates, judgeModel, onProgress = () => {} }) {
  const promptText = prompt.text;
  const results = await Promise.all(candidates.map(async model => {
    onProgress({ phase: 'answer', model, status: 'running' });
    try {
      const r = await chat(base, key, model, [{ role: 'user', content: promptText }]);
      if (!r.content) throw new Error('Empty answer');
      const passed = autoCheck(prompt.check, r.content);
      onProgress({ phase: 'answer', model, status: 'done', latencyMs: r.latencyMs });
      return { model, answer: r.content, servedBy: r.servedBy, latencyMs: r.latencyMs, tokens: r.tokens, autoCheck: passed };
    } catch (e) {
      onProgress({ phase: 'answer', model, status: 'error', error: e.message });
      return { model, error: e.message };
    }
  }));

  const ok = results.filter(r => !r.error);
  if (ok.length) {
    onProgress({ phase: 'judge', status: 'running' });
    const labelled = shuffle(ok).map((r, i) => ({ ...r, label: String.fromCharCode(65 + i) }));
    try {
      const v = await judgeAnswers(base, key, judgeModel, task, promptText, prompt.reference, labelled);
      for (const l of labelled) {
        const s = v.scores[l.label] || {};
        const r = results.find(x => x.model === l.model);
        let score = Math.max(1, Math.min(10, Number(s.score) || 0)) || null;
        // A failed mechanical check caps the score, whatever the judge thought.
        if (r.autoCheck === false && score) score = Math.min(score, 3);
        r.score = score;
        r.reason = s.reason || '';
        r.best = v.best === l.label;
      }
      onProgress({ phase: 'judge', status: 'done', judgeServedBy: v.judgeServedBy });
      return { results, judgeServedBy: v.judgeServedBy };
    } catch (e) {
      onProgress({ phase: 'judge', status: 'error', error: e.message });
      return { results, judgeError: e.message };
    }
  }
  return { results, judgeError: 'No model produced an answer' };
}

module.exports = { TASKS, runPrompt, autoCheck, chat };
