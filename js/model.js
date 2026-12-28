// Reads the 3D models in models/ (made by tools/models.py) and works out how they are posed at a moment in time.
// No drawing here, so tests/model.test.js can compare it with the game's own files. js/viewer.js draws.
const Model = (() => {
  const REST = [[0, 0, 0], [0, 0, 0, 1], [1, 1, 1], [1], [1], [-1], [0, 0, 0], [1, 1, 1]];   // by track kind
  const [MOVE, TURN, SIZE, SHOW, LAYER, PICTURE, SLIDE, STRETCH] = [0, 1, 2, 3, 4, 5, 6, 7];

  // The numbers are stored as differences to the one before, all low bytes first
  function undelta(bytes, n, width, signed) {
    const out = width === 1 ? (signed ? new Int8Array(n) : new Uint8Array(n)) : signed ? new Int16Array(n) : new Uint16Array(n);
    let v = 0;
    for (let i = 0; i < n; i++) {
      v += width === 1 ? bytes[i] : bytes[i] | (bytes[n + i] << 8);
      out[i] = v;
    }
    return out;
  }
  const deplane = (list, w) => { const n = list.length / w, out = new list.constructor(list.length); for (let c = 0; c < w; c++) for (let i = 0; i < n; i++) out[i * w + c] = list[c * n + i]; return out; };

  function decode(head, bin) {
    let at = 0;
    const streams = head.sizes.map((n) => { const s = { b: bin.subarray(at, at + n), at: 0 }; at += n; return s; });
    const take = (s, n, width, signed) => { const b = s.b.subarray(s.at, s.at + n * width); s.at += n * width; return undelta(b, n, width, signed); };
    const [pos, nrm, uv, grp, idx, sizes, members, counts, times, values] = streams;

    const geosets = head.geos.map(([mat, nv, ni, ng, uvStep, alpha]) => ({ mat, nv, ni, ng, uvStep, alpha }));
    for (const g of geosets) g.pos = deplane(take(pos, g.nv * 3, 2, true), 3);
    for (const g of geosets) g.nrm = deplane(take(nrm, g.nv * 3, 1, true), 3);
    for (const g of geosets) g.uv = deplane(take(uv, g.nv * 2, 2, true), 2);
    for (const g of geosets) g.grp = take(grp, g.nv, 1, false);
    for (const g of geosets) g.idx = take(idx, g.ni, 2, false);
    // A vertex belongs to a group, and a group follows the average of its bones
    const allSizes = take(sizes, geosets.reduce((n, g) => n + g.ng, 0), 1, false), allMembers = take(members, members.b.length / 2, 2, false);
    let s = 0, m = 0;
    for (const g of geosets) g.groups = Array.from({ length: g.ng }, () => { const n = allSizes[s++], list = allMembers.subarray(m, m + n).filter((x) => x !== 65535); m += n; return list; });

    const count = take(counts, counts.b.length / 2, 2, false), time = take(times, times.b.length / 2, 2, false), total = values.b.length / 2;
    let c = 0, k = 0, v = 0;
    const tracks = head.tracks.map(([kind, target, global, step, unit, tick]) => {
      const w = REST[kind].length, spans = global >= 0 ? 1 : head.seqs.length, starts = [k];
      for (let i = 0; i < spans; i++) starts.push(k += count[c++]);
      const n = k - starts[0], raw = new Int16Array(n * w), data = new Float32Array(n * w);
      let sum = 0;
      for (let i = 0; i < n * w; i++, v++) raw[i] = sum += values.b[v] | (values.b[total + v] << 8);
      for (let q = 0; q < w; q++) for (let i = 0; i < n; i++) data[i * w + q] = raw[q * n + i] * unit;
      return { kind, target, global, step, w, first: starts[0], starts, data, times: Float64Array.from(time.subarray(starts[0], k), (t) => t * tick) };
    });
    return { ...head, geosets, tracks, nodes: head.nodes.map(([parent, flags, x, y, z]) => ({ parent, flags, pivot: [x, y, z] })) };
  }

  /** A track's value into out; false when the animation leaves it alone. clock drives the parts that loop by themselves */
  function value(m, t, seq, time, clock, out) {
    const span = t.global >= 0 ? 0 : seq, at = t.global >= 0 ? clock % (m.globals[t.global] || 1) : time;
    const from = t.starts[span] - t.first, to = t.starts[span + 1] - t.first, { times, data, w } = t;
    if (from === to) return false;
    let lo = from, hi = to;
    while (lo < hi) { const c = (lo + hi) >> 1; if (times[c] <= at) lo = c + 1; else hi = c; }
    const i = Math.max(lo - 1, from), j = lo < to && lo > from ? lo : i;
    if (i === j || t.step) { for (let c = 0; c < w; c++) out[c] = data[i * w + c]; return true; }
    const f = (at - times[i]) / (times[j] - times[i]), a = i * w, b = j * w;
    let p = 1 - f, q = f;
    if (w === 4) {   // turn along the shortest arc
      let d = data[a] * data[b] + data[a + 1] * data[b + 1] + data[a + 2] * data[b + 2] + data[a + 3] * data[b + 3], sign = 1;
      if (d < 0) { d = -d; sign = -1; }
      if (d < 0.9995) { const h = Math.acos(d), s = Math.sin(h); p = Math.sin(p * h) / s; q = Math.sin(q * h) / s; }
      q *= sign;
    }
    for (let c = 0; c < w; c++) out[c] = data[a + c] * p + data[b + c] * q;
    return true;
  }

  // A 3x4 matrix, row by row: [xx xy xz x0, yx yy yz y0, zx zy zz z0]
  function local(o, at, pivot, move, q, size) {
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1, x = q[0] / l, y = q[1] / l, z = q[2] / l, w = q[3] / l, [sx, sy, sz] = size;
    const m = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
    for (let r = 0; r < 3; r++) {
      const a = m[r * 3] * sx, b = m[r * 3 + 1] * sy, c = m[r * 3 + 2] * sz;
      o[at + r * 4] = a; o[at + r * 4 + 1] = b; o[at + r * 4 + 2] = c;
      o[at + r * 4 + 3] = pivot[r] + move[r] - (a * pivot[0] + b * pivot[1] + c * pivot[2]);
    }
  }
  function multiply(o, at, a, pa, b, pb) {
    for (let r = 0; r < 12; r += 4) {
      const x = a[pa + r], y = a[pa + r + 1], z = a[pa + r + 2];
      o[at + r] = x * b[pb] + y * b[pb + 4] + z * b[pb + 8];
      o[at + r + 1] = x * b[pb + 1] + y * b[pb + 5] + z * b[pb + 9];
      o[at + r + 2] = x * b[pb + 2] + y * b[pb + 6] + z * b[pb + 10];
      o[at + r + 3] = x * b[pb + 3] + y * b[pb + 7] + z * b[pb + 11] + a[pa + r + 3];
    }
  }

  /** Something that can be asked for the model's pose again and again without making garbage */
  function poser(m) {
    const n = m.nodes.length, world = new Float32Array(n * 12), one = new Float32Array(12), out = new Float32Array(4);
    const byNode = Array.from({ length: n }, () => [null, null, null]), others = [];
    for (const t of m.tracks) if (t.kind <= SIZE) byNode[t.target][t.kind] = t; else others.push(t);
    const rest = REST.slice(0, 3), now = rest.map((r) => r.slice());
    const state = { show: new Float32Array(m.geosets.length), layer: new Map(), world };
    const groups = m.geosets.map((g) => new Float32Array(g.ng * 12));
    /** face: the 3x3 turn (rows) that points a flat piece at the viewer, or null */
    state.pose = (seq, time, clock, face) => {
      for (let i = 0; i < n; i++) {
        const node = m.nodes[i];
        for (let k = 0; k < 3; k++) { const t = byNode[i][k], hit = t && value(m, t, seq, time, clock, out); for (let c = 0; c < rest[k].length; c++) now[k][c] = hit ? out[c] : rest[k][c]; }
        local(one, 0, node.pivot, now[MOVE], now[TURN], now[SIZE]);
        if (node.parent >= 0) multiply(world, i * 12, world, node.parent * 12, one, 0); else world.set(one, i * 12);
        if (face && node.flags & 0x78) {
          const o = i * 12, [px, py, pz] = node.pivot, at = [0, 4, 8].map((r) => world[o + r] * px + world[o + r + 1] * py + world[o + r + 2] * pz + world[o + r + 3]);
          const s = Math.hypot(world[o], world[o + 4], world[o + 8]);
          for (let r = 0; r < 3; r++) {
            for (let c = 0; c < 3; c++) world[o + r * 4 + c] = face[r * 3 + c] * s;
            world[o + r * 4 + 3] = at[r] - s * (face[r * 3] * px + face[r * 3 + 1] * py + face[r * 3 + 2] * pz);
          }
        }
      }
      m.geosets.forEach((g, i) => { state.show[i] = g.alpha; });
      state.layer.clear();
      for (const t of others) {
        const hit = value(m, t, seq, time, clock, out);
        if (t.kind === SHOW) state.show[t.target] = hit ? out[0] : 1;
        else if (hit) { const l = state.layer.get(t.target) || {}; l[t.kind] = Array.from(out.subarray(0, t.w)); state.layer.set(t.target, l); }
      }
    };
    /** One matrix per vertex group of a geoset */
    state.groups = (i) => {
      const g = m.geosets[i], o = groups[i];
      g.groups.forEach((list, k) => {
        const at = k * 12;
        if (!list.length) { o.fill(0, at, at + 12); o[at] = o[at + 5] = o[at + 10] = 1; return; }
        for (let c = 0; c < 12; c++) { let sum = 0; for (const b of list) sum += world[b * 12 + c]; o[at + c] = sum / list.length; }
      });
      return o;
    };
    return state;
  }

  /** Where the visible corner points are: calls f(x, y, z) for every step-th one */
  function points(m, state, step, f) {
    m.geosets.forEach((g, i) => {
      if (state.show[i] < 0.1) return;
      const mats = state.groups(i), k = m.posStep;
      for (let v = 0; v < g.nv; v += step) {
        const x = g.pos[v * 3] * k, y = g.pos[v * 3 + 1] * k, z = g.pos[v * 3 + 2] * k, o = g.grp[v] * 12;
        f(mats[o] * x + mats[o + 1] * y + mats[o + 2] * z + mats[o + 3], mats[o + 4] * x + mats[o + 5] * y + mats[o + 6] * z + mats[o + 7], mats[o + 8] * x + mats[o + 9] * y + mats[o + 10] * z + mats[o + 11], i, v);
      }
    });
  }

  const ORDER = [/^Stand/, /^Walk/, /^Attack/, /^Spell/, /^(?!Death|Dissipate|Decay|Animation \d)/, /^D/, /./];

  /** Buttons for the animations, everyday ones first and other forms last. "Attack - 1" becomes Attack 1; nameless ones
   *  get a number, and entries that only credit the modeller ("animated: ...", "by ...") are left out */
  function animations(m) {
    const list = m.seqs.flatMap(([name, length, loop], i) => {
      if (/:|^by\s/i.test(name)) return [];
      const text = name.replace(/\ufffdlternate/i, 'Alternate'), nameless = /[^\x20-\x7e]|^\W*\d*\W*$|^ne eby/i.test(text);
      const clean = text.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().replace(/(^|\s)[a-z]/g, (x) => x.toUpperCase());
      return [{ i, length, loop: !!loop, name: nameless ? `Animation ${i + 1}` : clean }];
    });
    const place = (a) => (/Alternate/.test(a.name) ? 10 : 0) + ORDER.findIndex((r) => r.test(a.name));
    list.sort((a, b) => place(a) - place(b) || a.i - b.i);
    const count = new Map();
    for (const a of list) count.set(a.name, (count.get(a.name) || 0) + 1);
    const nth = new Map();
    for (const a of list) if (count.get(a.name) > 1) { const n = (nth.get(a.name) || 0) + 1; nth.set(a.name, n); a.name = `${a.name} (${n})`; }
    return list;
  }

  return { decode, poser, points, animations, LAYER, PICTURE, SLIDE, STRETCH };
})();
if (typeof module !== 'undefined') module.exports = Model;
