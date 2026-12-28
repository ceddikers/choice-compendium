// The "Show 3D model" window: draws a character's in-game model with WebGL 2 and plays its animations.
// js/model.js reads the file and works out the pose; everything about drawing and turning the camera is here.
const Viewer = (() => {
  const { esc, $, $$ } = UI;
  const TEAM = 1, GLOW = 2;        // pictures the game fills in with the player's colour
  const TEAM_COLOR = [40, 90, 200, 255], PAUSE = 700;       // ms a one-off animation rests on its last frame

  // ---------------------------------------------------------------- loading

  // Models are script files, not data files, so they also load when the page is opened from a folder
  const waiting = new Map(), loaded = new Map();
  window.ChoiceModel = (slug, data, pictures) => { const w = waiting.get(slug); if (w) w.done({ data, pictures }); };
  function fetchFile(slug) {
    if (!waiting.has(slug)) {
      const w = {};
      w.promise = new Promise((done, fail) => { w.done = done; w.fail = fail; });
      waiting.set(slug, w);
      const s = document.createElement('script');
      s.src = `models/${slug}.js`;
      s.onload = () => { s.remove(); w.fail(new Error('empty')); };
      s.onerror = () => { s.remove(); waiting.delete(slug); w.fail(new Error('missing')); };
      document.head.append(s);
    }
    return waiting.get(slug).promise;
  }
  async function load(slug) {
    if (loaded.has(slug)) return loaded.get(slug);
    const { data, pictures } = await fetchFile(slug);
    const packed = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const raw = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const n = new DataView(raw.buffer).getUint32(0, true);
    const model = Model.decode(JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + n))), raw.subarray(4 + n));
    model.pictures = await Promise.all(pictures.map(async (src) => {
      if (!src) return null;
      const im = new Image();
      im.src = src;
      try { await im.decode(); return im; } catch { return null; }
    }));
    waiting.delete(slug);
    loaded.set(slug, model);
    if (loaded.size > 4) loaded.delete(loaded.keys().next().value);
    return model;
  }

  // ---------------------------------------------------------------- drawing

  const VERTEX = `#version 300 es
    layout(location=0) in vec3 pos; layout(location=1) in vec3 nrm; layout(location=2) in vec2 uv; layout(location=3) in float grp;
    uniform highp sampler2D bones; uniform mat4 camera; uniform vec2 steps; uniform int row; uniform vec4 shift; uniform vec3 eye; uniform bool mirror;
    out vec2 at; out vec3 n;
    void main() {
      int y = row + int(grp + 0.5);
      vec4 a = texelFetch(bones, ivec2(0, y), 0), b = texelFetch(bones, ivec2(1, y), 0), c = texelFetch(bones, ivec2(2, y), 0);
      vec4 p = vec4(pos * steps.x, 1.0);
      vec3 w = vec3(dot(a, p), dot(b, p), dot(c, p));
      n = vec3(dot(a.xyz, nrm), dot(b.xyz, nrm), dot(c.xyz, nrm));
      at = uv * steps.y * shift.zw + shift.xy;
      if (mirror) { vec3 r = reflect(normalize(w - eye), normalize(n)); at = r.xy * 0.5 + 0.5; }
      gl_Position = camera * vec4(w, 1.0);
    }`;
  const FRAGMENT = `#version 300 es
    precision mediump float;
    in vec2 at; in vec3 n; out vec4 color;
    uniform sampler2D picture; uniform vec4 tint; uniform float cut; uniform bool lit; uniform vec3 sun;
    void main() {
      vec4 c = texture(picture, at);
      if (c.a < cut) discard;
      if (lit) { float d = dot(normalize(gl_FrontFacing ? n : -n), sun); c.rgb *= 0.62 + 0.5 * max(d, 0.0); }
      color = c * tint;
    }`;
  // A soft round shadow so the character stands on something
  const SHADE_V = `#version 300 es
    uniform mat4 camera; uniform vec4 spot; out vec2 p;
    void main() { p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; gl_Position = camera * vec4(spot.xy + p * spot.w, spot.z, 1.0); }`;
  const SHADE_F = `#version 300 es
    precision mediump float; in vec2 p; out vec4 color;
    void main() { float d = length(p); color = vec4(0.0, 0.0, 0.0, 0.42 * smoothstep(1.0, 0.1, d)); }`;

  function program(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }

  /** Sets a model up on a canvas; returns { draw(seq, time, clock, cam) } */
  function stage(canvas, m) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('no webgl');
    const main = program(gl, VERTEX, FRAGMENT), shade = program(gl, SHADE_V, SHADE_F), empty = gl.createVertexArray(), pose = Model.poser(m);

    let rows = 0;
    const parts = m.geosets.map((g, i) => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const put = (at, data, size, type, normal) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, size, type, normal, 0, 0);
      };
      put(0, g.pos, 3, gl.SHORT, false); put(1, g.nrm, 3, gl.BYTE, true); put(2, g.uv, 2, gl.SHORT, false); put(3, g.grp, 1, gl.UNSIGNED_BYTE, false);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, g.idx, gl.STATIC_DRAW);
      const part = { g, i, vao, row: rows, mat: m.mats[g.mat] || { p: 0, l: [] } };
      rows += g.ng;
      return part;
    });
    gl.bindVertexArray(null);
    // Solid parts first, then the see-through ones on top
    const solid = (p) => p.mat.l.length && p.mat.l[0][1] < 2;
    parts.sort((a, b) => solid(b) - solid(a) || a.mat.p - b.mat.p || a.i - b.i);

    const bones = gl.createTexture(), all = new Float32Array(Math.max(rows, 1) * 12);
    gl.bindTexture(gl.TEXTURE_2D, bones);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 3, Math.max(rows, 1));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    const textures = m.textures.map((t, i) => {
      if (!t) return null;
      const tex = gl.createTexture(), im = m.pictures[i], [repl, wrap] = t;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      if (im) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      } else {
        const px = repl === TEAM ? TEAM_COLOR : [120, 120, 120, 255];
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap & 1 ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap & 2 ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      return { tex, skip: repl === GLOW || (!im && repl !== TEAM) };   // the team glow and unknown pictures are left out
    });

    function blend(filter, faded) {
      if (filter < 2 && !faded) { gl.disable(gl.BLEND); return; }
      gl.enable(gl.BLEND);
      if (filter <= 2) gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      else if (filter <= 4) gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      else gl.blendFunc(filter === 5 ? gl.ZERO : gl.DST_COLOR, gl.SRC_COLOR);
    }

    function draw(seq, time, clock, cam) {
      const { matrix, face, eye, sun, floor } = cam;
      pose.pose(seq, time, clock, face);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.depthMask(true);
      gl.clearColor(0.075, 0.16, 0.225, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);

      gl.useProgram(shade.p);
      gl.bindVertexArray(empty);
      gl.uniformMatrix4fv(shade.u.camera, false, matrix);
      gl.uniform4fv(shade.u.spot, floor);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.useProgram(main.p);
      const u = main.u;
      gl.uniformMatrix4fv(u.camera, false, matrix);
      gl.uniform3fv(u.eye, eye);
      gl.uniform3fv(u.sun, sun);
      gl.uniform1i(u.picture, 0);
      gl.uniform1i(u.bones, 1);
      for (const p of parts) if (pose.show[p.i] > 0.01) all.set(pose.groups(p.i), p.row * 12);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bones);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 3, Math.max(rows, 1), gl.RGBA, gl.FLOAT, all);
      gl.activeTexture(gl.TEXTURE0);
      for (const { g, i, vao, row, mat } of parts) {
        const show = pose.show[i];
        if (show <= 0.01) continue;
        gl.bindVertexArray(vao);
        gl.uniform1i(u.row, row);
        gl.uniform2f(u.steps, m.posStep, g.uvStep);
        for (const [id, filter, flags, tex, base] of mat.l) {
          const now = pose.layer.get(id) || {}, t = textures[now[Model.PICTURE] ? now[Model.PICTURE][0] : tex];
          const alpha = show * (now[Model.LAYER] ? now[Model.LAYER][0] : base);
          if (!t || t.skip || alpha <= 0.01) continue;
          const slide = now[Model.SLIDE] || [0, 0], stretch = now[Model.STRETCH] || [1, 1], faded = alpha < 0.99;
          gl.bindTexture(gl.TEXTURE_2D, t.tex);
          blend(filter, faded);
          gl.depthMask(filter < 2 && !(flags & 0x80));
          if (flags & 0x40) gl.disable(gl.DEPTH_TEST); else gl.enable(gl.DEPTH_TEST);
          if (flags & 0x10 || filter > 1) gl.disable(gl.CULL_FACE); else gl.enable(gl.CULL_FACE);
          gl.uniform4f(u.shift, slide[0], slide[1], stretch[0], stretch[1]);
          gl.uniform1i(u.mirror, flags & 2 ? 1 : 0);
          gl.uniform1i(u.lit, flags & 1 ? 0 : 1);
          gl.uniform1f(u.cut, filter === 1 ? 0.6 : filter > 1 ? 0.004 : -1);
          if (filter >= 5) gl.uniform4f(u.tint, 1, 1, 1, 1); else gl.uniform4f(u.tint, 1, 1, 1, alpha);
          gl.drawElements(gl.TRIANGLES, g.ni, gl.UNSIGNED_SHORT, 0);
        }
      }
      gl.bindVertexArray(null);
    }
    return { draw, pose, free: () => { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); } };
  }

  // ---------------------------------------------------------------- camera

  /** The space the character takes up while standing, leaving out stray bits such as far-away effects */
  function measure(m, pose, seq) {
    const total = m.geosets.reduce((n, g) => n + g.nv, 0), step = Math.max(1, Math.round(total / 3000)), xs = [[], [], []];
    const body = (i) => { const l = (m.mats[m.geosets[i].mat] || { l: [] }).l[0]; return l && l[1] < 3; };
    for (const f of [0, 0.35, 0.7]) {
      pose.pose(seq, m.seqs[seq][1] * f, 0, null);
      Model.points(m, pose, step, (x, y, z, i) => { if (body(i) && Number.isFinite(x + y + z)) { xs[0].push(x); xs[1].push(y); xs[2].push(z); } });
    }
    if (!xs[0].length) return { mid: [0, 0, 50], size: [60, 60, 100], floor: 0 };
    const range = xs.map((v) => { v.sort((a, b) => a - b); return [v[Math.floor(v.length * 0.01)], v[Math.floor(v.length * 0.99)]]; });
    if (range[2][1] > 0) range[2][0] = Math.max(range[2][0], 0);       // blades may dip into the ground
    return { mid: range.map(([a, b]) => (a + b) / 2), size: range.map(([a, b]) => Math.max(b - a, 1)), floor: 0 };
  }

  function camera(box, view, aspect) {
    const fov = 0.55, wide = Math.max(box.size[0], box.size[1]) * 0.5 + box.size[2] * 0.08, high = box.size[2] * 0.58;
    const fit = Math.max(high, wide / aspect) / Math.tan(fov / 2) + wide, far = fit / view.zoom;
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const back = [cy * cp, sy * cp, sp], right = [-sy, cy, 0], up = [-cy * sp, -sy * sp, cp];
    const target = box.mid.map((x, i) => x + up[i] * view.lift * box.size[2]), eye = target.map((x, i) => x + back[i] * far);
    const dot = (a) => -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2]);
    const near = far / 60, end = far + 4000, f = 1 / Math.tan(fov / 2), a = (end + near) / (near - end), b = 2 * end * near / (near - end);
    // projection x view, column by column
    const matrix = new Float32Array([0, 1, 2].flatMap((c) => [right[c] * f / aspect, up[c] * f, back[c] * a, -back[c]]).concat([dot(right) * f / aspect, dot(up) * f, dot(back) * a + b, -dot(back)]));
    const sun = [0, 1, 2].map((c) => back[c] * 0.7 + up[c] * 0.6 + right[c] * 0.38), l = Math.hypot(...sun);
    return { matrix, eye, sun: sun.map((x) => x / l), face: [0, 1, 2].flatMap((r) => [back[r], right[r], up[r]]), floor: [box.mid[0], box.mid[1], box.floor, Math.min(Math.max(box.size[0], box.size[1]), box.size[2]) * 0.62] };
  }

  // ---------------------------------------------------------------- the window

  const START = { yaw: 0.45, pitch: 0.12, zoom: 1, lift: 0 };

  function open(hero) {
    let gone = false, scene = null, frame = 0;
    const d = UI.dialog(`${hero.name} in 3D`, `<div class="viewer">
        <div class="viewer-stage"><canvas tabindex="0" aria-label="3D model of ${esc(hero.name)}. Arrow keys turn it, plus and minus zoom."></canvas><p class="viewer-note" role="status">Loading the model…</p>
          <div class="viewer-tools"><button type="button" class="btn small" data-do="pause" aria-pressed="false">Pause</button><button type="button" class="btn small" data-do="out" aria-label="Zoom out">−</button><button type="button" class="btn small" data-do="in" aria-label="Zoom in">+</button><button type="button" class="btn small" data-do="reset">Reset view</button></div></div>
        <div class="viewer-side"><h3>Animations</h3><input type="search" id="anim-find" placeholder="Find an animation" aria-label="Find an animation" hidden><div class="viewer-list" id="anims"></div></div>
      </div><p class="hint">Drag to turn, scroll or pinch to zoom.</p>`, { wide: true, onClose: () => { gone = true; cancelAnimationFrame(frame); if (scene) scene.free(); } });
    d.classList.add('viewer-dialog');
    const canvas = $('canvas', d), note = $('.viewer-note', d), view = { ...START };
    const say = (text) => { note.textContent = text; note.hidden = !text; };

    load(hero.slug).then((m) => {
      if (gone) return;
      scene = stage(canvas, m);
      const list = Model.animations(m), still = (list.find((a) => a.name === 'Stand') || list.find((a) => /^Stand\b/.test(a.name)) || list[0]);
      if (!still) throw new Error('no animations');
      const box = measure(m, scene.pose, still.i);
      let now = still, time = 0, clock = 0, last = 0, paused = false;
      $('#anims', d).innerHTML = list.map((a) => `<button type="button" data-anim="${a.i}" aria-pressed="${a === still}">${esc(a.name)}</button>`).join('');
      const find = $('#anim-find', d);
      find.hidden = list.length < 30;
      find.addEventListener('input', () => { const q = find.value.trim().toLowerCase(); for (const b of $$('[data-anim]', d)) b.hidden = !b.textContent.toLowerCase().includes(q); });
      say('');

      const paint = () => {
        const w = canvas.clientWidth, h = canvas.clientHeight, k = Math.min(window.devicePixelRatio || 1, 2);
        if (!w || !h) return;
        if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(h * k); }
        scene.draw(now.i, Math.min(time, now.length), clock, camera(box, view, w / h));
      };
      const tick = (t) => {
        if (gone) return;
        const dt = Math.min(t - (last || t), 100);
        last = t;
        if (!paused) {
          clock += dt; time += dt;
          const end = now.length + (now.loop ? 0 : PAUSE);
          if (time > end) time = now.loop ? time % now.length : 0;
        }
        paint();
        frame = requestAnimationFrame(tick);
      };
      paint();
      frame = requestAnimationFrame(tick);

      const zoom = (by) => { view.zoom = Math.min(6, Math.max(0.35, view.zoom * by)); };
      const turn = (x, y) => { view.yaw -= x; view.pitch = Math.min(1.45, Math.max(-0.5, view.pitch + y)); };
      const setPaused = (on) => { paused = on; const b = $('[data-do=pause]', d); b.textContent = on ? 'Play' : 'Pause'; b.setAttribute('aria-pressed', on); };
      d.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.anim) {
          now = list.find((a) => a.i === Number(b.dataset.anim)); time = 0; setPaused(false);
          for (const x of $$('[data-anim]', d)) x.setAttribute('aria-pressed', x === b);
        }
        const what = b.dataset.do;
        if (what === 'pause') setPaused(!paused);
        if (what === 'in') zoom(1.25);
        if (what === 'out') zoom(0.8);
        if (what === 'reset') Object.assign(view, START);
      });
      canvas.addEventListener('keydown', (e) => {
        const act = { ArrowLeft: () => turn(-0.15, 0), ArrowRight: () => turn(0.15, 0), ArrowUp: () => turn(0, 0.1), ArrowDown: () => turn(0, -0.1), '+': () => zoom(1.25), '=': () => zoom(1.25), '-': () => zoom(0.8), ' ': () => setPaused(!paused) }[e.key];
        if (act) { e.preventDefault(); act(); }
      });
      canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015))); }, { passive: false });

      const fingers = new Map();
      let moved = false;
      canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); if (!fingers.size) moved = false; fingers.set(e.pointerId, [e.clientX, e.clientY]); });
      canvas.addEventListener('pointermove', (e) => {
        const was = fingers.get(e.pointerId);
        if (!was) return;
        const at = [e.clientX, e.clientY];
        moved = true;
        if (fingers.size === 1) turn((at[0] - was[0]) * 0.01, (at[1] - was[1]) * 0.008);
        else {
          const other = [...fingers].find(([id]) => id !== e.pointerId)[1], gap = (p) => Math.hypot(p[0] - other[0], p[1] - other[1]);
          zoom(gap(at) / Math.max(gap(was), 1));
          view.lift = Math.min(0.6, Math.max(-0.6, view.lift + (at[1] - was[1]) / 2 / canvas.clientHeight / view.zoom));
        }
        fingers.set(e.pointerId, at);
      });
      const up = (e) => {
        if (!fingers.delete(e.pointerId) || !moved) return;
        // Letting go outside the window must not count as a click beside it, which would close it
        const eat = (x) => { x.stopPropagation(); x.preventDefault(); };
        addEventListener('click', eat, { capture: true, once: true });
        setTimeout(() => removeEventListener('click', eat, { capture: true }), 0);
      };
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', up);
    }).catch((e) => {
      if (gone) return;
      say(e.message === 'no webgl' ? 'This browser can’t show 3D models.' : 'The model could not be loaded. Check your connection and try again.');
      if (!/webgl|missing/.test(e.message)) console.error(e);
    });
  }
  return { open, load, stage, measure, camera, START };
})();
