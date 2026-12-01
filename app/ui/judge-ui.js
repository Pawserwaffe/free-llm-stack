// AI Judge page: pick tasks and contestants, run, watch live, and see the leaderboard.
(() => {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const shortErr = e => String(e || '').split(/(?<=\.)\s/)[0].slice(0, 140);
  let TASKS = {};
  let candidates = [];
  const picked = new Set();
  let running = false;
  let runs = [];

  // ---------- tabs ----------
  $$('#judge-tabs .seg-btn').forEach(b => b.onclick = () => {
    $$('#judge-tabs .seg-btn').forEach(x => x.classList.toggle('active', x === b));
    $('#jt-run').hidden = b.dataset.jt !== 'run';
    $('#jt-board').hidden = b.dataset.jt !== 'board';
    if (b.dataset.jt === 'board') renderBoard();
  });

  // ---------- tasks ----------
  const selectedTasks = new Set(['coding']);
  let useCustom = false;
  function renderTasks() {
    const el = $('#task-chips');
    el.innerHTML = Object.entries(TASKS).map(([k, t]) =>
      `<label class="chip"><input type="checkbox" value="${k}" ${selectedTasks.has(k) ? 'checked' : ''}><span>${esc(t.label)} <em>${t.prompts.length}</em></span></label>`).join('')
      + `<label class="chip"><input type="checkbox" value="__custom" ${useCustom ? 'checked' : ''}><span>Custom prompt</span></label>`;
    el.querySelectorAll('input').forEach(i => i.onchange = () => {
      if (i.value === '__custom') useCustom = i.checked;
      else if (i.checked) selectedTasks.add(i.value); else selectedTasks.delete(i.value);
      $('#custom-prompt').style.display = useCustom ? 'block' : 'none';
      renderTaskInfo(); updateEstimate();
    });
    $('#custom-prompt').style.display = useCustom ? 'block' : 'none';
    renderTaskInfo();
  }
  function renderTaskInfo() {
    $('#task-info').innerHTML = [...selectedTasks].map(k => `<div><b>${esc(TASKS[k].label)}:</b> ${esc(TASKS[k].rubric)}</div>`).join('');
  }

  // ---------- candidates ----------
  function intelOf(c) {
    const d = window.stackModels?.data?.models || [];
    const n = c.name.toLowerCase();
    let best = 999;
    for (const m of d) if (m.family.toLowerCase() === n && m.tier !== 'Unrated' && m.intel < best) best = m.intel;
    return best;
  }
  async function loadCandidates() {
    const r = await S.judgeCandidates();
    if (r.error) { $('#cand-list').innerHTML = `<div class="muted small">${esc(r.error)}</div>`; return; }
    candidates = r.models.map(c => ({ ...c, intel: intelOf(c) })).sort((a, b) => a.intel - b.intel || a.name.localeCompare(b.name));
    if (!picked.size) candidates.slice(0, 4).forEach(c => picked.add(c.id));
    renderCandidates(); renderJudgeSelect();
  }
  function renderCandidates() {
    const q = $('#cand-search').value.trim().toLowerCase();
    const list = candidates.filter(c => !q || `${c.name} ${c.id}`.toLowerCase().includes(q));
    $('#cand-list').innerHTML = list.map(c => `<label class="cand"><input type="checkbox" value="${esc(c.id)}" ${picked.has(c.id) ? 'checked' : ''}>
      <span class="cand-name">${esc(c.name)}</span>${c.tools ? '<span class="cap">tools</span>' : ''}<span class="cand-id">${esc(c.id)}</span></label>`).join('')
      || '<div class="muted small">No usable models match. Add provider keys to get more.</div>';
    $('#cand-list').querySelectorAll('input').forEach(i => i.onchange = () => {
      if (i.checked) { if (picked.size >= 6) { i.checked = false; toast('Up to 6 contestants at a time'); return; } picked.add(i.value); }
      else picked.delete(i.value);
      updateEstimate();
    });
    updateEstimate();
  }
  function renderJudgeSelect() {
    const el = $('#judge-model'); const cur = el.value || 'auto:smart';
    el.innerHTML = '<option value="auto:smart">Strongest available (recommended)</option>'
      + `<optgroup label="Pin a judge">${candidates.slice(0, 25).map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</optgroup>`;
    el.value = [...el.options].some(o => o.value === cur) ? cur : 'auto:smart';
  }
  $('#cand-search').oninput = renderCandidates;
  $('#cand-top').onclick = () => { picked.clear(); candidates.slice(0, 4).forEach(c => picked.add(c.id)); renderCandidates(); };
  $('#cand-none').onclick = () => { picked.clear(); renderCandidates(); };

  function jobCount() {
    return [...selectedTasks].reduce((n, k) => n + (TASKS[k]?.prompts.length || 0), 0) + (useCustom && $('#custom-prompt').value.trim() ? 1 : 0);
  }
  function updateEstimate() {
    $('#cand-count').textContent = `${picked.size} picked`;
    const jobs = jobCount();
    $('#judge-est').textContent = jobs && picked.size >= 2 ? `${jobs} prompt${jobs > 1 ? 's' : ''} × ${picked.size} models + ${jobs} judging = ${jobs * (picked.size + 1)} requests` : 'Pick a task and at least 2 models';
    $('#judge-run').disabled = running || !jobs || picked.size < 2;
  }
  $('#custom-prompt').oninput = updateEstimate;

  // ---------- running ----------
  const live = $('#judge-live');
  let jobEl = null;
  function statusRow(model) { return jobEl?.querySelector(`[data-m="${CSS.escape(model)}"]`); }
  S.onJudge(p => {
    if (p.phase === 'job') {
      jobEl = document.createElement('div'); jobEl.className = 'card jjob';
      jobEl.innerHTML = `<div class="jjob-head"><span class="badge violet">${esc(TASKS[p.task]?.label || 'Custom')}</span><span class="muted small">Prompt ${p.index + 1} of ${p.total}</span></div>
        <div class="jprompt">${esc(p.text.length > 260 ? p.text.slice(0, 260) + '…' : p.text)}</div>
        <div class="jrows">${[...picked].map(m => `<div class="jrow" data-m="${esc(m)}"><span class="jstat wait"></span><span class="jname">${esc(nameOf(m))}</span><span class="jmeta muted small">waiting</span></div>`).join('')}</div>
        <div class="jjudge muted small">Judge: waiting for answers…</div>`;
      live.prepend(jobEl);
      jobEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (p.phase === 'answer' && jobEl) {
      const r = statusRow(p.model); if (!r) return;
      r.querySelector('.jstat').className = `jstat ${p.status === 'done' ? 'ok' : p.status === 'error' ? 'bad' : 'run'}`;
      r.querySelector('.jmeta').textContent = p.status === 'running' ? 'answering…' : p.status === 'done' ? `answered in ${(p.latencyMs / 1000).toFixed(1)}s` : shortErr(p.error);
    } else if (p.phase === 'judge' && jobEl) {
      jobEl.querySelector('.jjudge').textContent = p.status === 'running' ? 'Judge: scoring the answers blind…' : p.status === 'done' ? `Judged by ${p.judgeServedBy || 'judge'}` : `Judge failed: ${shortErr(p.error)}`;
    } else if (p.phase === 'jobdone' && jobEl) {
      renderJobResult(jobEl, p.run);
    }
  });
  function nameOf(id) { return candidates.find(c => c.id === id)?.name || id; }

  function renderJobResult(el, run) {
    const rows = run.results.slice().sort((a, b) => (b.score || 0) - (a.score || 0));
    el.querySelector('.jrows').innerHTML = rows.map(r => `
      <details class="jres ${r.best ? 'best' : ''}">
        <summary>
          <span class="score ${r.score >= 8 ? 'hi' : r.score >= 5 ? 'mid' : r.score ? 'lo' : 'na'}">${r.score ?? '—'}</span>
          <span class="jname">${r.best ? '<span class="best-tag">BEST</span> ' : ''}${esc(nameOf(r.model))}</span>
          ${r.autoCheck === true ? '<span class="cap ok">answer verified</span>' : r.autoCheck === false ? '<span class="cap bad">answer wrong</span>' : ''}
          <span class="jmeta muted small">${r.error ? esc(shortErr(r.error)) : `${esc(r.reason || '')} · ${(r.latencyMs / 1000).toFixed(1)}s`}</span>
        </summary>
        ${r.answer ? `<pre class="janswer">${esc(r.answer)}</pre>` : ''}
      </details>`).join('');
    if (run.judgeError) el.querySelector('.jjudge').textContent = `Judge failed: ${shortErr(run.judgeError)}`;
  }

  $('#judge-run').onclick = async () => {
    running = true; updateEstimate();
    $('#judge-cancel').hidden = false; $('#judge-run').textContent = 'Running…';
    const r = await S.judgeRun({
      tasks: [...selectedTasks],
      custom: useCustom ? { text: $('#custom-prompt').value.trim() } : null,
      candidates: [...picked],
      judgeModel: $('#judge-model').value,
    });
    running = false; $('#judge-cancel').hidden = true; $('#judge-run').textContent = 'Run the judge'; updateEstimate();
    if (r.error) return toast(r.error, 'bad');
    await refreshHistory();
    toast(r.cancelled ? 'Stopped. Finished prompts were saved.' : `Done: ${r.runs.length} prompt${r.runs.length > 1 ? 's' : ''} judged`, 'good');
  };
  $('#judge-cancel').onclick = () => { S.judgeCancel(); toast('Stopping after the current prompt…'); };

  // ---------- leaderboard ----------
  function aggregate() {
    const by = new Map(); // model -> {tasks:{task:{sum,n,wins}}, sum,n, lat, latN}
    for (const run of runs) for (const r of run.results) {
      if (r.score == null) continue;
      const m = by.get(r.model) || { model: r.model, tasks: {}, sum: 0, n: 0, lat: 0, latN: 0, wins: 0 };
      const t = m.tasks[run.task] || (m.tasks[run.task] = { sum: 0, n: 0, wins: 0 });
      t.sum += r.score; t.n++; m.sum += r.score; m.n++;
      if (r.best) { t.wins++; m.wins++; }
      if (r.latencyMs) { m.lat += r.latencyMs; m.latN++; }
      by.set(r.model, m);
    }
    return [...by.values()];
  }
  function bestPerTask(agg) {
    const out = {};
    for (const m of agg) for (const [task, t] of Object.entries(m.tasks)) {
      const avg = t.sum / t.n;
      // Prefer higher average; with a tie, more evidence wins.
      if (!out[task] || avg > out[task].avg || (avg === out[task].avg && t.n > out[task].n)) out[task] = { model: m.model, avg, n: t.n };
    }
    return out;
  }
  // Score colouring comes from the theme, so it works in light and dark.
  const heat = v => v == null ? '' : `class="heat ${v >= 8 ? 'hi' : v >= 5 ? 'mid' : 'lo'}"`;

  function renderBoard() {
    const agg = aggregate();
    const best = bestPerTask(agg);
    const taskKeys = [...Object.keys(TASKS), 'custom'].filter(k => agg.some(m => m.tasks[k]));
    $('#best-grid').innerHTML = taskKeys.length ? taskKeys.map(k => `
      <div class="best-card"><div class="muted small">Best at ${esc(TASKS[k]?.label || 'your prompts')}</div>
        <div class="best-name">${esc(nameOf(best[k].model))}</div>
        <div class="muted small">${best[k].avg.toFixed(1)}/10 · ${best[k].n} run${best[k].n > 1 ? 's' : ''}</div></div>`).join('')
      : '<div class="muted">No results yet. Run a test first.</div>';
    const rows = agg.sort((a, b) => b.sum / b.n - a.sum / a.n);
    $('#board-table').innerHTML = rows.length ? `
      <thead><tr><th>#</th><th>Model</th><th>Overall</th>${taskKeys.map(k => `<th>${esc(TASKS[k]?.label || 'Custom')}</th>`).join('')}<th>Wins</th><th>Avg time</th></tr></thead>
      <tbody>${rows.map((m, i) => `<tr><td class="c-rank">${i + 1}</td><td><b>${esc(nameOf(m.model))}</b><div class="m-id">${esc(m.model)}</div></td>
        <td ${heat(m.sum / m.n)}><b>${(m.sum / m.n).toFixed(1)}</b></td>
        ${taskKeys.map(k => { const t = m.tasks[k]; const v = t ? t.sum / t.n : null; return `<td ${heat(v)}>${v == null ? '<span class="muted">—</span>' : `${v.toFixed(1)} <span class="muted small">(${t.n})</span>`}</td>`; }).join('')}
        <td>${m.wins}</td><td class="num">${m.latN ? (m.lat / m.latN / 1000).toFixed(1) + 's' : '—'}</td></tr>`).join('')}</tbody>` : '';
  }

  // Smart-usage card: winners with one-click apply to Claude Code tiers.
  function renderPicks() {
    const agg = aggregate(); const best = bestPerTask(agg);
    const el = $('#judge-picks');
    if (!Object.keys(best).length) return;
    // Background pick: the fastest model that still averages 7+.
    const quick = agg.filter(m => m.latN && m.sum / m.n >= 7).sort((a, b) => a.lat / a.latN - b.lat / b.latN)[0];
    el.className = '';
    el.innerHTML = `<div class="picks">${Object.entries(best).map(([k, b]) => `<div class="pick"><span class="muted small">${esc(TASKS[k]?.label || 'Custom')}</span><b>${esc(nameOf(b.model))}</b><span class="muted small">${b.avg.toFixed(1)}/10</span></div>`).join('')}</div>
      <div class="row" style="margin-top:12px">
        ${best.coding ? `<button class="ghost sm" data-apply-main="${esc(best.coding.model)}">Use best coder as Claude Code main model</button>` : ''}
        ${quick ? `<button class="ghost sm" data-apply-fast="${esc(quick.model)}">Use ${esc(nameOf(quick.model))} for background tasks (fast, 7+)</button>` : ''}
      </div>`;
    el.querySelectorAll('[data-apply-main]').forEach(b => b.onclick = () => applyTier('claudeMain', b.dataset.applyMain));
    el.querySelectorAll('[data-apply-fast]').forEach(b => b.onclick = () => applyTier('claudeFast', b.dataset.applyFast));
  }
  async function applyTier(k, id) {
    await S.setSettings({ [k]: id });
    settings[k] = id;
    window.stackModels.fillPickers?.(settings.claudeMain, settings.claudeFast);
    toast(`${k === 'claudeMain' ? 'Main' : 'Background'} model set to ${nameOf(id)}`, 'good');
  }

  // Scores for the Models page badges: by lower-cased display name.
  function publishScores() {
    const map = {};
    for (const m of aggregate()) {
      const name = nameOf(m.model).toLowerCase();
      map[name] = { avg: m.sum / m.n, n: m.n, tasks: Object.fromEntries(Object.entries(m.tasks).map(([k, t]) => [TASKS[k]?.label || 'Custom', t.sum / t.n])) };
    }
    window.judgeScores = map;
  }

  async function refreshHistory() {
    runs = await S.judgeHistory();
    publishScores(); renderBoard(); renderPicks();
    window.stackModels?.rerender?.();
  }
  $('#judge-clear').onclick = async () => { await S.judgeClear(); await refreshHistory(); toast('Judge history cleared'); };

  // Load when the page is first shown or the gateway comes up.
  let loaded = false;
  async function init() {
    if (!Object.keys(TASKS).length) { TASKS = await S.judgeTasks(); renderTasks(); }
    await loadCandidates();
    await refreshHistory();
    loaded = true;
  }
  document.querySelector('[data-page=judge]').addEventListener('click', () => { if (!loaded || !candidates.length) init(); });
  document.querySelector('[data-page=smart]').addEventListener('click', () => { if (!loaded) init(); });
  S.onState(s => { if ((s.state === 'running' || s.state === 'external') && loaded) loadCandidates(); });
  (async () => { TASKS = await S.judgeTasks(); renderTasks(); runs = await S.judgeHistory(); publishScores(); renderPicks(); })();
})();
