// Event detectors: what happened in the fight, from the recorded tracks and rounds.
// Principles come from the manuals (cited per finding in findings.js); thresholds and
// the evidence behind them come from the replay corpus (game-numbers.js).
// Pure, no DOM, perspective-free: "self" is whichever track is passed as D.
import { windowFeatures } from './regime.js';
import { tasToIas } from './render.js';
import { TH } from './game-numbers.js';

const FT = 3.28084, KT = 0.5144, G = 9.81, DEG = 180 / Math.PI;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const angle = (a, b) => (a && b ? Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * DEG : 0);
const nose = q => [2 * (q[0] * q[2] + q[3] * q[1]), 2 * (q[1] * q[2] - q[3] * q[0]), 1 - 2 * (q[0] * q[0] + q[1] * q[1])];
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function bracket(ts, t) {                       // index of the last sample at or before t
  let lo = 0, hi = ts.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ts[m] <= t) lo = m; else hi = m; }
  return lo;
}
function nearestIdx(ts, t) {
  const n = ts.length;
  if (n < 2 || t <= ts[0]) return 0;
  if (t >= ts[n - 1]) return n - 1;
  const lo = bracket(ts, t);
  return t - ts[lo] <= ts[lo + 1] - t ? lo : lo + 1;
}
function stateAt(T, t) {                        // interpolated position / velocity
  const n = T.n;
  if (n < 2 || t <= T.t[0]) return { p: T.pos[0], v: T.vel[0] };
  if (t >= T.t[n - 1]) return { p: T.pos[n - 1], v: T.vel[n - 1] };
  const i = bracket(T.t, t), f = (t - T.t[i]) / (T.t[i + 1] - T.t[i] || 1);
  const L = (a, b) => [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])];
  return { p: L(T.pos[i], T.pos[i + 1]), v: L(T.vel[i], T.vel[i + 1]) };
}
const rangeAt = (A, B, t) => { const a = stateAt(A, t).p, b = stateAt(B, t).p; return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); };

// Older exports named the jet NEAREST the round as its shooter, which in a close pass is
// often the target (CORPUS.nearestWrong in game-numbers.js). New files are already right (shooterOf in
// vrbparse.js, tools/shooter.py); this applies the same rule to old ones and changes nothing else.
export function fixShooters(bullets, D, O, selfLabel, banditLabel) {
  const off = (b, T) => {
    const v = stateAt(T, b.t).v, m = [b.vel[0] - v[0], b.vel[1] - v[1], b.vel[2] - v[2]];
    const s = Math.hypot(m[0], m[1], m[2]) || 1;
    return angle([m[0] / s, m[1] / s, m[2] / s], nose(T.quat[nearestIdx(T.t, b.t)]));
  };
  return (bullets || []).map(b => {
    if (!b.vel || (b.shooter !== selfLabel && b.shooter !== banditLabel)) return b;
    const mine = b.shooter === selfLabel;
    return off(b, mine ? O : D) + TH.SHOOTER_FIT_DEG < off(b, mine ? D : O)
      ? Object.assign({}, b, { shooter: mine ? banditLabel : selfLabel }) : b;
  });
}

// Closest approach of one round to the recorded target track (gravity included, no time
// shift: hits are scored against these same tracks). along: + = passed ahead of him.
export function roundMiss(b, V) {
  if (!b.pos || !b.vel) return null;
  let best = null;
  for (let tt = 0.02; tt <= 4; tt += 0.02) {
    if (b.t + tt > V.t[V.n - 1]) break;
    const s = stateAt(V, b.t + tt);
    const r = [b.pos[0] + b.vel[0] * tt - s.p[0], b.pos[1] + b.vel[1] * tt - 4.905 * tt * tt - s.p[1], b.pos[2] + b.vel[2] * tt - s.p[2]];
    const d = Math.hypot(r[0], r[1], r[2]);
    if (!best || d < best.d) best = { d, tof: tt, along: dot(r, s.v) / (Math.hypot(s.v[0], s.v[1], s.v[2]) || 1) };
    else if (d > best.d + 300) break;
  }
  return best;
}

