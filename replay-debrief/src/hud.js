// Cockpit HUD, drawn to match the game's own (see the measured layout further down).
// Imports the camera, envelope and funnel geometry from cockpit.js; cockpit.js must never
// import this module. The ladder, gun cross, funnel, flight path marker and lock circle are
// world-aligned and move when the user looks around; dials and numbers stay on the screen.
import { GUN, FOV_V_DEG, viewBasis, projectRel, bankDeg, focalPx, rotQ } from './cockpit.js';
import { fwd, tasToIas } from './render.js';
// v4 note
import { SETTINGS } from './settings.js';
// GUN_LOAD (500-round load) lives with the other game numbers — game-numbers.js
import { GUN_LOAD } from './game-numbers.js';

const DEG = 180 / Math.PI;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; // v4: local vector sub (cockpit.js keeps its own private)
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k]; // v9: local scale (drawLadder 3D glass)
// Public F-16C FBW load-factor limit (+9 g) — hermes sign-off condition 1
// (source comment). hud.test.mjs guards the constant + the structural formula:
// the retired tan(alpha) bank relation measured ~19x low (judge's catch), so
// the drift test pins omega = g*sqrt(nMax^2-1)/v end-to-end.
export const N_MAX = 9;

// v9 §2.3: aerodynamic-limited forward-arc capture check. The old constant-9G
// formula blew up below corner speed (claimed 54deg/s at 180 kt) and lit PULL:
// YES dead-six; the new cue is actionable-only: 'GUN' inside the envelope,
// 'LEAD' when a capture solution exists, null (hidden) otherwise.
const VCORNER_KT = { T15: 485, T18: 445 }; // v16: reference speeds for the LEAD cue only, not re-measured by tools/measure_numbers.mjs and never quoted to the pilot; default T16: 460 kt
export function pullCue(g, opts = {}) {
  const nMax = opts.nMax > 1 ? opts.nMax : N_MAX;
  if (!g || !Array.isArray(g.vel) || !(g.rng >= 1) || !(g.da >= 0)) return null;
  const v = Math.hypot(...g.vel);
  if (!(v >= 1)) return null;
  if (g.gunOn) return 'GUN'; // inside the envelope — the GUN cue already lights
  const vCorner = (VCORNER_KT[opts.jet] || 460) * 0.5144;
  // v16: the corner-speed ratio uses IAS — aerodynamic limits are constant-IAS, so a
  // high-altitude TAS figure must not inflate nAvail (same principle as doctrine v11 §1).
  const vI = tasToIas(v, g.alt || 0).iasMs;
  const nAvail = Math.min(nMax, nMax * Math.pow(vI / vCorner, 2));
  if (nAvail < 1.5) return null; // below the aerodynamic floor — no pull possible
  if (!(g.da > 10 && g.da < 95 && g.rng < 1800)) return null; // forward/beam arc only
  const omegaAvail = 9.81 * Math.sqrt(nAvail * nAvail - 1) / v;
  const d = Array.isArray(g.delta) ? g.delta : [0, 0, 0];
  const ovel = Array.isArray(g.ovel) ? g.ovel : [0, 0, 0];
  const dv = sub(g.vel, ovel);
  const cr = [d[1] * dv[2] - d[2] * dv[1], d[2] * dv[0] - d[0] * dv[2],
              d[0] * dv[1] - d[1] * dv[0]];
  const losRate = Math.hypot(...cr) / (g.rng * g.rng); // live LOS angular rate
  const omegaNet = omegaAvail - losRate;
  if (omegaNet <= 0.05) return null; // cannot out-turn the merge
  const tCap = (g.da * Math.PI / 180) / omegaNet + 0.6; // 0.6 s roll-alignment latency
  const rngAt = g.rng - (g.closure || 0) * tCap;
  if (rngAt > 120 && rngAt < GUN.RANGE_M && tCap < 3.5) return 'LEAD';
  return null;
}

