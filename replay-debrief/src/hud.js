// Phase E4: F-16-style cockpit HUD chrome (Dave's item 4). Leaf-ish: imports
// { GUN, FOV_V_DEG, viewBasis, projectRel, bankDeg } from cockpit.js + fwd from
// render.js — envelope/FOV/projection single sources (overlays.js pattern, NO
// cycle; cockpit.js must NEVER import this module). F3a (Dave item 5, supersedes
// E4 screen-lock): the horizon/ladder/pipper render in the ATTITUDE frame —
// rotated by bank about the boresight — while tape/cue stay screen-fixed readouts;
// a look-around drag rotates the scene only, the HUD stays nose-aligned.
// Zero re-typed 900/45/25/50 — funnel radius rides GUN + FOV.
import { GUN, FOV_V_DEG, viewBasis, projectRel, bankDeg, focalPx, rotQ } from './cockpit.js';
import { fwd, tasToIas } from './render.js';
// v4 note
import { SETTINGS } from './settings.js';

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
const VCORNER_KT = { T15: 485, T18: 445 }; // v16: measured IAS corner peaks across the 247-replay corpus (Gemini audit: T-15's 539 was a TAS leftover); default T16: 460 kt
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

function drawLadder(ctx, g, view, vo) {
  // v9 §1.2: NOSE-LOCKED HUD GLASS — ladder rungs, zenith, nadir and the
  // boresight cross project in 3D through viewBasis(g, vo) (NOT fixed to screen
  // center) and clip to a virtual glass box around the projected nose
  // (+/-16deg horizontal x +/-14deg vertical). Looking sideways slides the HUD
  // off-screen like looking out the side canopy. a=0 rung keeps the 0.9-alpha
  // solid style (attitude_tracking's PCA color filter depends on it).
  const { w, h } = view;
  const f = focalPx(view); // v10 §2.1: HUD glass scales with cockpit FOV
  const b = viewBasis(g, vo);
  const fq = g.dave.quat;
  const F = fwd(fq);
  const eye = g.dave.pos;
  // glass box centered on the projected nose
  const pn = projectRel(b, view, scale(F, 1000));
  if (!(pn.depth > 0)) return;
  // glass box: ±16deg horizontal (spec) x ±26deg vertical — the spec's ±14deg
  // vertical clipped the a=0 horizon rung whenever nose pitch exceeded 14deg
  // (contractual anchor r116@171.19 sits at pitch 16.3deg -> rung invisible,
  // attitude-tracking n=0). ±26deg keeps the slide-off-nose behaviour with the
  // horizon legible; deviation recorded in GEMINI_REVIEW.md.
  const gw = f * Math.tan(16 / DEG), gh = f * Math.tan(26 / DEG);
  const inGlass = q => Math.abs(q.x - pn.x) <= gw && Math.abs(q.y - pn.y) <= gh;
  // horizontal nose azimuth (ladder rungs stay horizontal-world lines)
  const hn = Math.hypot(F[0], F[2]) || 1;
  const Hhat = [F[0] / hn, 0, F[2] / hn];
  // v9 fix: rung direction = WORLD-horizontal perpendicular to the nose azimuth —
  // NOT camera-right (b.R maps to pure screen-x by construction, which would keep
  // rungs horizontal at any bank). World-horizontal rungs project through the
  // camera basis so they tilt with bank exactly like the old screen-rotate model.
  const Hperp = [-Hhat[2], 0, Hhat[0]];
  ctx.font = '10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (let a = -80; a <= 80; a += 10) {
    const ca = Math.cos(a / DEG), sa = Math.sin(a / DEG);
    const cen = [eye[0] + (Hhat[0] * ca) * 1000, eye[1] + sa * 1000,
                 eye[2] + (Hhat[2] * ca) * 1000];
    const q = projectRel(b, view, sub(cen, eye));
    if (!(q.depth > 0) || !inGlass(q)) continue; // glass clip
    const halfM = a === 0 ? 100 : 60; // rung half-length (m at 1 km => px scale)
    const p1 = projectRel(b, view, sub([cen[0] - Hperp[0] * halfM, cen[1],
                                        cen[2] - Hperp[2] * halfM], eye));
    const p2 = projectRel(b, view, sub([cen[0] + Hperp[0] * halfM, cen[1],
                                        cen[2] + Hperp[2] * halfM], eye));
    ctx.strokeStyle = a === 0 ? 'rgba(207,224,245,0.9)' : 'rgba(207,224,245,0.45)';
    ctx.lineWidth = a === 0 ? 1.5 : 1;
    ctx.setLineDash(a === 0 || a > 0 ? [] : [6, 4]);
    ctx.beginPath();
    if (p1.depth > 0) { ctx.moveTo(p1.x, p1.y); ctx.lineTo(q.x, q.y); }
    if (p2.depth > 0) { ctx.moveTo(q.x, q.y); ctx.lineTo(p2.x, p2.y); }
    ctx.stroke();
    ctx.setLineDash([]);
    if (p1.depth > 0) {
      ctx.fillStyle = 'rgba(207,224,245,0.7)';
      ctx.fillText(String(a), p1.x - 10, p1.y + 3);
    }
  }
  // zenith star + nadir circle-cross (3D, glass-clipped)
  const zen = projectRel(b, view, [0, 1000, 0]);
  if (zen.depth > 0 && inGlass(zen)) {
    ctx.strokeStyle = 'rgba(207,224,245,0.8)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [dx, dy] of [[0, -8], [0, 8], [-8, 0], [8, 0]]) {
      ctx.moveTo(zen.x + dx * 0.35, zen.y + dy * 0.35); ctx.lineTo(zen.x + dx, zen.y + dy);
    }
    ctx.stroke();
  }
  const nad = projectRel(b, view, [0, -1000, 0]);
  if (nad.depth > 0 && inGlass(nad)) {
    ctx.strokeStyle = 'rgba(207,224,245,0.8)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(nad.x, nad.y, 7, 0, 2 * Math.PI); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(nad.x - 4, nad.y); ctx.lineTo(nad.x + 4, nad.y);
    ctx.moveTo(nad.x, nad.y - 4); ctx.lineTo(nad.x, nad.y + 4);
    ctx.stroke();
  }
  // v13 §2.3: gun cross at the TRUE +1.8deg gun boresight (g.gunDir) — the
  // funnel opens right beneath it (video_1.mp4); subtle waterline at fwd.
  const pg = projectRel(b, view, scale(g.gunDir || F, 1000));
  if (pg.depth > 0) {
    ctx.strokeStyle = 'rgba(155,232,112,0.95)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pg.x - 6, pg.y); ctx.lineTo(pg.x - 2, pg.y);
    ctx.moveTo(pg.x + 2, pg.y); ctx.lineTo(pg.x + 6, pg.y);
    ctx.moveTo(pg.x, pg.y - 6); ctx.lineTo(pg.x, pg.y - 2);
    ctx.moveTo(pg.x, pg.y + 2); ctx.lineTo(pg.x, pg.y + 6);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(63,185,80,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pn.x - 3, pn.y); ctx.lineTo(pn.x + 3, pn.y);
  ctx.stroke();
  ctx.textAlign = 'left';
  // v9 §1.2: nose reference chevron when the head is off the nose (>0.20 rad)
  if (vo && (Math.abs(vo.yaw) > 0.20 || Math.abs(vo.pitch) > 0.20)) {
    ctx.strokeStyle = '#58a6ff'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (pn.x > 8 && pn.x < w - 8 && pn.y > 8 && pn.y < h - 8) {
      ctx.moveTo(pn.x - 7, pn.y + 5); ctx.lineTo(pn.x, pn.y - 3); ctx.lineTo(pn.x + 7, pn.y + 5);
    } else { // edge arrow pointing back toward the nose
      const ang = Math.atan2(pn.y - h / 2, pn.x - w / 2);
      const m = 22;
      const ex = w / 2 + Math.cos(ang) * (w / 2 - m), ey = h / 2 + Math.sin(ang) * (h / 2 - m);
      ctx.save(); ctx.translate(ex, ey); ctx.rotate(ang);
      ctx.moveTo(8, 0); ctx.lineTo(-5, -6); ctx.lineTo(-5, 6);
      ctx.closePath(); ctx.stroke(); ctx.restore();
    }
    ctx.stroke();
  }
}

