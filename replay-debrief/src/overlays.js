// Phase E2: scene overlays — readouts, tracer streaks, vectors. F1 rework (Dave's
// items 1-3): cones + AB glow removed, nose vector added, vectors run unclipped to
// the screen edge; the gray trail's % length lives in render.js drawScene (the
// stroke is drawn there). Pure geometry fns stay node-testable. Envelope constants
// IMPORTED from cockpit.js (single source). horizonWindow retained as a pure export
// for node coverage; conePoints + its cross helper retired F2 step 0 (judge Issue 2,
// architect ruling at 3272069 — cones gone per Dave, no F3/F4 reuse).
import { project, lerpKf, fwd, tasToIas, layoutLabels, TEAM_BLUE, TEAM_RED } from './render.js';
import { sideLabels, rawSideLabels, getPerspective, trackByKey, isMulti, trackKfs, isTrackActive } from './perspective.js';
import { SETTINGS } from './settings.js';
import { geometry, GUN, viewBasis, projectRel } from './cockpit.js';
import { readoutLine } from './energy.js';

const DEG = 180 / Math.PI;

// F2 Issue-1 ruling (judge + architect): measured bullet LIFE, not GUN.BULLET_MS.
// (a) Source: F2 calibration measured real bullet life at dt ~ 5.7-6.3 s from the
// .vrb BulletEvent records (endT - spawn). (b) The cache bullet schema carries no
// per-bullet endT, so the fly-on fallback is a flat ~6 s; extracting per-bullet endT
// would reopen the gated/landed regen (deferred), and flat-6s-vs-per-bullet-5.7-6.3s
// residual is inside off-screen-before-life noise. (c) GUN.BULLET_MS = 1250 is a
// SPEED (m/s, Phase A, n=405) and must NOT be re-typed as a millisecond life — that
// category-error coincidence-reuse is retired here, in writing, at both sites.
const MISS_LIFE_S = 6.0;

function unit(a) {
  const n = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
}

export function computeAoa(kfs, t) {
  // α (deg): angle between the nose axis and the velocity vector — UI-computed
  // from lerped keyframes (.vrb stores no AoA field). Distinct from "OA" =
  // opponent aspect angle (glossary collision avoided). vel≈0 -> null.
  const { vel, quat } = lerpKf(kfs, t);
  const sp = Math.hypot(vel[0], vel[1], vel[2]);
  if (sp < 1e-6) return null;
  const f = unit(fwd(quat));
  const c = (f[0] * vel[0] + f[1] * vel[1] + f[2] * vel[2]) / sp;
  return Math.acos(Math.min(1, Math.max(-1, c))) * DEG;
}

export function horizonWindow(kfs, t, s) {
  // [i0, i1] row indices clipped to [t-s, t+s] (kfs sorted by t); [-1,-1] if none.
  let i0 = -1, i1 = -1;
  for (let i = 0; i < kfs.length; i++) {
    const kt = kfs[i][0];
    if (kt < t - s) continue;   // before the window
    if (kt > t + s) break;      // after it (sorted)
    if (i0 < 0) i0 = i;
    i1 = i;
  }
  return [i0, i1];
}

// ---- step 2: drawing (orbit canvas only; app.js calls drawAll after drawScene) ----

const VEC_LEN = 50000; // F1: lift/nose vectors run to the screen edge (no radius cap)

function rotQ(q, v) { // v' = v + 2w(q×v) + 2(q×(q×v)) — rotate v by quaternion q
  const a = [q[1] * v[2] - q[2] * v[1], q[2] * v[0] - q[0] * v[2], q[0] * v[1] - q[1] * v[0]];
  const b = [q[1] * a[2] - q[2] * a[1], q[2] * a[0] - q[0] * a[2], q[0] * a[1] - q[1] * a[0]];
  return [v[0] + 2 * (q[3] * a[0] + b[0]), v[1] + 2 * (q[3] * a[1] + b[1]),
          v[2] + 2 * (q[3] * a[2] + b[2])];
}

const G_ACCEL = 9.81; // physical (m/s^2); y-up so the gravity drop term is -y (F2 spec)