export function funnelRadiusPx(view) {
  // Envelope circle at the boresight — same focal + GUN.ASPECT_LIMIT_DEG as
  // cockpit's rings; focal rides view.fov (v10 §2.1).
  const f = focalPx(view);
  return f * Math.tan(GUN.ASPECT_LIMIT_DEG / DEG);
}

// ---- the game's HUD, measured from v1.2.9 video (1920x1080) -----------------------
// Every size below is a fraction of the video's frame height, so S (layout height in
// pixels) scales the whole face. Positions are offsets from the nose mark.
const INK = '172,238,122';                          // phosphor green
const ink = (a = 0.95) => `rgba(${INK},${a})`;
const FONT = '"Arial Rounded MT Bold", Arial, "Liberation Sans", system-ui, sans-serif';
const FACE = {
  dialX: [-0.333, 0.36], dialY: 0.06, dotR: 0.054, arcR: 0.062, needle: [0.036, 0.053],
  rightCol: -0.286, gY: -0.103, rateY: -0.051,      // G over turn rate, right-aligned
  leftCol: -0.398, machY: 0.19, alphaY: 0.234, modeX: -0.286, gunY: 0.294, roundsY: 0.335,
  headY: -0.145, headNumY: -0.103, gridX: 0.352, gridY: 0.296, gridHalf: 0.037,
  lockR: 0.0475, big: 0.047, mid: 0.04, small: 0.034,   // font sizes (big = dial numbers)
};

export function hudLayout(view, shift = 0) {
  const w = view.w, h = view.h;
  const S = Math.max(240, Math.min(0.84 * h, (w - 20) / 0.87));
  // an open side panel covers the right edge: pull the right-hand column in front of it
  const rightMax = w - shift - 0.072 * S - 4;
  return { S, cx: w / 2, cy: h / 2, rx: Math.min(w / 2 + FACE.dialX[1] * S, rightMax),
    lw: Math.max(1.5, 0.0039 * S) };
}

function text(ctx, L, s, x, y, size, align = 'center', maxW = undefined) {
  ctx.font = `600 ${Math.max(10, size * L.S).toFixed(1)}px ${FONT}`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillStyle = ink();
  if (maxW) ctx.fillText(s, x, y, maxW); else ctx.fillText(s, x, y);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
}

// Round dial: ten dots, the value in the middle, a short needle (one turn per `turn` units)
// and an outer arc growing from 9 o'clock, clockwise when the value is rising.
function drawDial(ctx, L, x, y, value, turn, sweepDeg) {
  const { S } = L, TAU = 2 * Math.PI;
  ctx.fillStyle = ink();
  for (let i = 0; i < 10; i++) {
    const a = i / 10 * TAU;
    ctx.beginPath(); ctx.arc(x + Math.sin(a) * FACE.dotR * S, y - Math.cos(a) * FACE.dotR * S, Math.max(1.2, 0.0037 * S), 0, TAU); ctx.fill();
  }
  const a = value / turn * TAU;
  ctx.strokeStyle = ink(); ctx.lineWidth = L.lw * 1.3;
  ctx.beginPath();
  ctx.moveTo(x + Math.sin(a) * FACE.needle[0] * S, y - Math.cos(a) * FACE.needle[0] * S);
  ctx.lineTo(x + Math.sin(a) * FACE.needle[1] * S, y - Math.cos(a) * FACE.needle[1] * S);
  ctx.stroke();
  const sweep = Math.max(-180, Math.min(180, sweepDeg)) / DEG;
  if (Math.abs(sweep) > 0.05) {
    ctx.lineWidth = L.lw * 1.2;
    ctx.beginPath(); ctx.arc(x, y, FACE.arcR * S, Math.PI, Math.PI + sweep, sweep < 0); ctx.stroke();
  }
  const s = String(Math.round(value));
  text(ctx, L, s, x, y, FACE.big, 'center', Math.min(0.09, 0.0215 * s.length) * S);   // the game's digits are narrow
}

