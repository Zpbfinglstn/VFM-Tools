// Energy layer (Dave, 2026-12-14): Es = alt + v²/2g (m) — the specific energy
// the doctrine engine compares. Readout line near SPD/α/ALT (SETTINGS.energyReadout)
// + small Es-vs-time graph, bottom-right (SETTINGS.energyGraph; both default OFF).
// Computed from telemetry only — no doctrine text (verbatim mandate). Imports
// render/perspective/settings only — precedes overlays+app in build ORDER.
import { lerpKf } from './render.js';
import { sideLabels, isMulti, trackKfs, isTrackActive } from './perspective.js';
import { SETTINGS } from './settings.js';

const G = 9.81;                       // m/s² — Es denominator 2g (meters of energy)
const FT = 3.28084;                   // display conversion m→ft (Dave: full-aviation units)
const SELF_COLOR = '#44aaff';        // blue = self (app convention: tracers/readouts)
const BANDIT_COLOR = '#ff6666';      // red = bandit
const W = 232, H = 88, M = 10;       // graph box size + screen margin (px)
// v16.5.2 §C: multi-aircraft palette — friendly cyans/greens, hostiles oranges/reds
const FRIENDLY_PALETTE = ['#7ec8ff', '#39c5cf', '#8ab4f8', '#56d364'];
const HOSTILE_PALETTE  = ['#ff9671', '#e86f8c', '#f0883e', '#d2a8ff'];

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

let cache = { data: null, selfKey: null, banditKey: null, self: [], bandit: [], multi: null };
export function seriesFor(data, t) {
  // memoized per (data identity, perspective side) — rebuild on either change.
  // v16.5.2 §C: multi-aircraft lobbies plot EVERY track (team palette; self/bandit
  // keep the app colors), not just the two legacy pair series.
  const sl = sideLabels(data, t);
  if (cache.data === data && cache.selfKey === sl.self && cache.banditKey === sl.bandit)
    return cache;
  const kf = (data && data.keyframes) || {};
  let multi = null;
  if (isMulti(data)) {
    // v16.5.3: palette slot = index within the team group (allTracks order),
    // consumed by EVERY track — a bandit handoff (which track wears SELF/BANDIT
    // color) never re-shuffles the other lines' colors mid-furball.
    let fi = 0, hi = 0;
    const kills = ((data.ledger || {}).gun_kills) || [];
    const eid2label = (data.ledger || {}).eid2label || {};
    multi = (data.allTracks || []).map(tr => {
      const kfs = trackKfs(data, tr);
      const isSelf = tr.key === sl.self;
      const isBandit = tr.key === sl.bandit;
      const friendly = tr.team != null && sl.selfTeam != null
        ? String(tr.team) === String(sl.selfTeam) : isSelf;
      const slot = friendly ? fi++ : hi++;
      const color = isSelf ? SELF_COLOR
        : isBandit ? BANDIT_COLOR
        : friendly ? FRIENDLY_PALETTE[slot % FRIENDLY_PALETTE.length]
        : HOSTILE_PALETTE[slot % HOSTILE_PALETTE.length];
      // v16.5.3: clip the series at the lethal hit — the ~5 s post-kill tumble
      // stretched lo/hi (playhead dots already hide via isTrackActive). Respawn
      // (fresh keyframes >3 s after the kill) keeps the full line; the >3 s
      // gap-break splits it. Victim matches by label OR eid2label (cache labels
      // are anonymized at build time; the ledger keeps raw names).
      let pts = kfEs(kfs);
      const rawLbl = eid2label[String(tr.eid)];
      // v16.5.3: LAST lethal kill (filter+pop) — a die/respawn/die-again pilot
      // clips their final death tail, not the superseded first one.
      const victimKills = kills.filter(k => k.victim === tr.label
                                            || (rawLbl != null && k.victim === rawLbl));
      const kill = victimKills.length ? victimKills[victimKills.length - 1] : null;
      if (kill && kill.t != null) {
        // Respawn = position teleport (>500 m in one step) after the kill; the
        // ~5 s post-kill tumble is continuous (<60 m steps, measured r222) -> clip.
        const respawned = kfs.some((k, i) => i > 0 && k[0] > kill.t
          && Math.hypot(k[1] - kfs[i-1][1], k[2] - kfs[i-1][2], k[3] - kfs[i-1][3]) > 500);
        if (!respawned) pts = pts.filter(p => p[0] <= kill.t + 0.5);
      }
      return { key: tr.key, tr, kfs, pts, isSelf, isBandit, color };
    });
  }
  cache = { data, selfKey: sl.self, banditKey: sl.bandit,
            self: kfEs(kf[sl.self]), bandit: kfEs(kf[sl.bandit]), multi };
  return cache;
}

