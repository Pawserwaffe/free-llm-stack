// Styled menus for every <select> in the app. The select itself stays in place
// (so layouts, values and change handlers keep working); only the plain
// Windows list that opens from it is replaced with an in-app menu.
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let cur = null; // { sel, pop, items, active }

  const pop = document.createElement('div');
  pop.className = 'xs-pop';
  pop.hidden = true;
  pop.setAttribute('role', 'listbox');
  pop.innerHTML = '<div class="xs-search"><svg class="i"><use href="#i-search"/></svg><input type="text" placeholder="Search…" spellcheck="false" autocomplete="off"></div><div class="xs-list"></div>';
  const list = pop.querySelector('.xs-list'), search = pop.querySelector('input');
  document.body.appendChild(pop);

  function render() {
    const sel = cur.sel, q = search.value.trim().toLowerCase();
    let html = '', items = [];
    const add = o => {
      if (o.hidden || (q && !o.textContent.toLowerCase().includes(q))) return;
      const on = o.selected;
      html += `<div class="xs-item${on ? ' sel' : ''}${o.disabled ? ' off' : ''}" role="option" aria-selected="${on}" data-i="${o.disabled ? '' : items.length}">
        <span>${esc(o.textContent)}</span>${on ? '<svg class="i"><use href="#i-check"/></svg>' : ''}</div>`;
      if (!o.disabled) items.push(o);
    };
    for (const c of sel.children) {
      if (c.tagName === 'OPTGROUP') {
        const before = html.length;
        html += `<div class="xs-head">${esc(c.label)}</div>`;
        const mark = html.length;
        [...c.children].forEach(add);
        if (html.length === mark) html = html.slice(0, before);
      } else add(c);
    }
    list.innerHTML = html || '<div class="xs-empty">No matches.</div>';
    cur.items = items;
    if (cur.active >= items.length) cur.active = items.length - 1;
    highlight();
  }

  function highlight(scroll = true) {
    list.querySelectorAll('.xs-item.act').forEach(e => e.classList.remove('act'));
    const el = list.querySelector(`.xs-item[data-i="${cur.active}"]`);
    if (el) { el.classList.add('act'); if (scroll) el.scrollIntoView({ block: 'nearest' }); }
  }

  function place() {
    const r = cur.sel.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 240 && above > below;
    pop.style.minWidth = `${Math.max(r.width, 200)}px`;
    pop.style.maxHeight = `${Math.max(160, Math.min(420, up ? above : below))}px`;
    pop.style.left = `${Math.min(r.left, window.innerWidth - pop.offsetWidth - 12)}px`;
    pop.style.top = up ? '' : `${r.bottom + 6}px`;
    pop.style.bottom = up ? `${window.innerHeight - r.top + 6}px` : '';
  }

  function open(sel) {
    if (cur?.sel === sel) return close();
    close();
    if (sel.disabled || !sel.options.length || !sel.getClientRects().length) return;
    cur = { sel, items: [], active: 0 };
    sel.classList.add('xs-open');
    search.value = '';
    pop.classList.toggle('has-search', sel.options.length > 10);
    pop.hidden = false;
    render();
    cur.active = Math.max(0, cur.items.indexOf(sel.options[sel.selectedIndex]));
    place(); highlight();
    (sel.options.length > 10 ? search : pop).focus({ preventScroll: true });
  }

  function close(refocus) {
    if (!cur) return;
    const sel = cur.sel;
    sel.classList.remove('xs-open');
    pop.hidden = true; cur = null;
    if (refocus) sel.focus({ preventScroll: true });
  }

  function choose(o) {
    const sel = cur.sel;
    close(true);
    if (o.selected) return;
    sel.value = o.value;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Open on click instead of the plain Windows list.
  document.addEventListener('mousedown', e => {
    const sel = e.target.closest?.('select');
    if (sel && !sel.multiple && sel.size <= 1) { e.preventDefault(); sel.focus({ preventScroll: true }); open(sel); return; }
    if (cur && !pop.contains(e.target)) close();
  }, true);

  // Keyboard: open with Space, Enter, Alt+Down or the arrows, like a normal select.
  document.addEventListener('keydown', e => {
    const sel = e.target.tagName === 'SELECT' ? e.target : null;
    if (sel && !cur && [' ', 'Enter', 'ArrowDown', 'ArrowUp', 'F4'].includes(e.key)) { e.preventDefault(); open(sel); }
  }, true);

  pop.addEventListener('keydown', e => {
    if (!cur) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); cur.active = Math.min(cur.items.length - 1, cur.active + 1); highlight(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); cur.active = Math.max(0, cur.active - 1); highlight(); }
    else if (e.key === 'Home') { e.preventDefault(); cur.active = 0; highlight(); }
    else if (e.key === 'End') { e.preventDefault(); cur.active = cur.items.length - 1; highlight(); }
    else if (e.key === 'Enter' || (e.key === ' ' && e.target !== search)) { e.preventDefault(); if (cur.items[cur.active]) choose(cur.items[cur.active]); }
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close(true); }
  });
  pop.tabIndex = -1;
  search.addEventListener('input', () => { cur.active = 0; render(); });
  list.addEventListener('mousemove', e => { const it = e.target.closest('.xs-item[data-i]'); if (it && it.dataset.i !== '' && +it.dataset.i !== cur.active) { cur.active = +it.dataset.i; highlight(false); } });
  list.addEventListener('click', e => { const it = e.target.closest('.xs-item'); if (it && it.dataset.i !== '') choose(cur.items[+it.dataset.i]); });
  // The menu is pinned to the window: keep it with its select when the page scrolls.
  document.addEventListener('scroll', e => {
    if (!cur || pop.contains(e.target)) return;
    const r = cur.sel.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) close(); else place();
  }, true);
  window.addEventListener('resize', () => close());
  window.addEventListener('blur', () => close());
})();
