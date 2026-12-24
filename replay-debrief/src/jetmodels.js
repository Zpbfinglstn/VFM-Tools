// Phase E3: jet planforms + type resolution (Dave's item 3). LEAF module —
// imports NOTHING (render.js imports it). Planforms are top-view polygons in
// body axes (x-right, z-fwd, y=0), "modeled after" real jets — approximate dims
// for rendering only, NO aerodynamic claim (spec constraint). Jet ID source is
// .vri players[].vehicle ONLY (0=T15/1=T16/2=T18; README §4 jet mapping) —
// raw-.vrb etype is TEAM, never jet. Name match is EXACT (strip+lower equality —
// the r157 '15' vs 'viper-15x' substring trap, judge pre-gate), never guess
// from track count; missing/meta-less -> 'generic', never throws.
export const PLANFORMS = {
  // F-15 Eagle: L~19.4 m, span~13.0 m — large twin-tail interceptor
  T15: { len: 19.4, span: 13.0, pts: [
    [0, 0, 9.7], [1.1, 0, 4.0], [1.8, 0, 0.5], [6.5, 0, -2.8], [6.2, 0, -4.0],
    [2.0, 0, -3.4], [1.4, 0, -6.5], [3.4, 0, -8.8], [0.5, 0, -8.2], [0, 0, -9.7],
    [-0.5, 0, -8.2], [-3.4, 0, -8.8], [-1.4, 0, -6.5], [-2.0, 0, -3.4],
    [-6.2, 0, -4.0], [-6.5, 0, -2.8], [-1.8, 0, 0.5], [-1.1, 0, 4.0]] },
  // F-16 Falcon: L~15.0 m, span~9.9 m — single-engine delta + strakes
  T16: { len: 15.0, span: 9.9, pts: [
    [0, 0, 7.5], [0.9, 0, 3.0], [1.5, 0, 0.3], [4.95, 0, -2.6], [4.6, 0, -3.6],
    [1.7, 0, -3.0], [1.1, 0, -5.6], [2.8, 0, -7.2], [0.4, 0, -6.6], [0, 0, -7.5],
    [-0.4, 0, -6.6], [-2.8, 0, -7.2], [-1.1, 0, -5.6], [-1.7, 0, -3.0],
    [-4.6, 0, -3.6], [-4.95, 0, -2.6], [-1.5, 0, 0.3], [-0.9, 0, 3.0]] },
  // F/A-18 Hornet: L~18.3 m, span~11.4 m — twin-tail, leading-edge extensions
  T18: { len: 18.3, span: 11.4, pts: [
    [0, 0, 9.15], [1.0, 0, 4.2], [2.2, 0, 1.0], [5.7, 0, -2.2], [5.4, 0, -3.4],
    [2.2, 0, -3.0], [1.6, 0, -6.0], [3.6, 0, -8.4], [0.5, 0, -7.8], [0, 0, -9.15],
    [-0.5, 0, -7.8], [-3.6, 0, -8.4], [-1.6, 0, -6.0], [-2.2, 0, -3.0],
    [-5.4, 0, -3.4], [-5.7, 0, -2.2], [-2.2, 0, 1.0], [-1.0, 0, 4.2]] },
  // generic: symmetric delta placeholder when vehicle unknown/missing
  generic: { len: 11.4, span: 8.0, pts: [
    [0, 0, 6.0], [0.8, 0, 2.0], [4.0, 0, -2.0], [3.6, 0, -3.2],
    [1.0, 0, -2.8], [0.4, 0, -5.4], [-0.4, 0, -5.4], [-1.0, 0, -2.8],
    [-3.6, 0, -3.2], [-4.0, 0, -2.0], [-0.8, 0, 2.0]] },
};

// Scale adjudication (architect 91c3328, option b): uniform inflation so the
// silhouette replaces the phase-B icon it replaces at comparable projected size.
// INK_SCALE = MARKER_M / T16_SPAN = 50 / 9.9 — the original 50 m icon
// normalized to the T16 span. RELATIVE span ratios preserved (T15 > T18 > T16
// at base); NO metric-scale claim in UI text/docs (spec constraint). If MARKER_M
// ever changes, update this constant — jetmodels.test.mjs guards the ratio.
export const INK_SCALE = 50 / 9.9;