export function drawEnergyGraph(ctx, data, t, view) {
  const hook = { on: !!SETTINGS.energyGraph, drawn: false };
  if (typeof window !== 'undefined') window.__vfmEnergy = hook;  // harness hook (documented)
  if (!hook.on || !data) return hook;
  const sl = sideLabels(data, t);   // v16.5.2 §C: t-aware bandit (multi ladder)
  const s = seriesFor(data, t);
  if (!s.self.length && !s.bandit.length && !(s.multi && s.multi.length)) return hook;
  const end = (((data.timeline || {}).header || {}).end_t) || t || 1;
  const { w, h } = view;
  // shift left of #docpanel when the doctrine panel is open (right:0, 22rem wide)
  const dp = typeof document !== 'undefined' ? document.getElementById('docpanel') : null;
  const shift = dp && getComputedStyle(dp).display !== 'none' ? dp.offsetWidth + 14 : 0;
  const x0 = w - W - M - shift, y0 = h - H - M;
  let lo = Infinity, hi = -Infinity;
  if (s.multi) {   // v16.5.2 §C: autoscale across ALL plotted jets
    for (const item of s.multi) for (const p of item.pts) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
  } else {
    for (const p of s.self.concat(s.bandit)) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]); }
  }
  if (!(hi > lo)) hi = lo + 1;
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const tt = Math.max(0, Math.min(t, end));
  const px = x0 + 6 + (tt / end) * (W - 12);
  const py = e => y0 + 16 + (1 - (e - lo) / (hi - lo)) * (H - 30);
  const cur = { self: esOf((data.keyframes || {})[sl.self] || [], t).es,
                bandit: sl.bandit ? esOf((data.keyframes || {})[sl.bandit] || [], t).es : null };
  ctx.save();
  ctx.fillStyle = 'rgba(11,16,32,0.88)'; ctx.strokeStyle = '#22334f'; ctx.lineWidth = 1;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x0, y0, W, H, 6); else ctx.rect(x0, y0, W, H);
  ctx.fill(); ctx.stroke();
  ctx.textAlign = 'left'; ctx.font = '9px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(207,224,245,0.75)'; ctx.fillText('ENERGY Es·ft', x0 + 6, y0 + 11);
  ctx.fillStyle = SELF_COLOR; ctx.fillText(String(Math.round(cur.self * FT)), x0 + 80, y0 + 11);
  let hx = 124;   // v16.5.2 §C: bandit Es only when a bandit resolved; (Np) tag on multi
  if (cur.bandit != null) {
    ctx.fillStyle = BANDIT_COLOR; ctx.fillText('/ ' + String(Math.round(cur.bandit * FT)), x0 + hx, y0 + 11);
    hx += 52;
  }
  if (s.multi) { ctx.fillStyle = 'rgba(207,224,245,0.6)'; ctx.fillText(`(${s.multi.length}p)`, x0 + hx, y0 + 11); }
  ctx.font = '8px system-ui, sans-serif'; ctx.fillStyle = 'rgba(207,224,245,0.45)';
  ctx.fillText(String(Math.round(hi * FT)), x0 + W - 34, y0 + 24);
  ctx.fillText(String(Math.round(lo * FT)), x0 + W - 34, y0 + H - 16);
  const line = (pts, color, width, alpha) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.globalAlpha = alpha;
    ctx.beginPath();
    pts.forEach((p, i) => { const X = x0 + 6 + (p[0] / end) * (W - 12), Y = py(p[1]);
      if (i && p[0] - pts[i - 1][0] <= 3.0) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); }); // gap-break respawns
    ctx.stroke();
    ctx.globalAlpha = 1;
  };
  if (s.multi) {
    // v16.5.2 §C: every aircraft plotted — self/bandit emphasized, others 65%
    for (const item of s.multi)
      line(item.pts, item.color, item.isSelf ? 1.8 : item.isBandit ? 1.8 : 1.05,
           (item.isSelf || item.isBandit) ? 1.0 : 0.65);
  } else {
    line(s.self, SELF_COLOR, 1.5, 1.0); line(s.bandit, BANDIT_COLOR, 1.5, 1.0);
  }
  ctx.strokeStyle = '#58a6ff'; ctx.lineWidth = 1;   // playhead
  ctx.beginPath(); ctx.moveTo(px, y0 + 16); ctx.lineTo(px, y0 + H - 12); ctx.stroke();
  if (s.multi) {
    for (const item of s.multi) {   // dots only on ACTIVE tracks
      if (!isTrackActive(data, item.tr, item.kfs, t)) continue;
      ctx.fillStyle = item.color;
      ctx.beginPath(); ctx.arc(px, py(esOf(item.kfs, t).es),
                               item.isSelf || item.isBandit ? 2.5 : 2.0, 0, 7); ctx.fill();
    }
  } else {
    ctx.fillStyle = SELF_COLOR; ctx.beginPath(); ctx.arc(px, py(cur.self), 2.5, 0, 7); ctx.fill();
    if (cur.bandit != null) {
      ctx.fillStyle = BANDIT_COLOR; ctx.beginPath(); ctx.arc(px, py(cur.bandit), 2.5, 0, 7); ctx.fill();
    }
  }
  ctx.fillStyle = 'rgba(207,224,245,0.4)'; ctx.font = '7.5px system-ui, sans-serif';
  ctx.fillText('computed from telemetry', x0 + 6, y0 + H - 4);   // mandate: label computed cues
  ctx.restore();
  hook.drawn = true; hook.esSelf = cur.self; hook.esBandit = cur.bandit;
  hook.min = lo; hook.max = hi; hook.box = [x0, y0, W, H]; hook.t = tt;
  return hook;
}
