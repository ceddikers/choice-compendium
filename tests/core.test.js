// node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../js/core.js');

const root = path.join(__dirname, '..');
global.window = {};
for (const f of ['characters', 'items', 'portraits', 'meta']) require(`../data/${f}.js`);
const { CHOICE_CHARACTERS: heroes, CHOICE_ITEMS: items, CHOICE_PORTRAITS: portraits, CHOICE_META: meta } = window;
const items0 = (l, n) => l.rows[n].items;

test('placing characters moves them, keeps order and never duplicates', () => {
  let l = C.newList();
  const [ss, s] = l.rows.map((r) => r.id);
  l = C.place(l, ['aaaa', 'bbbb', 'cccc'], ss);
  l = C.place(l, ['dddd'], ss, 'bbbb');
  assert.deepEqual(items0(l, 0), ['aaaa', 'dddd', 'bbbb', 'cccc']);
  l = C.place(l, ['cccc'], ss, 'aaaa');
  assert.deepEqual(items0(l, 0), ['cccc', 'aaaa', 'dddd', 'bbbb']);
  l = C.place(l, ['aaaa', 'bbbb'], s);
  assert.deepEqual([items0(l, 0), items0(l, 1)], [['cccc', 'dddd'], ['aaaa', 'bbbb']]);
  l = C.place(l, ['aaaa'], null);
  assert.deepEqual([...C.ranked(l)], ['cccc', 'dddd', 'bbbb']);
});

test('dropping a selection onto one of its own members keeps its spot', () => {
  let l = C.newList();
  const ss = l.rows[0].id;
  l = C.place(l, ['aaaa', 'bbbb', 'cccc', 'dddd'], ss);
  assert.deepEqual(items0(C.place(l, ['bbbb'], ss, 'bbbb'), 0), ['aaaa', 'bbbb', 'cccc', 'dddd']);
  assert.deepEqual(items0(C.place(l, ['bbbb', 'cccc'], ss, 'bbbb'), 0), ['aaaa', 'bbbb', 'cccc', 'dddd']);
  assert.deepEqual(items0(C.place(l, ['dddd'], ss, 'dddd'), 0), ['aaaa', 'bbbb', 'cccc', 'dddd']);
});

test('share links bring back every character, label and colour', () => {
  let l = C.newList('Tièr – 最強', 'Ced');
  heroes.forEach((h, i) => { l = C.place(l, [h.id], l.rows[i % l.rows.length].id); });
  const known = new Set(heroes.map((h) => h.id));
  const code = C.encodeList(l);
  assert.match(code, /^[\w-]+$/);
  assert.ok(code.length < 2000, `link is ${code.length} long`);
  const back = C.decodeList(code, known);
  const shape = (x) => [x.title, x.author, x.rows.map((r) => [r.label, r.color, r.items])];
  assert.deepEqual(shape(back), shape(l));
});

test('bad share links are refused, unknown and repeated characters dropped', () => {
  const known = new Set(['H02F']);
  for (const bad of ['', '%%%', 'abc', C.encodeList({ title: '', author: '', rows: [] })]) assert.equal(C.decodeList(bad, known), null);
  const l = C.newList();
  l.rows[0].items = ['H02F', 'ZZZZ', 'H02F'];
  assert.deepEqual(C.decodeList(C.encodeList(l), known).rows[0].items, ['H02F']);
});

test('game text turns colour codes into balanced spans and escapes the rest', () => {
  const h = C.gameText('a <b> |cFF00A5FFDamage: |c00FF5555STR|r x\ny');
  assert.equal((h.match(/<span/g) || []).length, (h.match(/<\/span>/g) || []).length);
  assert.ok(h.includes('&lt;b&gt;') && h.includes('<br>') && !h.includes('|'));
});

test('gaps made of colour codes collapse to one blank line', () => {
  assert.equal(C.gameText('One.\n\n|cFF00A5FF\n\nTwo|r\n'), 'One.<br><br><span style="color:#1fafff">Two</span>'.replace('1fafff', C.gameText('|cff00a5ffx').match(/#(\w+)/)[1]));
});

test('stat lines become label and value, sentences stay, nothing is lost', () => {
  const h = C.abilityHtml('He jumps: far.\n\n|cFF00A5FF\nDamage: 2/3*|r|c00FF5555STR|r|cFF00A5FF + 50\nRange: 900|r\nThen lands.');
  assert.equal(h.replace(/ style="[^"]*"/g, ''), '<p>He jumps: far.</p><dl class="numbers"><div><dt>Damage</dt><dd>2/3*<span>STR</span> + 50</dd></div><div><dt>Range</dt><dd>900</dd></div></dl><p>Then lands.</p>');
  const words = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, '.').replace(/[^\p{L}\p{N}]+/gu, '');
  for (const a of heroes.flatMap((x) => x.abilities).flatMap((x) => [x, ...x.forms])) {
    assert.equal(words(C.abilityHtml(a.text).replace(/<[^>]*>/g, ' ')), words(C.plainText(a.text)), a.name);
  }
});

test('notes render lists and links, skip empty headings and cannot inject HTML', () => {
  assert.equal(C.notesHtml('<!-- hi -->\n\n## Tips\n\n## Combos\n'), '');
  const h = C.notesHtml('## Tips\n- **Q** then W\n- see [this](https://x.y/z)\n\n<img src=x onerror=1>\n[bad](javascript:alert(1))');
  assert.ok(h.startsWith('<h4>Tips</h4><ul><li><strong>Q</strong> then W</li>'));
  assert.ok(h.includes('href="https://x.y/z"') && !h.includes('<img') && !h.includes('href="javascript'));
});

test('data: every character is complete and every picture exists', () => {
  assert.equal(new Set(heroes.map((h) => h.id)).size, heroes.length);
  assert.equal(new Set(heroes.map((h) => h.slug)).size, heroes.length);
  const itemIds = new Set(items.map((i) => i.id));
  const has = (p) => fs.existsSync(path.join(root, p));
  for (const h of heroes) {
    assert.equal(h.id.length, 4);
    assert.ok(h.name && meta.series.includes(h.series) && ['STR', 'AGI', 'INT', 'ALL'].includes(h.attr), h.name);
    assert.ok(portraits[h.slug] && has(`img/heroes/${h.slug}.png`) && has(`notes/${h.slug}.md`), h.name);
    assert.ok(h.abilities.length >= 5, h.name);
    for (const a of h.abilities.flatMap((x) => [x, ...x.forms])) {
      assert.ok(a.name && a.key, `${h.name} ${a.id}`);
      assert.ok(a.icon && has(`img/abilities/${a.icon}.webp`), `${h.name} ${a.name} icon`);
      assert.ok(!/[\u0400-\u04ff\\]|\|n/.test(a.name + a.text), `${h.name} ${a.name}: ${a.text}`);
    }
    for (const id of Object.values(h.builds).flat()) assert.ok(itemIds.has(id), `${h.name} build ${id}`);
  }
  for (const i of items) {
    assert.ok(i.name && i.icon && has(`img/items/${i.icon}.webp`), `${i.id} ${i.name}`);
    for (const r of i.recipe) assert.ok(itemIds.has(r), `${i.name} needs ${r}`);
  }
});
