// Support page: donation links and crypto wallets from docs/support.json
// (bundled into the installer), with QR codes and copy buttons.
(() => {
  const $ = s => document.querySelector(s);
  const S = window.stack;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let loaded = false;

  async function load() {
    if (loaded) return;
    let d;
    try { d = await S.supportGet(); } catch { return; }
    loaded = true;
    if (!d.links.length && !d.wallets.length) return;
    if (d.goal) { $('#sup-goal').textContent = d.goal; $('#sup-goal').hidden = false; }
    $('#sup-links').innerHTML = d.links.map(l => `
      <button class="sup-link" data-ext="${esc(l.url)}"><b>${esc(l.name)}</b>${l.note ? `<span>${esc(l.note)}</span>` : ''}</button>`).join('');
    $('#sup-crypto-note').hidden = !d.wallets.length;
    $('#sup-wallets').innerHTML = d.wallets.map(w => `
      <div class="sup-wallet">
        ${w.qr ? `<img src="${w.qr}" alt="${esc(w.name)} address QR code">` : ''}
        <div class="sup-w-body">
          <b>${esc(w.name)}${w.symbol ? ` <em>${esc(w.symbol)}</em>` : ''}</b>
          ${w.network ? `<span class="muted small">Network: ${esc(w.network)}</span>` : ''}
          <code>${esc(w.address)}</code>
          <button class="ghost sm" data-copy-addr="${esc(w.address)}" data-coin="${esc(w.name)}">Copy address</button>
        </div>
      </div>`).join('');
    $('#sup-donate').hidden = false;
  }

  $('#sup-wallets').addEventListener('click', async e => {
    const b = e.target.closest('[data-copy-addr]'); if (!b) return;
    await S.copy(b.dataset.copyAddr);
    toast(`${b.dataset.coin} address copied`, 'good');
  });

  document.querySelector('[data-page=support]').addEventListener('click', load);
  load();
})();
