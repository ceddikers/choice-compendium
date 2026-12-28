// Turns Warcraft III models (.mdx) into the small files the 3D viewer loads. Used by tools/models.py.
//
//   node tools/mdx.js <list.json> <out dir>
//
// list.json is [{slug, mdx, extras: [{mdx, at}]}]; extras are models the game hangs on a point of the main one, such
// as the heads of the Dragon Ball characters. For each model this writes <slug>.json (structure, texture names) and <slug>.bin
// (geometry and animation). Every animation is kept; keys that a straight line between their neighbours already
// gives are dropped, and numbers are stored as differences so they compress well. js/model.js reads the format.
const fs = require('fs');
const path = require('path');

// ------------------------------------------------------------------ reading .mdx

const TRACK = {
    KGTR: 3, KGRT: 4, KGSC: 3, KGAO: 1, KGAC: 3, KMTA: 1, KMTF: 1, KTAT: 3, KTAR: 4, KTAS: 3, KATV: 1,
};

// A few models list keys out of order; the game sorts them out, and the searches below need them sorted
function inOrder(k) {
    if (k.times.every((t, i) => !i || t >= k.times[i - 1])) return k;
    const order = Array.from(k.times.keys()).sort((a, b) => k.times[a] - k.times[b] || a - b), w = k.w;
    const pick = (arr) => arr && Float64Array.from({ length: arr.length }, (_, i) => arr[order[Math.floor(i / w)] * w + (i % w)]);
    return { ...k, times: Float64Array.from(order, (i) => k.times[i]), values: pick(k.values), tin: pick(k.tin), tout: pick(k.tout) };
}