export function groupBursts(shots) {
  const out = []; let c = null;
  for (const b of shots) {
    if (c && b.t - c.t1 <= TH.BURST_GAP_S) { c.rounds.push(b); c.t1 = b.t; }
    else { c = { t0: b.t, t1: b.t, rounds: [b], hits: [] }; out.push(c); }
  }
  return out;
}

// Per-sample features of X against Y; null where the recording is broken (teleport, respawn).
export function features(X, Y) {
  const out = new Array(X.n).fill(null);
  for (let i = 0; i < X.n; i++) {
    const j = nearestIdx(Y.t, X.t[i]);
    if (!X.valid[i] || !Y.valid[j]) continue;
    const f = windowFeatures(X, Y, i, [], null);
    if (!f || f.aimErr == null) continue;
    f.ias = tasToIas(X.spd[i], X.pos[i][1]).iasKt; f.oias = tasToIas(Y.spd[j], Y.pos[j][1]).iasKt;
    f.es = X.pos[i][1] + X.spd[i] ** 2 / (2 * G); f.oes = Y.pos[j][1] + Y.spd[j] ** 2 / (2 * G);
    f.axis = X.axis[i]; f.adv = f.oa - f.da; f.rngFt = f.rng * FT; f.og = Y.gLoad[j];
    f.altDiff = (X.pos[i][1] - Y.pos[j][1]) * FT;
    out[i] = f;
  }
  return out;
}

const between = (F, a, b) => F.filter(x => x && x.t >= a && x.t <= b);

// Largest swing of the turn plane around time t. Flying straight is no change at all:
// below 4 deg/s the turn axis is noise, so those samples do not count as a jink.
function planeChange(F, t) {
  const w = between(F, t + TH.JINK_FROM_S, t + TH.JINK_TO_S).filter(x => x.axis && x.turn > 4);
  let m = 0;
  for (let i = 0; i < w.length; i++) for (let j = i + 1; j < w.length; j++) m = Math.max(m, angle(w[i].axis, w[j].axis));
  return m;
}

// Give each damage event to the burst whose round was closest to the victim at that time.
function scoreHits(bursts, hits, V) {
  for (const b of bursts) b.miss = b.rounds.map(r => { const m = roundMiss(r, V); return m && Object.assign(m, { t: r.t }); }).filter(Boolean);
  for (const h of hits) {
    let best = null, bestScore = Infinity, latest = null;
    for (const b of bursts) {
      if (b.t0 > h + 0.1 || h > b.t1 + 3) continue;
      latest = b;
      for (const m of b.miss) {
        const dt = Math.abs(m.t + m.tof - h), score = m.d + 20 * dt;
        if (dt < 0.35 && m.d < 20 && score < bestScore) { bestScore = score; best = b; }
      }
    }
    if (best || latest) (best || latest).hits.push(h);
  }
}

// Consecutive samples passing `on`, lasting at least `minS`.
export function runs(F, on, minS) {
  const out = []; let a = -1;
  for (let i = 0; i <= F.length; i++) {
    const ok = i < F.length && F[i] && on(F[i]);
    if (ok && a < 0) a = i;
    if (!ok && a >= 0) {
      if (F[i - 1].t - F[a].t >= minS) out.push(F.slice(a, i));
      a = -1;
    }
  }
  return out;
}

// Turn direction flipped while he sat in the rear quarter and was NOT flying past.
export function reversals(S) {
  const out = []; let last = -99;
  for (let i = 0; i < S.length; i++) {
    const x = S[i];
    if (!x || !x.axis || x.turn < 6 || x.t - last < 5) continue;
    if (x.da < 90 || x.oa > TH.REAR_DEG || x.rngFt > TH.GUN_EFFECTIVE_FT) continue;
    const w = between(S.slice(i, i + 14), x.t, x.t + 2);
    if (w.some(z => z.fwdProj < 0)) continue;
    const z = w.find(y => y.axis && y.turn > 6 && dot(y.axis, x.axis) < -0.3);
    if (z) { last = z.t; out.push({ t: z.t, rngFt: z.rngFt, oa: z.oa }); }
  }
  return out;
}