export function ballisticPos(b, tau) {
  // p(tau) = p0 + v0*tau + 1/2*(0,-g,0)*tau^2 — closed-form ballistic path (no
  // integration loop, no drift accumulation). tau = t - b.t. Pure, node-testable.
  const drop = 0.5 * G_ACCEL * tau * tau;
  return [b.pos[0] + b.vel[0] * tau, b.pos[1] + b.vel[1] * tau - drop,
          b.pos[2] + b.vel[2] * tau];
}

export function computeStops(bullets, hits, daveKfs, oppKfs, eids, labels, multi) {
  // F2 collision layer — RULING e683b3a: data-driven hits from Damage events, no
  // geometric COLLIDE_M (falsified by measurement: confirmed-hit bullets' ballistic
  // paths pass 8.6-12.1 m from the victim at hit times while a non-hit passes within
  // 3.77 m — no separable radius exists). NEAREST-BULLET HEURISTIC keyed to
  // Damage-event timing, NOT per-bullet identity: the .vrb records hits as aggregate
  // Damage events (no bullet id), so which round "caused" a hit is this inference —
  // the attacker's in-flight bullet whose ballistic position at the Damage time is
  // nearest the victim stops there; simultaneous hits take distinct bullets; everything
  // else flies on. Pure, node-testable.
  const stops = [];
  if (!hits || !hits.length || !bullets) return stops;
  const life = MISS_LIFE_S; // measured bullet life (F2 Issue-1 ruling; see MISS_LIFE_S above)
  const used = new Set();
  for (const h of hits) {
    const th = h.t;
    let attackerLabel, vkfs, victimLabel = null;
    if (multi) {
      // v16.5.3: furball resolution — the victim is the allTracks row with this
      // eid (the 1v1 pair pinned tracks.opponent, which in r222 is MISSILE eid 6,
      // not a jet); the attacker is ANY in-flight bullet not fired by the victim.
      const vtr = (multi.allTracks || []).find(tr => tr.eid === h.targetId);
      if (!vtr) continue;
      victimLabel = vtr.label;
      vkfs = multi.trackKfs ? multi.trackKfs(multi.data, vtr)
                             : (multi.keyframes || {})[vtr.key] || [];
    } else {
      const victimKey = h.targetId === eids.dave ? 'dave' : 'opponent';
      attackerLabel = labels[victimKey === 'dave' ? 'opponent' : 'dave'];
      vkfs = victimKey === 'dave' ? daveKfs : oppKfs;
    }
    if (!vkfs || !vkfs.length) continue;
    const vp = lerpKf(vkfs, th).pos;
    let bestI = -1, bestD = Infinity;
    for (let i = 0; i < bullets.length; i++) {
      if (used.has(i)) continue;
      const b = bullets[i];
      if (attackerLabel != null && b.shooter !== attackerLabel) continue;
      if (multi && victimLabel != null && b.shooter === victimLabel) continue;
      const end = b.endT != null ? b.endT : b.t + life;
      if (b.t > th || end < th) continue; // not in flight at the hit time
      const p = ballisticPos(b, th - b.t);
      const d = Math.hypot(p[0] - vp[0], p[1] - vp[1], p[2] - vp[2]);
      if (d < bestD) { bestD = d; bestI = i; }
    }
    if (bestI >= 0) {
      used.add(bestI);
      const b = bullets[bestI];
      // shooter rides the stop record — drawCockpitTracers attributes the green
      // HIT X to the pilot who actually shot the target down (v16.5.3)
      stops[bestI] = { hitTau: th - b.t, impactPos: ballisticPos(b, th - b.t),
                       shooter: b.shooter };
    }
  }
  return stops;
}

function sides(data) {
  // eids/labels resolve per path: cache carries tracks.{eid,label}; the raw-.vrb
  // path carries data.eids + header labels (upload.js).
  const hl = (data.timeline || {}).header || {};
  const tr = data.tracks || {};
  const de = data.eids || {};
  return {
    eids: { dave: tr.dave ? tr.dave.eid : de.dave,
            opponent: tr.opponent ? tr.opponent.eid : de.opponent },
    labels: { dave: tr.dave ? tr.dave.label : hl.dave_label,
              opponent: tr.opponent ? tr.opponent.label : hl.opp_label },
  };
}