const VEH = { 0: 'T15', 1: 'T16', 2: 'T18' };

export function rotQ(q, v) { // v16.3: exported for render.js 3D faces // v' = v + 2w(q×v) + 2(q×(q×v)) — same formula as overlays.js
  const a = [q[1] * v[2] - q[2] * v[1], q[2] * v[0] - q[0] * v[2], q[0] * v[1] - q[1] * v[0]];
  const b = [q[1] * a[2] - q[2] * a[1], q[2] * a[0] - q[0] * a[2], q[0] * a[1] - q[1] * a[0]];
  return [v[0] + 2 * (q[3] * a[0] + b[0]), v[1] + 2 * (q[3] * a[1] + b[1]),
          v[2] + 2 * (q[3] * a[2] + b[2])];
}

export function jetType(data) {
  // {dave, opp} jet IDs: ledger.players (dict = cache shape, list = .vri-bridge
  // shape) matched EXACTLY against header labels -> vehicle -> T15/T16/T18.
  const led = data && data.ledger && data.ledger.players;
  const hl = (data && data.timeline && data.timeline.header) || {};
  const players = Array.isArray(led) ? led
    : (led && typeof led === 'object') ? Object.values(led) : [];
  const resolve = label => {
    const want = String(label == null ? '' : label).trim().toLowerCase();
    if (!want) return 'generic';
    const p = players.find(x => x && String(x.name == null ? '' : x.name)
      .trim().toLowerCase() === want);
    return (p && VEH[p.vehicle]) || 'generic';
  };
  // v5: keys match PERSPECTIVE track keys ('dave'/'opponent') — render.js looks up
  // jt[sl.bandit] with sl.bandit='opponent'; the old 'opp' key silently missed.
  // v16.5.1: resolve EVERY allTracks key — stray aircraft ('15' in r157) previously
  // fell through to the pair jets and rendered with the wrong planform.
  const out = { dave: resolve(hl.dave_label), opponent: resolve(hl.opp_label) };
  for (const tr of (data && data.allTracks) || []) {
    if (tr && tr.key) out[tr.key] = resolve(tr.label);
  }
  return out;
}

export function silhouette(model, quat, pos) {
  // planform pts scaled by INK_SCALE (uniform, no per-call param), rotated by
  // attitude quat, translated to pos -> world pts
  const pf = PLANFORMS[model] || PLANFORMS.generic;
  return pf.pts.map(p => {
    const v = rotQ(quat, [p[0] * INK_SCALE, p[1] * INK_SCALE, p[2] * INK_SCALE]);
    return [pos[0] + v[0], pos[1] + v[1], pos[2] + v[2]];
  });
}

// ---- solid low-poly aircraft -----------------------------------------------------
// Flat-shaded meshes in real metres, body axes x-right / y-up / z-forward, built once per
// model from lofted tubes (closed, back faces culled) and thin plates (two-sided). Shapes
// follow the real jets the game models: approximate, for recognition only.
const TINT = { body: 1, wing: 0.94, tail: 1.1, intake: 0.7, nozzle: 0.3, glass: 0.2 };

