// Draws a tier list to a canvas for the "Save image" button. It uses the embedded portraits: browsers refuse to
// save a canvas with picture files on it when the page is opened straight from a downloaded folder.
const Export = (() => {
  const W = 1200, PAD = 28, LABEL = 118, CELL = 72, GAP = 6, SCALE = 2;
  const FRAME = { STR: '#d9443f', AGI: '#3fb556', INT: '#3f86ea', ALL: '#d0a647' };
  const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';
  async function picture(src) { const im = new Image(); im.src = src; await im.decode(); return im; }

  // Breaks text into lines that fit, shortening the last one allowed
  function wrap(g, text, width, max) {
    const lines = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (g.measureText(next).width <= width || !line) line = next;
      else { lines.push(line); line = word; }
    }
    lines.push(line);
    const out = lines.slice(0, max);
    if (lines.length > max) out[max - 1] += ` ${lines[max]}`;
    return out.map((l) => {
      if (g.measureText(l).width <= width) return l;
      while (l.length > 1 && g.measureText(`${l}…`).width > width) l = l.slice(0, -1);
      return `${l.trimEnd()}…`;
    });
  }

  async function draw(list, { names = false } = {}) {
    const pics = new Map(await Promise.all([...Core.ranked(list)].map(async (id) => [id, await picture(Data.embedded[Data.byId.get(id).slug])])));
    const nameH = names ? 28 : 0;
    const perRow = Math.floor((W - PAD * 2 - LABEL - GAP) / (CELL + GAP));
    const height = (r) => Math.max(1, Math.ceil(r.items.length / perRow)) * (CELL + nameH + GAP) + GAP;
    const headH = 86, footH = 44;
    const H = headH + list.rows.reduce((n, r) => n + height(r) + 4, 0) + footH;

    const canvas = document.createElement('canvas');
    canvas.width = W * SCALE; canvas.height = H * SCALE;
    const g = canvas.getContext('2d');
    g.scale(SCALE, SCALE);
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#0b1823'; g.fillRect(0, 0, W, H);
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#eef4f8'; g.font = `700 32px ${FONT}`;
    g.fillText(wrap(g, list.title || 'Tier list', W - PAD * 2 - (list.author ? 280 : 0), 1)[0], PAD, 54);
    if (list.author) {
      g.textAlign = 'right'; g.fillStyle = '#9db3c2'; g.font = `400 18px ${FONT}`;
      g.fillText(wrap(g, `by ${list.author}`, 260, 1)[0], W - PAD, 53);
      g.textAlign = 'left';
    }

    let y = headH;
    for (const r of list.rows) {
      const h = height(r);
      g.fillStyle = '#132635'; g.fillRect(PAD, y, W - PAD * 2, h);
      g.fillStyle = r.color; g.fillRect(PAD, y, LABEL, h);
      g.fillStyle = '#10181f'; g.textAlign = 'center';
      let size = r.label.length <= 3 ? 34 : 20;
      g.font = `700 ${size}px ${FONT}`;
      const lines = wrap(g, r.label, LABEL - 14, Math.max(1, Math.floor(h / (size * 1.2))));
      lines.forEach((l, i) => g.fillText(l, PAD + LABEL / 2, y + h / 2 + size * 0.36 + (i - (lines.length - 1) / 2) * size * 1.15));
      r.items.forEach((id, i) => {
        const hero = Data.byId.get(id);
        const x = PAD + LABEL + GAP + (i % perRow) * (CELL + GAP), top = y + GAP + Math.floor(i / perRow) * (CELL + nameH + GAP);
        g.fillStyle = FRAME[hero.attr]; g.fillRect(x, top, CELL, CELL);
        g.drawImage(pics.get(id), x + 3, top + 3, CELL - 6, CELL - 6);
        if (names) {
          g.fillStyle = '#d5e0e8'; g.font = `400 11px ${FONT}`;
          wrap(g, hero.name, CELL + 2, 2).forEach((l, n) => g.fillText(l, x + CELL / 2, top + CELL + 12 + n * 12));
        }
      });
      g.textAlign = 'left';
      y += h + 4;
    }
    g.fillStyle = '#7f97a8'; g.font = `400 14px ${FONT}`;
    g.fillText(`Choice Battle ${Data.meta.version}`, PAD, H - 18);
    g.textAlign = 'right';
    g.fillText(new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }), W - PAD, H - 18);
    return canvas;
  }

  const toBlob = (canvas) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('The image could not be made'))), 'image/png'));
  return { draw, toBlob };
})();
