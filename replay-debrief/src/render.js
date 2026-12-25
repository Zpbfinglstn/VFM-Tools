// Pure 3D projection + scene drawing for the VFM replay viewer (Phase 2).
// Zero DOM-state knowledge: every fn takes its inputs explicitly; drawScene
// draws only into the ctx it is handed. World = y-up meters; quat = (x,y,z,w)
// with identity -> +z forward (regime.py:38 fwd() convention).
import { jetType, paintJet, tintOf, rotQ } from './jetmodels.js';
import { sideLabels, isMulti, isTrackActive } from './perspective.js';
import { SETTINGS } from './settings.js';

// Shared sky and ground colours (orbit + cockpit): hazy daylight like the game, dark enough
// for the green HUD and the coloured trails to stay readable.
export const WORLD = { skyTop: '#27527f', skyLow: '#6b95b8', groundNear: '#323f38', groundFar: '#5c7176',
  grid: '190,210,205' };
const FT = 3.28084;

let warnedBadRow = false;

export function project(p, cam, w, h) {
  // world offset -> yaw (about y) -> pitch (about x) -> perspective divide.
  const dx = p[0] - cam.target[0], dy = p[1] - cam.target[1], dz = p[2] - cam.target[2];
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const x1 = dx * cy - dz * sy;
  const z1 = dx * sy + dz * cy;
  // v16.3 §1 (Gemini mirror fix): proper rotation (det=+1) matching the Unity/LH
  // world + cockpit handedness — camera on the CHASE side looking along the flight
  // axis; top-down: North (+Z) UP, East (+X) RIGHT; right turns sweep clockwise.
  // Old y2/z2/depth signs gave det=-1 — the orbit view was a mirror reflection.
  const y2 = dy * cp + z1 * sp;
  const z2 = -dy * sp + z1 * cp;
  const depth = Math.max(cam.dist + z2, 1);
  const focal = Math.min(w, h);
  return { x: w / 2 + (focal * x1) / depth, y: h / 2 - (focal * y2) / depth, depth };
}

// v11 §1: ISA compressible CAS — one source for every displayed airspeed.
// .vrb telemetry is TAS (3D world velocity); VFM's HUD/replay viewer show IAS.
// Physics (Es, turn radius, closure, bullet kinematics) stays TAS.
export function tasToIas(tasMs, altM) {
  const h = Math.max(0, altM || 0);
  const T0 = 288.15, P0 = 101325, a0 = 340.294, L = 0.0065, g = 9.80665, R = 287.058;
  let T, P;
  if (h <= 11000) {
    T = T0 - L * h;
    P = P0 * Math.pow(T / T0, g / (R * L));
  } else {
    T = 216.65;
    P = P0 * Math.pow(216.65 / T0, g / (R * L)) * Math.exp(-g * (h - 11000) / (R * T));
  }
  const a = Math.sqrt(1.4 * R * T);
  const mach = tasMs / a;
  const qc = P * (Math.pow(1 + 0.2 * mach * mach, 3.5) - 1);
  const casMs = a0 * Math.sqrt(5 * (Math.pow(qc / P0 + 1, 2 / 7) - 1));
  return { iasKt: casMs * 1.94384, iasMs: casMs, mach };
}

export function nearestKf(kfs, t) {
  // index of last kf with kf[0] <= t (binary search), clamped to the array
  if (!kfs.length) return -1;
  if (t <= kfs[0][0]) return 0;
  let lo = 0, hi = kfs.length - 1;
  if (t >= kfs[hi][0]) return hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (kfs[mid][0] <= t) lo = mid; else hi = mid;
  }
  return lo;
}

function slerpQ(a, b, f) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) { b = b.map(v => -v); d = -d; }
  if (d > 0.9995) { // near-parallel: lerp + normalize
    const r = a.map((v, i) => v + f * (b[i] - v));
    const n = Math.hypot(...r) || 1;
    return r.map(v => v / n);
  }
  const th = Math.acos(Math.min(1, Math.max(-1, d)));
  const wa = Math.sin((1 - f) * th) / Math.sin(th);
  const wb = Math.sin(f * th) / Math.sin(th);
  return a.map((v, i) => wa * v + wb * b[i]);
}