function drawReadouts(ctx, g, L, rounds) {
  const { S, cx, cy } = L, at = (fx, fy) => [cx + fx * S, cy + fy * S];
  const air = tasToIas(Math.hypot(...(g.vel || [0, 0, 0])), g.alt || 0);
  const num = (v, d) => (Number.isFinite(v) ? v : 0).toFixed(d);
  let [x, y] = at(FACE.rightCol, FACE.gY);
  text(ctx, L, num(g.nz ?? g.gLoad, 1), x, y, FACE.mid, 'right');
  text(ctx, L, num(g.turnDps, 1), x, cy + FACE.rateY * S, FACE.mid, 'right');
  [x, y] = at(FACE.dialX[0], FACE.dialY);
  drawDial(ctx, L, x, y, air.iasKt, 100, (g.iasRate || 0) * 10);               // half turn = 18 kt/s
  drawDial(ctx, L, L.rx, y, (g.alt || 0) * 3.28084, 1000, (g.climbMs || 0) * 1.8);   // half turn = 100 m/s
  [x, y] = at(FACE.leftCol, FACE.machY);
  text(ctx, L, 'M', x, y, FACE.small, 'left');
  text(ctx, L, air.mach.toFixed(2), x + 0.04 * S, y, FACE.mid, 'left');
  y = cy + FACE.alphaY * S;
  text(ctx, L, '\u03b1', x, y, FACE.small, 'left');
  text(ctx, L, num(g.alphaDeg, 0), x + 0.04 * S, y, FACE.mid, 'left');
  text(ctx, L, g.radarLock ? 'LOCK' : 'VERT', cx + FACE.modeX * S, y, FACE.small, 'left');
  x = cx + FACE.dialX[0] * S;
  text(ctx, L, 'GUN', x, cy + FACE.gunY * S, FACE.big);
  text(ctx, L, String(rounds), x, cy + FACE.roundsY * S, FACE.mid);
  // heading: solid triangle on a short bar that slides toward the slip, number below
  const hy = cy + FACE.headY * S, k = 0.0165 * S;
  ctx.fillStyle = ink();
  ctx.beginPath(); ctx.moveTo(cx, hy - k * 1.45); ctx.lineTo(cx + k, hy); ctx.lineTo(cx - k, hy); ctx.closePath(); ctx.fill();
  const slip = Math.max(-6, Math.min(6, g.slipDeg || 0)) * 0.0093 * S;
  ctx.fillRect(cx - k + slip, hy + 2, 2 * k, Math.max(2, 0.008 * S));
  text(ctx, L, String(Math.round(g.hdg || 0) % 360), cx, cy + FACE.headNumY * S, FACE.mid);
  // stick box: the ring drops with pull and slides with roll
  const bx = L.rx, by = cy + FACE.gridY * S, q = FACE.gridHalf * S;
  ctx.strokeStyle = ink(0.8); ctx.lineWidth = L.lw * 0.8;
  ctx.strokeRect(bx - q, by - q, 2 * q, 2 * q);
  ctx.beginPath(); ctx.moveTo(bx - q, by); ctx.lineTo(bx + q, by); ctx.moveTo(bx, by - q); ctx.lineTo(bx, by + q); ctx.stroke();
  const lim = v => Math.max(-1, Math.min(1, v || 0));
  ctx.lineWidth = L.lw;
  ctx.beginPath(); ctx.arc(bx + lim((g.rollDps || 0) / 200) * q * 0.85, by + lim(((g.nz ?? 1) - 1) / 8) * q * 0.85, 0.007 * S, 0, 2 * Math.PI); ctx.stroke();
}

