// Pure 3D projection + scene drawing for the VFM replay viewer (Phase 2).
// Zero DOM-state knowledge: every fn takes its inputs explicitly; drawScene
// draws only into the ctx it is handed. World = y-up meters; quat = (x,y,z,w)
// with identity -> +z forward (regime.py:38 fwd() convention).
// v16.3 §6: 3D jet faces + body-axis rotation for the orbit marker
import { jetType, jet3DFaces, rotQ, INK_SCALE } from './jetmodels.js';
import { sideLabels, isMulti, isTrackActive } from './perspective.js';
import { SETTINGS } from './settings.js';

const MARKER_M = 50; // aircraft icon length in world meters (phase B: 30 -> 50)
const HEADING_M = 120; // heading vector length (attitude truth, distinct from icon)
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

function polyline(ctx, rows, uptoT, cam, view, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  let started = false;
  for (const r of rows) {
    if (uptoT !== null && r[0] > uptoT) break;
    const s = project([r[1], r[2], r[3]], cam, view.w, view.h);
    if (!started) { ctx.moveTo(s.x, s.y); started = true; } else ctx.lineTo(s.x, s.y);
  }
  ctx.stroke();
}

function groundGrid(ctx, rows, cam, view) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const r of rows) {
    minX = Math.min(minX, r[1]); maxX = Math.max(maxX, r[1]);
    minZ = Math.min(minZ, r[3]); maxZ = Math.max(maxZ, r[3]);
  }
  if (!Number.isFinite(minX)) return;
  const span = Math.max(maxX - minX, maxZ - minZ, 100);
  const step = Math.pow(10, Math.floor(Math.log10(span / 8))) *
    (span / 8 / Math.pow(10, Math.floor(Math.log10(span / 8))) >= 5 ? 5 : 1);
  ctx.strokeStyle = 'rgba(120,150,200,0.12)';
  ctx.lineWidth = 1;
  for (let x = Math.floor(minX / step) * step; x <= maxX; x += step) {
    const a = project([x, 0, minZ], cam, view.w, view.h);
    const b = project([x, 0, maxZ], cam, view.w, view.h);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  for (let z = Math.floor(minZ / step) * step; z <= maxZ; z += step) {
    const a = project([minX, 0, z], cam, view.w, view.h);
    const b = project([maxX, 0, z], cam, view.w, view.h);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
}

// v16.3 §5: distance-based trailing ribbon — walks BACKWARD from the lerped cursor
// position accumulating 3D arc length, cuts at maxDistM with an interpolated point
// (zero keyframe popping); alpha = trailAlpha(1 - distFromHead/maxDistM): bright at
// the tailpipe, floor-faint at maxDistM behind. maxDistM <= 0 draws nothing.
function fadedTrail(ctx, rows, t, cam, view, color, maxDistM) {
  if (!(maxDistM > 0)) return;
  const trav = rows.filter(r => r[0] <= t);
  if (trav.length < 2) return;
  const head = lerpKf(rows, t).pos;
  const poly = [head], cum = [0];
  let dist = 0;
  for (let i = trav.length - 1; i > 0 && dist < maxDistM; i--) {
    const p = [trav[i][1], trav[i][2], trav[i][3]];
    const q = [trav[i - 1][1], trav[i - 1][2], trav[i - 1][3]];
    const seg = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    if (seg <= 0) continue;
    if (dist + seg >= maxDistM) {
      const f = (maxDistM - dist) / seg;
      poly.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f]);
      cum.push(maxDistM);
      break;
    }
    poly.push(q); dist += seg; cum.push(dist);
  }
  if (poly.length < 2) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  for (let i = 0; i < poly.length - 1; i++) {
    const mid = (cum[i] + cum[i + 1]) / 2;
    ctx.globalAlpha = trailAlpha(1 - mid / maxDistM);
    const a = project(poly[i], cam, view.w, view.h);
    const b = project(poly[i + 1], cam, view.w, view.h);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// v16.3 §6 part shading (Gemini): wing=base, fuselage=dark, tail=bright accent,
// canopy=pale highlight — dorsal/ventral + aspect read at a glance.
const MARKER_SHADE = {
  '#44aaff': { wing: '#44aaff', fuselage: '#2b7cc9', tail: '#70c2ff', canopy: '#d8eeff' },
  '#ff6666': { wing: '#ff6666', fuselage: '#cc4444', tail: '#ff8585', canopy: '#ffd6d6' },
};

function marker(ctx, rows, t, cam, view, color, role, label, model) {
  if (!rows.length) return;
  const { pos, quat } = lerpKf(rows, t); // sub-keyframe smooth (phase 3)
  const f = fwd(quat);
  const s0 = project(pos, cam, view.w, view.h);
  // v16.3 §6: 3D jet faces (wing/fuselage/canopy/tail) — quat-rotated + INK_SCALE,
  // painter-sorted by mean depth; volume reads bank/aspect from every angle (the
  // flat y=0 planform collapsed to a 1px sliver side-on). Arrow fallback < 8px.
  const shade = MARKER_SHADE[color] || { wing: color, fuselage: color, tail: color, canopy: color };
  const drawn = [];
  let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity, allFront = true;
  for (const fc of jet3DFaces(model || 'generic')) {
    const wp = fc.pts.map(p => {
      const v = rotQ(quat, [p[0] * INK_SCALE, p[1] * INK_SCALE, p[2] * INK_SCALE]);
      return project([pos[0] + v[0], pos[1] + v[1], pos[2] + v[2]], cam, view.w, view.h);
    });
    for (const q of wp) {
      bx0 = Math.min(bx0, q.x); bx1 = Math.max(bx1, q.x);
      by0 = Math.min(by0, q.y); by1 = Math.max(by1, q.y);
      if (q.depth <= 0) allFront = false;
    }
    drawn.push({ part: fc.part, wp, depth: wp.reduce((acc, q) => acc + q.depth, 0) / wp.length });
  }
  if (s0.depth > 0 && allFront && (bx1 - bx0 >= 8 || by1 - by0 >= 8)) {
    drawn.sort((a, b) => b.depth - a.depth); // painter: far faces first
    for (const fc of drawn) {
      ctx.beginPath();
      fc.wp.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.closePath();
      const sh = shade[fc.part] || color;
      ctx.globalAlpha = fc.part === 'wing' ? 0.85 : 0.92;
      ctx.fillStyle = sh; ctx.fill(); ctx.globalAlpha = 1;
      ctx.strokeStyle = sh;
      ctx.lineWidth = fc.part === 'tail' ? 1.2 : 1; // crisp outline so tails pop side-on
      ctx.stroke();
    }
  } else {
    // arrow fallback: heading vector + arrowhead + thick body segment (range legibility)
    const s1 = project([pos[0] + f[0] * HEADING_M, pos[1] + f[1] * HEADING_M,
                        pos[2] + f[2] * HEADING_M], cam, view.w, view.h);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(s0.x, s0.y); ctx.lineTo(s1.x, s1.y); ctx.stroke();
    const ang = Math.atan2(s1.y - s0.y, s1.x - s0.x);
    const hl = Math.max(8, Math.hypot(s1.x - s0.x, s1.y - s0.y) * 0.18);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(s1.x, s1.y);
    ctx.lineTo(s1.x - hl * Math.cos(ang - 0.45), s1.y - hl * Math.sin(ang - 0.45));
    ctx.lineTo(s1.x - hl * Math.cos(ang + 0.45), s1.y - hl * Math.sin(ang + 0.45));
    ctx.closePath(); ctx.fill();
    const s2 = project([pos[0] + f[0] * MARKER_M, pos[1] + f[1] * MARKER_M,
                        pos[2] + f[2] * MARKER_M], cam, view.w, view.h);
    ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(s0.x, s0.y); ctx.lineTo(s2.x, s2.y); ctx.stroke();
  }
  // role label above icon, dark halo under fill for legibility over grid/tracks
  // v16.5: role null -> callsign-only label (multi-aircraft non-focus aircraft)
  const txt = role ? `${role} — ${label ?? ''} (${model})` : `${label ?? ''} (${model})`; // F1: plane type beside the name
  ctx.font = '12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(6,10,20,0.9)';
  ctx.strokeText(txt, s0.x, s0.y - 14);
  ctx.fillStyle = color;
  ctx.fillText(txt, s0.x, s0.y - 14);
  ctx.textAlign = 'left';
}

// Phase B: top-left legend — role swatches + VERBATIM header labels (replay157
// meta-less opponent renders "BANDIT — 15"; no invented names). Degrades gracefully.
function legend(ctx, data, view, jt, sl) {
  // F3c: SELF/BANDIT follow the chosen perspective (sl), not a hardcoded dave/opp.
  const items = [['#44aaff', `SELF — ${sl.selfLabel ?? ''} (${jt[sl.self]})`],
                 ['#ff6666', `BANDIT — ${sl.banditLabel ?? ''} (${jt[sl.bandit]})`]];
  ctx.font = '12px system-ui, sans-serif';
  const x = 12, y = 16, lh = 18, sw = 13;
  ctx.fillStyle = 'rgba(6,10,20,0.55)';
  ctx.fillRect(x - 5, y - 12, 200, items.length * lh + 8);
  items.forEach(([c, txt], i) => {
    const yy = y + i * lh;
    ctx.fillStyle = c;
    ctx.fillRect(x, yy - 9, sw, sw);
    ctx.fillStyle = '#cfe0f5';
    ctx.fillText(txt, x + sw + 6, yy);
  });
}


// ---- v16.5 (Gemini spec + addendum): multi-aircraft scene layer -------------
// Every aircraft draws in its TEAM color (friendly blue / hostile red); missiles
// are small orange-red dots with a short trail; flares are amber-white sparks
// with a 0.6 s fading ember trail (NO label, NO threat alert — addendum §1).

export const TEAM_BLUE = '#44aaff';
export const TEAM_RED = '#ff6666';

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

function drawMultiScene(ctx, data, t, cam, view) {
  const sl = sideLabels(data, t);
  const all = data.allTracks || [];
  // v16.5: allTracks entries are metadata (key/eid/label/team) — the motion
  // lives in data.keyframes[key] (pair keys dave/opponent included).
  const kfAll = data.keyframes || {};
  const rows = all.map(tr => validRows(kfAll[tr.key] || []));
  groundGrid(ctx, rows.reduce((a, r) => a.concat(r), []), cam, view);
  const maxDistM = (SETTINGS.trailDistFt || 0) * 0.3048;
  const jt = jetType(data);
  for (let i = 0; i < all.length; i++) {
    const tr = all[i], r = rows[i];
    if (!r.length || !isTrackActive(data, tr, r, t)) continue; // v16.5.1: dead players leave the map
    const isSelf = tr.key === sl.self;
    const isBandit = tr.key === sl.bandit;
    const friendly = tr.team != null && sl.selfTeam != null
      ? String(tr.team) === String(sl.selfTeam)
      : isSelf; // no team data: self blue, everyone else red (conservative)
    const color = isSelf ? TEAM_BLUE : (friendly ? TEAM_BLUE : TEAM_RED);
    fadedTrail(ctx, r, t, cam, view, color, maxDistM);
    const role = isSelf ? 'SELF' : (isBandit ? 'BANDIT' : null);
    marker(ctx, r, t, cam, view, color, role, tr.label, jt[tr.key] || 'generic');
  }
  drawMissiles(ctx, data, t, cam, view);
  drawFlares(ctx, data, t, cam, view);
  if (typeof window !== 'undefined') {
    // v16.5: multi branch returns before the 1v1 __vfmJets assignment — keep
    // the E3 jet-id hook live (r157: dave T16, stray '15' opponent -> generic).
    window.__vfmJets = jt;
    window.__vfmMulti = { aircraft: all.length,
                          missiles: (data.missiles || []).length,
                          flares: (data.flares || []).length } };
}

export function drawScene(ctx, data, t, cam, view) {
  ctx.fillStyle = '#0b1020';
  ctx.fillRect(0, 0, view.w, view.h);
  // v16.5: multi-aircraft lobby — every jet in team colors + missiles + flares
  if (isMulti(data)) { drawMultiScene(ctx, data, t, cam, view); return; }
  // F3c (Dave item 7): SELF/BANDIT keys + labels follow the chosen perspective —
  // self renders blue/SELF, bandit red/BANDIT (was hardcoded dave/opp).
  const sl = sideLabels(data);
  const self = validRows(data.keyframes[sl.self]);
  const bandit = validRows(data.keyframes[sl.bandit]);
  groundGrid(ctx, self.concat(bandit), cam, view);
  // v16.3 §5: faint gray full-match path ONLY at Full (30,000 ft); the live ribbon
  // is distance-based behind each jet, so long fights stay clean.
  if ((SETTINGS.trailDistFt || 0) >= 30000) {
    polyline(ctx, self, null, cam, view, 'rgba(200,215,235,0.20)', 1);
    polyline(ctx, bandit, null, cam, view, 'rgba(200,215,235,0.20)', 1);
  }
  const maxDistM = (SETTINGS.trailDistFt || 0) * 0.3048;
  fadedTrail(ctx, self, t, cam, view, '#44aaff', maxDistM); // SELF=blue
  fadedTrail(ctx, bandit, t, cam, view, '#ff6666', maxDistM);
  const jt = jetType(data); // E3: jet IDs from ledger (.vri vehicle; exact name match)
  if (typeof window !== 'undefined') window.__vfmJets = jt;
  marker(ctx, self, t, cam, view, '#44aaff', 'SELF', sl.selfLabel, jt[sl.self]);
  marker(ctx, bandit, t, cam, view, '#ff6666', 'BANDIT', sl.banditLabel, jt[sl.bandit]);
  legend(ctx, data, view, jt, sl);
}