export function lerpKf(kfs, t) {
  // pos/vel lerp + quat slerp between the bracketing keyframes (phase-3 cursor)
  if (!kfs.length) return { pos: [0, 0, 0], vel: [0, 0, 0], quat: [0, 0, 0, 1] };
  const i = Math.max(0, nearestKf(kfs, t));
  const j = Math.min(i + 1, kfs.length - 1);
  const a = kfs[i], b = kfs[j];
  const span = b[0] - a[0];
  const f = span > 0 ? Math.min(1, Math.max(0, (t - a[0]) / span)) : 0;
  return {
    pos: a.slice(1, 4).map((v, k) => v + f * (b[1 + k] - v)),
    vel: a.slice(4, 7).map((v, k) => v + f * (b[4 + k] - v)),
    quat: slerpQ(a.slice(7, 11), b.slice(7, 11), f),
  };
}

export function fwd(q) {
  // regime.py:38 convention — aircraft forward in world meters
  return [2 * (q[0] * q[2] + q[3] * q[1]), 2 * (q[1] * q[2] - q[3] * q[0]),
          1 - 2 * (q[0] * q[0] + q[1] * q[1])];
}

export function validRows(kfs) {
  const out = [];
  for (const r of kfs) {
    if (Array.isArray(r) && r.length === 11) out.push(r);
    else if (!warnedBadRow) {
      warnedBadRow = true;
      console.warn('skipping malformed keyframe row (len != 11)');
    }
  }
  return out;
}

// Phase B: recency fade for the traveled trail — quadratic, long faint tail +
// bright head so direction of motion reads without arrows. frac 0=oldest -> 1=newest.
export function trailAlpha(frac) {
  const f = Math.min(1, Math.max(0, frac));
  return 0.12 + 0.88 * f * f;
}

// The orbit camera as a function: world point -> [right, up, depth], not clamped, so lines
// and polygons that pass behind the camera can be clipped properly (project() clamps).
export function camSpace(cam) {
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  return p => {
    const dx = p[0] - cam.target[0], dy = p[1] - cam.target[1], dz = p[2] - cam.target[2];
    const z1 = dx * sy + dz * cy;
    return [dx * cy - dz * sy, dy * cp + z1 * sp, cam.dist - dy * sp + z1 * cp];
  };
}
const lensOf = view => ({ focal: Math.min(view.w, view.h), cx: view.w / 2, cy: view.h / 2 });

const NEAR_M = 20;
function segment(ctx, toCam, lens, p, q) {   // adds one near-clipped line to the current path
  let a = toCam(p), b = toCam(q);
  if (a[2] < NEAR_M && b[2] < NEAR_M) return;
  const cut = (u, v) => { const k = (NEAR_M - u[2]) / (v[2] - u[2]); return [u[0] + (v[0] - u[0]) * k, u[1] + (v[1] - u[1]) * k, NEAR_M]; };
  if (a[2] < NEAR_M) a = cut(a, b); else if (b[2] < NEAR_M) b = cut(b, a);
  ctx.moveTo(lens.cx + lens.focal * a[0] / a[2], lens.cy - lens.focal * a[1] / a[2]);
  ctx.lineTo(lens.cx + lens.focal * b[0] / b[2], lens.cy - lens.focal * b[1] / b[2]);
}

const GRID_M = 1524;   // 5,000 ft squares, every fifth line heavier