// Rungs every 5 degrees on true lines of equal pitch (they curve near the zenith), split
// around the centre, numbered at both ends; dashed below the horizon.
function drawLadder(ctx, g, view, vo, L, lock) {
  const b = viewBasis(g, vo), F = fwd(g.dave.quat);
  const nose = projectRel(b, view, scale(F, 1000));
  if (!(nose.depth > 0)) return;
  const f = focalPx(view), az0 = Math.atan2(F[0], F[2]);
  const keep = Math.max(f * Math.tan(13 / DEG), 0.2 * L.S);            // only near the nose, as on the glass
  const every = f * Math.tan(5 / DEG) < 0.2 * L.S ? 10 : 5;             // zoomed out: number every other rung
  const [inner, outer] = [Math.max(1.3, 0.027 * L.S / f * DEG), Math.max(4.2, 0.088 * L.S / f * DEG)];
  ctx.lineWidth = L.lw * 0.85;
  const pt = (el, da) => {
    const c = Math.cos(el / DEG), off = Math.min(1.2, da / DEG / Math.max(0.2, c)), a = az0 + off;
    return projectRel(b, view, [Math.sin(a) * c * 1000, Math.sin(el / DEG) * 1000, Math.cos(a) * c * 1000]);
  };
  for (let el = -85; el <= 85; el += 5) {
    const mid = pt(el, 0);
    if (!(mid.depth > 0) || Math.hypot(mid.x - nose.x, mid.y - nose.y) > keep) continue;
    const ext = el === 0 ? outer * 1.7 : outer;
    ctx.strokeStyle = ink(el === 0 ? 0.95 : 0.8);
    for (const sg of [-1, 1]) {
      const pts = [0, 0.25, 0.5, 0.75, 1].map(k => pt(el, sg * (inner + (ext - inner) * k))).filter(p => p.depth > 0);
      if (pts.length < 5) continue;
      ctx.setLineDash(el < 0 ? [0.012 * L.S, 0.007 * L.S] : []);
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
      ctx.setLineDash([]);
      const tip = pts[4], t2 = pts[3], n = Math.hypot(tip.x - t2.x, tip.y - t2.y) || 1;
      if (el !== 0) {                                                  // inner tick points at the horizon
        const hz = pt(el - Math.sign(el) * 1, sg * inner), q0 = pts[0], m = Math.hypot(hz.x - q0.x, hz.y - q0.y) || 1;
        ctx.beginPath(); ctx.moveTo(q0.x, q0.y);
        ctx.lineTo(q0.x + (hz.x - q0.x) / m * 0.012 * L.S, q0.y + (hz.y - q0.y) / m * 0.012 * L.S); ctx.stroke();
      }
      if (el % every) continue;
      const d = 0.02 * L.S, x = tip.x + (tip.x - t2.x) / n * d, y = tip.y + (tip.y - t2.y) / n * d;
      if (lock && Math.hypot(x - lock.x, y - lock.y) < lock.r * 1.4) continue;     // keep the target clear
      if (Math.abs(x - L.cx) < 0.05 * L.S && y > L.cy + (FACE.headY - 0.03) * L.S && y < L.cy + (FACE.headNumY + 0.025) * L.S) continue;
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(sg * (tip.y - t2.y), sg * (tip.x - t2.x)));   // numbers bank with their rung
      text(ctx, L, String(el), 0, 0, 0.026);
      ctx.restore();
    }
  }
}

