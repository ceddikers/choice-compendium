// Logic with no page in it: tier list data, share links, game text and notes. Tested by tests/core.test.js.
(function (root) {
  const DEFAULT_ROWS = [
    ['SS', '#ff5d62'], ['S', '#ff8f54'], ['A', '#ffbe55'], ['B', '#f7e463'],
    ['C', '#b4e06c'], ['D', '#6fd09a'], ['F', '#86acd8'],
  ];
  const ROW_COLORS = [...DEFAULT_ROWS.map((r) => r[1]), '#b79bea', '#e88fc4', '#a9b4c0'];
  const MAX_ROWS = 14;

  const uid = () => Math.random().toString(36).slice(2, 10);
  const newRow = (label, color, items = []) => ({ id: uid(), label, color, items });
  function newList(title = 'My Choice tier list', author = '') {
    return { id: uid(), title, author, rows: DEFAULT_ROWS.map(([l, c]) => newRow(l, c)), updated: Date.now() };
  }

  // Moves ids into a row (rowId null = back to unranked) before `beforeId`, or at the end
  function place(list, ids, rowId, beforeId = null) {
    const moving = new Set(ids);
    const rows = list.rows.map((r) => {
      let items = r.items.filter((x) => !moving.has(x));
      if (r.id === rowId) {
        // When the marker itself is being moved, use the next chip that is staying
        let at = -1;
        for (let i = beforeId == null ? -1 : r.items.indexOf(beforeId); i >= 0 && i < r.items.length; i++) {
          if (!moving.has(r.items[i])) { at = items.indexOf(r.items[i]); break; }
        }
        items = at < 0 ? [...items, ...ids] : [...items.slice(0, at), ...ids, ...items.slice(at)];
      }
      return { ...r, items };
    });
    return { ...list, rows, updated: Date.now() };
  }

  const ranked = (list) => new Set(list.rows.flatMap((r) => r.items));

  // ---- share links: the whole list travels in the address, so nothing is stored on a server

  function toBase64Url(str) {
    let bin = '';
    for (const b of new TextEncoder().encode(str)) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromBase64Url(s) {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }
  // Character ids are always four characters long, so a row is just its ids joined together
  function encodeList(list) {
    return toBase64Url(JSON.stringify([1, list.title, list.author, list.rows.map((r) => [r.label, r.color.slice(1), r.items.join('')])]));
  }
  function decodeList(code, knownIds) {
    try {
      const [version, title, author, rows] = JSON.parse(fromBase64Url(code));
      if (version !== 1 || !Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS) return null;
      const seen = new Set();
      const list = newList(String(title).slice(0, 80), String(author).slice(0, 40));
      list.rows = rows.map(([label, color, ids]) => {
        const items = (String(ids).match(/.{4}/g) || []).filter((x) => knownIds.has(x) && !seen.has(x) && seen.add(x));
        return newRow(String(label).slice(0, 24), /^[0-9a-f]{6}$/i.test(color) ? `#${color}` : ROW_COLORS[0], items);
      });
      return list;
    } catch { return null; }
  }

  // ---- text

  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Warcraft text -> lines of coloured pieces. |cAARRGGBB starts a colour, |r ends it, and it may span lines.
  function gameLines(text) {
    const lines = [[]];
    let color = null;
    for (const part of text.split(/(\|c[0-9a-f]{8}|\|r|\n)/i)) {
      if (/^\|c/i.test(part) && part.length === 10) color = part.slice(4).toLowerCase();
      else if (/^\|r$/i.test(part)) color = null;
      else if (part === '\n') lines.push([]);
      else if (part) lines[lines.length - 1].push([part, color]);
    }
    const blank = (l) => !l.some(([t]) => t.trim());
    return lines.filter((l, n) => !blank(l) || (n && n < lines.length - 1 && !blank(lines[n - 1])));
  }
  const piece = ([t, color]) => (color ? `<span style="color:#${readable(color)}">${escapeHtml(t)}</span>` : escapeHtml(t));
  const gameText = (text) => gameLines(text).map((l) => l.map(piece).join('')).join('<br>');

  // Ability text ends in "Damage: ...", "Range: ..." lines written in one colour. Those become a list of label and
  // value; everything else stays as sentences, in the original order.
  function abilityHtml(text) {
    const out = [];
    for (const line of gameLines(text)) {
      const plain = line.map(([t]) => t).join('').trim();
      const stat = line.length && line.find(([t]) => t.trim()) && line.find(([t]) => t.trim())[1] && plain.match(/^([^:.•]{2,42}):\s*(?=\S)/);
      const last = out[out.length - 1];
      if (stat) {
        // Cut the label off the front of the coloured pieces; the shared base colour adds nothing to a value
        const base = line.find(([t]) => t.trim())[1];
        let skip = line.map(([t]) => t).join('').indexOf(':') + 1;
        const value = line.map(([t, c]) => { const rest = t.slice(skip); skip = Math.max(0, skip - t.length); return [rest, c === base ? null : c]; }).filter(([t]) => t);
        const html = `<div><dt>${escapeHtml(stat[1])}</dt><dd>${value.map(piece).join('').trim()}</dd></div>`;
        if (last && last.stats) last.html += html; else out.push({ stats: true, html });
      } else if (plain) {
        if (last && !last.stats && !last.ended) last.html += `<br>${line.map(piece).join('')}`; else out.push({ html: line.map(piece).join('') });
      } else if (last) last.ended = true;
    }
    return out.map((b) => (b.stats ? `<dl class="numbers">${b.html}</dl>` : `<p>${b.html}</p>`)).join('');
  }
  // A few tooltips use dark colours meant for the game's own background; lift those until they read on ours
  function readable(hex) {
    let c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const lum = (v) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    for (let i = 0; i < 12 && lum(c) < 120; i++) c = c.map((v) => Math.round(v + (255 - v) * 0.12));
    return c.map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  const plainText = (text) => text.replace(/\|c[0-9a-f]{8}|\|r/gi, '');

  // The small part of Markdown the notes use. Everything is escaped first, so notes cannot inject markup.
  function notesHtml(md) {
    const inline = (s) => escapeHtml(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    const out = [];
    let heading = null, block = null;
    const flush = () => {
      if (block) {
        if (heading) { out.push(`<h4>${inline(heading)}</h4>`); heading = null; }
        out.push(block.list ? `<ul>${block.lines.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>` : `<p>${block.lines.map(inline).join('<br>')}</p>`);
      }
      block = null;
    };
    for (const raw of md.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
      const line = raw.trim();
      const h = line.match(/^#{1,6}\s+(.*)/), li = line.match(/^[-*]\s+(.*)/);
      if (!line) flush();
      else if (h) { flush(); heading = h[1]; }   // a heading with nothing under it is dropped
      else {
        if (!block || block.list !== !!li) { flush(); block = { list: !!li, lines: [] }; }
        block.lines.push(li ? li[1] : line);
      }
    }
    flush();
    return out.join('');
  }

  const fold = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  const api = { DEFAULT_ROWS, ROW_COLORS, MAX_ROWS, newRow, newList, place, ranked, encodeList, decodeList, escapeHtml, gameText, abilityHtml, plainText, notesHtml, fold };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Core = api;
})(typeof window === 'undefined' ? globalThis : window);