// Sky, ground, horizon with compass letters, and a ground grid that fades with distance.
function paintWorld(ctx, cam, view) {
  const lens = lensOf(view), toCam = camSpace(cam), { w, h } = view;
  const hy = h / 2 - lens.focal * Math.tan(cam.pitch);      // the camera never rolls: a level horizon
  const band = (y0, y1, stops) => {
    if (y1 <= y0) return;
    const g = ctx.createLinearGradient(0, stops[0][0], 0, stops[stops.length - 1][0]);
    const lo = stops[0][0], span = (stops[stops.length - 1][0] - lo) || 1;
    for (const [y, c] of stops) g.addColorStop((y - lo) / span, c);
    ctx.fillStyle = g; ctx.fillRect(0, y0, w, y1 - y0);
  };
  const split = Math.min(h, Math.max(0, hy));
  band(0, split, [[hy - lens.focal * 0.45, WORLD.skyTop], [hy, WORLD.skyLow]]);
  band(split, h, [[hy, WORLD.groundFar], [hy + lens.focal * 0.75, WORLD.groundNear]]);
  if (cam.target[1] + cam.dist * Math.sin(cam.pitch) > 30) {  // eye above the ground
    ctx.save();
    ctx.beginPath(); ctx.rect(0, split, w, h - split); ctx.clip();
    const gx = Math.round(cam.target[0] / GRID_M), gz = Math.round(cam.target[2] / GRID_M);
    const R = 22, lines = {};                                // alpha step -> segments
    for (let i = -R; i <= R; i++) {
      for (let k = -R; k < R; k += 2) {
        const fade = Math.pow(Math.max(0, 1 - Math.hypot(i, k + 1) / R), 1.3);
        const push = (n, a, b) => {
          const al = Math.round((n % 5 === 0 ? 0.62 : 0.3) * fade * 20) / 20;
          if (al > 0) (lines[al] = lines[al] || []).push([a, b]);
        };
        push(gx + i, [(gx + i) * GRID_M, 0, (gz + k) * GRID_M], [(gx + i) * GRID_M, 0, (gz + k + 2) * GRID_M]);
        push(gz + i, [(gx + k) * GRID_M, 0, (gz + i) * GRID_M], [(gx + k + 2) * GRID_M, 0, (gz + i) * GRID_M]);
      }
    }
    ctx.lineWidth = 1;
    for (const al in lines) {
      ctx.strokeStyle = `rgba(${WORLD.grid},${al})`;
      ctx.beginPath();
      for (const [a, b] of lines[al]) segment(ctx, toCam, lens, a, b);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (hy > 0 && hy < h) {
    ctx.strokeStyle = 'rgba(225,236,245,0.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, hy); ctx.lineTo(w, hy); ctx.stroke();
    ctx.fillStyle = 'rgba(235,243,250,0.9)'; ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center';
    for (const [lab, deg] of [['N', 0], ['NE', 45], ['E', 90], ['SE', 135], ['S', 180], ['SW', 225], ['W', 270], ['NW', 315]]) {
      const a = deg * Math.PI / 180;
      const c = toCam([cam.target[0] + Math.sin(a) * 1e7, cam.target[1], cam.target[2] + Math.cos(a) * 1e7]);
      if (c[2] > 0) ctx.fillText(lab, lens.cx + lens.focal * c[0] / c[2], hy - 5);
    }
    ctx.textAlign = 'left';
  }
}

// Height above the ground: the jet's track drawn flat on the ground below it (always),
// plus — unless the heightLine option is off — a post down to y = 0 with a tick every
// 1,000 ft (longer at 5,000 ft).
function paintAltitude(ctx, rows, t, toCam, lens, rgb, maxDistM) {
  const pos = lerpKf(rows, t).pos;
  ctx.strokeStyle = 'rgba(8,14,14,0.55)'; ctx.lineWidth = 2;
  ctx.beginPath();
  const path = trailPoints(rows, t, Math.max(maxDistM, 600));
  for (let i = 1; i < path.length; i++) segment(ctx, toCam, lens, [path[i - 1].p[0], 0, path[i - 1].p[2]], [path[i].p[0], 0, path[i].p[2]]);
  ctx.stroke();
  if (!SETTINGS.heightLine) return;
  ctx.strokeStyle = `rgba(${rgb.map(c => Math.round(c + (255 - c) * 0.35))},0.8)`; ctx.lineWidth = 1;
  ctx.beginPath(); segment(ctx, toCam, lens, pos, [pos[0], 0, pos[2]]);
  const step = 1000 / FT;
  for (let n = 1; n * step < pos[1]; n++) {
    const c = toCam([pos[0], n * step, pos[2]]);
    if (c[2] < NEAR_M) continue;
    const x = lens.cx + lens.focal * c[0] / c[2], y = lens.cy - lens.focal * c[1] / c[2], half = n % 5 ? 3 : 7;
    ctx.moveTo(x - half, y); ctx.lineTo(x + half, y);
  }
  ctx.stroke();
}

// Where the jet has been: points walking backward from the interpolated position, cut at
// maxDistM of arc length (so nothing pops as keyframes pass). d = distance behind the jet.
export function trailPoints(rows, t, maxDistM) {
  if (!(maxDistM > 0)) return [];
  const now = lerpKf(rows, t), out = [{ p: now.pos, q: now.quat, d: 0 }];
  for (let i = nearestKf(rows, t); i >= 0; i--) {
    if (rows[i][0] > t) continue;
    const last = out[out.length - 1], p = rows[i].slice(1, 4);
    const seg = Math.hypot(p[0] - last.p[0], p[1] - last.p[1], p[2] - last.p[2]);
    if (seg < 1e-6) continue;
    if (seg > 2000) break;                                   // respawn jump
    if (last.d + seg >= maxDistM) {
      const f = (maxDistM - last.d) / seg;
      out.push({ p: last.p.map((v, k) => v + (p[k] - v) * f), q: rows[i].slice(7, 11), d: maxDistM });
      break;
    }
    out.push({ p, q: rows[i].slice(7, 11), d: last.d + seg });
  }
  return out;
}

// v17: world points of a jet's path between two times, as segments split at respawn
// jumps (> 2000 m between consecutive points, the trailPoints rule). Both ends are
// interpolated with lerpKf, so a past path ends exactly at the jet and a future path
// starts exactly at it. Pure: rows in, segments out.
export function pathPoints(rows, from, to) {
  if (!rows.length || !(to > from)) return [];
  const segs = [];
  let seg = [lerpKf(rows, from).pos];
  let prev = seg[0];
  const step = p => {
    const jump = Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
    if (jump > 2000) { if (seg.length > 1) segs.push(seg); seg = []; }
    seg.push(p); prev = p;
  };
  for (const r of rows) {
    if (r[0] <= from || r[0] >= to) continue;
    step(r.slice(1, 4));
  }
  step(lerpKf(rows, to).pos);
  if (seg.length > 1) segs.push(seg);
  return segs;
}

// The trail is a wing-wide ribbon, lit on its upper side and dark underneath, so bank and
// pull can be read along it; a bright centre line keeps it visible edge-on.
function paintTrail(ctx, rows, t, toCam, lens, rgb, maxDistM, eye) {
  const pts = trailPoints(rows, t, maxDistM);
  if (pts.length < 2) return;
  const lit = rgb.map(c => Math.round(c + (255 - c) * 0.25)), dark = rgb.map(c => Math.round(c * 0.5));
  const edge = pts.map(o => {
    const c = toCam(o.p), half = Math.max(5, 5 * Math.max(c[2], 1) / lens.focal), r = rotQ(o.q, [half, 0, 0]);
    return { c, l: toCam([o.p[0] - r[0], o.p[1] - r[1], o.p[2] - r[2]]), r: toCam([o.p[0] + r[0], o.p[1] + r[1], o.p[2] + r[2]]) };
  });
  const sx = c => lens.cx + lens.focal * c[0] / c[2], sy = c => lens.cy - lens.focal * c[1] / c[2];
  for (let i = pts.length - 1; i > 0; i--) {
    const A = edge[i], B = edge[i - 1];
    if (Math.min(A.l[2], A.r[2], B.l[2], B.r[2]) < NEAR_M) continue;
    const up = rotQ(pts[i].q, [0, 1, 0]), p = pts[i].p;
    const above = up[0] * (eye[0] - p[0]) + up[1] * (eye[1] - p[1]) + up[2] * (eye[2] - p[2]) > 0;
    const a = trailAlpha(1 - (pts[i].d + pts[i - 1].d) / 2 / maxDistM);
    ctx.globalAlpha = a * 0.6;
    ctx.fillStyle = `rgb(${(above ? lit : dark).join(',')})`;
    ctx.beginPath();
    ctx.moveTo(sx(A.l), sy(A.l)); ctx.lineTo(sx(B.l), sy(B.l)); ctx.lineTo(sx(B.r), sy(B.r)); ctx.lineTo(sx(A.r), sy(A.r));
    ctx.closePath(); ctx.fill();
    ctx.globalAlpha = a;
    ctx.strokeStyle = `rgb(${rgb.join(',')})`; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(sx(A.c), sy(A.c)); ctx.lineTo(sx(B.c), sy(B.c)); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// ---- jet labels ------------------------------------------------------------------
// Each jet's text block goes in the first free slot around it, preferring the slot it had
// last frame so labels do not hop. Pure apart from that memory; blocks and jets are boxes.
const lastSlot = new Map();
const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function layoutLabels(items, view, taken = []) {
  const jets = items.map(o => ({ x: o.x - o.size / 2, y: o.y - o.size / 2, w: o.size, h: o.size }));
  const placed = taken.slice();
  return items.map((o, i) => {
    const g = o.size / 2 + 8;
    const slots = [];
    for (const m of [0, 26, 60]) slots.push([o.x + g + m, o.y - g - o.h], [o.x + g + m, o.y + g], [o.x - g - m - o.w, o.y - g - o.h],
      [o.x - g - m - o.w, o.y + g], [o.x - o.w / 2, o.y - g - o.h - m], [o.x - o.w / 2, o.y + g + m]);
    const free = ([x, y]) => {
      const b = { x, y, w: o.w, h: o.h };
      return x >= 4 && y >= 4 && x + o.w <= view.w - 4 && y + o.h <= view.h - 4
        && !placed.some(p => hits(b, p)) && !jets.some((j, k) => k !== i && hits(b, j));
    };
    const was = lastSlot.get(o.key);
    let s = was != null && free(slots[was]) ? was : slots.findIndex(free);
    if (s < 0) s = 0;
    lastSlot.set(o.key, s);
    const box = { x: Math.min(view.w - o.w - 4, Math.max(4, slots[s][0])), y: Math.min(view.h - o.h - 4, Math.max(4, slots[s][1])), w: o.w, h: o.h };
    placed.push(box);
    return box;
  });
}

// Phase B: top-left legend — role swatches + VERBATIM header labels (replay157
// meta-less opponent renders "BANDIT — 15"; no invented names). Degrades gracefully.
function legend(ctx, data, view, jt, sl) {   // returns its box, so jet labels avoid it
  // F3c: SELF/BANDIT follow the chosen perspective (sl), not a hardcoded dave/opp.
  ctx.font = '12px system-ui, sans-serif';
  const room = Math.max(120, view.w - 200);   // the view switch has the right-hand corner
  const fit = (role, name, jet) => {
    let s = String(name ?? ''), cut = s;
    const line = () => `${role} — ${cut} (${jet})`;
    while (cut.length > 3 && ((ctx.measureText(line()) || {}).width || 0) > room) { s = s.slice(0, -1); cut = s + '...'; }
    return line();
  };
  const items = [[TEAM_BLUE, fit('SELF', sl.selfLabel, jt[sl.self])], [TEAM_RED, fit('BANDIT', sl.banditLabel, jt[sl.bandit])]];
  const x = 12, y = 16, lh = 18, sw = 13;
  ctx.fillStyle = 'rgba(6,10,20,0.55)';
  const wide = Math.max(...items.map(i => (ctx.measureText(i[1]) || {}).width || 0)) + sw + 18;
  ctx.fillRect(x - 5, y - 12, wide, items.length * lh + 8);
  items.forEach(([c, txt], i) => {
    const yy = y + i * lh;
    ctx.fillStyle = c;
    ctx.fillRect(x, yy - 9, sw, sw);
    ctx.fillStyle = '#cfe0f5';
    ctx.fillText(txt, x + sw + 6, yy);
  });
  return { x: x - 5, y: y - 12, w: wide, h: items.length * lh + 8 };
}


// ---- v16.5 (Gemini spec + addendum): multi-aircraft scene layer -------------
// Every aircraft draws in its TEAM color (friendly blue / hostile red); missiles
// are small orange-red dots with a short trail; flares are amber-white sparks
// with a 0.6 s fading ember trail (NO label, NO threat alert — addendum §1).

export const TEAM_BLUE = '#5cb0ff';
export const TEAM_RED = '#ff6e66';

function drawMissiles(ctx, data, t, cam, view) {
  for (const m of data.missiles || []) {
    if (t < m.tStart || t > m.tEnd) continue;
    const st = lerpKf(m.kfs, t);
    const p = project(st.pos, cam, view.w, view.h);
    if (p.depth <= 0) continue;
    // short trail: last ~1.2 s of the flight path
    ctx.strokeStyle = 'rgba(255,94,58,0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let started = false;
    for (const k of m.kfs) {
      if (k[0] > t) break;
      if (k[0] < t - 1.2) continue;
      const q = project([k[1], k[2], k[3]], cam, view.w, view.h);
      if (q.depth <= 0) { started = false; continue; }
      if (!started) { ctx.moveTo(q.x, q.y); started = true; } else ctx.lineTo(q.x, q.y);
    }
    const pNow = project(st.pos, cam, view.w, view.h);
    if (pNow.depth > 0) { ctx.lineTo(pNow.x, pNow.y); }
    ctx.stroke();
    ctx.fillStyle = '#ff5e3a';
    ctx.beginPath(); ctx.arc(p.x, p.y, 2.4, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = '#ffd2c4';
    ctx.beginPath(); ctx.arc(p.x, p.y, 1.0, 0, 2 * Math.PI); ctx.fill();
  }
}

// v16.5.2 §E: flare ember persistence — the bloom stays visible (fading) for
// FLARE_PERSIST_S after tEnd; the ribbon spans FLARE_TRAIL_S of flight path.
const FLARE_PERSIST_S = 2.5;
const FLARE_TRAIL_S = 2.5;

function drawFlares(ctx, data, t, cam, view) {
  // addendum §1: active flares = glowing amber-white sparks + ember ribbon; no
  // text label, no inbound alert. v16.5.2 §E: 2.5 s trail + post-tEnd fade.
  for (const fl of data.flares || []) {
    if (t < fl.tStart || t > fl.tEnd + FLARE_PERSIST_S || !fl.kfs || !fl.kfs.length) continue;
    const tClamped = Math.min(t, fl.tEnd);
    const fade = t <= fl.tEnd ? 1.0 : Math.max(0, 1 - (t - fl.tEnd) / FLARE_PERSIST_S);
    const st = lerpKf(fl.kfs, tClamped);
    const p = project(st.pos, cam, view.w, view.h);
    const age = tClamped - fl.tStart;
    // Persistent ember/smoke ribbon along the flare's flight path
    ctx.strokeStyle = `rgba(255,190,59,${(0.55 * fade).toFixed(3)})`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let started = false;
    for (const k of fl.kfs) {
      if (k[0] > tClamped) break;
      if (k[0] < t - FLARE_TRAIL_S) continue;
      const q = project([k[1], k[2], k[3]], cam, view.w, view.h);
      if (q.depth <= 0) { started = false; continue; }
      if (!started) { ctx.moveTo(q.x, q.y); started = true; } else ctx.lineTo(q.x, q.y);
    }
    if (started && p.depth > 0) ctx.lineTo(p.x, p.y);
    ctx.stroke();
    if (p.depth <= 0) continue;
    const glow = (0.72 + 0.28 * Math.sin(age * 25)) * fade; // bright ember shimmer
    ctx.globalAlpha = glow * 0.35;
    ctx.fillStyle = '#ff9d3f';
    ctx.beginPath(); ctx.arc(p.x, p.y, 8.5 * (0.6 + 0.4 * fade), 0, 2 * Math.PI); ctx.fill();
    ctx.globalAlpha = glow;
    ctx.fillStyle = '#ffbe3b';
    ctx.beginPath(); ctx.arc(p.x, p.y, 4.2 * (0.5 + 0.5 * fade), 0, 2 * Math.PI); ctx.fill();
    if (t <= fl.tEnd) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(p.x, p.y, 1.8, 0, 2 * Math.PI); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

// v17: the faint full-match line (past only, under the ribbon) and the optional
// dashed future path, drawn for every jet currently on screen — 1v1 and lobbies alike.
// Uses the near-plane-clipped segment(), split at respawn jumps by pathPoints().
function paintPaths(ctx, list, t, toCam, lens) {
  const full = (SETTINGS.trailDistFt || 0) >= 30000;
  const future = !!SETTINGS.futurePath;
  if (!full && !future) return;
  for (const j of list) {
    const rows = j.rows;
    if (!rows.length) continue;
    if (full) {
      const segs = pathPoints(rows, rows[0][0], t);
      if (segs.length) {
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(220,232,245,0.28)';
        ctx.setLineDash([]);
        ctx.beginPath();
        for (const s of segs) for (let i = 1; i < s.length; i++) segment(ctx, toCam, lens, s[i - 1], s[i]);
        ctx.stroke();
      }
    }
    if (future) {
      const segs = pathPoints(rows, t, rows[rows.length - 1][0]);
      if (segs.length) {
        ctx.strokeStyle = `rgba(${j.rgb.join(',')},0.75)`;
        ctx.lineWidth = 1.75;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        for (const s of segs) for (let i = 1; i < s.length; i++) segment(ctx, toCam, lens, s[i - 1], s[i]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }
}

// All aircraft with their world effects, far to near. jets: [{key, rows, friendly, role,
// label, model}]. Returns the on-screen marks overlays.js hangs the labels on.
function paintJets(ctx, jets, t, cam, view) {
  const toCam = camSpace(cam), lens = lensOf(view), maxDistM = (SETTINGS.trailDistFt || 0) * 0.3048;
  const cp = Math.cos(cam.pitch);
  const eye = [cam.target[0] - Math.sin(cam.yaw) * cp * cam.dist, cam.target[1] + Math.sin(cam.pitch) * cam.dist,
               cam.target[2] - Math.cos(cam.yaw) * cp * cam.dist];
  const minPx = view.w <= 800 ? 42 : 58;
  const list = jets.map(j => { const s = lerpKf(j.rows, t); return Object.assign({ s, d: toCam(s.pos)[2], rgb: tintOf(j.friendly) }, j); })
    .sort((a, b) => b.d - a.d);
  paintPaths(ctx, list, t, toCam, lens);
  for (const j of list) paintAltitude(ctx, j.rows, t, toCam, lens, j.rgb, maxDistM);
  for (const j of list) paintTrail(ctx, j.rows, t, toCam, lens, j.rgb, maxDistM, eye);
  const marks = [];
  for (const j of list) {
    const m = paintJet(ctx, { model: j.model, pos: j.s.pos, quat: j.s.quat, tint: j.rgb, toCam, lens, minPx, near: NEAR_M });
    if (m) marks.push({ key: j.key, x: m.x, y: m.y, size: Math.min(m.size, 160), color: j.friendly ? TEAM_BLUE : TEAM_RED,
      title: `${j.role ? j.role + ' ' : ''}${j.label ?? ''} (${j.model})`, major: !!j.role });
  }
  return marks;
}

function multiJets(data, t, jt, sl) {
  const kfAll = data.keyframes || {}, out = [];
  for (const tr of data.allTracks || []) {   // rows are metadata; the motion is in keyframes[key]
    const rows = validRows(kfAll[tr.key] || []);
    if (!rows.length || !isTrackActive(data, tr, rows, t)) continue;   // dead players leave the map
    const isSelf = tr.key === sl.self;
    const friendly = tr.team != null && sl.selfTeam != null ? String(tr.team) === String(sl.selfTeam) : isSelf;
    out.push({ key: tr.key, rows, friendly: isSelf || friendly, role: isSelf ? 'SELF' : tr.key === sl.bandit ? 'BANDIT' : null,
      label: tr.label, model: jt[tr.key] || 'generic' });
  }
  return out;
}

export function drawScene(ctx, data, t, cam, view) {
  paintWorld(ctx, cam, view);
  const jt = jetType(data);   // jet types from the ledger (.vri vehicle, exact name match)
  if (typeof window !== 'undefined') window.__vfmJets = jt;
  if (isMulti(data)) {        // lobby: every living jet in team colours, plus missiles and flares
    const marks = paintJets(ctx, multiJets(data, t, jt, sideLabels(data, t)), t, cam, view);
    drawMissiles(ctx, data, t, cam, view);
    drawFlares(ctx, data, t, cam, view);
    if (typeof window !== 'undefined')
      window.__vfmMulti = { aircraft: (data.allTracks || []).length, missiles: (data.missiles || []).length, flares: (data.flares || []).length };
    return { marks, taken: [] };
  }
  // SELF / BANDIT follow the chosen perspective: self blue, bandit red
  const sl = sideLabels(data);
  const self = validRows(data.keyframes[sl.self]);
  const bandit = validRows(data.keyframes[sl.bandit]);
  const jets = [{ key: sl.self, rows: self, friendly: true, role: 'SELF', label: sl.selfLabel, model: jt[sl.self] || 'generic' },
                { key: sl.bandit, rows: bandit, friendly: false, role: 'BANDIT', label: sl.banditLabel, model: jt[sl.bandit] || 'generic' }];
  const marks = paintJets(ctx, jets.filter(j => j.rows.length), t, cam, view);
  return { marks, taken: [legend(ctx, data, view, jt, sl)] };
}