// Attacker in the rear quarter (F = the attacker's features) who then flies past the
// defender's wing line. (A "closing too fast" warning without the overshoot was tried and
// dropped: most of the pilots it fired on went on to win.)
export const inRear = x => x.aa < TH.REAR_DEG && x.da < TH.REAR_DEG && x.rngFt < TH.REAR_RANGE_FT && x.rngFt > TH.GUN_MIN_FT;
export const flewPast = y => y.fwdProj > 0 && y.rngFt < TH.REAR_RANGE_FT;
function overshoots(F) {
  const passed = []; let last = -99;
  for (let i = 0; i < F.length; i++) {
    const x = F[i];
    if (!x || x.t - last < TH.OVERSHOOT_S || !inRear(x)) continue;
    const w = between(F.slice(i, i + 40), x.t, x.t + TH.OVERSHOOT_S), kt = x.ias - x.oias;
    const z = w.find(flewPast);
    if (z) { passed.push({ t: z.t, kt, rngFt: x.rngFt, sepFt: z.rngFt }); last = z.t; }
  }
  return passed;
}

// Head-on passes: who had the angles 4 s later, and who started turning first.
function mergeEvents(S, B, D, O, add) {
  let last = -99;
  for (let i = 1; i < S.length - 1; i++) {
    const x = S[i], p = S[i - 1], n = S[i + 1];
    if (!x || !p || !n || x.t - last < 4) continue;
    if (x.rng > p.rng || x.rng >= n.rng || x.rng > TH.MERGE_RANGE_M) continue;
    const pre = S[nearestIdx(D.t, x.t - 1.5)], post = S[nearestIdx(D.t, x.t + 4)];
    if (!pre || pre.hca < TH.MERGE_HCA || pre.closure < TH.MERGE_CLOSURE_MS) continue;
    last = x.t;
    if (!post || post.t - x.t < 3.5 || Math.abs(post.adv) < TH.MERGE_ANGLES) continue;
    const turnOf = F => mean(between(F, x.t - 2, x.t - 0.3).map(z => z.turn));
    add(post.adv > 0 ? 'merge_won' : 'merge_lost', x.t,
      { angles: Math.abs(post.adv), lead: turnOf(S) - turnOf(B), kt: x.ias, okt: x.oias });
  }
}

// States that matter when they last: slow with him close, angles held, a big energy gap.
function spanEvents(S, add) {
  const first = (id, list, facts) => {          // one report per 25 s of the same state
    let last = -99;
    for (const w of list) if (w[0].t - last > 25) { last = w[0].t; add(id, w[0].t, facts(w)); }
  };
  const secs = w => w[w.length - 1].t - w[0].t;
  first('slow_near_him', runs(S, x => x.ias < TH.SLOW_KT && x.ias <= x.oias && x.rngFt < TH.SLOW_RANGE_FT && x.adv < TH.MERGE_ANGLES, TH.SLOW_HOLD_S),
    w => ({ secs: secs(w), kt: Math.min(...w.map(x => x.ias)), okt: mean(w.map(x => x.oias)) }));
  first('angles_held', runs(S, x => x.adv >= TH.MERGE_ANGLES && x.rngFt < 8000, 5),
    w => ({ secs: secs(w), angles: mean(w.map(x => x.adv)) }));
  const gap = x => (x.es - x.oes) * FT, neutral = x => Math.abs(x.adv) < TH.MERGE_ANGLES;
  for (const [id, sign] of [['energy_up', 1], ['energy_down', -1]])
    first(id, runs(S, x => neutral(x) && sign * gap(x) >= TH.ENERGY_FT, 5), w => ({ secs: secs(w), ft: Math.abs(mean(w.map(gap))),
      altFt: mean(w.map(x => x.altDiff)) }));
}

// Nose on the aim point and in range: a shot was there.
export const onAim = x => x.aimErr <= TH.AIM_DEG && x.rngFt >= TH.GUN_MIN_FT && x.rngFt <= TH.GUN_EFFECTIVE_FT;

