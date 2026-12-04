// Settings: memory facts, assistants and the Quick Ask hotkey.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let ai = null;

  function render() {
    $('#mem-on').checked = ai.memory.on;
    $('#qa-on').checked = ai.quickAsk.on;
    $('#mem-list').innerHTML = ai.memory.facts.length
      ? ai.memory.facts.map(f => `<div class="mem-item"><span>${esc(f.text)}</span><button class="ghost sm" data-del="${esc(f.id)}">Forget</button></div>`).join('')
      : '<p class="muted small">Nothing remembered yet.</p>';
  }
  async function load() { ai = await S.aiGet(); render(); }
  async function set(patch) { ai = await S.aiSet(patch); render(); window.stackChat?.reloadAI?.(); }

  $('#mem-on').onchange = e => set({ memory: { ...ai.memory, on: e.target.checked } });
  $('#qa-on').onchange = e => set({ quickAsk: { on: e.target.checked } });
  const add = () => {
    const t = $('#mem-new').value.trim(); if (!t) return;
    $('#mem-new').value = '';
    set({ memory: { on: true, facts: [...ai.memory.facts, { id: `f${Date.now().toString(36)}`, text: t }] } });
  };
  $('#mem-add').onclick = add;
  $('#mem-new').addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  $('#mem-list').addEventListener('click', e => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    set({ memory: { ...ai.memory, facts: ai.memory.facts.filter(f => f.id !== b.dataset.del) } });
  });
  $('#as-manage').onclick = () => window.stackChat?.openAssistants();
  document.querySelector('[data-page=settings]').addEventListener('click', load);
  load();
})();