function parse(b) {
    if (b.toString('latin1', 0, 4) !== 'MDLX') throw new Error('not an MDX file');
    const u32 = (o) => b.readUInt32LE(o), i32 = (o) => b.readInt32LE(o), f32 = (o) => b.readFloatLE(o);
    const tag = (o) => b.toString('latin1', o, o + 4);
    const str = (o, n) => b.toString('utf8', o, o + n).split('\0')[0];
    const floats = (o, n) => Array.from({ length: n }, (_, i) => f32(o + i * 4));
    const m = { seqs: [], globals: [], textures: [], materials: [], geosets: [], geoAnims: [], nodes: [], pivots: [], texAnims: [] };

    // Animation tracks fill the rest of an object's record
    function tracks(o, end) {
        const out = {};
        while (o + 16 <= end && TRACK[tag(o)]) {
            const t = tag(o), n = u32(o + 4), mode = u32(o + 8), global = i32(o + 12), w = TRACK[t];
            const stride = 4 + 4 * w * (mode > 1 ? 3 : 1);
            const k = { mode, global, w, times: new Float64Array(n), values: new Float64Array(n * w) };
            if (mode > 1) { k.tin = new Float64Array(n * w); k.tout = new Float64Array(n * w); }
            o += 16;
            for (let i = 0; i < n; i++, o += stride) {
                k.times[i] = i32(o);
                for (let c = 0; c < w; c++) {
                    k.values[i * w + c] = t === 'KMTF' ? i32(o + 4 + c * 4) : f32(o + 4 + c * 4);
                    if (mode > 1) { k.tin[i * w + c] = f32(o + 4 + (w + c) * 4); k.tout[i * w + c] = f32(o + 4 + (2 * w + c) * 4); }
                }
            }
            if (n) out[t] = inOrder(k);
        }
        return out;
    }
    function node(o) {
        const size = u32(o);
        return [{ name: str(o + 4, 80), id: i32(o + 84), parent: i32(o + 88), flags: u32(o + 92), tracks: tracks(o + 96, o + size) }, o + size];
    }

    for (let p = 4; p + 8 <= b.length;) {
        const t = tag(p), n = u32(p + 4), s = p + 8, e = s + n;
        if (t === 'SEQS') for (let q = s; q < e; q += 132) m.seqs.push({ name: str(q, 80).trim(), start: u32(q + 80), end: u32(q + 84), loop: !(u32(q + 92) & 1) });
        else if (t === 'GLBS') for (let q = s; q < e; q += 4) m.globals.push(u32(q));
        else if (t === 'TEXS') for (let q = s; q < e; q += 268) m.textures.push({ repl: u32(q), path: b.toString('latin1', q + 4, q + 264).split('\0')[0], wrap: u32(q + 264) });
        else if (t === 'PIVT') for (let q = s; q < e; q += 12) m.pivots.push(floats(q, 3));
        else if (t === 'MTLS') {
            for (let q = s; q < e; q += u32(q)) {
                const layers = [];
                let r = q + 20;
                for (let i = u32(q + 16); i--; r += u32(r)) {
                    layers.push({ filter: u32(r + 4), flags: u32(r + 8), tex: i32(r + 12), texAnim: i32(r + 16), alpha: f32(r + 24), tracks: tracks(r + 28, r + u32(r)) });
                }
                m.materials.push({ plane: i32(q + 4), layers });
            }
        } else if (t === 'TXAN') for (let q = s; q < e; q += u32(q)) m.texAnims.push(tracks(q + 4, q + u32(q)));
        else if (t === 'GEOA') for (let q = s; q < e; q += u32(q)) m.geoAnims.push({ alpha: f32(q + 4), flags: u32(q + 8), color: floats(q + 12, 3), geoset: i32(q + 24), tracks: tracks(q + 28, q + u32(q)) });
        else if (t === 'BONE') for (let q = s; q < e;) { const [x, r] = node(q); x.kind = 'bone'; m.nodes.push(x); q = r + 8; }
        else if (t === 'HELP') for (let q = s; q < e;) { const [x, r] = node(q); m.nodes.push(x); q = r; }
        else if (t === 'ATCH' || t === 'PRE2' || t === 'RIBB' || t === 'LITE') for (let q = s; q < e; q += u32(q)) { const [x] = node(q + 4); x.kind = t; m.nodes.push(x); }
        else if (t === 'GEOS') {
            for (let q = s; q < e; q += u32(q)) {
                const g = {};
                let r = q + 4;
                const list = (want, size, f) => {
                    if (tag(r) !== want) throw new Error(`${want} expected, found ${tag(r)}`);
                    const c = u32(r + 4), out = Array.from({ length: c }, (_, i) => f(r + 8 + i * size));
                    r += 8 + c * size;
                    return out;
                };
                g.pos = list('VRTX', 12, (o) => floats(o, 3)).flat();
                g.nrm = list('NRMS', 12, (o) => floats(o, 3)).flat();
                list('PTYP', 4, u32); list('PCNT', 4, u32);
                g.idx = list('PVTX', 2, (o) => b.readUInt16LE(o));
                g.grp = list('GNDX', 1, (o) => b[o]);
                g.sizes = list('MTGC', 4, u32);
                g.members = list('MATS', 4, i32);
                g.mat = u32(r);
                r += 12 + 28;                                  // material, selection group and flags, then bounds
                r += 4 + u32(r) * 28;                          // bounds per animation
                if (tag(r) === 'UVAS') { r += 8; g.uv = list('UVBS', 8, (o) => floats(o, 2)).flat(); }
                m.geosets.push(g);
            }
        }
        p = e;
    }
    return m;
}

// ------------------------------------------------------------------ animation

function norm(q) { const l = Math.hypot(...q) || 1; return q.map((x) => x / l); }
function slerp(a, b, t) {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const s = d < 0 ? -1 : 1;
    d = Math.min(1, d * s);
    if (d > 0.9995) return norm(a.map((x, i) => x + (s * b[i] - x) * t));
    const h = Math.acos(d), k = Math.sin(h), u = Math.sin((1 - t) * h) / k, v = s * Math.sin(t * h) / k;
    return a.map((x, i) => x * u + b[i] * v);
}
const mix = (a, b, t, rot) => (rot ? slerp(a, b, t) : a.map((x, i) => x + (b[i] - x) * t));

