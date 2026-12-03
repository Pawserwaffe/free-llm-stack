// Tokens page: the "Save tokens" card. Each feature explains how it works
// and shows how much it has saved so far.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const fmt = n => n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n || 0));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const opts = (list, label) => list.map(v => `<option value="${v}">${label(v)}</option>`).join('');

  // kind: toggle (config[id] is a boolean) or select (config[key] is a number).
  // stat: the key in stats.saved / stats.hits, or null when it can't be measured.
  const FEATURES = [
    { id: 'cache', group: 'auto', name: 'Reuse identical answers', stat: 'cache',
      short: 'Asking the exact same thing again returns the saved answer instantly.',
      how: `Every request gets a fingerprint made from the model, the messages and the settings. If the same fingerprint comes in again within 24 hours, the saved answer is sent back from this PC and no provider is called at all.
        <ul><li><b>Saves:</b> the whole prompt and the whole reply, so this is usually the biggest saver.</li>
        <li><b>Never stale on purpose:</b> Regenerate always asks fresh. Up to 300 answers are kept; clear them any time.</li></ul>` },
    { id: 'trim', group: 'auto', name: 'Trim whitespace', stat: 'trim',
      short: 'Strips trailing spaces and runs of blank lines before sending.',
      how: `Removes spaces at the ends of lines, collapses three or more blank lines into one, and drops trailing whitespace from every message. The wording is never changed.
        <ul><li><b>Saves:</b> a little on every request, more on pasted logs and code.</li></ul>` },
    { id: 'smartContext', group: 'auto', name: 'Send app facts only when needed', stat: 'smartContext',
      short: 'Chat only adds its note about this app when you ask about the app.',
      how: `Chat can tell the model about Free LLM Stack (its pages, settings and limits). That note is about 750 tokens, so it's only included when your message mentions the app, keys, quotas, settings and similar topics.
        <ul><li><b>Saves:</b> ~750 tokens on every other Chat message.</li></ul>` },
    { id: 'reuseCode', group: 'opt', name: 'Reuse code', stat: 'reuseCode',
      short: 'Sends each repeated code block once, and asks for only the changed parts.',
      how: `Two things happen:
        <ul><li>When the same code block (200+ characters) appears more than once in a conversation, earlier copies are replaced by a one-line placeholder. The latest copy is always sent.</li>
        <li>Models are asked to reply with only the changed functions or a diff, instead of the whole file again. That part saves on replies, which can't be measured, so only the first part is counted below.</li></ul>
        Costs a short instruction (~60 tokens) per request.` },
    { id: 'compact', group: 'opt', name: 'Compact long conversations', stat: 'compact',
      extra: () => `<label class="sv-inline">Start at <select id="saver-compactAt" class="sm">${opts([3000, 6000, 12000, 24000], v => `${v / 1000}K tokens`)}</select></label>`,
      short: 'Replaces older messages with a short summary once a conversation gets long.',
      how: `When a conversation passes the size you pick, the older messages are summarised by a fast model (at most 250 words, keeping facts, decisions, names, numbers and code identifiers). The summary replaces them; at least the last 6 messages are always sent word for word.
        <ul><li><b>Saves:</b> most of the conversation on every later turn.</li>
        <li><b>Costs:</b> one small request to write the summary. It's reused and extended, not rewritten, as the conversation grows, and its cost is subtracted from the headline.</li>
        <li>Conversations with tool calls are only compacted where that can't separate a call from its result.</li></ul>` },
    { id: 'history', group: 'opt', name: 'History limit', stat: 'history', kind: 'select', key: 'historyLimit',
      control: () => `<select id="saver-historyLimit" class="sm">${opts([0, 10, 20, 40, 80], v => v ? `Last ${v} messages` : 'Off')}</select>`,
      short: 'Sends only the most recent messages of a conversation.',
      how: `A hard cap with no summary: anything older than the last N messages is simply not sent. The cut always lands on one of your messages, so a reply is never split from its question. Free and instant, but the model forgets what was cut.
        <ul><li><b>Tip:</b> with Compact on, the summary is written first and the limit applies after, so older facts survive in the summary.</li></ul>` },
    { id: 'concise', group: 'opt', name: 'Short answers', stat: null,
      short: 'Asks models to skip preamble and recaps.',
      how: `Adds one line asking the model to lead with the answer and skip introductions, recaps and repetition, unless you ask for detail.
        <ul><li><b>Saves:</b> reply tokens, often 20–40% on chatty models. Replies can't be measured before they're written, so this isn't counted.</li>
        <li><b>Costs:</b> ~30 tokens per request.</li></ul>` },
    { id: 'maxOutput', group: 'opt', name: 'Reply length cap', stat: null, kind: 'select', key: 'maxOutput',
      control: () => `<select id="saver-maxOutput" class="sm">${opts([0, 512, 1024, 2048, 4096], v => v ? `${v.toLocaleString()} tokens` : 'Off')}</select>`,
      short: "Caps how long a reply can be, when an app doesn't set its own limit.",
      how: `Sets a maximum reply length on requests that don't already have one. Long replies are cut off at the cap, so pick a size that fits how you work.
        <ul><li><b>Saves:</b> reply tokens on runaway answers. Not counted, for the same reason as Short answers.</li></ul>` },
  ];

  function row(f) {
    const control = f.kind === 'select'
      ? `<div class="sv-ctl">${f.control()}</div>`
      : `<label class="toggle sv-tog"><input type="checkbox" data-sv="${f.id}"><span></span></label>`;
    return `<div class="sv-row" data-feat="${f.id}">
      ${control}
      <div class="sv-body">
        <div class="sv-title"><b>${esc(f.name)}</b>${f.extra ? f.extra() : ''}</div>
        <div class="sv-short muted small">${esc(f.short)}</div>
        <div class="sv-barrow">${f.stat ? '<div class="sv-bar"><i data-bar></i></div>' : '<span></span>'}<span class="sv-num" data-num></span></div>
        <details class="sv-how"><summary>How it works</summary><div class="small">${f.how}</div></details>
      </div>
    </div>`;
  }
  $('#saver-auto').innerHTML = FEATURES.filter(f => f.group === 'auto').map(row).join('');
  $('#saver-opt').innerHTML = FEATURES.filter(f => f.group === 'opt').map(row).join('');

  const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

  async function load() {
    const { config, stats } = await S.saverGet();
    const gross = Object.values(stats.saved).reduce((a, b) => a + b, 0);
    const spent = stats.spent.compact + stats.spent.instructions;
    const net = Math.max(0, gross - spent);
    const days = Math.max(1, Math.round((Date.now() - stats.since) / 864e5));
    const { before = 0, sent = 0 } = stats.totals || {};
    const smaller = before > 0 ? Math.max(0, Math.round((1 - sent / before) * 100)) : 0;

    $('#saver-hero').innerHTML = `
      <div class="sv-big"><b>≈${fmt(net)}</b><span>tokens saved, net · ${days} day${days > 1 ? 's' : ''}</span></div>
      <div><b>${before > 0 ? `${smaller}%` : '–'}</b><span>smaller prompts</span></div>
      <div><b>${stats.cacheHits}</b><span>answers reused, of ${stats.requests} requests</span></div>
      <div><b>${stats.cacheEntries}</b><span>answers saved locally</span></div>`;

    $('#saver-compare').innerHTML = before > 0 ? `
      <div class="sv-cmp"><span>Without the saver</span><div class="sv-bar big"><i style="width:100%" class="off"></i></div><b>${fmt(before)}</b></div>
      <div class="sv-cmp"><span>Actually sent</span><div class="sv-bar big"><i style="width:${Math.max(1, 100 - smaller)}%"></i></div><b>${fmt(sent)}</b></div>
      <div class="muted small">Prompt tokens across all ${stats.requests} requests${spent ? `. Compaction and instructions cost ≈${fmt(spent)} back, already taken off the headline` : ''}.</div>`
      : '<div class="muted small">Send something in Chat, or through the relay, and this shows how much smaller each request got.</div>';

    const lc = stats.lastCompact;
    $('#saver-last').hidden = !lc;
    if (lc) $('#saver-last').innerHTML = `<b>Last compaction</b> ${ago(lc.at)}: ${lc.messages} older messages became a ${fmt(lc.summary)}-token summary, ${lc.kept} recent ones sent in full. That request went from ${fmt(lc.before)} to ${fmt(lc.after)} tokens (${lc.before ? Math.round((1 - lc.after / lc.before) * 100) : 0}% smaller)${lc.fresh ? '' : ', reusing a summary it had already written'}.`;

    const top = Math.max(1, ...FEATURES.filter(f => f.stat).map(f => stats.saved[f.stat] || 0));
    for (const f of FEATURES) {
      const el = document.querySelector(`[data-feat="${f.id}"]`);
      const on = f.kind === 'select' ? Number(config[f.key]) > 0 : !!config[f.id];
      el.classList.toggle('is-off', !on);
      const num = el.querySelector('[data-num]');
      if (!f.stat) { num.textContent = 'saves on replies'; continue; }
      const v = stats.saved[f.stat] || 0, h = f.stat === 'cache' ? stats.cacheHits : ((stats.hits || {})[f.stat] || 0);
      num.textContent = v ? `≈${fmt(v)} saved${h ? ` · ${h} time${h === 1 ? '' : 's'}` : ''}` : on ? 'nothing yet' : 'off';
      el.querySelector('[data-bar]').style.width = `${v ? Math.max(2, v / top * 100) : 0}%`;
    }

    document.querySelectorAll('[data-sv]').forEach(i => { i.checked = !!config[i.dataset.sv]; });
    for (const [id, val, dflt] of [['compactAt', config.compactAt, '6000'], ['maxOutput', config.maxOutput, '0'], ['historyLimit', config.historyLimit, '0']]) {
      const sel = $(`#saver-${id}`); sel.value = String(val ?? dflt); if (!sel.value) sel.value = dflt;
    }
  }

  const set = async patch => { await S.saverSet(patch); load(); };
  document.querySelectorAll('[data-sv]').forEach(i => i.onchange = () => set({ [i.dataset.sv]: i.checked }));
  for (const id of ['compactAt', 'maxOutput', 'historyLimit']) $(`#saver-${id}`).onchange = e => set({ [id]: Number(e.target.value) });
  $('#saver-clear').onclick = async () => { await S.saverClearCache(); toast('Saved answers cleared'); load(); };
  $('#saver-reset').onclick = async () => { await S.saverResetStats(); toast('Counters reset'); load(); };
  document.querySelector('[data-page=tokens]').addEventListener('click', load);
  $('#tok-refresh').addEventListener('click', load);
  window.stackSaver = { load };
  load();
})();
