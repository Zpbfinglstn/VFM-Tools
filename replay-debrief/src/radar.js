// Radar lock as the game's HUD shows it, replayed from the recorded tracks.
//
// The .vrb stores no radar state (its events are flares/world, bullets and damage only), so
// the lock is reconstructed. What each number rests on:
//  * ACQ_M: v1.2.9 HUD video. The lock circle's range clock (12,000 ft per turn) reads
//    10,000 ft on the first locked frame in two separate lock-ons.
//  * HOLD_M: in the same video a held lock drifts out to 10,300 ft without dropping, so
//    the hold limit is wider than the acquisition limit. 12,000 ft is the full clock.
//  * GIMBAL_DEG: assumption. The video holds LOCK for up to 5 s with the target off the
//    glass. The vertical scan reaches +60 deg, so the antenna has to follow at least there.
//  * The scan shapes (BORE cone, VERT strip) are unchanged from earlier versions.
import { lerpKf, fwd } from './render.js';
import { rotQ } from './jetmodels.js';
import { isMulti, trackByKey, trackKfs, isTrackActive } from './perspective.js';

export const LOCK = {
  ACQ_M: 3048,          // 10,000 ft
  HOLD_M: 3658,         // 12,000 ft
  BORE_DEG: 17.5,       // boresight cone
  VERT_AZ_DEG: 5.5,     // vertical scan: half-width ...
  VERT_EL_DEG: [-10, 60],   // ... and elevation window
  GIMBAL_DEG: 65,       // a held target further off the nose than this is lost
  KILL_DROP_S: 0.5,     // the lock goes this long after the target is shot down
  SWITCH_DEG: 6,        // lobby only: nose held on another hostile while the locked one
  SWITCH_S: 0.5,        //   is outside the boresight cone = the pilot has re-locked
  STEP_S: 0.05,
};

const DEG = 180 / Math.PI;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clamp1 = v => Math.min(1, Math.max(-1, v));
const validRows = kfs => (kfs || []).filter(r => Array.isArray(r) && r.length === 11);

// Where one jet sits in another's radar: range, angle off the nose, and scan membership.
export function radarView(D, O) {
  const d = [O.pos[0] - D.pos[0], O.pos[1] - D.pos[1], O.pos[2] - D.pos[2]];
  const r = Math.hypot(d[0], d[1], d[2]);
  if (r < 1) return { r: 0, off: 180, vert: false, scan: false };
  const u = [d[0] / r, d[1] / r, d[2] / r];
  const x = dot(u, rotQ(D.quat, [1, 0, 0])), y = dot(u, rotQ(D.quat, [0, 1, 0])), z = dot(u, fwd(D.quat));
  const off = Math.acos(clamp1(z)) * DEG;
  const el = Math.atan2(y, z) * DEG;
  const vert = Math.asin(clamp1(Math.abs(x))) * DEG <= LOCK.VERT_AZ_DEG
    && el >= LOCK.VERT_EL_DEG[0] && el <= LOCK.VERT_EL_DEG[1];
  return { r, off, vert, scan: vert || off <= LOCK.BORE_DEG };
}

const norm = s => String(s == null ? '' : s).trim().toLowerCase();

function labelOf(data, key) {
  const at = trackByKey(data, key);
  if (at) return at.label;
  const tr = (data.tracks || {})[key];
  if (tr && tr.label != null) return tr.label;
  const h = (data.timeline || {}).header || {};
  return key === 'dave' ? h.dave_label : key === 'opponent' ? h.opp_label : null;
}

// Times at which a track jumps (respawn): a >3 s hole or a move no jet could fly.
function cutsOf(rows) {
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i], dt = b[0] - a[0];
    const jump = Math.hypot(b[1] - a[1], b[2] - a[2], b[3] - a[3]);
    if (dt > 3 || jump > 500 + 3 * Math.hypot(a[4], a[5], a[6]) * dt) out.push([a[0], b[0]]);
  }
  return out;
}