/** A track's value at a time, using only keys inside [from, to] like the game does; null when it has none there */
function sample(k, time, from, to) {
    const { times, values, w } = k, rot = w === 4, at = (arr, i) => Array.from(arr.subarray(i * w, i * w + w));
    let lo = 0, hi = times.length;
    while (lo < hi) { const c = (lo + hi) >> 1; if (times[c] <= time) lo = c + 1; else hi = c; }
    let i = lo - 1;
    const inside = (j) => j >= 0 && j < times.length && times[j] >= from && times[j] <= to;
    if (!inside(i)) return inside(i + 1) ? at(values, i + 1) : null;
    if (k.mode === 0 || !inside(i + 1)) return at(values, i);
    const t = (time - times[i]) / (times[i + 1] - times[i] || 1), a = at(values, i), b = at(values, i + 1);
    if (k.mode === 1) return mix(a, b, t, rot);
    const o = at(k.tout, i), n = at(k.tin, i + 1);
    if (rot) return slerp(slerp(a, b, t), slerp(o, n, t), 2 * t * (1 - t));
    if (k.mode === 2) {
        const t2 = t * t, t3 = t2 * t;
        return a.map((x, c) => x * (2 * t3 - 3 * t2 + 1) + o[c] * (t3 - 2 * t2 + t) + n[c] * (t3 - t2) + b[c] * (3 * t2 - 2 * t3));
    }
    const s = 1 - t;
    return a.map((x, c) => x * s * s * s + 3 * o[c] * t * s * s + 3 * n[c] * t * t * s + b[c] * t * t * t);
}

function error(a, b, rot) {
    if (rot) return 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));
    let e = 0;
    for (let i = 0; i < a.length; i++) e = Math.max(e, Math.abs(a[i] - b[i]));
    return e;
}

/** The keys one animation needs: [[time, value]...], or [] when the track rests at its default */
function reduce(k, from, to, tol, rest) {
    const rot = k.w === 4;
    let times = [], first = 0, last = k.times.length;
    while (first < last) { const c = (first + last) >> 1; if (k.times[c] < from) first = c + 1; else last = c; }
    for (let i = first; i < k.times.length && k.times[i] <= to; i++) if (k.times[i] !== times[times.length - 1]) times.push(k.times[i]);
    if (!times.length) return [];
    if (k.mode > 1) {   // curves become short straight pieces
        const fine = [];
        times.forEach((t, i) => { fine.push(t); const next = times[i + 1]; for (let x = t + 33; x < next - 10; x += 33) fine.push(x); });
        times = fine;
    }
    let keys = times.map((t) => { const v = sample(k, t, from, to); return [t - from, rot ? norm(v) : v]; });
    if (keys.every(([, v]) => error(v, keys[0][1], rot) <= tol)) return error(keys[0][1], rest, rot) <= tol ? [] : [[0, keys[0][1]]];
    if (k.mode === 0) return keys.filter(([, v], i) => !i || error(v, keys[i - 1][1], false) > 1e-6);
    // Split at the key furthest from the straight line until all are close enough
    const n = keys.length, w = k.w, at = Float64Array.from(keys, (x) => x[0]), v = new Float64Array(n * w);
    keys.forEach(([, x], i) => v.set(x, i * w));
    const keep = new Uint8Array(n), stack = [[0, n - 1]];
    keep[0] = keep[n - 1] = 1;
    while (stack.length) {
        const [a, b] = stack.pop(), A = a * w, B = b * w, span = at[b] - at[a];
        let worst = tol, split = -1, d = 0, h = 0, sh = 0, sign = 1;
        if (rot) {
            d = v[A] * v[B] + v[A + 1] * v[B + 1] + v[A + 2] * v[B + 2] + v[A + 3] * v[B + 3];
            if (d < 0) { sign = -1; d = -d; }
            h = Math.acos(Math.min(1, d)); sh = Math.sin(h);
        }
        for (let i = a + 1; i < b; i++) {
            const t = (at[i] - at[a]) / span, I = i * w;
            let e = 0;
            if (rot) {
                const p = sh > 1e-4 ? Math.sin((1 - t) * h) / sh : 1 - t, q = sign * (sh > 1e-4 ? Math.sin(t * h) / sh : t);
                e = 2 * Math.acos(Math.min(1, Math.abs((v[A] * p + v[B] * q) * v[I] + (v[A + 1] * p + v[B + 1] * q) * v[I + 1] + (v[A + 2] * p + v[B + 2] * q) * v[I + 2] + (v[A + 3] * p + v[B + 3] * q) * v[I + 3])));
            } else for (let c = 0; c < w; c++) e = Math.max(e, Math.abs(v[A + c] + (v[B + c] - v[A + c]) * t - v[I + c]));
            if (e > worst) { worst = e; split = i; }
        }
        if (split > 0) { keep[split] = 1; stack.push([a, split], [split, b]); }
    }
    return keys.filter((_, i) => keep[i]);
}

