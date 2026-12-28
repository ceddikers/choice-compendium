// The character browser and each character's page
const Characters = (() => {
  const { esc, $, $$, toast } = UI;
  const filter = { text: '', attr: '', role: '' };
  const deep = new Map();   // character -> everything its abilities say, for the "also search abilities" part

  const abilityText = (h) => {
    if (!deep.has(h)) deep.set(h, Core.fold(h.abilities.flatMap((a) => [a, ...a.forms]).map((a) => `${a.name} ${Core.plainText(a.text)}`).join(' ')));
    return deep.get(h);
  };

  function showAll(el) {
    el.innerHTML = `<div class="browse">
      <div class="browse-head"><h1>Characters</h1>
        <input type="search" id="find" placeholder="Name, series, role, or an effect like “stun”" aria-label="Search characters" value="${esc(filter.text)}">
        ${UI.chips('attr', [['STR', 'Strength', 'STR'], ['AGI', 'Agility', 'AGI'], ['INT', 'Intelligence', 'INT']], filter.attr)}
        ${UI.chips('role', Data.meta.roles.map((r) => [r, r]), filter.role)}
      </div><div id="found"></div></div>`;
    const paint = () => {
      const words = Core.fold(filter.text).split(/\s+/).filter(Boolean);
      const base = Data.heroes.filter((h) => (!filter.attr || h.attr === filter.attr) && (!filter.role || h.roles.includes(filter.role)));
      const byName = base.filter((h) => words.every((w) => h.search.includes(w)));
      const names = new Set(byName);
      const byEffect = words.length ? base.filter((h) => !names.has(h) && words.every((w) => h.search.includes(w) || abilityText(h).includes(w))) : [];
      const card = (h) => `<a class="card" href="#/c/${h.slug}">${UI.portrait(h)}<span>${esc(h.name)}</span></a>`;
      const panel = (title, hs, cls = '') => `<section class="panel ${cls}"><h2>${esc(title)} <small>${hs.length}</small></h2><div class="cards">${hs.map(card).join('')}</div></section>`;
      let html = Data.meta.series.map((s, i) => [s, byName.filter((h) => h.series === s), i]).filter(([, hs]) => hs.length)
        .map(([s, hs, i]) => panel(s, hs, `series-${i}`)).join('');
      html = html && `<div class="panels">${html}</div>`;
      if (byEffect.length) html += panel(`Abilities mention “${filter.text.trim()}”`, byEffect, 'wide');
      $('#found', el).innerHTML = html || '<p class="empty">No characters match. Try fewer words or clear a filter.</p>';
    };
    $('#find', el).addEventListener('input', (e) => { filter.text = e.target.value; paint(); });
    $('.browse-head', el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-filter]');
      if (!b) return;
      const k = b.dataset.filter;
      filter[k] = filter[k] === b.dataset.value ? '' : b.dataset.value;
      for (const x of $$(`[data-filter="${k}"]`, el)) x.setAttribute('aria-pressed', x.dataset.value === filter[k]);
      paint();
    });
    paint();
  }

  const ability = (a, form = false) => `<div class="ability ${form ? 'form' : ''}">
      <img src="img/abilities/${a.icon}.webp" alt="" width="64" height="64">
      <div><h3><kbd>${esc(a.key)}</kbd> ${esc(a.name)}${a.mana.length ? ` <span class="mana">${[...new Set(a.mana)].join(' / ')} mana</span>` : ''}</h3>
      ${Core.abilityHtml(a.text)}
      ${!form && a.forms.length ? `<details ${a.forms.length < 4 ? 'open' : ''}><summary>${a.forms.length === 1 ? 'Follow-up or other form' : `${a.forms.length} follow-ups and other forms`}</summary>${a.forms.map((f) => ability(f, true)).join('')}</details>` : ''}</div></div>`;

  function show(el, slug) {
    const h = Data.bySlug.get(slug);
    if (!h) { el.innerHTML = '<p class="empty">There is no character here. <a href="#/characters">See all characters</a></p>'; return; }
    document.title = `${h.name}, Choice Battle compendium`;
    const i = Data.heroes.indexOf(h), n = Data.heroes.length, prev = Data.heroes[(i + n - 1) % n], next = Data.heroes[(i + 1) % n];
    const s = h.stats, grow = ([base, plus]) => `${base} <small>+${plus} per level</small>`;
    const cell = (label, value, cls = '') => `<div class="${cls}"><dt>${label}</dt><dd>${value}</dd></div>`;
    const { owner, repo, branch } = window.CHOICE_CONFIG, file = `notes/${h.slug}.md`;
    el.innerHTML = `<article class="hero">
      <nav class="around"><a href="#/characters">All characters</a><span class="gap"></span><a href="#/c/${prev.slug}">← ${esc(prev.name)}</a><a href="#/c/${next.slug}">${esc(next.name)} →</a></nav>
      <header>${UI.portrait(h, 'big')}<div><h1>${esc(h.name)}</h1>
        <p class="sub">${[h.title !== h.name && h.title, h.series, Data.ATTR[h.attr]].filter(Boolean).map(esc).join(' · ')}</p>
        <p class="roles">${h.roles.map((r) => `<span>${esc(r)}</span>`).join('')}</p>
        <button type="button" class="btn small show-model" id="show-model">Show 3D model</button></div>
        <div class="rank" id="rank"></div></header>
      ${h.about ? `<p class="about">${Core.gameText(h.about)}</p>` : ''}
      <dl class="stats">${cell('Strength', grow(s.str), h.attr === 'STR' ? 'main STR' : '')}${cell('Agility', grow(s.agi), h.attr === 'AGI' ? 'main AGI' : '')}${cell('Intelligence', grow(s.int), h.attr === 'INT' ? 'main INT' : '')}
        ${cell('Base attack', `${s.dmg[0]}–${s.dmg[1]}`)}${cell('Attack range', s.range)}${cell('Attack interval', `${s.cooldown} s`)}${cell('Move speed', s.speed)}${cell('Armor', s.armor)}</dl>
      <div class="hero-cols"><section><h2>Abilities</h2>${h.abilities.map((a) => ability(a)).join('')}</section>
      <aside>
        <section><h2>Notes</h2><div id="notes" class="notes"></div>
          <a class="btn small" target="_blank" rel="noopener" href="https://github.com/${esc(owner)}/${esc(repo)}/edit/${esc(branch)}/${file}">Edit notes on GitHub</a></section>
        <section><h2>Recommended items</h2>${h.style ? `<p class="muted">Plays for: ${esc(h.style.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase()))}</p>` : ''}
          ${Object.entries(h.builds).map(([label, ids]) => `<h3>${esc(label)}</h3><div class="build">${ids.map(Items.button).join('')}</div>`).join('')}
          <p class="muted">From the guides built into the map.</p></section>
      </aside></div></article>`;
    $('#show-model', el).addEventListener('click', () => Viewer.open(h));
    paintRank(el, h);
    loadNotes($('#notes', el), file);
  }

  function paintRank(el, h) {
    const box = $('#rank', el);
    const now = Tiers.rows().find((r) => r.items.includes(h.id));
    box.innerHTML = `<span>${now ? 'Your rank' : 'Rank in your list'}</span><div class="to-tiers">${Tiers.rows().map((r) =>
      `<button type="button" style="background:${r.color}" data-row="${r.id}" aria-pressed="${r === now}">${esc(r.label)}</button>`).join('')}</div>`;
    box.onclick = (e) => {
      const b = e.target.closest('[data-row]');
      if (!b) return;
      const off = now && b.dataset.row === now.id;
      Tiers.rank(h.id, off ? null : b.dataset.row);
      toast(off ? `${h.name} is unranked` : `${h.name} moved to ${b.textContent}`);
      paintRank(el, h);
    };
  }

  async function loadNotes(box, file) {
    let html = '';
    try {
      const r = await fetch(file, { cache: 'no-cache' });
      if (!r.ok) throw new Error(r.status);
      html = Core.notesHtml(await r.text());
    } catch {
      if (box.isConnected) box.innerHTML = `<p class="muted">${location.protocol === 'file:' ? 'Notes only load on the website, not from a downloaded copy.' : 'Notes could not be loaded.'}</p>`;
      return;
    }
    if (box.isConnected) box.innerHTML = html || '<p class="muted">No notes yet. Add tips, combos or matchups for everyone.</p>';
  }

  return { showAll, show };
})();