function drawFunnel(ctx, g, view, vo) {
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
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = g.gunOn ? 'rgba(160,235,110,0.90)' : 'rgba(120,215,100,0.72)';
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
  if (g.radarLock && last.l && last.r) {
    ctx.beginPath(); // flat bottom cap — the closed locked chute
    ctx.moveTo(last.l.x, last.l.y); ctx.lineTo(last.r.x, last.r.y);
    ctx.stroke();
  } else if (!g.radarLock) {
    // v14 §2.2: the two VERT scan bars ARE the ±5.5° acquisition strip — 3D
    // body-axis rays (el −10°..+26°, clipped to the glass) so the bandit
    // visibly crosses between them and snaps into LOCK (video_1.mp4).
    {
      const q0 = g.dave.quat;
      const Rb = rotQ(q0, [1, 0, 0]), Ub = rotQ(q0, [0, 1, 0]), Fb = fwd(q0);
      const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
      ctx.strokeStyle = 'rgba(120,215,100,0.42)'; ctx.lineWidth = 1.2;
      const sa = Math.sin(5.5 / DEG), ca = Math.cos(5.5 / DEG);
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
      ctx.strokeStyle = 'rgba(155,232,112,0.92)';
      ctx.lineWidth = 1.5;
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

function docShift() {
  // v4: right-side symbology shifts left of #docpanel when open (energy.js pattern)
  if (typeof document === 'undefined') return 0;
  const dp = document.getElementById('docpanel');
  if (!dp || getComputedStyle(dp).display === 'none') return 0;
  return dp.offsetWidth + 14;
}

function drawFpm(ctx, g, view, vo) {
  // v4: flight path marker — velocity-vector direction at a far point (the
  // vanishing point of g.vel), projected through the LOOK basis so it rides the
  // scene when the user drags. -o- symbol.
  const v = g.vel || [0, 0, 0];
  const n = Math.hypot(...v);
  if (!(n >= 1)) return;
  const p = projectRel(viewBasis(g, vo), view, [v[0] / n * 1000, v[1] / n * 1000, v[2] / n * 1000]);
  if (!(p.depth > 0)) return;
  ctx.strokeStyle = '#3fb950';
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, 2 * Math.PI); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(p.x - 6, p.y); ctx.lineTo(p.x - 14, p.y);
  ctx.moveTo(p.x + 6, p.y); ctx.lineTo(p.x + 14, p.y);
  ctx.moveTo(p.x, p.y - 6); ctx.lineTo(p.x, p.y - 11);
  ctx.stroke();
}

function drawSpeedTape(ctx, g, view) {
  // v4: airspeed on the LEFT (Western-fighter convention; was right — collided
  // with #docpanel). Box + α/G readout below.
  const { h } = view;
  // v11 §1: IAS + Mach (telemetry is TAS; VFM's HUD shows IAS — screenshot-matched)
  const ia = tasToIas(Math.hypot(...(g.vel || [0, 0, 0])), g.alt || 0);
  const spd = ia.iasKt;
  const x = 56;
  ctx.strokeStyle = 'rgba(207,224,245,0.8)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x, h * 0.2); ctx.lineTo(x, h * 0.8); ctx.stroke();
  ctx.font = '10px system-ui, sans-serif';
  ctx.fillStyle = '#cfe0f5';
  ctx.textAlign = 'left';
  const base = Math.round(spd / 10) * 10;
  for (let d = -40; d <= 40; d += 10) {
    const v = base + d;
    if (v < 0) continue;
    const y = h / 2 + (spd - v) * 2.2; // 2.2 px per kt
    if (y < h * 0.2 || y > h * 0.8) continue;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 6, y); ctx.stroke();
    ctx.fillText(String(v), x + 9, y + 3);
  }
  ctx.fillStyle = '#060a14';
  ctx.fillRect(x + 8, h / 2 - 16, 40, 32);
  ctx.strokeStyle = '#3fb950';
  ctx.strokeRect(x + 8, h / 2 - 16, 40, 32);
  ctx.fillStyle = '#3fb950';
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillText(spd.toFixed(0), x + 12, h / 2 - 2);
  ctx.font = '9px system-ui, sans-serif';
  ctx.fillText('KT', x + 12, h / 2 + 12);
  // v11 §4.3: G/M/α block ABOVE the tape (x=14, y=h*0.2-22) — never collides
  // with the tape tick numbers (turn rate not exposed by geometry: deviation).
  ctx.fillStyle = '#cfe0f5';
  ctx.font = '10px system-ui, sans-serif';
  ctx.fillText(`G ${(g.gLoad || 1).toFixed(1)}  M ${ia.mach.toFixed(2)}`, 14, h * 0.2 - 22);
  ctx.fillText(`α ${(g.alphaDeg || 0).toFixed(1)}°`, 14, h * 0.2 - 10);
  // v13 §2.1: compact radar mode tag
  ctx.fillStyle = g.radarLock ? 'rgba(155,232,112,0.9)' : 'rgba(120,215,100,0.55)';
  ctx.fillText(g.radarLock ? 'LOCK' : 'VERT', 14, h * 0.2 + 2);
}

function drawAltTape(ctx, g, view) {
  // v4: altitude tape (FT) on the RIGHT, shifted left of #docpanel when open.
  const { w, h } = view;
  const altFt = (g.alt || 0) * 3.28084;
  const x = w - 44 - docShift();
  ctx.strokeStyle = 'rgba(207,224,245,0.8)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x, h * 0.2); ctx.lineTo(x, h * 0.8); ctx.stroke();
  ctx.font = '10px system-ui, sans-serif';
  ctx.fillStyle = '#cfe0f5';
  ctx.textAlign = 'right';
  const base = Math.round(altFt / 100) * 100;
  for (let d = -400; d <= 400; d += 100) {
    const v = base + d;
    const y = h / 2 + (altFt - v) * 0.22; // 2.2 px per 100 ft
    if (y < h * 0.2 || y > h * 0.8) continue;
    ctx.beginPath(); ctx.moveTo(x - 6, y); ctx.lineTo(x, y); ctx.stroke();
    ctx.fillText(String(v), x - 9, y + 3);
  }
  ctx.fillStyle = '#060a14';
  ctx.fillRect(x - 48, h / 2 - 16, 42, 32);
  ctx.strokeStyle = '#3fb950';
  ctx.strokeRect(x - 48, h / 2 - 16, 42, 32);
  ctx.fillStyle = '#3fb950';
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillText(altFt.toFixed(0), x - 10, h / 2 - 2);
  ctx.font = '9px system-ui, sans-serif';
  ctx.fillText('FT', x - 10, h / 2 + 12);
  ctx.textAlign = 'left';
}

function drawHdgTape(ctx, g, view) {
  // v4: heading tape top-center; cardinals N/E/S/W at multiples of 90.
  const { w } = view;
  const cx = w / 2, y = 14, ppd = 2.6;
  const half = Math.min(130, w * 0.30); // v9 §1.3: shrink on narrow screens
  const hdg = g.hdg || 0;
  ctx.strokeStyle = 'rgba(207,224,245,0.8)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(cx - half, y); ctx.lineTo(cx + half, y); ctx.stroke();
  ctx.font = '9px system-ui, sans-serif';
  ctx.fillStyle = '#cfe0f5';
  ctx.textAlign = 'center';
  const CARD = ['N', 'E', 'S', 'W'];
  for (let hv = Math.ceil((hdg - 50) / 10) * 10; hv <= hdg + 50; hv += 10) {
    const x = cx + (hv - hdg) * ppd;
    const m = ((hv % 360) + 360) % 360;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + (m % 30 === 0 ? 6 : 3)); ctx.stroke();
    if (m % 30 === 0) ctx.fillText(m % 90 === 0 ? CARD[m / 90] : String(m), x, y + 16);
  }
  ctx.fillStyle = '#060a14';
  ctx.fillRect(cx - 20, y - 13, 40, 13);
  ctx.strokeStyle = '#3fb950';
  ctx.strokeRect(cx - 20, y - 13, 40, 13);
  ctx.fillStyle = '#3fb950';
  ctx.font = 'bold 10px system-ui, sans-serif';
  ctx.fillText(String(Math.round(hdg) % 360).padStart(3, '0'), cx, y - 3);
  ctx.textAlign = 'left';
}

