// Tokens page: the "Save tokens" card (token saver settings and savings).
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const fmt = n => n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n || 0));

  async function load() {
    const { config, stats } = await S.saverGet();
    const gross = Object.values(stats.saved).reduce((a, b) => a + b, 0);
    const spent = stats.spent.compact + stats.spent.instructions;
    const net = Math.max(0, gross - spent);
    const days = Math.max(1, Math.round((Date.now() - stats.since) / 864e5));
    $('#saver-stats').innerHTML = `
      <div><b>≈${fmt(net)}</b><span>tokens saved · ${days} day${days > 1 ? 's' : ''}</span></div>
      <div><b>${stats.cacheHits}</b><span>answers reused</span></div>
      <div><b>${stats.requests ? Math.round(stats.cacheHits / stats.requests * 100) : 0}%</b><span>of ${stats.requests} requests</span></div>
      <div><b>${stats.cacheEntries}</b><span>answers saved locally</span></div>`;
    $('#saver-stats').title = `Saved by: reuse ${fmt(stats.saved.cache)}, trim ${fmt(stats.saved.trim)}, app facts ${fmt(stats.saved.smartContext)}, code ${fmt(stats.saved.reuseCode)}, compaction ${fmt(stats.saved.compact)}. Spent: compaction ${fmt(stats.spent.compact)}, instructions ${fmt(stats.spent.instructions)}.`;
    document.querySelectorAll('[data-sv]').forEach(i => { i.checked = !!config[i.dataset.sv]; });
    $('#saver-compactAt').value = String(config.compactAt);
    if (!$('#saver-compactAt').value) $('#saver-compactAt').value = '6000';
    $('#saver-maxOutput').value = String(config.maxOutput);
    if (!$('#saver-maxOutput').value) $('#saver-maxOutput').value = '0';
  }
  const set = async patch => { await S.saverSet(patch); load(); };
  document.querySelectorAll('[data-sv]').forEach(i => i.onchange = () => set({ [i.dataset.sv]: i.checked }));
  $('#saver-compactAt').onchange = e => set({ compactAt: Number(e.target.value) });
  $('#saver-maxOutput').onchange = e => set({ maxOutput: Number(e.target.value) });
  $('#saver-clear').onclick = async () => { await S.saverClearCache(); toast('Saved answers cleared'); load(); };
  $('#saver-reset').onclick = async () => { await S.saverResetStats(); toast('Counters reset'); load(); };
  document.querySelector('[data-page=tokens]').addEventListener('click', load);
  $('#tok-refresh').addEventListener('click', load);
  window.stackSaver = { load };
  load();
})();
