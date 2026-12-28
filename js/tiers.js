// The tier list maker. Lists live in this browser (localStorage); share links carry a whole list in the address.
const Tiers = (() => {
  const { esc, $, $$, toast, store } = UI;
  const KEY = 'choice.tierlists', PREFS = 'choice.prefs';
  const known = new Set(Data.heroes.map((h) => h.id));
  let saved, list, shared = false, selected = new Set(), past = [], future = [];
  let root = null, detach = null;
  const filter = { text: '', series: '', attr: '' };

  // ---------------------------------------------------------------- saved lists

  function load() {
    saved = store.get(KEY, null);
    if (!saved || !Array.isArray(saved.lists) || !saved.lists.length) { const l = Core.newList(); saved = { current: l.id, lists: [l] }; }
    // Characters a newer map version removed are dropped
    for (const l of saved.lists) for (const r of l.rows) r.items = r.items.filter((x) => known.has(x));
    list = saved.lists.find((l) => l.id === saved.current) || saved.lists[0];
    saved.current = list.id;
  }
  function persist() {
    const i = saved.lists.findIndex((l) => l.id === list.id);
    if (i < 0) saved.lists.unshift(list); else saved.lists[i] = list;
    saved.current = list.id;
    if (!store.set(KEY, saved)) toast('This browser is not saving changes. Copy a share link to keep your list.');
  }
  // Another tab may have saved since; take its version before changing anything
  addEventListener('storage', (e) => { if (e.key === KEY && !shared) { load(); past = []; future = []; if (root) paint(); } });

  function commit(next, { history = true } = {}) {
    if (history) { past.push(list); if (past.length > 100) past.shift(); future = []; }
    list = next;
    if (shared) {   // changing a friend's list makes a copy of your own
      shared = false;
      window.history.replaceState(null, '', '#/tiers');
      toast('Saved as your own copy');
    }
    persist();
    if (root) paint();
  }
  function step(from, to) {
    if (!from.length) return;
    to.push(list);
    list = { ...from.pop(), updated: Date.now() };
    persist();
    paint();
  }
  function open(l) { list = l; shared = false; past = []; future = []; selected.clear(); persist(); }

  function assign(ids, rowId, before = null) {
    commit(Core.place(list, ids, rowId, before));
    selected.clear();
    if (root) paint();
  }
  const rowOf = (id) => list.rows.find((r) => r.items.includes(id));

  // ---------------------------------------------------------------- drawing the page

  const chip = (id) => {
    const h = Data.byId.get(id);
    return `<button type="button" class="chip" data-id="${esc(id)}" data-tip="${esc(h.name)}" aria-label="${esc(h.name)}" aria-pressed="${selected.has(id)}">${UI.portrait(h)}</button>`;
  };

  function paint() {
    if (!root) return;
    $('#rows', root).innerHTML = list.rows.map((r) => `
      <div class="tier" data-row="${r.id}">
        <button type="button" class="tier-label ${r.label.length > 3 ? 'long' : ''}" style="background:${r.color}" data-edit="${r.id}" aria-label="Tier ${esc(r.label)}, edit"><span>${esc(r.label)}</span></button>
        <div class="tier-items" data-zone="${r.id}">${r.items.map(chip).join('')}<i data-end></i></div>
        <button type="button" class="icon-btn tier-edit" data-edit="${r.id}" aria-label="Edit tier ${esc(r.label)}" data-tip="Edit tier">✎</button>
      </div>`).join('');
    const banner = $('#shared', root);
    banner.hidden = !shared;
    for (const [id, v] of [['title', list.title], ['author', list.author]]) { const f = $(`#${id}`, root); if (f !== document.activeElement) f.value = v; }
    $('#undo', root).disabled = !past.length;
    $('#redo', root).disabled = !future.length;
    $('#add-row', root).hidden = list.rows.length >= Core.MAX_ROWS;
    paintPool();
    paintSelection();
  }

  function paintPool() {
    const done = Core.ranked(list), words = Core.fold(filter.text).split(/\s+/).filter(Boolean);
    const match = (h) => words.every((w) => h.search.includes(w)) && (!filter.series || h.series === filter.series) && (!filter.attr || h.attr === filter.attr);
    const left = Data.heroes.filter((h) => !done.has(h.id)), shown = left.filter(match);
    $('#left', root).textContent = left.length ? `${left.length} to rank` : 'Everyone is ranked';
    const groups = Data.meta.series.map((s) => [s, shown.filter((h) => h.series === s)]).filter(([, hs]) => hs.length);
    let html = groups.map(([s, hs]) => `<h3>${esc(s)}</h3><div class="pool-grid">${hs.map((h) => chip(h.id)).join('')}</div>`).join('');
    if (!html) {
      const placed = words.length ? Data.heroes.filter((h) => done.has(h.id) && match(h)).slice(0, 6) : [];
      html = `<p class="empty">${placed.length ? `Already ranked: ${placed.map((h) => `${esc(h.name)} (${esc(rowOf(h.id).label)})`).join(', ')}`
        : left.length ? 'No unranked characters match.' : 'All done. Save the image or share the link.'}</p>`;
    }
    $('#pool-list', root).innerHTML = html;
  }

  function paintSelection() {
    const bar = $('#selection', root), ids = [...selected];
    bar.hidden = !ids.length;
    root.classList.toggle('picking', ids.length > 0);
    for (const c of $$('.chip', root)) c.setAttribute('aria-pressed', selected.has(c.dataset.id));
    if (!ids.length) return;
    const one = ids.length === 1 && Data.byId.get(ids[0]);
    bar.innerHTML = `<strong>${one ? esc(one.name) : `${ids.length} selected`}</strong>
      <span class="to-tiers">${list.rows.map((r) => `<button type="button" style="background:${r.color}" data-to="${r.id}">${esc(r.label)}</button>`).join('')}</span>
      ${ids.some(rowOf) ? '<button type="button" class="btn small" data-to="">Unrank</button>' : ''}
      ${one ? `<a class="btn small" href="#/c/${one.slug}">Abilities</a>` : ''}
      <button type="button" class="icon-btn" data-deselect aria-label="Clear selection">✕</button>`;
  }

  // ---------------------------------------------------------------- dialogs

  function editRow(id) {
    const row = list.rows.find((r) => r.id === id);
    let color = row.color;
    const d = UI.dialog('Edit tier', `
      <form id="row-form"><label class="field">Name<input id="row-name" maxlength="24" value="${esc(row.label)}" autocomplete="off"></label>
      <div class="swatches" role="group" aria-label="Colour">${Core.ROW_COLORS.map((c) => `<button type="button" style="background:${c}" data-color="${c}" aria-label="${c}" aria-pressed="${c === color}"></button>`).join('')}</div>
      <div class="actions"><button type="button" class="btn" data-move="-1">Move up</button><button type="button" class="btn" data-move="1">Move down</button>
      <button type="button" class="btn danger" data-remove ${list.rows.length < 2 ? 'disabled' : ''}>Remove tier</button><button class="btn primary">Save</button></div></form>`);
    const edited = () => list.rows.map((r) => (r.id === id ? { ...r, label: $('#row-name', d).value.trim() || row.label, color } : r));
    const done = (rows) => { d.close(); commit({ ...list, rows, updated: Date.now() }); };
    $('#row-name', d).select();
    $('#row-form', d).addEventListener('submit', (e) => { e.preventDefault(); done(edited()); });
    d.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.color) { color = b.dataset.color; for (const s of $$('[data-color]', d)) s.setAttribute('aria-pressed', s === b); }
      if (b.dataset.move) {
        const rows = edited(), i = rows.findIndex((r) => r.id === id), j = i + Number(b.dataset.move);
        if (rows[j]) { [rows[i], rows[j]] = [rows[j], rows[i]]; }
        done(rows);
      }
      if ('remove' in b.dataset) { done(list.rows.filter((r) => r.id !== id)); toast(row.items.length ? 'Tier removed. Its characters are unranked again.' : 'Tier removed'); }
    });
  }

  function saveImage() {
    const prefs = store.get(PREFS, {});
    const d = UI.dialog('Save as image', `<div class="preview" id="preview"><p class="empty">Drawing…</p></div>
      <div class="actions"><label class="check"><input type="checkbox" id="names" ${prefs.names ? 'checked' : ''}> Show names</label>
      <button type="button" class="btn" id="copy-image" disabled>Copy image</button><button type="button" class="btn primary" id="download" disabled>Download PNG</button></div>`, { wide: true });
    let blob, url, turn = 0;
    const draw = async () => {
      const mine = ++turn, names = $('#names', d).checked;
      try {
        const b = await Export.toBlob(await Export.draw(list, { names }));
        if (mine !== turn || !d.isConnected) return;
        blob = b;
        if (url) URL.revokeObjectURL(url);
        url = URL.createObjectURL(b);
        $('#preview', d).innerHTML = `<img src="${url}" alt="Your tier list">`;
        for (const x of ['#download', '#copy-image']) $(x, d).disabled = false;
      } catch (e) { $('#preview', d).innerHTML = `<p class="empty">${esc(e.message)}. Reload the page and try again.</p>`; }
    };
    $('#names', d).addEventListener('change', () => { store.set(PREFS, { ...store.get(PREFS, {}), names: $('#names', d).checked }); draw(); });
    $('#download', d).addEventListener('click', () => {
      const a = document.createElement('a');
      a.href = url;
      a.download = `${Core.fold(list.title).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'choice-tier-list'}.png`;
      a.click();
      toast('Image downloaded');
    });
    $('#copy-image', d).addEventListener('click', async () => {
      try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast('Image copied. Paste it into a chat.'); } catch { toast('This browser can’t copy images. Use Download PNG.'); }
    });
    d.addEventListener('close', () => url && URL.revokeObjectURL(url));
    draw();
  }

  async function share() {
    const link = `${location.href.split('#')[0]}#/list/${Core.encodeList(list)}`;
    if (await UI.copyText(link)) toast('Link copied. Anyone who opens it can make their own version.');
    else UI.dialog('Share link', `<p>Copy this address:</p><textarea readonly rows="5">${esc(link)}</textarea>`);
  }

  function myLists() {
    const row = (l) => `<li><button type="button" class="list-open" data-open="${l.id}" ${l.id === list.id && !shared ? 'aria-current="true"' : ''}><strong>${esc(l.title || 'Untitled')}</strong>
      <span>${Core.ranked(l).size} ranked, ${new Date(l.updated).toLocaleDateString()}</span></button>
      <button type="button" class="btn small" data-copy="${l.id}">Duplicate</button><button type="button" class="btn small danger" data-delete="${l.id}">Delete</button></li>`;
    const d = UI.dialog('My lists', `<ul class="my-lists">${saved.lists.map(row).join('')}</ul><div class="actions"><button type="button" class="btn primary" data-new>New list</button></div>`);
    const go = (l) => { open(l); d.close(); location.hash = '#/tiers'; paint(); };
    d.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const find = (id) => saved.lists.find((l) => l.id === id);
      if (b.dataset.open) go(find(b.dataset.open));
      else if ('new' in b.dataset) go(Core.newList(undefined, list.author));
      else if (b.dataset.copy) { const l = find(b.dataset.copy); go({ ...structuredClone(l), id: Core.newList().id, title: `${l.title} (copy)`.slice(0, 80), updated: Date.now() }); } else if (b.dataset.delete) {
        if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Really delete?'; return; }
        saved.lists = saved.lists.filter((l) => l.id !== b.dataset.delete);
        if (!saved.lists.length) saved.lists = [Core.newList()];
        if (!find(list.id) && !shared) open(saved.lists[0]); else store.set(KEY, saved);
        b.closest('li').remove();
        paint();
      }
    });
  }

  // ---------------------------------------------------------------- the page

  function show(el, code) {
    if (code) {
      const l = Core.decodeList(code, known);
      if (l) { list = l; shared = true; past = []; future = []; selected.clear(); } else { toast('That share link is damaged. Ask for it again.'); location.replace('#/tiers'); return; }
    } else if (shared) { shared = false; load(); past = []; future = []; }

    el.innerHTML = `<div class="tiers-page">
      <section class="board" aria-label="Tier list">
        <p class="banner" id="shared" hidden>You are looking at a shared list. Move anything to make your own copy. <button type="button" class="btn small" data-act="keep">Keep a copy</button> <a class="btn small" href="#/tiers">Back to mine</a></p>
        <div class="board-head">
          <input id="title" aria-label="List title" maxlength="80" placeholder="Name your list" autocomplete="off">
          <label class="by">by <input id="author" aria-label="Your name" maxlength="40" placeholder="your name" autocomplete="off"></label>
        </div>
        <div class="toolbar">
          <button type="button" class="btn primary" data-act="image">Save image</button>
          <button type="button" class="btn" data-act="share">Copy share link</button>
          <button type="button" class="btn" data-act="lists">My lists</button>
          <span class="gap"></span>
          <button type="button" class="btn" data-act="undo" id="undo">Undo</button>
          <button type="button" class="btn" data-act="redo" id="redo">Redo</button>
          <button type="button" class="btn" data-act="clear">Clear</button>
        </div>
        <div id="rows"></div>
        <button type="button" class="btn add-row" data-act="add" id="add-row">Add a tier</button>
      </section>
      <aside class="pool" data-zone="pool" data-sorted="no" aria-label="Unranked characters">
        <div class="pool-head">
          <h2 id="left"></h2>
          <p class="hint">Drag characters into a tier, or click a few and then click the tier.</p>
          <input type="search" id="find" placeholder="Find a character" aria-label="Find a character" value="${esc(filter.text)}">
          <div class="pool-filters">
            <select id="series" aria-label="Series"><option value="">All series</option>${Data.meta.series.map((s) => `<option ${s === filter.series ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
            ${UI.chips('attr', [['STR', 'STR', 'STR'], ['AGI', 'AGI', 'AGI'], ['INT', 'INT', 'INT']], filter.attr)}
          </div>
        </div>
        <div id="pool-list"></div>
      </aside>
      <div id="selection" class="selection" role="toolbar" aria-label="Selected characters" hidden></div>
    </div>`;
    root = el.firstElementChild;

    const text = (id, key) => {
      let before = null;
      const f = $(id, root);
      f.addEventListener('focus', () => { before = list; });
      f.addEventListener('input', () => commit({ ...list, [key]: f.value, updated: Date.now() }, { history: false }));
      f.addEventListener('change', () => { if (before && before[key] !== list[key]) { past.push(before); before = list; paint(); } });
      f.addEventListener('keydown', (e) => { if (e.key === 'Enter') f.blur(); });
    };
    text('#title', 'title');
    text('#author', 'author');
    $('#find', root).addEventListener('input', (e) => { filter.text = e.target.value; paintPool(); });
    $('#series', root).addEventListener('change', (e) => { filter.series = e.target.value; paintPool(); });

    root.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (act) { actions[act.dataset.act](); return; }
      const to = e.target.closest('[data-to]');
      if (to) { assign([...selected], to.dataset.to || null); return; }
      if (e.target.closest('[data-deselect]')) { selected.clear(); paintSelection(); return; }
      const f = e.target.closest('[data-filter]');
      if (f) {
        filter.attr = filter.attr === f.dataset.value ? '' : f.dataset.value;
        for (const b of $$('[data-filter]', root)) b.setAttribute('aria-pressed', b.dataset.value === filter.attr);
        paintPool();
        return;
      }
      const c = e.target.closest('.chip');
      if (c) { const id = c.dataset.id; if (!selected.delete(id)) selected.add(id); paintSelection(); return; }
      const edit = e.target.closest('.tier-edit');
      const tier = e.target.closest('.tier');
      if (tier && selected.size && !edit) { assign([...selected], tier.dataset.row); return; }
      const label = e.target.closest('[data-edit]');
      if (label) editRow(label.dataset.edit);
    });

    if (detach) detach();
    detach = Drag.attach(root, {
      chip: '.chip', zone: '[data-zone]', panel: '.pool',
      start: (id) => {
        if (!selected.has(id)) { selected.clear(); paintSelection(); return [id]; }
        return $$('.chip', root).map((c) => c.dataset.id).filter((x) => selected.has(x));
      },
      drop: (ids, zone, before) => {
        const rowId = zone.dataset.zone === 'pool' ? null : zone.dataset.zone;
        if (!rowId && !ids.some(rowOf)) { selected.clear(); paintSelection(); return; }
        assign(ids, rowId, before);
      },
    });
    paint();
  }

  const actions = {
    image: saveImage,
    share,
    lists: myLists,
    undo: () => step(past, future),
    redo: () => step(future, past),
    keep: () => commit(list, { history: false }),
    clear: () => {
      if (!Core.ranked(list).size) return;
      commit({ ...list, rows: list.rows.map((r) => ({ ...r, items: [] })), updated: Date.now() });
      toast('Cleared. Undo brings it back.');
    },
    add: () => {
      const color = Core.ROW_COLORS.find((c) => !list.rows.some((r) => r.color === c)) || Core.ROW_COLORS[0];
      const row = Core.newRow('New', color);
      commit({ ...list, rows: [...list.rows, row], updated: Date.now() });
      editRow(row.id);
    },
  };

  addEventListener('keydown', (e) => {
    if (!root || !root.isConnected || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'y')) { e.preventDefault(); actions[k === 'y' || e.shiftKey ? 'redo' : 'undo'](); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || !selected.size) return;
    if (/^[1-9]$/.test(e.key) && list.rows[e.key - 1]) assign([...selected], list.rows[e.key - 1].id);
    else if (k === 'delete' || k === 'backspace' || e.key === '0') assign([...selected], null);
    else if (k === 'escape') { selected.clear(); paintSelection(); }
  });

  load();
  return {
    show,
    hide() { if (detach) { detach(); detach = null; } root = null; selected.clear(); },
    // For the rank buttons on a character's page: always your own list, never a shared one
    rows: () => (shared ? saved.lists.find((l) => l.id === saved.current) : list).rows,
    rank(id, rowId) { if (shared) { shared = false; load(); past = []; future = []; } assign([id], rowId); },
  };
})();
