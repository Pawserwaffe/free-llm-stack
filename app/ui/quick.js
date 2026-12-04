// Quick Ask: a small box over any app (Ctrl+Shift+Space). One question at a
// time; "Continue in app" moves the exchange into a normal chat.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let busyId = null, answer = '', question = '', meta = '';

  function md(src) {
    const blocks = [];
    const t = String(src).replace(/```[\w+-]*\n?([\s\S]*?)(```|$)/g, (_, c) => { blocks.push(`<pre>${esc(c.replace(/\n$/, ''))}</pre>`); return `\u0000${blocks.length - 1}\u0000`; });
    return esc(t).split(/\n{2,}/).map(p => /^\u0000\d+\u0000$/.test(p.trim()) ? p.trim() : `<p>${p.replace(/\n/g, '<br>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')}</p>`).join('')
      .replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[+i]);
  }
  const fit = () => requestAnimationFrame(() => S.quickResize($('#qa').getBoundingClientRect().height + 18));

  async function ask(q) {
    if (!q.trim()) return;
    if (busyId) S.playStop(busyId);
    question = q; answer = ''; meta = '';
    $('#qa-out').hidden = false; $('#qa-out').innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    $('#qa-foot').hidden = true; $('#qa-acts').hidden = true; fit();
    const id = busyId = `q${Date.now()}`;
    const r = await S.playSend({ id, model: 'auto', messages: [{ role: 'system', content: 'You are a quick assistant in a small popup. Answer briefly and directly.' }, { role: 'user', content: q }] });
    if (id !== busyId) return;
    busyId = null;
    if (r.ok) { answer = r.text || answer; meta = `${r.served} · ${(r.totalMs / 1000).toFixed(1)}s · $0.00`; }
    else { meta = r.error; }
    $('#qa-out').innerHTML = answer ? md(answer) : `<p class="muted">${esc(r.error || 'No answer')}</p>`;
    $('#qa-meta').textContent = meta;
    $('#qa-foot').hidden = false; $('#qa-copy').hidden = !answer; fit();
  }
  S.onPlayDelta(({ id, delta }) => {
    if (id !== busyId) return;
    answer += delta; $('#qa-out').innerHTML = md(answer); fit();
  });

  $('#qa-in').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); ask($('#qa-in').value); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (busyId) S.playStop(busyId); S.quickHide(); } });
  $('#qa-acts').addEventListener('click', async e => {
    const b = e.target.closest('[data-q]'); if (!b) return;
    const clip = (await S.clipRead()).trim();
    if (!clip) { $('#qa-in').placeholder = 'Your clipboard is empty. Copy some text first.'; return; }
    $('#qa-in').value = `${b.textContent} (clipboard)`;
    ask(`${b.dataset.q}\n\n${clip}`);
  });
  $('#qa-copy').onclick = () => { S.copy(answer); $('#qa-copy').textContent = 'Copied'; setTimeout(() => ($('#qa-copy').textContent = 'Copy'), 1200); };
  $('#qa-app').onclick = () => S.quickToApp({ messages: [{ role: 'user', content: question }, ...(answer ? [{ role: 'assistant', content: answer, meta }] : [])] });

  S.onQuickShown(() => {
    if (!busyId) {
      $('#qa-in').value = ''; $('#qa-out').hidden = true; $('#qa-foot').hidden = true; $('#qa-acts').hidden = false;
      $('#qa-in').placeholder = 'Ask anything…';
    }
    $('#qa-in').focus(); fit();
  });
  $('#qa-in').focus(); fit();
})();