let stopCache = { data: null, stops: null };
function getStops(data) { // load-time, keyed off data identity (r157 850-bullet safe)
  if (stopCache.data !== data || !stopCache.stops) {
    const kf = data.keyframes || {};
    const s = sides(data);
    // v16.5.3: multi lobby — resolve victims against allTracks (eid-matched);
    // the 1v1 pair pins to tracks.opponent, a missile track in furball replays.
    const multi = isMulti(data)
      ? { data, allTracks: data.allTracks || [], keyframes: kf, trackKfs }
      : null;
    stopCache = { data,
      stops: computeStops(data.bullets, data.hits, kf.dave || [], kf.opponent || [],
                          s.eids, s.labels, multi) };
  }
  return stopCache.stops;
}

function drawTracers(ctx, cam, t, data, selfLabel, w, h) {
  // F2: projectiles on ballistic paths replace tip-streaks; hits come from Damage
  // events (ruling e683b3a) — a stopped bullet flashes at its impact point (0.3s
  // fade, no fly-through past a confirmed hit), everything else flies on. The hook
  // publishes ballistic-vs-spawn screen positions + flash positions/impact world
  // coords so the harness proves projectile motion and Damage-region flashes without
  // a cam rebuild (project() needs cam.yaw/pitch, which __vfmCam doesn't expose).
  const bullets = data.bullets;
  if (!bullets) return { flying: 0, flashes: 0, ball: [], spawn: [],
                         flashPts: [], impact: [], stopped: 0 };
  const stops = getStops(data);
  let flying = 0, flashes = 0, stopped = 0;
  const ball = [], spawn = [], flashPts = [], impact = [];
  for (let i = 0; i < bullets.length; i++) {
    const b = bullets[i];
    const tau = t - b.t;
    if (tau < 0) continue;
    const st = stops[i] && tau >= stops[i].hitTau ? stops[i] : null;
    if (st) { // hit = stop + flash at the impact point, then gone
      stopped++;
      const age = tau - st.hitTau;
      if (age < 0.3) {
        const p = project(st.impactPos, cam, w, h);
        if (p.depth > 0) {
          const a = 1 - age / 0.3;
          ctx.globalAlpha = a; ctx.fillStyle = '#fff3c4';
          ctx.beginPath(); ctx.arc(p.x, p.y, 2 + age * 26, 0, 2 * Math.PI); ctx.fill();
          ctx.globalAlpha = a * 0.5; ctx.fillStyle = '#ff9d3f';
          ctx.beginPath(); ctx.arc(p.x, p.y, 4 + age * 40, 0, 2 * Math.PI); ctx.fill();
          ctx.globalAlpha = 1;
          flashes++;
          if (flashPts.length < 8) {
            flashPts.push([Math.round(p.x), Math.round(p.y)]);
            impact.push(st.impactPos);
          }
        }
      }
      continue;
    }
    const end = b.endT != null ? b.endT : b.t + MISS_LIFE_S; // cache: measured life (Issue-1 ruling)
    if (t > end) continue;
    const p1 = project(ballisticPos(b, tau), cam, w, h);
    if (p1.depth <= 0) continue;
    const p0 = project(ballisticPos(b, Math.max(0, tau - 0.035)), cam, w, h); // v11 §3: crisp 0.035s dash
    if (p0.depth <= 0) continue;
    // v11 §3: glowing rounded-capsule dashes (in-game 153526.jpg): warm amber-gold
    // SELF / vivid orange-red BANDIT, bright core over thicker outer stroke.
    const selfRound = b.shooter === selfLabel;
    ctx.globalAlpha = Math.max(0.25, 1 - tau / 2.5);
    ctx.lineCap = 'round';
    ctx.strokeStyle = selfRound ? '#ffbe3b' : '#ff5e3a';
    ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    ctx.strokeStyle = selfRound ? '#fff4c2' : '#ffd2c4';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
    ctx.lineCap = 'butt';
    if (ball.length < 8) { // hook sample (capped for payload size)
      ball.push([Math.round(p1.x), Math.round(p1.y)]);
      const ps = project(b.pos, cam, w, h);
      spawn.push(ps.depth > 0 ? [Math.round(ps.x), Math.round(ps.y)] : null);
    }
    flying++;
  }
  ctx.globalAlpha = 1; ctx.lineWidth = 1;
  return { flying, flashes, ball, spawn, flashPts, impact, stopped };
}

