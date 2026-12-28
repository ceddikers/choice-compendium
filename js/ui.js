// Helpers every page uses, and the indexed game data
const Data = (() => {
  const heroes = window.CHOICE_CHARACTERS, items = window.CHOICE_ITEMS, meta = window.CHOICE_META;
  const byId = new Map(heroes.map((h) => [h.id, h]));
  const bySlug = new Map(heroes.map((h) => [h.slug, h]));
  const itemById = new Map(items.map((i) => [i.id, i]));
  const ATTR = { STR: 'Strength', AGI: 'Agility', INT: 'Intelligence', ALL: 'Any attribute' };
  // All portraits arrive in one file as embedded pictures; each gets a short address to use in <img>
  const embedded = window.CHOICE_PORTRAITS;
  const face = (h) => (h.face ||= URL.createObjectURL(new Blob([Uint8Array.from(atob(embedded[h.slug].split(',')[1]), (c) => c.charCodeAt(0))], { type: 'image/webp' })));
  for (const h of heroes) h.search = Core.fold([h.name, h.title, h.series, ...h.roles].join(' '));
  return { heroes, items, meta, byId, bySlug, itemById, ATTR, face, embedded };
})();

const UI = (() => {
  const esc = Core.escapeHtml;
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

  let toastTimer;
  function toast(text) {
    const t = $('#toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  const portrait = (h, cls = '') => `<img class="portrait ${h.attr} ${cls}" src="${Data.face(h)}" alt="" width="64" height="64" draggable="false">`;

  // A row of on/off filter buttons; `value` is the active one or ''
  const chips = (name, options, value) => `<div class="filters" role="group" aria-label="${esc(name)}">${options.map(([v, label, cls]) =>
    `<button type="button" class="filter ${cls || ''}" data-filter="${esc(name)}" data-value="${esc(v)}" aria-pressed="${v === value}">${esc(label)}</button>`).join('')}</div>`;

  // Opens a <dialog>; removed again when it closes
  function dialog(title, body, { wide = false, onClose } = {}) {
    const d = document.createElement('dialog');
    if (wide) d.className = 'wide';
    d.innerHTML = `<div class="dialog-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">✕</button></div><div class="dialog-body">${body}</div>`;
    document.body.append(d);
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
    d.addEventListener('close', () => { d.remove(); onClose && onClose(); });
    d.showModal();
    return d;
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* no permission, or opened from a file */ }
    const box = document.createElement('textarea');
    box.value = text;
    box.style.cssText = 'position:fixed;opacity:0';
    (document.querySelector('dialog[open]') || document.body).append(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    return ok;
  }

  const store = {
    get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
  };

  return { esc, $, $$, toast, portrait, chips, dialog, copyText, store };
})();
