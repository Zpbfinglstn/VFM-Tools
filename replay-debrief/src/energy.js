// Energy layer (Dave, 2026-12-14): Es = alt + v²/2g (m) — the specific energy
// the doctrine engine compares. Readout line near SPD/α/ALT (SETTINGS.energyReadout)
// + small Es-vs-time graph, bottom-right (SETTINGS.energyGraph; both default OFF).
// Computed from telemetry only — no doctrine text (verbatim mandate). Imports
// render/perspective/settings only — precedes overlays+app in build ORDER.
import { lerpKf } from './render.js';
import { sideLabels } from './perspective.js';
import { SETTINGS } from './settings.js';

const G = 9.81;                       // m/s² — Es denominator 2g (meters of energy)
const FT = 3.28084;                   // display conversion m→ft (Dave: full-aviation units)
const SELF_COLOR = '#44aaff';        // blue = self (app convention: tracers/readouts)
const BANDIT_COLOR = '#ff6666';      // red = bandit
const W = 232, H = 88, M = 10;       // graph box size + screen margin (px)

export function esOf(kfs, t) {
  // Es at time t from the lerped state — exact match with the telemetry readouts
  const { pos, vel } = lerpKf(kfs, t);
  const spd = Math.hypot(vel[0], vel[1], vel[2]);
  return { es: pos[1] + spd * spd / (2 * G), alt: pos[1], spd };
}

export function readoutLine(kfs, t) {
  return 'ES ' + (esOf(kfs, t).es * FT).toFixed(0) + ' FT';  // ft display (internal m)
}

function kfEs(rows) {
  // per-keyframe Es for the graph polyline; row = [t,x,y,z,vx,vy,vz,qx,qy,qz,qw]
  const out = [];
  for (const r of rows || []) {
    if (!Array.isArray(r) || r.length !== 11) continue;
    const v2 = r[4] * r[4] + r[5] * r[5] + r[6] * r[6];
    out.push([r[0], r[2] + v2 / (2 * G)]);
  }
  return out;
}

let cache = { data: null, selfKey: null, banditKey: null, self: [], bandit: [] };
export function seriesFor(data) {
  // memoized per (data identity, perspective side) — rebuild on either change
  const sl = sideLabels(data);
  if (cache.data === data && cache.selfKey === sl.self && cache.banditKey === sl.bandit)
    return cache;
  const kf = (data && data.keyframes) || {};
  cache = { data, selfKey: sl.self, banditKey: sl.bandit,
            self: kfEs(kf[sl.self]), bandit: kfEs(kf[sl.bandit]) };
  return cache;
}

export function drawEnergyGraph(ctx, data, t, view) {
  const hook = { on: !!SETTINGS.energyGraph, drawn: false };
  if (typeof window !== 'undefined') window.__vfmEnergy = hook;  // harness hook (documented)
  if (!hook.on || !data) return hook;
  const sl = sideLabels(data);
  const s = seriesFor(data);
  if (!s.self.length && !s.bandit.length) return hook;
  const end = (((data.timeline || {}).header || {}).end_t) || t || 1;
  const { w, h } = view;
  // shift left of #docpanel when the doctrine panel is open (right:0, 22rem wide)
  const dp = typeof document !== 'undefined' ? document.getElementById('docpanel') : null;
  const shift = dp && getComputedStyle(dp).display !== 'none' ? dp.offsetWidth + 14 : 0;
  const x0 = w - W - M - shift, y0 = h - H - M;
  let lo = Infinity, hi = -Infinity;
  for (const p of s.self.concat(s.bandit)) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
  if (!(hi > lo)) hi = lo + 1;
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const tt = Math.max(0, Math.min(t, end));
  const px = x0 + 6 + (tt / end) * (W - 12);
  const py = e => y0 + 16 + (1 - (e - lo) / (hi - lo)) * (H - 30);
  const cur = { self: esOf((data.keyframes || {})[sl.self] || [], t).es,
                bandit: esOf((data.keyframes || {})[sl.bandit] || [], t).es };
  ctx.save();
  ctx.fillStyle = 'rgba(11,16,32,0.88)'; ctx.strokeStyle = '#22334f'; ctx.lineWidth = 1;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x0, y0, W, H, 6); else ctx.rect(x0, y0, W, H);
  ctx.fill(); ctx.stroke();
  ctx.textAlign = 'left'; ctx.font = '9px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(207,224,245,0.75)'; ctx.fillText('ENERGY Es·ft', x0 + 6, y0 + 11);
  ctx.fillStyle = SELF_COLOR; ctx.fillText(String(Math.round(cur.self * FT)), x0 + 80, y0 + 11);
  ctx.fillStyle = BANDIT_COLOR; ctx.fillText('/ ' + String(Math.round(cur.bandit * FT)), x0 + 124, y0 + 11);
  ctx.font = '8px system-ui, sans-serif'; ctx.fillStyle = 'rgba(207,224,245,0.45)';
  ctx.fillText(String(Math.round(hi * FT)), x0 + W - 34, y0 + 24);
  ctx.fillText(String(Math.round(lo * FT)), x0 + W - 34, y0 + H - 16);
  const line = (pts, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.beginPath();
    pts.forEach((p, i) => { const X = x0 + 6 + (p[0] / end) * (W - 12), Y = py(p[1]);
      if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); });
    ctx.stroke();
  };
  line(s.self, SELF_COLOR); line(s.bandit, BANDIT_COLOR);
  ctx.strokeStyle = '#58a6ff'; ctx.lineWidth = 1;   // playhead
  ctx.beginPath(); ctx.moveTo(px, y0 + 16); ctx.lineTo(px, y0 + H - 12); ctx.stroke();
  ctx.fillStyle = SELF_COLOR; ctx.beginPath(); ctx.arc(px, py(cur.self), 2.5, 0, 7); ctx.fill();
  ctx.fillStyle = BANDIT_COLOR; ctx.beginPath(); ctx.arc(px, py(cur.bandit), 2.5, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(207,224,245,0.4)'; ctx.font = '7.5px system-ui, sans-serif';
  ctx.fillText('computed from telemetry', x0 + 6, y0 + H - 4);   // mandate: label computed cues
  ctx.restore();
  hook.drawn = true; hook.esSelf = cur.self; hook.esBandit = cur.bandit;
  hook.min = lo; hook.max = hi; hook.box = [x0, y0, W, H]; hook.t = tt;
  return hook;
}