function vectorLine(ctx, cam, pos, dir, color, w, h) { // F1: lift + nose, to screen edge
  const a = project(pos, cam, w, h);
  const b = project([pos[0] + dir[0] * VEC_LEN, pos[1] + dir[1] * VEC_LEN,
                     pos[2] + dir[2] * VEC_LEN], cam, w, h);
  if (a.depth <= 0 || b.depth <= 0) return;
  ctx.strokeStyle = color; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  ctx.lineWidth = 1;
}

function readoutLines(kfs, t) {
  const st = lerpKf(kfs, t), lines = [];
  if (SETTINGS.speedReadout) { // IAS + Mach, as on the game's HUD
    const ia = tasToIas(Math.hypot(st.vel[0], st.vel[1], st.vel[2]), st.pos[1]);
    lines.push(ia.iasKt.toFixed(0) + ' kt  M ' + ia.mach.toFixed(2));
  }
  if (SETTINGS.altReadout) lines.push(Math.round(st.pos[1] * 3.28084).toLocaleString('en-US') + ' ft');
  if (SETTINGS.aoaReadout) {
    const a = computeAoa(kfs, t);
    lines.push('\u03b1 ' + (a == null ? '\u2014' : a.toFixed(0) + '\u00b0'));
  }
  if (SETTINGS.energyReadout) lines.push(readoutLine(kfs, t));
  return lines;
}

// Name + readouts per jet, placed so blocks never cover each other, a jet or the legend.
function drawLabels(ctx, scene, targets, t, view) {
  const lh = 13, blocks = [];
  for (const m of scene.marks) {
    if (m.x < -40 || m.y < -40 || m.x > view.w + 40 || m.y > view.h + 40) continue;
    const tgt = targets.find(o => o.key === m.key);
    const lines = [m.title].concat(tgt ? readoutLines(tgt.kfs, t) : []);
    ctx.font = 'bold 12px system-ui, sans-serif';
    const w = Math.max(...lines.map(l => (ctx.measureText(l) || {}).width || 0)) + 10;
    blocks.push(Object.assign({}, m, { lines, w, h: lines.length * lh + 6 }));
  }
  blocks.sort((a, b) => (b.major - a.major));   // self and bandit choose first
  const boxes = layoutLabels(blocks, view, scene.taken);
  blocks.forEach((o, i) => {
    const b = boxes[i];
    ctx.strokeStyle = o.color; ctx.globalAlpha = 0.55; ctx.lineWidth = 1;   // leader from jet to block
    const ex = Math.min(b.x + b.w, Math.max(b.x, o.x)), ey = Math.min(b.y + b.h, Math.max(b.y, o.y));
    const L = Math.hypot(ex - o.x, ey - o.y) || 1;
    if (L > o.size / 2) {
      ctx.beginPath(); ctx.moveTo(o.x + (ex - o.x) / L * o.size / 2, o.y + (ey - o.y) / L * o.size / 2); ctx.lineTo(ex, ey); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(8,14,26,0.62)';
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.textAlign = 'left';
    o.lines.forEach((s, k) => {
      ctx.font = (k ? '' : 'bold ') + '12px system-ui, sans-serif';
      ctx.fillStyle = k ? '#e3ecf7' : o.color;
      ctx.fillText(s, b.x + 5, b.y + 13 + k * lh);
    });
  });
  return blocks.length;
}

export function drawAll(ctx, data, t, cam, view, scene = null) {   // scene: what drawScene returned
  const { w, h } = view;
  const kf = data.keyframes || {};
  // F3c: SELF/BANDIT track keys + labels from the perspective module — readouts and
  // tracers color the chosen self blue, the bandit red (was hardcoded dave/opp).
  const sl = sideLabels(data, t); // v16.5: multi-aircraft bandit = nearest hostile at t
  const multi = isMulti(data);
  const dv = kf[sl.self] || [], op = sl.bandit ? (kf[sl.bandit] || []) : [];
  if (!multi && (!dv.length || !op.length)) return;
  const hook = { tracers: 0, lift: 0, nose: 0, readouts: 0, esOn: false };
  const tr = SETTINGS.tracers
    ? drawTracers(ctx, cam, t, data, rawSideLabels(data, t).selfLabel, w, h) // v9 §3.3: raw shooter label — orbit tracer colors stay accurate under anonymizeNames
    : { flying: 0, flashes: 0, ball: [], spawn: [], flashPts: [], impact: [], stopped: 0 };
  hook.tracers = tr.flying;
  if (typeof window !== 'undefined') window.__vfmTracers = tr; // F2 hook (spec)
  // v16.5.2 §D: readouts + nose/lift vectors for EVERY active jet in a multi lobby
  // (team-colored: friendly blue, hostile red); the 1v1 pair path is unchanged.
  const targets = multi
    ? (data.allTracks || []).map(trObj => {
        const kfs = trackKfs(data, trObj);
        if (!kfs.length || !isTrackActive(data, trObj, kfs, t)) return null;
        const isSelf = trObj.key === sl.self;
        const friendly = trObj.team != null && sl.selfTeam != null
          ? String(trObj.team) === String(sl.selfTeam) : isSelf;
        return { key: trObj.key, kfs, color: (isSelf || friendly) ? TEAM_BLUE : TEAM_RED };
      }).filter(Boolean)
    : [{ key: sl.self, kfs: dv, color: TEAM_BLUE }, { key: sl.bandit, kfs: op, color: TEAM_RED }];
  for (const tgt of targets) {
    const st = lerpKf(tgt.kfs, t);
    if (SETTINGS.noseVector) { // F1: attitude-forward to screen edge
      vectorLine(ctx, cam, st.pos, fwd(st.quat), '#f0883e', w, h);
      hook.nose++;
    }
    if (SETTINGS.liftVector) { // F1: q-rotated up-axis to screen edge
      vectorLine(ctx, cam, st.pos, rotQ(st.quat, [0, 1, 0]), '#39c5cf', w, h);
      hook.lift++;
    }
  }
  if (scene) hook.readouts = drawLabels(ctx, scene, targets, t, view);
  hook.esOn = !!SETTINGS.energyReadout;
  if (typeof window !== 'undefined') window.__vfmOverlays = hook;
}
// ---------------------------------------------------------------- v8 §2 cockpit FX
// Ballistic tracers + hit feedback for COCKPIT view: the same world-space rounds
// drawTracers() uses in orbit, projected through the look-adjusted cockpit basis
// with near-plane clipping. SELF rounds cyan, bandit rounds hot red-orange; hit
// confirms flash a green/gold ×, damage a red edge vignette + HIT TAKEN banner.
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vscale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];