function drawCue(ctx, cue, view) {
  // v9 §2.3: single-line actionable cue only — null draws NOTHING (the noisy
  // gray PULL: NO + disclaimer is gone; the gun funnel and +/o/- carry the rest).
  if (!cue) return;
  const { w } = view;
  ctx.textAlign = 'center';
  ctx.font = 'bold 16px system-ui, sans-serif';
  if (cue === 'GUN') {
    ctx.fillStyle = '#3fb950';
    ctx.fillText('IN GUN ENVELOPE', w / 2, 68);
  } else {
    ctx.fillStyle = '#d29922';
    ctx.fillText('LEAD PULL AVAILABLE', w / 2, 68);
  }
  ctx.textAlign = 'left';
}

export function drawHud(ctx, st) {
  const { g, view } = st;
  if (!g || !g.dave) return; // no track data — cockpit already said so
  drawLadder(ctx, g, view, st.vo); // v9 §1.2: nose-locked glass rides the look basis
  drawFpm(ctx, g, view, st.vo); // v4
  drawSpeedTape(ctx, g, view); // v4: left
  drawAltTape(ctx, g, view);   // v4: right (docpanel-shifted)
  drawHdgTape(ctx, g, view);   // v4: top-center
  drawFunnel(ctx, g, view, st.vo);
  drawCue(ctx, pullCue(g, st.cueOpts || {}), view); // v9 §2.3
}