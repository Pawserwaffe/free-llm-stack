// Support page: a friendly donate card. Pick a coin, then scan its QR code or
// copy the address. Data comes from docs/support.json, bundled into the installer.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let wallets = [], pick = 0, loaded = false;

  function panel() {
    const w = wallets[pick]; if (!w) return;
    const coin = `${w.name}${w.symbol ? ` (${w.symbol})` : ''}`;
    const net = w.network || w.name;
    $('#sup-coins').querySelectorAll('button').forEach((b, i) => { b.classList.toggle('on', i === pick); b.setAttribute('aria-selected', i === pick); });
    $('#sup-panel').innerHTML = `
      ${w.qr ? `<div class="sd-qr"><img src="${w.qr}" alt="QR code for the ${esc(w.name)} address"><span>Scan with your wallet app</span></div>` : ''}
      <div class="sd-body">
        <div class="sd-label">Send ${esc(coin)} to</div>
        <div class="sd-addr"><code>${esc(w.address)}</code><button class="primary sm" id="sup-copy">Copy</button></div>
        <ol class="sd-steps">
          <li>Open your wallet or exchange and choose <b>Send</b>.</li>
          <li>Scan the code, or paste the address.</li>
          <li>If it asks for a network, choose <b>${esc(net)}</b>. Send any amount you like.</li>
        </ol>
        ${w.note ? `<p class="sd-tip">${esc(w.note)}</p>` : ''}
        <p class="sd-thanks" id="sup-thanks" hidden>Thank you, it really helps.</p>
      </div>
      <p class="sd-fine">Use only the ${esc(net)} network for this address: anything sent on another network can be lost. Crypto can't be refunded, and transactions are public on the blockchain.</p>`;
  }

  async function load() {
    if (loaded) return;
    let d;
    try { d = await S.supportGet(); } catch { return; }
    loaded = true;
    wallets = d.wallets;
    if (d.goal) { $('#sup-goal').textContent = d.goal; $('#sup-goal').hidden = false; }
    if (d.links.length) {
      $('#sup-links').innerHTML = d.links.map(l => `<button class="ghost" data-ext="${esc(l.url)}">${esc(l.name)}</button>`).join('');
      $('#sup-links').hidden = false;
    }
    if (wallets.length) {
      $('#sup-coins').innerHTML = wallets.map((w, i) => `<button role="tab" data-i="${i}"><b>${esc(w.name)}</b>${w.symbol ? `<span>${esc(w.symbol)}</span>` : ''}</button>`).join('');
      $('#sup-crypto').hidden = false;
      panel();
    }
    $('#sup-soon').hidden = !!(wallets.length || d.links.length);
  }

  $('#sup-coins').addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (b) { pick = +b.dataset.i; panel(); } });
  $('#sup-panel').addEventListener('click', async e => {
    if (!e.target.closest('#sup-copy')) return;
    const w = wallets[pick];
    await S.copy(w.address);
    const b = $('#sup-copy'); b.textContent = 'Copied'; setTimeout(() => { if (b.isConnected) b.textContent = 'Copy'; }, 1600);
    $('#sup-thanks').hidden = false;
    toast(`${w.name} address copied`, 'good');
  });

  document.querySelector('[data-page=support]').addEventListener('click', load);
  load();
})();