function drawNoseMarks(ctx, g, view, vo, L) {
  const b = viewBasis(g, vo), { S } = L;
  const cross = projectRel(b, view, scale(g.gunDir || fwd(g.dave.quat), 1000));
  ctx.strokeStyle = ink(); ctx.lineWidth = L.lw * 1.15;
  if (cross.depth > 0) {                                               // gun cross
    const a = 0.0135 * S;
    ctx.beginPath(); ctx.moveTo(cross.x - a, cross.y); ctx.lineTo(cross.x + a, cross.y);
    ctx.moveTo(cross.x, cross.y - a); ctx.lineTo(cross.x, cross.y + a); ctx.stroke();
  }
  const n = projectRel(b, view, scale(fwd(g.dave.quat), 1000));
  if (n.depth > 0) {                                                   // -v- nose mark
    const a = 0.036 * S, c = 0.016 * S, d = 0.02 * S, y = n.y - d / 2;
    ctx.beginPath(); ctx.moveTo(n.x - a, y); ctx.lineTo(n.x - c, y); ctx.lineTo(n.x, y + d); ctx.lineTo(n.x + c, y); ctx.lineTo(n.x + a, y); ctx.stroke();
  }
  const v = g.vel || [0, 0, 0], sp = Math.hypot(...v);
  const p = sp >= 1 ? projectRel(b, view, scale(v, 1000 / sp)) : null;
  if (p && p.depth > 0) {                                              // flight path marker
    const r = 0.0165 * S, k = 0.017 * S;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
    ctx.moveTo(p.x - r, p.y); ctx.lineTo(p.x - r - k, p.y); ctx.moveTo(p.x + r, p.y); ctx.lineTo(p.x + r + k, p.y);
    ctx.moveTo(p.x, p.y - r); ctx.lineTo(p.x, p.y - r - k); ctx.stroke();
  }
  // looking around: a small pointer back toward the nose (ours, not the game's)
  if (vo && (Math.abs(vo.yaw) > 0.2 || Math.abs(vo.pitch) > 0.2) && !(n.depth > 0 && n.x > 8 && n.x < view.w - 8 && n.y > 8 && n.y < view.h - 8)) {
    const ang = Math.atan2(-n.yc, n.xc), m = 22;
    ctx.save(); ctx.translate(view.w / 2 + Math.cos(ang) * (view.w / 2 - m), view.h / 2 + Math.sin(ang) * (view.h / 2 - m)); ctx.rotate(ang);
    ctx.strokeStyle = '#8fc1ff'; ctx.beginPath(); ctx.moveTo(-5, -6); ctx.lineTo(5, 0); ctx.lineTo(-5, 6); ctx.stroke(); ctx.restore();
  }
}

// The lock circle doubles as a range clock: solid from 12 o'clock clockwise, 12,000 ft for a
// full turn, the rest dashed, a tick inside at the end. The caret outside shows which way
// the target flies as seen from above with the line of sight up: 12 = straight away, 6 = at
// you. When he leaves the view the circle waits at the edge with a cross in it.
export function lockCircle(g, view, vo, L, shift = 0) {
  if (!g.radarLock || !g.opp) return null;
  const b = viewBasis(g, vo), p = projectRel(b, view, sub(g.opp.pos, g.dave.pos)), r = FACE.lockR * L.S;
  const box = [r + 8, r + 8, view.w - shift - r - 8, view.h - r - (view.w <= 800 ? 58 : 12)];
  let { x, y } = p;
  const off = !(p.depth > 0) || x < box[0] || x > box[2] || y < box[1] || y > box[3];
  if (off) {
    const cx = view.w / 2, cy = view.h / 2, d = Math.hypot(p.xc, p.yc) || 1, ux = p.xc / d, uy = -p.yc / d;
    const kx = ux > 0 ? (box[2] - cx) / ux : ux < 0 ? (box[0] - cx) / ux : Infinity;
    const ky = uy > 0 ? (box[3] - cy) / uy : uy < 0 ? (box[1] - cy) / uy : Infinity;
    const k = Math.max(0, Math.min(kx, ky));
    x = cx + ux * k; y = cy + uy * k;
  }
  const u = scale(g.delta, 1 / g.rng), fo = fwd(g.opp.quat), R = rotQ(g.dave.quat, [1, 0, 0]);
  const dotp = (a, c) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  let side = sub(R, scale(u, dotp(R, u)));
  side = scale(side, 1 / (Math.hypot(...side) || 1));
  return { x, y, r, off, rangeDeg: Math.min(360, g.rng * 3.28084 / 12000 * 360), aspectDeg: Math.atan2(dotp(fo, side), dotp(fo, u)) * DEG };
}