// ------------------------------------------------------------------ attached models

/** Hangs model x on one of m's attachment points ("head", "overhead"...), where it keeps playing its Stand animation */
function attach(m, x, at) {
    const word = (s) => s.toLowerCase().replace(/[^a-z]/g, ''), points = m.nodes.filter((n) => n.kind === 'ATCH');
    const point = points.find((n) => word(n.name) === word(at) + 'ref') || points.find((n) => word(n.name) === 'originref');
    const stand = x.seqs.find((s) => /^stand/i.test(s.name)) || x.seqs[0] || { start: 0, end: 0 }, loop = m.globals.length + x.globals.length;
    const by = { id: Math.max(...m.nodes.map((n) => n.id), m.pivots.length - 1) + 1, tex: m.textures.length, mat: m.materials.length, geo: m.geosets.length, anim: m.texAnims.length, glob: m.globals.length };
    const [px, py, pz] = (point && m.pivots[point.id]) || [0, 0, 0], move = (list) => list.map((v, i) => v + [px, py, pz][i % 3]);
    // Its own animation runs beside the character's, like the parts that loop by themselves
    const retime = (tracks) => Object.fromEntries(Object.entries(tracks).map(([name, k]) => {
        if (k.global >= 0) return [name, { ...k, global: k.global + by.glob }];
        const keep = Array.from(k.times.keys()).filter((i) => k.times[i] >= stand.start && k.times[i] <= stand.end);
        const cut = (arr) => arr && Float64Array.from(keep.flatMap((i) => Array.from(arr.subarray(i * k.w, i * k.w + k.w))));
        return [name, keep.length && { ...k, global: loop, times: Float64Array.from(keep, (i) => k.times[i] - stand.start), values: cut(k.values), tin: cut(k.tin), tout: cut(k.tout) }];
    }).filter(([, k]) => k));
    const known = new Set(x.nodes.map((n) => n.id));
    m.globals.push(...x.globals, stand.end - stand.start);
    m.textures.push(...x.textures);
    m.texAnims.push(...x.texAnims.map(retime));
    m.materials.push(...x.materials.map((mat) => ({ ...mat, layers: mat.layers.map((l) => ({ ...l, tex: l.tex + by.tex, texAnim: l.texAnim < 0 ? -1 : l.texAnim + by.anim, tracks: retime(l.tracks) })) })));
    for (const l of m.materials.slice(by.mat).flatMap((mat) => mat.layers)) if (l.tracks.KMTF) l.tracks.KMTF.values = l.tracks.KMTF.values.map((v) => v + by.tex);
    m.geoAnims.push(...x.geoAnims.map((a) => ({ ...a, geoset: a.geoset + by.geo, tracks: retime(a.tracks) })));
    m.geosets.push(...x.geosets.map((g) => ({ ...g, pos: move(g.pos), mat: g.mat + by.mat, members: g.members.map((id) => id + by.id) })));
    x.pivots.forEach((p, i) => { m.pivots[by.id + i] = move(p); });
    for (const n of x.nodes) m.nodes.push({ ...n, id: n.id + by.id, parent: known.has(n.parent) ? n.parent + by.id : point ? point.id : -1, tracks: retime(n.tracks) });
    return m;
}

// ------------------------------------------------------------------ writing

/** Numbers as differences to the one before, low bytes first and high bytes after: gzip likes long runs */
function delta(list, width, step = 1) {
    const n = list.length, out = Buffer.alloc(n * width);
    for (let i = 0; i < n; i++) {
        const v = list[i] - (i >= step ? list[i - step] : 0);
        for (let c = 0; c < width; c++) out[c * n + i] = (v >> (8 * c)) & 255;
    }
    return out;
}
const planar = (list, w) => { const n = list.length / w, out = []; for (let c = 0; c < w; c++) for (let i = 0; i < n; i++) out.push(list[i * w + c]); return out; };

