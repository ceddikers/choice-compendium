// Address -> page, and the hover labels
(() => {
  const view = document.getElementById('view');
  document.getElementById('version').textContent = `Map ${Data.meta.version}`;

  function route(first) {
    const [, page = 'tiers', arg] = location.hash.split('/');
    hideTip();
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    Tiers.hide();
    document.title = 'Choice Battle compendium';
    if (page === 'characters') Characters.showAll(view);
    else if (page === 'c') Characters.show(view, arg);
    else if (page === 'items') Items.show(view);
    else Tiers.show(view, page === 'list' ? arg : null);
    const tab = page === 'c' ? 'characters' : page === 'list' || !['characters', 'items'].includes(page) ? 'tiers' : page;
    for (const a of document.querySelectorAll('[data-tab]')) {
      if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    if (first !== true) { scrollTo(0, 0); view.focus({ preventScroll: true }); }
  }
  addEventListener('hashchange', route);

  // One floating label for everything with data-tip (text) or data-item (full item card)
  const tip = document.createElement('div');
  tip.id = 'tip';
  tip.hidden = true;
  let owner = null;
  function hideTip() { owner = null; tip.hidden = true; }
  function showTip(el) {
    owner = el;
    tip.className = el.dataset.item ? 'rich' : '';
    if (el.dataset.item) tip.innerHTML = Items.tip(el.dataset.item); else tip.textContent = el.dataset.tip;
    (el.closest('dialog') || document.body).append(tip);   // a modal dialog covers anything outside it
    tip.hidden = false;
    const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
    const above = r.top - t.height - 8, below = r.bottom + 8;
    const y = above > 4 ? above : below + t.height < innerHeight ? below : Math.max(4, innerHeight - t.height - 4);
    tip.style.left = `${Math.min(Math.max(6, r.left + r.width / 2 - t.width / 2), innerWidth - t.width - 6)}px`;
    tip.style.top = `${y}px`;
  }
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const el = e.target.closest('[data-tip], [data-item]:not(.item-card)');
    if (el === owner) return;
    if (el && !document.body.classList.contains('dragging')) showTip(el); else hideTip();
  });
  document.addEventListener('focusin', (e) => { const el = e.target.closest('[data-tip], .item'); if (el && el.matches(':focus-visible')) showTip(el); else hideTip(); });
  for (const k of ['pointerdown', 'scroll']) addEventListener(k, hideTip, true);

  route(true);
})();
