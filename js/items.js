// The item catalogue and the item pop-up used everywhere else
const Items = (() => {
  const { esc, $ } = UI;
  let text = '';
  const usedIn = new Map();   // item id -> items it is part of
  for (const i of Data.items) for (const r of new Set(i.recipe)) usedIn.set(r, [...(usedIn.get(r) || []), i.id]);

  const icon = (i) => `<img src="img/items/${i.icon}.webp" alt="" width="64" height="64">`;
  const button = (id) => { const i = Data.itemById.get(id); return `<button type="button" class="item" data-item="${esc(id)}" aria-label="${esc(i.name)}">${icon(i)}</button>`; };
  const gold = (i) => (i.cost ? `${i.cost.toLocaleString('en-US')} gold` : 'No price');
  const tip = (id) => { const i = Data.itemById.get(id); return `<strong>${esc(i.name)}</strong><span class="gold">${gold(i)}</span><p>${Core.gameText(i.text)}</p>`; };

  function open(id) {
    const i = Data.itemById.get(id);
    const fans = Data.heroes.filter((h) => Object.values(h.builds).some((b) => b.includes(id)));
    const parts = (title, ids) => (ids.length ? `<h3>${title}</h3><div class="build">${ids.map(button).join('')}</div>` : '');
    const d = UI.dialog(i.name, `<div class="item-info">${icon(i)}<div><p><span class="gold">${gold(i)}</span> <span class="muted">${esc(i.section)}</span></p><p>${Core.gameText(i.text)}</p></div></div>
      ${parts('Made from', i.recipe)}${parts('Used to make', usedIn.get(id) || [])}
      ${fans.length ? `<h3>Recommended for ${fans.length} ${fans.length === 1 ? 'character' : 'characters'}</h3><div class="build">${fans.map((h) => `<a href="#/c/${h.slug}" data-tip="${esc(h.name)}" aria-label="${esc(h.name)}">${UI.portrait(h)}</a>`).join('')}</div>` : ''}`);
    d.addEventListener('click', (e) => { if (e.target.closest('a,[data-item]')) d.close(); });
  }

  function show(el) {
    el.innerHTML = `<div class="browse"><div class="browse-head"><h1>Items</h1><input type="search" id="find" placeholder="Name or effect" aria-label="Search items" value="${esc(text)}"></div><div id="found"></div></div>`;
    const paint = () => {
      const words = Core.fold(text).split(/\s+/).filter(Boolean);
      const hit = Data.items.filter((i) => words.every((w) => Core.fold(`${i.name} ${Core.plainText(i.text)}`).includes(w)));
      const sections = [...new Set(Data.items.map((i) => i.section))];
      $('#found', el).innerHTML = sections.map((s) => [s, hit.filter((i) => i.section === s)]).filter(([, l]) => l.length).map(([s, l]) =>
        `<section class="panel wide"><h2>${esc(s)} <small>${l.length}</small></h2><div class="item-grid">${l.map((i) =>
          `<button type="button" class="item-card" data-item="${esc(i.id)}">${icon(i)}<span>${esc(i.name)}<small class="gold">${gold(i)}</small></span></button>`).join('')}</div></section>`).join('')
        || '<p class="empty">No items match. Try fewer words.</p>';
    };
    $('#find', el).addEventListener('input', (e) => { text = e.target.value; paint(); });
    paint();
  }

  document.addEventListener('click', (e) => { const b = e.target.closest('[data-item]'); if (b) open(b.dataset.item); });
  return { button, tip, open, show };
})();