// [from, to) windows in which this jet cannot be locked, or cannot hold one
function deadWindows(data, key, rows) {
  const cuts = cutsOf(rows), me = norm(labelOf(data, key));
  const out = cuts.map(([a, b]) => [a, b]);
  for (const k of ((data.ledger || {}).gun_kills) || []) {
    if (!me || norm(k.victim) !== me) continue;
    const back = cuts.find(c => c[1] > k.t);
    out.push([k.t + LOCK.KILL_DROP_S, back ? back[1] : Infinity]);
  }
  return out;
}
const inside = (wins, t) => wins.some(w => t >= w[0] && t < w[1]);

// Everything the self jet's radar could lock: the partner in a duel, hostiles in a lobby.
function candidates(data, selfKey) {
  const kf = data.keyframes || {};
  if (!isMulti(data)) {
    const key = selfKey === 'dave' ? 'opponent' : 'dave', rows = validRows(kf[key]);
    return rows.length ? [{ key, rows, dead: deadWindows(data, key, rows), active: () => true }] : [];
  }
  const me = trackByKey(data, selfKey), out = [];
  for (const tr of data.allTracks) {
    if (tr.key === selfKey) continue;
    if (me && me.team != null && tr.team != null && String(tr.team) === String(me.team)) continue;
    const rows = validRows(trackKfs(data, tr));
    if (rows.length) out.push({ key: tr.key, rows, dead: deadWindows(data, tr.key, rows),
      active: t => isTrackActive(data, tr, rows, t) });
  }
  return out;
}

// Step the lock through the whole recording. Returns [{key, from, to}], in time order.
export function lockSpans(data, selfKey) {
  const self = validRows(((data || {}).keyframes || {})[selfKey]);
  const cands = self.length ? candidates(data, selfKey) : [];
  if (!cands.length) return [];
  const selfDead = deadWindows(data, selfKey, self);
  const t0 = Math.min(self[0][0], ...cands.map(c => c.rows[0][0]));
  const t1 = Math.max(self[self.length - 1][0], ...cands.map(c => c.rows[c.rows.length - 1][0]));
  const spans = [];
  let cur = null, rivalKey = null, rivalSince = 0;
  const lose = t => { if (cur) { cur.to = t; cur = null; } rivalKey = null; };
  const take = (key, t) => { lose(t); cur = { key, from: t, to: Infinity }; spans.push(cur); };
  const n = Math.ceil((t1 - t0) / LOCK.STEP_S - 1e-9);
  for (let i = 0; i <= n; i++) {
    const t = Math.min(t1, t0 + i * LOCK.STEP_S);
    if (inside(selfDead, t)) { lose(t); continue; }
    const D = lerpKf(self, t);
    let best = null, held = null;
    for (const c of cands) {
      if (inside(c.dead, t) || !c.active(t)) continue;
      const v = radarView(D, lerpKf(c.rows, t));
      v.key = c.key;
      if (cur && c.key === cur.key) held = v;
      if (!v.scan || v.r > LOCK.ACQ_M) continue;
      // smallest angle off the nose wins; within 4 deg the nearer jet does
      if (!best || (Math.abs(v.off - best.off) <= 4 ? v.r < best.r : v.off < best.off)) best = v;
    }
    if (cur && held && held.r >= 1 && held.r <= LOCK.HOLD_M && held.off <= LOCK.GIMBAL_DEG) {
      const rival = best && best.key !== cur.key && best.off <= LOCK.SWITCH_DEG
        && held.off > LOCK.BORE_DEG ? best.key : null;
      if (rival !== rivalKey) { rivalKey = rival; rivalSince = t; }
      if (rival && t - rivalSince >= LOCK.SWITCH_S) take(rival, t);
      continue;
    }
    lose(t);
    if (best) take(best.key, t);
  }
  return spans;
}

const cache = new WeakMap();   // keyframes object -> {selfKey: spans}

// The lock held by selfKey at time t: {key, from, to} or null.
export function lockAt(data, selfKey, t) {
  const kf = data && data.keyframes;
  if (!kf) return null;
  let per = cache.get(kf);
  if (!per) cache.set(kf, per = {});
  const spans = per[selfKey] || (per[selfKey] = lockSpans(data, selfKey));
  return spans.find(s => t >= s.from - 1e-6 && t < s.to - 1e-6) || null;
}