const KINDS = ['KGTR', 'KGRT', 'KGSC', 'KGAO', 'KMTA', 'KMTF', 'KTAT', 'KTAS'];
const REST = { KGTR: [0, 0, 0], KGRT: [0, 0, 0, 1], KGSC: [1, 1, 1], KTAT: [0, 0, 0], KTAS: [1, 1, 1] };

function convert(m) {
    // Animations listed twice over the same stretch of time are padding for the map's scripts
    const seen = new Set(), seqs = m.seqs.filter((s) => { const k = `${s.start} ${s.end}`; if (s.end <= s.start || seen.has(k)) return false; seen.add(k); return true; });
    const used = new Set(m.geosets.map((g) => g.mat));

    // Only nodes that move something visible are needed
    const byId = new Map(m.nodes.map((n) => [n.id, n]));
    const need = new Set();
    const want = (id) => { for (let n = byId.get(id); n && !need.has(n.id); n = byId.get(n.parent)) need.add(n.id); };
    for (const g of m.geosets) for (const id of g.members) want(id);
    const nodes = [], index = new Map();
    const add = (id) => { if (index.has(id) || !need.has(id)) return; const n = byId.get(id); if (need.has(n.parent)) add(n.parent); index.set(id, nodes.length); nodes.push(n); };
    for (const id of [...need].sort((a, b) => a - b)) add(id);

    const all = m.geosets.flatMap((g) => g.pos);
    let size = 0;
    for (const x of all) size = Math.max(size, Math.abs(x));
    const posStep = size / 32000, tolT = Math.min(size, 400) * 0.0006;
    const TOL = { KGTR: tolT, KGRT: 0.003, KGSC: 0.003, KGAO: 0.02, KMTA: 0.02, KMTF: 0, KTAT: 0.002, KTAS: 0.002 };

    const tracks = [], counts = [], times = [], values = [];
    function put(kind, target, k, rest) {
        if (!k) return;
        const spans = k.global >= 0 ? [[0, m.globals[k.global] || 0]] : seqs.map((s) => [s.start, s.end]);
        const lists = spans.map(([a, b]) => reduce(k, a, b, TOL[kind], rest));
        if (lists.every((l) => !l.length)) return;
        let big = 0;
        for (const l of lists) for (const [, v] of l) for (const x of v) big = Math.max(big, Math.abs(x));
        const step = kind === 'KGRT' ? 1 / 8191 : kind === 'KMTF' ? 1 : Math.max(kind === 'KGTR' ? posStep * 2 : 1 / 2048, big / 32767);
        const long = Math.max(...spans.map(([a, b]) => b - a)), tick = Math.max(1, Math.ceil(long / 65535));
        const track = [KINDS.indexOf(kind), target, k.global, k.mode === 0 ? 1 : 0, Number(step.toPrecision(7)), tick];
        const own = [];
        for (const l of lists) {
            counts.push(l.length);
            let prev = null;
            for (const [t, v] of l) {
                times.push(Math.round(t / tick));
                const s = prev && k.w === 4 && prev.reduce((d, x, i) => d + x * v[i], 0) < 0 ? -1 : 1;   // same turn, nearby numbers
                prev = v.map((x) => x * s);
                own.push(...prev.map((x) => Math.round(x / track[4])));
            }
        }
        tracks.push(track);
        for (const x of delta16(planar(own, k.w))) values.push(x);
    }
    const delta16 = (list) => list.map((x, i) => x - (i ? list[i - 1] : 0));

    nodes.forEach((n, i) => { for (const k of ['KGTR', 'KGRT', 'KGSC']) put(k, i, n.tracks[k], REST[k]); });
    const geoAnim = new Map(m.geoAnims.map((a) => [a.geoset, a]));
    m.geosets.forEach((g, i) => { const a = geoAnim.get(i); if (a) put('KGAO', i, a.tracks.KGAO, [1]); });
    const layers = [], mats = m.materials.map((mat, mi) => ({
        p: mat.plane,
        l: !used.has(mi) ? [] : mat.layers.map((l) => {
            const id = layers.length;
            layers.push(l);
            put('KMTA', id, l.tracks.KMTA, [1]);
            put('KMTF', id, l.tracks.KMTF, [-1]);
            const ta = m.texAnims[l.texAnim];
            if (ta) { put('KTAT', id, ta.KTAT, REST.KTAT); put('KTAS', id, ta.KTAS, REST.KTAS); }
            return [id, l.filter, l.flags, l.tex, Number(l.alpha.toFixed(3))];
        }),
    }));

    const parts = [], sizes = [];
    const part = (buf) => { parts.push(buf); sizes.push(buf.length); };
    const geos = m.geosets.map((g, i) => {
        const a = geoAnim.get(i), uv = g.uv || new Array(g.pos.length / 3 * 2).fill(0);
        let big = 0;
        for (const x of uv) big = Math.max(big, Math.abs(x));
        const uvStep = Math.max(big, 1) / 32000;
        return { i, a, uv, uvStep, n: g.pos.length / 3 };
    });
    const cat = (f) => m.geosets.map((g, i) => f(g, geos[i])).flat();
    const each = (width, f) => part(Buffer.concat(m.geosets.map((g, i) => delta(f(g, geos[i]), width))));
    each(2, (g) => planar(g.pos.map((x) => Math.round(x / posStep)), 3));
    each(1, (g) => planar(g.nrm.map((x) => Math.round(Math.max(-1, Math.min(1, x)) * 127)), 3));
    each(2, (g, o) => planar(o.uv.map((x) => Math.round(x / o.uvStep)), 2));
    each(1, (g) => g.grp);
    each(2, (g) => g.idx);
    part(delta(cat((g) => g.sizes), 1));
    part(delta(cat((g) => g.members.map((id) => index.get(id) ?? 65535)), 2));
    part(delta(counts, 2));
    part(delta(times, 2));
    // Values were already turned into differences per track
    const vb = Buffer.alloc(values.length * 2);
    values.forEach((v, i) => { vb[i] = v & 255; vb[values.length + i] = (v >> 8) & 255; });
    part(vb);

    const inUse = new Set(layers.map((l) => l.tex));
    for (const l of layers) if (l.tracks.KMTF) for (const v of l.tracks.KMTF.values) inUse.add(v);
    const head = {
        seqs: seqs.map((s) => [s.name, s.end - s.start, s.loop ? 1 : 0]),
        globals: m.globals,
        nodes: nodes.map((n) => [index.get(n.parent) ?? -1, n.flags & 255, ...(m.pivots[n.id] || [0, 0, 0]).map((x) => Number(x.toFixed(3)))]),
        mats,
        geos: m.geosets.map((g, i) => [g.mat, geos[i].n, g.idx.length, g.sizes.length, Number(geos[i].uvStep.toPrecision(7)), geos[i].a && !geos[i].a.tracks.KGAO ? Number(geos[i].a.alpha.toFixed(3)) : 1]),
        posStep: Number(posStep.toPrecision(8)),
        tracks, sizes,
        textures: m.textures.map((t, i) => (inUse.has(i) ? { path: t.path, repl: t.repl, wrap: t.wrap, alpha: layers.some((l) => (l.tex === i || l.tracks.KMTF) && l.filter > 0) } : null)),
    };
    return { head, bin: Buffer.concat(parts) };
}

module.exports = { parse, sample, attach, convert };

if (require.main === module) {
    const [list, out] = process.argv.slice(2);
    let from = 0, to = 0;
    for (const { slug, mdx, extras = [] } of JSON.parse(fs.readFileSync(list, 'utf8'))) {
        const raw = fs.readFileSync(mdx), model = parse(raw);
        for (const x of extras) attach(model, parse(fs.readFileSync(x.mdx)), x.at);
        const { head, bin } = convert(model);
        fs.writeFileSync(path.join(out, slug + '.json'), JSON.stringify(head));
        fs.writeFileSync(path.join(out, slug + '.bin'), bin);
        from += raw.length; to += bin.length;
    }
    console.log(`${(from / 1e6).toFixed(1)} MB of models to ${(to / 1e6).toFixed(1)} MB`);
}