function builder() {
  const v = [], f = [];
  const vert = p => v.push(p) - 1;
  const cross3 = (a, b, c) => {
    const p = v[a], q = v[b], r = v[c];
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], w = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const L = Math.hypot(n[0], n[1], n[2]) || 1;
    return n.map(x => x / L);
  };
  // `from` = a point inside the solid: the normal is turned to face away from it
  const face = (part, idx, from) => {
    let n = cross3(idx[0], idx[1], idx[2]);
    if (idx.length > 3 && Math.hypot(...n) < 0.5) n = cross3(idx[0], idx[2], idx[3]);
    if (from) {
      const c = [0, 1, 2].map(k => idx.reduce((s, i) => s + v[i][k], 0) / idx.length - from[k]);
      if (n[0] * c[0] + n[1] * c[1] + n[2] * c[2] < 0) n = n.map(x => -x);
    }
    f.push({ part, idx, n, two: !from });
  };
  // tube through sections [z, xc, yc, halfWidth, halfHeight]; a zero-size section is a tip
  const tube = (part, sides, secs, open = false) => {
    const rot = Math.PI / sides;
    const rings = secs.map(([z, x, y, w, h]) => (w <= 0 ? [vert([x, y, z])]
      : Array.from({ length: sides }, (_, i) => {
        const a = rot + i * 2 * Math.PI / sides, k = 1 / Math.cos(rot);
        return vert([x + w * Math.sin(a) * k, y + h * Math.cos(a) * k, z]);
      })));
    for (let s = 1; s < secs.length; s++) {
      const A = rings[s - 1], B = rings[s];
      const mid = [0, 1, 2].map(k => (k === 0 ? (secs[s - 1][1] + secs[s][1]) / 2
        : k === 1 ? (secs[s - 1][2] + secs[s][2]) / 2 : (secs[s - 1][0] + secs[s][0]) / 2));
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        if (A.length === 1) face(part, [A[0], B[i], B[j]], mid);
        else if (B.length === 1) face(part, [A[i], A[j], B[0]], mid);
        else face(part, [A[i], A[j], B[j], B[i]], mid);
      }
    }
    const cap = (ring, sec, dz, p) => { if (ring.length > 1) face(p, ring, [sec[1], sec[2], sec[0] + dz]); };
    if (!open) cap(rings[0], secs[0], -0.5, part === 'body' ? 'intake' : part);
    cap(rings[rings.length - 1], secs[secs.length - 1], 0.5, 'nozzle');
  };
  const plate = (part, pts) => face(part, pts.map(vert));
  const both = (part, pts) => { plate(part, pts); plate(part, pts.map(p => [-p[0], p[1], p[2]])); };
  // wing split into an inner and an outer panel, so depth sorting has smaller pieces
  const wing = (part, [r0, t0, t1, r1], cut = 0.5) => {
    const m = (a, b) => a.map((x, i) => x + (b[i] - x) * cut);
    both(part, [r0, m(r0, t0), m(r1, t1), r1]);
    both(part, [m(r0, t0), t0, t1, m(r1, t1)]);
  };
  const pair = (part, sides, secs) => { tube(part, sides, secs);
    tube(part, sides, secs.map(s => [s[0], -s[1], s[2], s[3], s[4]])); };
  return { v, f, tube, pair, plate, both, wing };
}