function drawLock(ctx, c, L) {
  if (!c) return;
  const TOP = -Math.PI / 2, end = TOP + c.rangeDeg / DEG, { x, y, r } = c;
  ctx.strokeStyle = ink(); ctx.lineWidth = L.lw;
  ctx.beginPath(); ctx.arc(x, y, r, TOP, end); ctx.stroke();
  if (c.rangeDeg < 356) {
    ctx.setLineDash([r * 0.175, r * 0.077]);
    ctx.beginPath(); ctx.arc(x, y, r, end, TOP + 2 * Math.PI); ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.beginPath(); ctx.moveTo(x + Math.cos(end) * r * 0.62, y + Math.sin(end) * r * 0.62); ctx.lineTo(x + Math.cos(end) * r, y + Math.sin(end) * r);
  if (c.off) { const k = r * 0.32; ctx.moveTo(x - k, y - k); ctx.lineTo(x + k, y + k); ctx.moveTo(x + k, y - k); ctx.lineTo(x - k, y + k); }
  ctx.stroke();
  const a = TOP + c.aspectDeg / DEG, ca = Math.cos(a), sa = Math.sin(a), hi = r * 1.36, half = r * 0.23;
  ctx.beginPath(); ctx.moveTo(x + ca * r, y + sa * r);
  ctx.lineTo(x + ca * hi - sa * half, y + sa * hi + ca * half); ctx.lineTo(x + ca * hi + sa * half, y + sa * hi - ca * half);
  ctx.closePath(); ctx.stroke();
}

function drawFunnel(ctx, g, view, vo, L) {
  // v4: dynamic EEGS — the real bullet stream (geometry.funnel: 15 TOF samples of
  // ownship history, wingspan-bracketed rails). Replaces the static envelope
  // circle that clipped off-screen. 8G pulls bend the rails into the turn plane.
  if (SETTINGS && SETTINGS.gunFunnel === false) return;
  const rails = g.funnel || [];
  if (!rails.length || !g.dave) return;
  const b = viewBasis(g, vo);
  const proj = wpt => {
    const q = projectRel(b, view, sub(wpt, g.dave.pos));
    return q.depth > 0 ? q : null;
  };
  // v13 §2.1: uniform HUD-green rails; LOCK closes the chute with a flat bottom
  // cap, VERT frames the long funnel with two subtle scan bars.
  ctx.lineWidth = L.lw;
  ctx.strokeStyle = ink(g.gunOn ? 1 : 0.8);
  const last = { l: null, r: null };
  for (const key of ['l', 'r']) { // the two wingspan rails
    ctx.beginPath();
    let started = false;
    for (const rp of rails) {
      const q = proj(rp[key]);
      if (!q) { started = false; continue; }
      if (!started) { ctx.moveTo(q.x, q.y); started = true; }
      else ctx.lineTo(q.x, q.y);
      last[key] = q;
    }
    ctx.stroke();
  }
  if (g.gunTrack && last.l && last.r) {
    ctx.beginPath(); // flat bottom cap — the closed locked chute
    ctx.moveTo(last.l.x, last.l.y); ctx.lineTo(last.r.x, last.r.y);
    ctx.stroke();
  } else if (!g.radarLock) {
    // vertical-scan bars: body-axis lines at the azimuth measured in the game video
    {
      const q0 = g.dave.quat;
      const Rb = rotQ(q0, [1, 0, 0]), Ub = rotQ(q0, [0, 1, 0]), Fb = fwd(q0);
      const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
      ctx.strokeStyle = ink(0.75); ctx.lineWidth = L.lw * 0.9;
      const sa = Math.sin(4.4 / DEG), ca = Math.cos(4.4 / DEG);
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        let started = false;
        for (let el = -10; el <= 26; el += 4) {
          const se = Math.sin(el / DEG), ce = Math.cos(el / DEG);
          const dir = add3(add3(scale(Rb, sx * sa), scale(Ub, ca * se)), scale(Fb, ca * ce));
          const qp = projectRel(b, view, scale(dir, 1000));
          if (!(qp.depth > 0)) { started = false; continue; }
          if (!started) { ctx.moveTo(qp.x, qp.y); started = true; } else ctx.lineTo(qp.x, qp.y);
        }
        ctx.stroke();
      }
    }
  }
  // v11 §2.2: centerline stroke + TOF/range dots all DELETED — only the two
  // wingspan rails draw (matches in-game VFM).
  // v9 §2.2: EEGS Level V +/o/- pippers — jink bracket + symbols
  const ec = g.eegsCues;
  if (ec) {
    // v13 §2.2: exact in-game ——— o ——— : long perpendicular maneuver-potential
    // wings THROUGH o (6->34px, clean gap for the ring); + and - are uniform-
    // green ticks at their TRUE physical distance, merging into o at 1G / max G.
    // No dashed connector, no forced separation clamp (v12's 11px shove deleted).
    const cp2 = proj(ec.cur);
    const ar = proj(ec.axisRef);
    if (cp2 && ar) {
      let axv = [ar.x - cp2.x, ar.y - cp2.y];
      const an = Math.hypot(...axv) || 1;
      axv = [axv[0] / an, axv[1] / an];
      const perp = [-axv[1], axv[0]];
      const sub2 = (a, b) => [a.x - b.x, a.y - b.y];
      const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
      ctx.strokeStyle = ink();
      ctx.lineWidth = L.lw;
      ctx.beginPath(); ctx.arc(cp2.x, cp2.y, 4, 0, 2 * Math.PI); ctx.stroke(); // o
      ctx.beginPath(); // wings
      for (const sg of [1, -1]) {
        ctx.moveTo(cp2.x + perp[0] * 6 * sg, cp2.y + perp[1] * 6 * sg);
        ctx.lineTo(cp2.x + perp[0] * 34 * sg, cp2.y + perp[1] * 34 * sg);
      }
      ctx.stroke();
      const pp0 = proj(ec.plus), mp0 = proj(ec.minus);
      if (pp0) { // '+' 1G unload tick — true distance, merges at low G
        const dPlus = Math.max(0, -dot2(sub2(pp0, cp2), axv));
        if (dPlus >= 7) {
          const px = cp2.x - axv[0] * dPlus, py = cp2.y - axv[1] * dPlus;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(px - 3.5, py); ctx.lineTo(px + 3.5, py);
          ctx.moveTo(px, py - 3.5); ctx.lineTo(px, py + 3.5);
          ctx.stroke();
        }
      }
      if (mp0) { // '-' max-G pull tick — true distance, merges at max G
        const dMinus = Math.max(0, dot2(sub2(mp0, cp2), axv));
        if (dMinus >= 7) {
          const mx = cp2.x + axv[0] * dMinus, my = cp2.y + axv[1] * dMinus;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(mx + perp[0] * 3.5, my + perp[1] * 3.5);
          ctx.lineTo(mx - perp[0] * 3.5, my - perp[1] * 3.5);
          ctx.stroke();
        }
      }
    }
  }
}

export function drawHud(ctx, st) {
  const { g, view, vo } = st;
  if (!g || !g.dave) return; // no track data — cockpit already said so
  const L = hudLayout(view);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const lock = lockCircle(g, view, vo, L);
  drawLadder(ctx, g, view, vo, L, lock);
  drawFunnel(ctx, g, view, vo, L);
  drawNoseMarks(ctx, g, view, vo, L);
  drawLock(ctx, lock, L);
  drawReadouts(ctx, g, L, st.rounds ?? GUN_LOAD);
  ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
}