function ownBurst(b, x, rngFt) {                // what one of my bursts did -> [id, facts]
  const secs = b.t1 - b.t0, d = { rngFt, rounds: b.rounds.length, secs, hits: b.hits.length };
  if (b.hits.length) return ['gun_hits', d];
  if (rngFt > TH.GUN_EFFECTIVE_FT) return ['gun_too_far', d];
  const near = b.miss.reduce((a, m) => (!a || m.d < a.d ? m : a), null);
  if (near) {
    d.missFt = near.d * FT;
    if (secs < 0.25) return ['gun_snap', d];
    if (Math.abs(near.along) <= near.d / 2) return ['gun_off_plane', d];
    return [near.along < 0 ? 'gun_behind' : 'gun_ahead', d];
  }
  if (!x) return null;                          // no round positions: judge from the nose
  if (x.leadSign < 0 || x.da < x.lead - 4) return ['gun_behind', d];
  return [x.aimErr > 4 ? 'gun_ahead' : 'gun_off_plane', d];
}

/** All events of one duel from the seat of D. shots/hits are already split per seat;
 *  crashes = times of damage on self with none of his rounds in the air. */
export function detectEvents({ D, O, shots = [], oshots = [], hitsOn = [], hitsBy = [], crashes = [] }) {
  const S = features(D, O), B = features(O, D), ev = [];
  const add = (id, t, d) => ev.push({ id, t, d });
  const at = (F, T, t) => F[nearestIdx(T.t, t)];
  const mine = groupBursts(shots), theirs = groupBursts(oshots);
  scoreHits(mine, hitsBy, O); scoreHits(theirs, hitsOn, D);

  // ---- defence: every burst he fired at me
  const rev = reversals(S), used = new Set();
  for (const b of theirs) {
    const x = at(S, D, b.t0), y = at(B, O, b.t0);
    if (!x || !y) continue;
    const d = { rngFt: rangeAt(D, O, b.t0) * FT, plane: planeChange(S, b.t0), kt: x.ias, hits: b.hits.length, secs: b.t1 - b.t0 };
    const noseOn = x.da < TH.NOSE_ON_DEG;
    d.noseOn = noseOn; d.aim = y.aimErr; d.t0 = b.t0;   // kept for tools/measure_numbers.mjs
    if (b.hits.length) {
      const r = rev.find(z => b.hits[0] >= z.t && b.hits[0] - z.t <= 9);
      if (r) { used.add(r); d.after = b.hits[0] - r.t; }
      add(r ? 'hit_after_reversal' : noseOn ? 'hit_headon' : d.plane < TH.JINK_DEG ? 'hit_no_jink'
        : x.ias < TH.SLOW_KT ? 'hit_slow' : 'hit_general', b.hits[0], d);
    } else if (!noseOn && y.aimErr <= TH.TRACKED_AIM_DEG && d.rngFt <= TH.GUN_EFFECTIVE_FT)
      add(d.plane < TH.JINK_DEG ? 'shot_no_jink' : 'jink_worked', b.t0, d);
  }
  for (const r of rev) if (!used.has(r)) add('reversal_early', r.t, r);

  // ---- offence: my bursts, shots I did not take, flying past him
  for (const b of mine) {
    const r = ownBurst(b, at(S, D, b.t0), rangeAt(D, O, b.t0) * FT);
    if (r) add(r[0], b.t0, r[1]);
  }
  for (const w of runs(S, onAim, TH.HELD_FIRE_S)) {
    const a = w[0].t, z = w[w.length - 1].t;
    if (!shots.some(b => b.t >= a - 0.5 && b.t <= z + 0.5))
      add('gun_held_fire', a, { secs: z - a, rngFt: mean(w.map(x => x.rngFt)), aa: mean(w.map(x => x.aa)) });
  }
  for (const o of overshoots(S)) add('overshoot', o.t, o);
  for (const o of overshoots(B)) add('he_overshot', o.t, o);

  mergeEvents(S, B, D, O, add);
  spanEvents(S, add);
  // unexplained damage counts as the ground only at ground level: it also happens
  // high up, where it is not a crash
  const crash = crashes.find(t => stateAt(D, t).p[1] < TH.GROUND_M);
  if (crash != null) add('cfit_deck', crash, {});
  return ev.sort((a, b) => a.t - b.t);
}