const BUILD = {
  T15(m) {   // F-15: broad flat body, big shoulder wing, two upright fins
    m.tube('body', 8, [[9.7, 0, -0.1, 0, 0], [8.4, 0, -0.05, 0.42, 0.42], [6.6, 0, 0.05, 0.75, 0.8],
      [4.4, 0, 0.15, 0.9, 1.0], [1.0, 0, 0.2, 1.0, 1.0], [-5.6, 0, 0.1, 0.9, 0.65]]);
    m.tube('glass', 6, [[6.7, 0, 0.75, 0, 0], [5.4, 0, 1.05, 0.5, 0.6], [4.0, 0, 1.15, 0.52, 0.65], [2.0, 0, 1.0, 0, 0]]);
    m.pair('body', 4, [[4.3, 1.5, 0.0, 0.5, 0.85], [0.6, 1.45, -0.05, 0.62, 0.85], [-4.6, 1.1, 0, 0.9, 0.8]]);
    m.pair('nozzle', 8, [[-4.6, 1.02, 0, 0.85, 0.8], [-7.6, 0.98, 0, 0.78, 0.75], [-8.7, 0.98, 0, 0.55, 0.55]]);
    m.wing('wing', [[1.9, 0.62, 2.7], [6.5, 0.55, -2.3], [6.2, 0.55, -4.1], [1.9, 0.62, -4.4]]);
    m.both('wing', [[1.7, 0.1, -5.0], [4.4, 0.05, -7.7], [4.4, 0.05, -9.2], [1.8, 0.1, -9.0]]);
    m.both('tail', [[1.85, 0.6, -4.0], [2.0, 3.9, -7.3], [2.0, 3.9, -8.7], [1.85, 0.6, -7.8]]);
  },
  T16(m) {   // F-16: single round body, chin intake, blended strakes, one tall fin
    m.tube('body', 8, [[7.5, 0, 0.1, 0, 0], [6.3, 0, 0.1, 0.32, 0.32], [4.6, 0, 0.15, 0.55, 0.6],
      [2.4, 0, 0.15, 0.68, 0.75], [-1.5, 0, 0.1, 0.82, 0.78], [-5.4, 0, 0.1, 0.68, 0.68]]);
    m.tube('nozzle', 8, [[-5.4, 0, 0.1, 0.66, 0.66], [-6.9, 0, 0.1, 0.48, 0.48]]);
    m.tube('glass', 6, [[5.1, 0, 0.6, 0, 0], [3.9, 0, 0.95, 0.42, 0.52], [2.5, 0, 0.98, 0.42, 0.55], [0.7, 0, 0.75, 0, 0]]);
    m.tube('body', 4, [[3.1, 0, -0.85, 0.5, 0.38], [0.2, 0, -0.75, 0.55, 0.45], [-3.4, 0, -0.45, 0.4, 0.3]]);
    m.both('wing', [[0.45, 0.25, 4.0], [1.35, 0.2, 0.9], [1.2, 0.2, -0.6], [0.6, 0.25, -0.6]]);
    m.wing('wing', [[0.75, 0.2, 1.3], [4.8, 0.15, -2.2], [4.8, 0.15, -3.4], [0.75, 0.2, -3.4]]);
    m.both('tail', [[4.95, 0.05, -1.5], [4.95, 0.28, -1.8], [4.95, 0.28, -4.2], [4.95, 0.05, -4.2]]);
    m.both('wing', [[0.65, 0, -4.4], [2.8, -0.15, -6.2], [2.8, -0.15, -7.3], [0.65, 0, -7.0]]);
    m.plate('tail', [[0, 0.7, -1.9], [0, 3.9, -5.7], [0, 3.9, -7.4], [0, 0.7, -6.3]]);
    m.both('tail', [[0.4, -0.5, -3.9], [0.75, -1.2, -4.7], [0.75, -1.2, -5.4], [0.4, -0.5, -5.5]]);
  },
  T18(m) {   // F/A-18: long leading-edge extensions, short straight wing, canted fins
    m.tube('body', 8, [[9.15, 0, 0, 0, 0], [7.8, 0, 0.0, 0.4, 0.4], [6.0, 0, 0.1, 0.62, 0.7],
      [3.6, 0, 0.2, 0.75, 0.9], [-1.0, 0, 0.15, 0.95, 0.85], [-5.8, 0, 0.1, 0.85, 0.6]]);
    m.tube('glass', 6, [[6.5, 0, 0.7, 0, 0], [5.2, 0, 1.0, 0.46, 0.55], [3.8, 0, 1.1, 0.46, 0.6], [1.9, 0, 0.95, 0, 0]]);
    m.pair('body', 4, [[1.6, 1.2, -0.25, 0.42, 0.5], [-1.4, 1.1, -0.2, 0.6, 0.6], [-5.6, 0.8, -0.05, 0.7, 0.62]]);
    m.pair('nozzle', 8, [[-5.6, 0.68, 0, 0.62, 0.62], [-7.2, 0.62, 0, 0.55, 0.55], [-8.0, 0.6, 0, 0.42, 0.42]]);
    m.both('wing', [[0.55, 0.45, 5.9], [1.55, 0.45, 3.6], [2.15, 0.42, 0.9], [0.75, 0.42, 0.3]]);
    m.wing('wing', [[1.3, 0.4, 0.9], [5.7, 0.3, -1.2], [5.7, 0.3, -2.9], [1.3, 0.4, -3.5]]);
    m.both('wing', [[1.35, 0, -5.4], [3.6, -0.1, -7.5], [3.6, -0.1, -8.9], [1.35, 0, -8.2]]);
    m.both('tail', [[1.15, 0.6, -2.9], [2.35, 3.5, -5.6], [2.35, 3.5, -7.0], [1.15, 0.6, -6.2]]);
  },
  generic(m) {   // unknown type: plain delta
    m.tube('body', 6, [[6, 0, 0, 0, 0], [3.4, 0, 0.05, 0.5, 0.55], [-1, 0, 0.05, 0.7, 0.65], [-4.6, 0, 0, 0.5, 0.5]]);
    m.tube('glass', 4, [[3.6, 0, 0.5, 0, 0], [2.3, 0, 0.75, 0.3, 0.4], [0.6, 0, 0.6, 0, 0]]);
    m.wing('wing', [[0.5, 0, 2.2], [4.0, 0, -2.6], [4.0, 0, -3.4], [0.5, 0, -3.8]]);
    m.plate('tail', [[0, 0.5, -1.6], [0, 2.6, -4.2], [0, 2.6, -5.2], [0, 0.4, -4.6]]);
  },
};