export function drawCockpitTracers(ctx, data, t, g, view, vo) {
  const per = getPerspective();
  const b = viewBasis(g, vo);
  const eye = g.dave.pos;
  const raw = rawSideLabels(data);          // v8 §1.2: raw shooter labels (anonymize-safe)
  const bullets = data.bullets || [];
  const stops = getStops(data);
  let tracers = 0, sparks = 0;
  if (SETTINGS.tracers) {
    for (let i = 0; i < bullets.length; i++) {
      const bl = bullets[i];
      const tau = t - bl.t;
      if (tau < 0) continue;
      const st = stops[i] && tau >= stops[i].hitTau ? stops[i] : null;
      if (st) {                              // impact spark on the wireframe (0.35 s)
        const age = tau - st.hitTau;
        if (age < 0.35) {
          const rel = vsub(st.impactPos, eye);
          if (vdot(rel, b.F) > 1.5) {
            const p = projectRel(b, view, rel);
            const a = 1 - age / 0.35;
            ctx.globalAlpha = a; ctx.fillStyle = '#fff3c4';
            ctx.beginPath(); ctx.arc(p.x, p.y, 2 + age * 30, 0, 2 * Math.PI); ctx.fill();
            ctx.globalAlpha = a * 0.5; ctx.fillStyle = '#ff9d3f';
            ctx.beginPath(); ctx.arc(p.x, p.y, 4 + age * 46, 0, 2 * Math.PI); ctx.fill();
            ctx.globalAlpha = 1; sparks++;
          }
        }
        continue;
      }
      const end = bl.endT != null ? bl.endT : bl.t + MISS_LIFE_S;
      if (t > end) continue;
      let r0 = vsub(ballisticPos(bl, Math.max(0, tau - 0.035)), eye); // v11 §3
      let r1 = vsub(ballisticPos(bl, tau), eye);
      const z0 = vdot(r0, b.F), z1 = vdot(r1, b.F);
      if (z0 <= 1.5 && z1 <= 1.5) continue; // behind the near plane
      if (z0 <= 1.5) r0 = vscale(r1, 1.5 / Math.max(z1, 1e-6));  // clip tail to z=1.5
      if (z1 <= 1.5) r1 = vscale(r0, 1.5 / Math.max(z0, 1e-6));  // clip head to z=1.5
      const p0 = projectRel(b, view, r0), p1 = projectRel(b, view, r1);
      const selfRound = bl.shooter === raw.selfLabel;            // v11 §3 two-pass glow
      ctx.globalAlpha = Math.max(0.25, 1 - tau / 2.5);
      ctx.lineCap = 'round';
      const ow = Math.max(2.0, Math.min(5.5, 650 / Math.max(z1, 1)));
      ctx.strokeStyle = selfRound ? '#ffbe3b' : '#ff5e3a';
      ctx.lineWidth = ow;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      ctx.strokeStyle = selfRound ? '#fff4c2' : '#ffd2c4';
      ctx.lineWidth = ow * 0.45;
      ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
      ctx.lineCap = 'butt';
      tracers++;
    }
    ctx.globalAlpha = 1; ctx.lineWidth = 1;
  }
  // hit markers: 0.45 s feedback window on Damage events
  // v16.5.1: allTracks rows carry the eid — keyframes['p0'] has no tracks entry,
  // so hit markers never fired on the self jet in multi-aircraft lobbies.
  const selfTr = trackByKey(data, per.self);
  const selfEid = (selfTr && selfTr.eid != null) ? selfTr.eid : (((data.tracks || {})[per.self] || {}).eid ?? (data.eids || {})[per.self]);
  // v16.5.3: green HIT X only when SELF shot the target down — any hostile kill
  // used to light it up (r222 @32.8s: Pilot 3 kills Pilot 2, Pilot 1 got a false
  // HIT). Attribution rides the stop record (shooter); hitTaken stays eid-keyed.
  let hitLanded = false, hitTaken = 0;
  for (let i = 0; i < bullets.length; i++) {
    const st = stops[i];
    if (!st) continue;
    const age = t - (bullets[i].t + st.hitTau); // this stop's hit instant
    if (age < 0 || age > 0.45) continue;
    if (st.shooter === raw.selfLabel) hitLanded = true;
  }
  for (const h of data.hits || []) {
    const age = t - h.t;
    if (age < 0 || age > 0.45) continue;
    if (h.targetId === selfEid) hitTaken++;
  }
  if (hitLanded) {                          // green/gold × confirm (+ HIT pill)
    // v16.5.2 §D: g.opp is null when every hostile is down (ownship-only geometry)
    const p = g.opp ? projectRel(b, view, vsub(g.opp.pos, eye)) : { depth: 0 };
    const on = p.depth > 1.5;
    const cx = on ? p.x : view.w / 2, cy = on ? p.y : view.h / 2;
    ctx.strokeStyle = '#7ee787'; ctx.lineWidth = 2;
    const r = 9;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy + r);
    ctx.moveTo(cx + r, cy - r); ctx.lineTo(cx - r, cy + r);
    ctx.stroke(); ctx.lineWidth = 1;
    ctx.fillStyle = '#d29922'; ctx.font = 'bold 11px monospace';
    ctx.fillText('HIT', cx + 13, cy - 6);
  }
  if (hitTaken) {                           // red edge vignette + HIT TAKEN banner
    const m = Math.min(view.w, view.h), M = Math.max(view.w, view.h);
    const grad = ctx.createRadialGradient(view.w / 2, view.h / 2, m * 0.35, view.w / 2, view.h / 2, M * 0.72);
    grad.addColorStop(0, 'rgba(248,81,73,0)');
    grad.addColorStop(1, 'rgba(248,81,73,0.35)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, view.w, view.h);
    ctx.fillStyle = '#f85149'; ctx.font = 'bold 12px monospace'; ctx.textAlign = 'center';
    ctx.fillText('HIT TAKEN', view.w / 2, view.h - 26);
    ctx.textAlign = 'left';
  }
  if (typeof window !== 'undefined')
    window.__vfmCockpitFx = { tracers, sparks, hitLanded, hitTaken };  // CDP hook
  return { tracers, sparks, hitLanded, hitTaken };
}
