// The 3D models: conversion, posing, attached heads, and that every character's file is there and readable.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { attach, convert, sample } = require('../tools/mdx.js');
const Model = require('../js/model.js');

const ROOT = path.join(__dirname, '..');
const near = (a, b, e, note) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= e, `${note || ''} ${a} is not ${b}`));
const track = (w, keys, extra = {}) => ({ mode: 1, global: -1, w, times: Float64Array.from(keys, (k) => k[0]), values: Float64Array.from(keys.flatMap((k) => k[1])), ...extra });
const quarter = [0, 0, Math.SQRT1_2, Math.SQRT1_2];      // a quarter turn around the up axis

/** One triangle on an arm that turns, whose shoulder moves */
function sampleModel() {
  return {
    seqs: [{ name: 'Stand - 1', start: 0, end: 1000, loop: true }, { name: 'Attack', start: 2000, end: 3000, loop: false }, { name: 'copy', start: 0, end: 1000, loop: true }],
    globals: [], textures: [{ repl: 0, path: 'Body.blp', wrap: 3 }], texAnims: [],
    materials: [{ plane: 0, layers: [{ filter: 1, flags: 17, tex: 0, texAnim: -1, alpha: 1, tracks: {} }] }],
    geosets: [{ pos: [10, 0, 0, 20, 0, 0, 10, 0, 5], nrm: [0, 0, 1, 0, 0, 1, 0, 0, 1], uv: [0, 0, 1, 0, 0, 1], idx: [0, 1, 2], grp: [0, 0, 1], sizes: [1, 2], members: [1, 0, 1], mat: 0 }],
    geoAnims: [{ alpha: 1, geoset: 0, tracks: { KGAO: track(1, [[2000, [0]], [2500, [1]]], { mode: 0 }) } }],
    nodes: [
      { name: 'root', id: 0, parent: -1, flags: 0, kind: 'bone', tracks: { KGTR: track(3, [[0, [0, 0, 0]], [1000, [0, 0, 100]]]) } },
      { name: 'arm', id: 1, parent: 0, flags: 0, kind: 'bone', tracks: { KGRT: track(4, [[2000, [0, 0, 0, 1]], [3000, quarter]]) } },
      { name: 'Head Ref', id: 2, parent: 1, flags: 0, kind: 'ATCH', tracks: {} },
    ],
    pivots: [[0, 0, 0], [10, 0, 0], [20, 0, 0]],
  };
}
const cooked = (m) => { const { head, bin } = convert(m); return Model.decode(JSON.parse(JSON.stringify(head)), bin); };
const corners = (m, seq, time, clock = 0) => { const p = Model.poser(m), out = []; p.pose(seq, time, clock, null); Model.points(m, p, 1, (x, y, z) => out.push([x, y, z])); return out; };

test('a converted model moves like the original', () => {
  const m = cooked(sampleModel());
  assert.deepStrictEqual(m.seqs.map((s) => s[0]), ['Stand - 1', 'Attack']);          // the copy is dropped
  near(corners(m, 0, 500)[1], [20, 0, 50], 0.05, 'halfway up');
  const turned = corners(m, 1, 1000);
  near(turned[0], [10, 0, 0], 0.05, 'the elbow stays');
  near(turned[1], [10, 10, 0], 0.05, 'the hand turns');
  near(corners(m, 1, 500)[1], [10 + 10 * Math.SQRT1_2, 10 * Math.SQRT1_2, 0], 0.05, 'halfway through the turn');
});

test('parts hide and show with the animation', () => {
  const m = cooked(sampleModel()), p = Model.poser(m);
  const shown = (seq, time) => { p.pose(seq, time, 0, null); return Math.round(p.show[0] * 1000) / 1000; };
  assert.deepStrictEqual([shown(1, 100), shown(1, 600), shown(0, 100)], [0, 1, 1]);
});

test('a head follows the point it hangs on and keeps its own animation', () => {
  const head = sampleModel();
  head.nodes = [{ name: 'skull', id: 0, parent: -1, flags: 0, kind: 'bone', tracks: { KGTR: track(3, [[0, [0, 0, 0]], [1000, [0, 0, 8]]]) } }];
  head.geosets[0].members = [0, 0, 0];
  head.pivots = [[0, 0, 0]];
  const m = cooked(attach(sampleModel(), head, 'head'));
  assert.strictEqual(m.geosets.length, 2);
  assert.strictEqual(m.textures.length, 2);
  near(corners(m, 1, 1000)[3], [10, 20, 0], 0.05, 'turned with the arm');       // 10 past the head point at [20, 0, 0]
  near(corners(m, 1, 1000, 500)[3], [10, 20, 4], 0.05, 'its own bobbing');
});

test('curves and steps are read the way the game does', () => {
  const k = track(1, [[0, [0]], [100, [10]]]);
  assert.strictEqual(sample(k, 50, 0, 100)[0], 5);
  assert.strictEqual(sample({ ...k, mode: 0 }, 99, 0, 100)[0], 0);
  assert.strictEqual(sample(k, 150, 120, 200), null);
});

test('animation buttons are tidy, in order and never repeat', () => {
  const names = Model.animations({ seqs: [['Death', 1, 0], ['Spell \ufffdlternate', 1, 0], ['Attack_ Slam', 1, 0], ['stand -1', 1, 1], ['Walk', 1, 1], ['walk', 1, 1], ['\u0410', 1, 0], ['12', 1, 0], ['animated: Someone', 1, 0], ['Boost', 1, 0]] }).map((a) => a.name);
  assert.deepStrictEqual(names, ['Stand 1', 'Walk (1)', 'Walk (2)', 'Attack Slam', 'Boost', 'Death', 'Animation 7', 'Animation 8', 'Spell Alternate']);
});

test('every character has a model that opens', () => {
  const text = fs.readFileSync(path.join(ROOT, 'data', 'characters.js'), 'utf8');
  const heroes = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
  assert.deepStrictEqual(fs.readdirSync(path.join(ROOT, 'models')).sort(), heroes.map((h) => h.slug + '.js').sort());
  for (const { slug } of heroes) {
    let got;
    new Function('ChoiceModel', fs.readFileSync(path.join(ROOT, 'models', slug + '.js'), 'utf8'))((...a) => { got = a; });
    assert.strictEqual(got[0], slug);
    const raw = zlib.gunzipSync(Buffer.from(got[1], 'base64')), n = raw.readUInt32LE(0);
    const m = Model.decode(JSON.parse(raw.toString('utf8', 4, 4 + n)), raw.subarray(4 + n)), p = Model.poser(m);
    assert.ok(m.seqs.length, slug + ' has animations');
    m.textures.forEach((t, i) => assert.ok(!t || t[0] || got[2][i], `${slug} lacks picture ${i}`));
    const list = Model.animations(m), still = list.find((a) => /^Stand\b/.test(a.name)) || list[0];
    let count = 0;
    p.pose(still.i, still.length / 2, 0, null);
    Model.points(m, p, 50, (x, y, z) => { count++; assert.ok(Number.isFinite(x + y + z), slug); });
    assert.ok(count > 5, slug + ' is visible');
  }
});