const meshes = {};
export function jetMesh(model) {
  const key = BUILD[model] ? model : 'generic';
  if (!meshes[key]) { const m = builder(); BUILD[key](m); meshes[key] = { verts: m.v, faces: m.f }; }
  return meshes[key];
}

const SUN = (v => v.map(x => x / Math.hypot(...v)))([0.45, 0.8, -0.4]);   // world direction to the light
const PAINT = { self: [88, 170, 255], bandit: [255, 92, 84], neutral: [150, 165, 185] };
export const tintOf = friendly => (friendly ? PAINT.self : PAINT.bandit);

// Draw one jet. toCam(worldPoint) -> camera coordinates [right, up, depth]; the lens is
// {focal, cx, cy}. minPx keeps a far jet visible by scaling it up to that length on screen.
// Returns {x, y, size} (screen centre and approximate length) or null when out of view.
export function paintJet(ctx, { model, pos, quat, tint, toCam, lens, minPx = 0, near = 1.5 }) {
  const c0 = toCam(pos);
  const mesh = jetMesh(model), len = (PLANFORMS[model] || PLANFORMS.generic).len;
  if (c0[2] < -len) return null;
  const px = lens.focal / Math.max(c0[2], near);            // pixels per metre at the jet
  const k = Math.max(1, minPx / (16 * px));                 // one factor for every type: relative size holds
  const cam = mesh.verts.map(p => {
    const w = rotQ(quat, [p[0] * k, p[1] * k, p[2] * k]);
    return toCam([pos[0] + w[0], pos[1] + w[1], pos[2] + w[2]]);
  });
  const draw = [];
  // body-frame light and world-up shading; facing is decided in camera space from the polygon
  const base = toCam([0, 0, 0]);
  for (const f of mesh.faces) {
    const nW = rotQ(quat, f.n), e = toCam(nW);
    let n = [e[0] - base[0], e[1] - base[1], e[2] - base[2]];
    const poly = f.idx.map(i => cam[i]);
    let d = 0; for (const p of poly) d += p[2]; d /= poly.length;
    const q = poly[0], facing = -(n[0] * q[0] + n[1] * q[1] + n[2] * q[2]);
    if (facing <= 0 && !f.two) continue;
    const s = facing < 0 ? -1 : 1;
    const lit = s * (nW[0] * SUN[0] + nW[1] * SUN[1] + nW[2] * SUN[2]);
    draw.push({ poly, d, part: f.part, shade: 0.5 + 0.5 * Math.max(0, lit) + 0.12 * s * nW[1] });
  }
  draw.sort((a, b) => b.d - a.d);
  ctx.lineWidth = 0.7; ctx.lineJoin = 'round';
  for (const f of draw) {
    const pts = f.poly.some(p => p[2] < near) ? clipNear(f.poly, near) : f.poly;
    if (pts.length < 3) continue;
    const m = (TINT[f.part] || 1) * f.shade;
    const col = `rgb(${tint.map(c => Math.round(Math.min(255, f.part === 'glass' ? 30 + c * m : c * m))).join(',')})`;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const x = lens.cx + lens.focal * p[0] / p[2], y = lens.cy - lens.focal * p[1] / p[2];
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = col; ctx.fill();
    ctx.strokeStyle = col; ctx.stroke();                    // same colour: hides seams between faces
  }
  if (c0[2] < near) return null;
  return { x: lens.cx + c0[0] * px, y: lens.cy - c0[1] * px, size: len * k * px };
}

function clipNear(poly, near) {
  const out = [];
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length], ia = a[2] >= near, ib = b[2] >= near;
    if (ia) out.push(a);
    if (ia !== ib) {
      const f = (near - a[2]) / (b[2] - a[2]);
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, near]);
    }
  });
  return out;
}
