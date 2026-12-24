// Phase A: first-person cockpit view — pursuit geometry from Dave's (blue) jet.
// Pure module: node-importable (no DOM at module scope); drawCockpit draws only
// into the ctx it is handed. All geometry computed per-frame from keyframe rows
// [t,x,y,z,vx,vy,vz,qx,qy,qz,qw]; engine/cache untouched. Envelope constants
// pinned in GUN (basis: spec_phaseA.md — measured against the corpus).
import { fwd, lerpKf, tasToIas, WORLD } from './render.js';
// v4 note
import { jetType, PLANFORMS, paintJet, tintOf } from './jetmodels.js';
import { getPerspective, sideLabels, resolveBandit, isMulti, trackByKey, trackKfs, isTrackActive, labelFor } from './perspective.js';
import { lockAt, radarView } from './radar.js';
import { TH } from './game-numbers.js';
// v9 §1.2: off-boresight rings opt-in (SETTINGS.offBoresightRings, default false);
// settings.js is a pure leaf (no cycle).
import { SETTINGS } from './settings.js';

export const GUN = {
  RANGE_M: Math.round(TH.GUN_EFFECTIVE_FT * 0.3048),   // 5,000 ft: burst hit rate holds to
                         // here and halves beyond (game-numbers.js), same limit as the coaching
  ASPECT_LIMIT_DEG: 45,  // da<45 = deflection-shootable (Dave's model band)
  LEAD_MAX_DEG: 18,      // v16: up from 15 — valid high-angle deflection shots reach ~18°
  BULLET_MS: 1030,       // v11: RELATIVE muzzle velocity — measured 1030 m/s across
                         // all 413 bullets in replays 1-3; the old 1250 double-counted
                         // ownship airspeed (world = dvel + gunDir*1030, median ~1255)
};
// v11 §2: gun boresight canted +1.8° UP relative to fwd(q) (VFM measured)
const GUN_ELEV = 1.8 * Math.PI / 180;
const gunDir = (q) => add(scale(fwd(q), Math.cos(GUN_ELEV)), scale(rotQ(q, [0, 1, 0]), Math.sin(GUN_ELEV)));

const DEG = 180 / Math.PI;
export const FOV_V_DEG = 68; // v4: 50deg tunnel vision clipped the 30-45deg envelope
// arcs off-screen; 68 keeps them legible. Exported: hud.js shares this focal.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2],
                         a[0] * b[1] - a[1] * b[0]];
// v13 §1.2: Rodrigues rotation of v about unit axis by ang
const rotAxis = (v, axis, ang) => {
  const c = Math.cos(ang), s2 = Math.sin(ang);
  return add(add(scale(v, c), scale(cross(axis, v), s2)),
             scale(axis, dot(axis, v) * (1 - c)));
};
// v13 §1.2: 5-point Savitzky-Golay derivative over +-0.5s (smooths the 4.5Hz
// keyframes; v12's raw +-0.25s difference whipped the turn axis +91->+20->+173deg)
const smoothAccel = (rows, tt) => {
  const vp2 = lerpKf(rows, tt + 0.5).vel, vp1 = lerpKf(rows, tt + 0.25).vel;
  const vm1 = lerpKf(rows, Math.max(0, tt - 0.25)).vel, vm2 = lerpKf(rows, Math.max(0, tt - 0.5)).vel;
  return scale(add(scale(sub(vp2, vm2), 2), sub(vp1, vm1)), 1 / 2.5);
};

// GUN cue gate — single source, exported for boundary-determinism tests
export function gunGate(rng, da, lead) {
  return rng <= GUN.RANGE_M && da <= GUN.ASPECT_LIMIT_DEG && lead <= GUN.LEAD_MAX_DEG;
}

function validRows(kfs) {
  return (kfs || []).filter(r => Array.isArray(r) && r.length === 11);
}

export function rotQ(q, v) { // quat rotation; matches render.js fwd convention
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty),
          v[1] + w * ty + (z * tx - x * tz),
          v[2] + w * tz + (x * ty - y * tx)];
}

// v16.5.3: v13 predictive ownship-turn funnel — extracted from geometry() so the
// unlocked arc ALSO runs in the ownship-only branch (all hostiles dead used to
// blank the funnel + VERT scan bars). Pure: pushes 24 wingspan-bracketed rails
// onto out.funnel. halfW = rail bracket (target span/2 normally; ownship span/2
// when there is no target).
function buildOwnshipFunnel(out, drs, dvel, dquat, dpos, t, halfW) {
  const curWing = rotQ(dquat, [1, 0, 0]);
  const gd = gunDir(dquat);
  const railAt = (pb) => { // wingspan-bracketed rail pair around pb
    let bl = sub(pb, dpos);
    const bn = Math.hypot(...bl) || 1;
    bl = scale(bl, 1 / bn);
    let sd = sub(curWing, scale(bl, dot(curWing, bl))); // orthogonalized vs bullet LOS
    const sn = Math.hypot(...sd) || 1;
    sd = scale(sd, 1 / sn);
    out.funnel.push({ l: sub(pb, scale(sd, halfW)), r: add(pb, scale(sd, halfW)), c: pb });
  };
  const aD = smoothAccel(drs, t);
  const sp = Math.max(1, Math.hypot(...dvel));
  const vh = scale(dvel, 1 / sp);
  const apD = sub(aD, scale(vh, dot(aD, vh))); // accel perp to velocity
  const wFP = scale(cross(dvel, apD), 1 / (sp * sp)); // flight-path turn vector
  const wMag = Math.hypot(...wFP);
  const wAx = wMag > 1e-4 ? scale(wFP, 1 / wMag) : [0, 1, 0];
  for (let i = 0; i < 24; i++) { // 24 smooth samples, tau 0.10..1.45
    const tau = 0.10 + i * ((1.45 - 0.10) / 23);
    const th = wMag * tau;
    const vPast = wMag > 1e-4 ? rotAxis(dvel, wAx, -th) : dvel;
    const gPast = wMag > 1e-4 ? rotAxis(gd, wAx, -th) : gd;
    let dispBack;
    if (th > 1e-4) { // chord-length correction along the arc
      const vMid = rotAxis(dvel, wAx, -0.5 * th);
      const vPar = scale(wAx, dot(dvel, wAx));
      const vPrp = sub(vMid, vPar);
      dispBack = scale(add(vPar, scale(vPrp, Math.sin(0.5 * th) / (0.5 * th))), tau);
    } else {
      dispBack = scale(dvel, tau);
    }
    const posPast = sub(dpos, dispBack);
    const pb = add(add(posPast, scale(add(vPast, scale(gPast, GUN.BULLET_MS)), tau)),
                   [0, -4.905 * tau * tau, 0]);
    railAt(pb);
  }
}

// What the game's dials and stacked numbers show besides the plain state.
function flightRates(rows, t, D) {
  const a = smoothAccel(rows, t), v = Math.max(1, Math.hypot(...D.vel));
  const up = rotQ(D.quat, [0, 1, 0]), right = rotQ(D.quat, [1, 0, 0]);
  const A = lerpKf(rows, Math.max(0, t - 0.25)), B = lerpKf(rows, t + 0.25);
  const kt = s => tasToIas(Math.hypot(...s.vel), s.pos[1]).iasKt;
  const rA = rotQ(A.quat, [1, 0, 0]), uA = rotQ(A.quat, [0, 1, 0]), rB = rotQ(B.quat, [1, 0, 0]);
  return {
    nz: dot([a[0], a[1] + 9.81, a[2]], up) / 9.81,                // load factor along the lift axis
    turnDps: Math.hypot(...cross(D.vel, a)) / (v * v) * DEG,
    iasRate: (kt(B) - kt(A)) / 0.5,                               // kt per second
    climbMs: D.vel[1],
    slipDeg: Math.asin(clamp(dot(D.vel, right) / v, -1, 1)) * DEG, // + = moving to the right
    rollDps: Math.atan2(-dot(rB, uA), dot(rB, rA)) * DEG / 0.5,    // + = right wing going down
  };
}

export function geometry(data, t) {
  const out = { dave: null, opp: null, rng: 0, da: 0, oa: 0, lead: 0, closure: 0,
                aim: [0, 0, 0], gunOn: false, banditVisible: false, alphaDeg: 0,
                vel: [0, 0, 0], alt: 0, hdg: 0, gLoad: 1,
                banditModel: 'generic', banditSpan: 8, funnel: [] };
  const kf = (data && data.keyframes) || {};
  // F3c (Dave item 7): the viewpoint is the SELF track, not a hardcoded dave —
  // g.dave becomes the chosen self (camBasis/bankDeg/drawCockpit/hud all read it),
  // g.opp the bandit. Single re-center point; everything downstream follows.
  const per = getPerspective();
  const drs = validRows(kf[per.self]);
  if (!drs.length) return out;
  // v16.5.2 §F.2: OWNSHIP FIELDS FIRST — the cockpit HUD + unlocked predictive
  // funnel render even when every hostile is dead (multi: resolveBandit -> null).
  const D0 = lerpKf(drs, t);
  const dpos = D0.pos, dvel = D0.vel, dquat = D0.quat;
  out.dave = { pos: dpos, quat: dquat };
  out.vel = dvel; // E4: hud pullCue needs Dave's speed (single source: geometry)
  const dv = Math.hypot(...dvel);
  out.alphaDeg = dv >= 1
    ? Math.acos(clamp(dot(fwd(dquat), scale(dvel, 1 / dv)), -1, 1)) * DEG : 0;
  // v4: attitude exposure for the modern HUD (alt y-up; hdg compass from fwd;
  // gLoad = |a - g|/g from central differences over +-0.1 s — lerpKf clamps edges)
  const f0 = fwd(dquat);
  out.alt = dpos[1];
  out.hdg = (Math.atan2(f0[0], f0[2]) * DEG + 360) % 360;
  const vp = lerpKf(drs, t + 0.1).vel, vm = lerpKf(drs, Math.max(0, t - 0.1)).vel;
  const ax = (vp[0] - vm[0]) / 0.2, ay = (vp[1] - vm[1]) / 0.2 + 9.81,
        az = (vp[2] - vm[2]) / 0.2;
  out.gLoad = Math.hypot(ax, ay, az) / 9.81;
  out.gunDir = gunDir(dquat);
  Object.assign(out, flightRates(drs, t, D0));
  // v16.5: multi-aircraft — bandit via ACM-first hostile selection below;
  // 1v1 keeps the stored pair (resolveBandit short-circuits).
  // Radar lock: replayed over the whole track (radar.js), so it is the same however you
  // scrub to this moment. In a lobby the locked jet is the bandit; without a lock the
  // nearest living hostile is.
  const lock = lockAt(data, per.self, t);
  const locked = !!lock;
  const bkey = lock ? lock.key : resolveBandit(data, t);   // null: every hostile is down
  const ors = bkey ? validRows(kf[bkey]) : [];
  out.banditKey = bkey;
  if (!ors.length) {
    // v16.5.2: no bandit (multi: all hostiles down; 1v1: missing partner track) —
    // ownship-only HUD; g.opp stays null (drawBandit/contacts/hit-FX guard on it).
    out.opp = null;
    out.radarLock = false;
    // v16.5.3: the unlocked ownship-turn funnel survives the last kill — rails
    // bracketed by the OWNSHIP span (no target to match); gun gate stays off
    // (rng/da/lead are 0 -> gunOn false, pinned by the empty-opp test).
    const jtS = jetType(data);
    const spanS = (PLANFORMS[jtS[per.self]] || PLANFORMS.generic).span || 10;
    buildOwnshipFunnel(out, drs, dvel, dquat, dpos, t, spanS / 2);
    return out;
  }
  // E4 smoothness (the jank Dave felt): lerpKf — pos/vel lerp + quat slerp
  // between the bracketing keyframes — replaces nearest-kf snap.
  const O = lerpKf(ors, t);
  const opos = O.pos, ovel = O.vel, oquat = O.quat;
  out.opp = { pos: opos, quat: oquat };
  const jt = jetType(data); // v4: bandit silhouette (header opp — same resolution orbit silhouettes use)
  // v5: follow View-as — jt keys are track keys ('dave'/'opponent'); the old hardcoded
  // jt.opp rendered the wrong mesh + EEGS wingspan when perspective was flipped.
  out.banditModel = jt[bkey] || jt[per.bandit] || 'generic';
  out.banditSpan = (PLANFORMS[out.banditModel] || PLANFORMS.generic).span;
  out.ovel = ovel; // v9 §2.3: pullCue LOS-rate term needs the bandit velocity
  const delta = sub(opos, dpos);
  const rng = Math.hypot(...delta);
  out.rng = rng;
  out.delta = delta; // v9 §2.3: LOS vector for the pullCue angular-rate term
  if (!(rng >= 1)) return out; // degenerate (same point / NaN): bandit hidden, gun off
  const u = scale(delta, 1 / rng);
  out.da = Math.acos(clamp(dot(fwd(dquat), u), -1, 1)) * DEG;
  out.oa = Math.acos(clamp(dot(fwd(oquat), scale(u, -1)), -1, 1)) * DEG;
  out.radarLock = locked;
  // The lock now holds far off the nose; the target-referenced gun chute only makes sense
  // while the target is near the glass and within gun reach.
  const rv = radarView(D0, O);
  out.gunTrack = locked && rng <= 2800 && (rv.off <= 22 || rv.vert);
  // v4: LCOS ballistic intercept — 3 fixed-point TOF iterations accounting for
  // ownship velocity, gravity drop, and bandit acceleration (the old rng/Vm lead
  // omitted all three and drifted at range).
  const aO = scale(sub(lerpKf(ors, t + 0.1).vel, lerpKf(ors, Math.max(0, t - 0.1)).vel), 1 / 0.2);
  let tof = rng / GUN.BULLET_MS;
  let disp = [0, 0, 0];
  for (let it = 0; it < 3; it++) {
    const tc = Math.min(tof, 1.8);
    const pint = add(add(opos, scale(ovel, tc)), scale(aO, 0.5 * tc * tc));
    disp = add(add(sub(pint, dpos), scale(dvel, -tc)), [0, 4.905 * tc * tc, 0]);
    tof = Math.hypot(...disp) / GUN.BULLET_MS;
  }
  out.aim = add(dpos, disp);
  const toAim = sub(out.aim, dpos);
  const la = Math.hypot(...toAim);
  out.lead = la >= 1 ? Math.acos(clamp(dot(u, scale(toAim, 1 / la)), -1, 1)) * DEG : 0;
  out.closure = -dot(sub(ovel, dvel), u);
  // v12 §1.1: ownship-history EEGS funnel ALWAYS drawn, locked or unlocked —
  // v11's target-referenced locked branch collapsed it to a ~15px smudge
  // (rails scaling linearly with tau cancel under perspective division).
  const halfW = out.banditSpan / 2;
  const curWing = rotQ(dquat, [1, 0, 0]);
  const Gv = [0, -9.81, 0];
  const aO25 = scale(sub(lerpKf(ors, t + 0.25).vel, lerpKf(ors, Math.max(0, t - 0.25)).vel), 1 / 0.5);
  const bv = add(dvel, scale(gunDir(dquat), GUN.BULLET_MS)); // world bullet velocity
  const pip = (aHyp) => {
    let tc = rng / GUN.BULLET_MS;
    for (let it = 0; it < 3; it++) {
      const pint = add(add(opos, scale(ovel, tc)), scale(aHyp, 0.5 * tc * tc));
      // v10 TOF fix: residual EXCLUDES bullet velocity (req ~ fwd*Vm*tc at convergence)
      const req = sub(pint, add(dpos, add(scale(dvel, tc), scale(Gv, 0.5 * tc * tc))));
      tc = Math.min(Math.hypot(...req) / GUN.BULLET_MS, 1.6);
    }
    return { pt: add(add(dpos, scale(sub(bv, ovel), tc)), scale(sub(Gv, aHyp), 0.5 * tc * tc)), tc };
  };
  // v13 §1.2: SMOOTH PREDICTIVE ownship-turn funnel — v12's past-history loop
  // sampled 4.5Hz keyframes (polygonal kinks + ~1s roll lag). Steady-turn
  // circular arc back-integrated from the smoothed flight-path turn vector.
  // tauMax: 1.45 unlocked (long, runs off the glass) / 0.85 locked (truncated
  // at effective gun range — hud caps the bottom flat, video_1.mp4 00:48.5->49.0).
  // v16.5.3: the unlocked arc moved to buildOwnshipFunnel (shared with the
  // ownship-only branch); gd stays here — the locked chute rides the gun cross.
  const gd = gunDir(dquat);
  // v15 §1.1: Level V pipper computed FIRST — the locked funnel passes
  // dead-center through `cur` (v14 ran the ownship-only funnel first, so the
  // target-referenced o sat 50-130px off the rails whenever dv-ov was large).
  out.eegsCues = null;
  let lockGeo = null;
  if (out.gunTrack) {
    const aO = smoothAccel(ors, t);
    const aLift = sub(aO, Gv);
    const aLiftMag = Math.hypot(...aLift);
    let bUp = rotQ(oquat, [0, 1, 0]);
    if (dot(bUp, aLift) < 0 && aLiftMag > 15) bUp = scale(bUp, -1); // neg-G push
    let uTurn;
    if (aLiftMag > 2 * 9.81) {
      const an = scale(aLift, 1 / aLiftMag);
      const bl = add(scale(bUp, 0.5), scale(an, 0.5));
      const bn = Math.hypot(...bl) || 1;
      uTurn = scale(bl, 1 / bn);
    } else uTurn = bUp;
    const iasO = tasToIas(Math.hypot(...ovel), opos[1]).iasKt;
    const nMaxO = Math.min(9, Math.max(1.5, 9 * Math.pow(iasO / 450, 2)));
    const nCur = Math.min(nMaxO, Math.max(0.5, dot(aLift, uTurn) / 9.81));
    // tc solved ONCE with aCur; all three markers ride the SAME 3D line
    const aCur = add(scale(uTurn, nCur * 9.81), Gv);
    const tc = Math.min(1.5, Math.max(0.12, pip(aCur).tc));
    const base = add(dpos, scale(sub(bv, ovel), tc));
    const p = (nn) => sub(base, scale(uTurn, 0.5 * nn * 9.81 * tc * tc));
    const cur = p(nCur);
    out.eegsCues = { plus: p(1.0), cur, minus: p(nMaxO), tc,
                     axisRef: null, nCur, nMaxO };
    // v15 §1.3: geodesic frame — gun cross gd -> o ray dO at TOF tc. Rails ride
    // strictly orthogonal to the deflection plane (rotAx), never pin/twist.
    const rO = sub(cur, dpos);
    const rMag = Math.max(10, Math.hypot(...rO));
    const dO = scale(rO, 1 / rMag);
    const thO = Math.acos(clamp(dot(gd, dO), -1, 1));
    const rotAx = cross(gd, dO);
    const rotNorm = Math.hypot(...rotAx);
    lockGeo = { rMag, thO, rotAx, rotNorm };
    // axisRef: a hair further DOWN the locked funnel centerline past cur —
    // hud.js hangs the ——— o ——— wings perpendicular to this (across the rails),
    // fixing the vertical twist on off-plane shots.
    let dirDown;
    if (rotNorm > 1e-4) {
      dirDown = rotAxis(gd, scale(rotAx, 1 / rotNorm), thO + 0.04);
    } else {
      const dwn = rotQ(dquat, [0, 1, 0]);
      const alt = sub(gd, scale(dwn, 0.04));
      dirDown = scale(alt, 1 / (Math.hypot(...alt) || 1));
    }
    out.eegsCues.axisRef = add(dpos, scale(dirDown, rMag));
  }
  if (out.gunTrack && out.eegsCues && lockGeo) {
    // v15 §1.3: TARGET-REFERENCED locked chute — from the +1.8° gun cross,
    // linear-in-tau geodesic through o at exactly tau = tc (distTau = rMag there,
    // wingspan matches the target 1:1). tauMax ~0.90 nominal, scaled compact at
    // close range; 20° angular cap so extreme leads never blow the glass.
    const { rMag, thO, rotAx, rotNorm } = lockGeo;
    let sdLock = rotNorm > 1e-4 ? rotAx : curWing;
    if (dot(sdLock, curWing) < 0) sdLock = scale(sdLock, -1);
    sdLock = scale(sdLock, 1 / (Math.hypot(...sdLock) || 1));
    const tc = out.eegsCues.tc;
    const tauMin = 0.08;
    let tauMax = tc < 0.62 ? Math.min(0.90, Math.max(0.32, tc * 1.45)) : 0.90;
    const maxAng = 20 / DEG;
    if (thO > 1e-4 && thO * (tauMax / tc) > maxAng) {
      tauMax = Math.max(tauMin + 0.05, tc * (maxAng / thO));
    }
    for (let i = 0; i < 24; i++) {
      const tau = tauMin + i * ((tauMax - tauMin) / 23);
      const th = thO * (tau / tc);
      const dir = rotNorm > 1e-4 ? rotAxis(gd, scale(rotAx, 1 / rotNorm), th) : gd;
      const distTau = (rMag / tc) * tau;
      const pb = add(dpos, scale(dir, distTau));
      out.funnel.push({ l: sub(pb, scale(sdLock, halfW)), r: add(pb, scale(sdLock, halfW)), c: pb });
    }
  } else {
    // v13 predictive ownship-turn arc — UNCHANGED unlocked (tau 0.10..1.45,
    // open bottom, VERT scan bars; 18-28-02.jpg already right). v16.5.3:
    // extracted to buildOwnshipFunnel (same 24 rails, same math).
    buildOwnshipFunnel(out, drs, dvel, dquat, dpos, t, halfW);
  }
  out.banditVisible = true;
  out.gunOn = gunGate(rng, out.da, out.lead);
  return out;
}

export function camBasis(g) {
  const q = g.dave.quat;
  return { R: rotQ(q, [1, 0, 0]), U: rotQ(q, [0, 1, 0]), F: fwd(q) };
}

export function bankDeg(g) {
  // F3a attitude exposure (Dave item 5, supersedes E4 screen-lock): signed roll of
  // the body-up about world-up projected perpendicular to the nose — hermes formula,
  // validated at the named anchors (r116@168.6 bank 89.3 deg lerp; r116@171.19
  // +1.11 deg). u_ref = normalize(W - (W.f)f), W = (0,1,0); u = body +y in world;
  // f = nose. Identity -> 0; nose along world-up -> 0 (roll undefined). No new
  // constants — rides the telemetry quat (the E4 lerpKf/slerp source).
  if (!g || !g.dave) return 0;
  const q = g.dave.quat;
  let f = fwd(q);
  const fn = Math.hypot(...f) || 1;
  f = [f[0] / fn, f[1] / fn, f[2] / fn];
  let u = rotQ(q, [0, 1, 0]);
  const un = Math.hypot(...u) || 1;
  u = [u[0] / un, u[1] / un, u[2] / un];
  const wd = f[1]; // W . f, W = (0,1,0)
  let ur = [-wd * f[0], 1 - wd * f[1], -wd * f[2]];
  const n = Math.hypot(...ur);
  if (n < 1e-9) return 0; // nose vertical: roll undefined
  ur = [ur[0] / n, ur[1] / n, ur[2] / n];
  const cr = ur[1] * u[2] - ur[2] * u[1];
  const cu = ur[2] * u[0] - ur[0] * u[2];
  const cw = ur[0] * u[1] - ur[1] * u[0];
  return Math.atan2(cr * f[0] + cu * f[1] + cw * f[2],
    ur[0] * u[0] + ur[1] * u[1] + ur[2] * u[2]) * DEG;
}

export function viewBasis(g, vo) {
  // v9 §1.1: look-around rotates in COCKPIT BODY FRAME, not world Y — yaw about
  // cockpit-up b.U (banked 90deg + drag pans cleanly across the canopy instead
  // of rolling the camera sideways), then pitch about the NEW R1. Neck limits:
  // yaw +/-140deg, pitch -35/+85deg (spec clamp). vo=0 -> camBasis unchanged.
  const b = camBasis(g);
  if (!vo || (!vo.yaw && !vo.pitch)) return b;
  const yaw = clamp(vo.yaw, -140 / DEG, 140 / DEG);
  const pitch = clamp(vo.pitch, -35 / DEG, 85 / DEG);
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const F1 = add(scale(b.F, cy), scale(b.R, sy));
  const R1 = sub(scale(b.R, cy), scale(b.F, sy));
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const F2 = add(scale(F1, cp), scale(b.U, sp));
  const U2 = sub(scale(b.U, cp), scale(F1, sp));
  return { R: R1, U: U2, F: F2 };
}

export function focalPx(view) {
  // v10 §2.1: cockpit FOV rides view.fov (state.cockpitFov, 25-75, default 50);
  // FOV_V_DEG stays the fallback for callers without a view (node tests).
  const fov = (view && view.fov) || FOV_V_DEG;
  return (view.h / 2) / Math.tan((fov / 2) / DEG);
}

export function projectRel(b, view, rel) {
  // world-relative offset -> screen coords; f = focal for the view's vertical FOV
  const f = focalPx(view);
  const xc = dot(rel, b.R), yc = dot(rel, b.U), zc = dot(rel, b.F);
  return { x: view.w / 2 + f * xc / zc, y: view.h / 2 - f * yc / zc,
           depth: zc, xc, yc };
}

function drawRings(ctx, view, g, vo) {
  // v9 §1.2: off-boresight rings are OPT-IN (SETTINGS.offBoresightRings, default
  // false — unlabeled screen-centered rings read as decorative clutter and stop
  // meaning 'angle off nose' the moment you look around). When ON: nose-anchored
  // (around the projected aircraft nose, not screen center) with 10/20/30 labels.
  if (!SETTINGS || SETTINGS.offBoresightRings !== true) return;
  const { w, h } = view; // v14 §1.2: h used by the depth<=0 fallback (cy = h/2)
  const f = focalPx(view); // v10 §2.1
  const b = viewBasis(g, vo);
  const pn = projectRel(b, view, scale(fwd(g.dave.quat), 1000));
  const cx = pn.depth > 0 ? pn.x : w / 2, cy = pn.depth > 0 ? pn.y : h / 2;
  ctx.font = '9px system-ui, sans-serif';
  for (const th of [10, 20, 30]) {
    const r = f * Math.tan(th / DEG);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 2 * Math.PI);
    ctx.strokeStyle = 'rgba(88,166,255,0.30)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(88,166,255,0.65)';
    ctx.fillText(`${th}°`, cx + r * 0.707 + 3, cy - r * 0.707 - 3);
  }
}

function drawWorldHorizon(ctx, g, view, b) {
  // v11 §4: roll-accurate sky/ground split + 3D ground grid, rebuilt on exact
  // math. Elevation e(x,y) = A*x + B*y + C with A=uR/f, B=-uU/f and
  // C = uF - (w/2)*A - (h/2)*B  (v10 shipped '+ (h/2)*B' — a sign typo that
  // shifted the split by ~a screen height; Gemini caught it against screenshots).
  // Half-planes are Sutherland-Hodgman clipped (no stair-steps, inverted-safe).
  // Grid: y=0, 1000m cells over +/-14km, clipped in 3D CAMERA space at z>=25
  // BEFORE the perspective divide (no upside-down sky lines), then clipped to
  // the ground half-plane; quadratic distance fade kills the starburst.
  const { w, h } = view;
  const f = focalPx(view);
  const eye = g.dave.pos;
  const uR = b.R[1], uU = b.U[1], uF = b.F[1];
  const A = uR / f, B = -uU / f;
  const C = uF - (w / 2) * A - (h / 2) * B; // v11: sign fix
  const eAt = (x, y) => A * x + B * y + C;
  // --- Sutherland-Hodgman: clip the viewport rect against eAt*sign >= 0
  const clipHalf = (sign) => {
    // single pass: a half-plane has ONE clip edge — walk the rect vertices cyclically
    const poly = [[-2, -2], [w + 2, -2], [w + 2, h + 2], [-2, h + 2]];
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const p0 = poly[i], p1 = poly[(i + 1) % poly.length];
      const d0 = eAt(p0[0], p0[1]) * sign, d1 = eAt(p1[0], p1[1]) * sign;
      if (d0 >= 0) out.push(p0);
      if ((d0 >= 0) !== (d1 >= 0)) {
        const k = d0 / (d0 - d1);
        out.push([p0[0] + (p1[0] - p0[0]) * k, p0[1] + (p1[1] - p0[1]) * k]);
      }
    }
    return out;
  };
  const nrm = Math.hypot(A, B) || 1;
  const fillSide = (sign, far, near) => {
    const poly = clipHalf(sign);
    if (poly.length < 3) return;
    const mid = [-C * A / (A * A + B * B || 1), -C * B / (A * A + B * B || 1)];
    const gr = ctx.createLinearGradient(mid[0], mid[1],
      mid[0] + (A / nrm) * 500 * sign, mid[1] + (B / nrm) * 500 * sign);
    gr.addColorStop(0, near); gr.addColorStop(1, far);
    ctx.beginPath();
    ctx.moveTo(poly[0][0], poly[0][1]);
    for (const q of poly) ctx.lineTo(q[0], q[1]);
    ctx.closePath();
    ctx.fillStyle = gr;
    ctx.fill();
    return poly;
  };
  fillSide(1, WORLD.skyTop, WORLD.skyLow);
  const groundPoly = fillSide(-1, WORLD.groundNear, WORLD.groundFar);
  // --- 3D ground grid: camera-space clip z>=25, ground-half-plane clip, quad fade
  if (groundPoly && groundPoly.length >= 3) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(groundPoly[0][0], groundPoly[0][1]);
    for (const q of groundPoly) ctx.lineTo(q[0], q[1]);
    ctx.closePath();
    ctx.clip();
    const camPt = (p) => {
      const r = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
      return { x: r[0] * b.R[0] + r[1] * b.R[1] + r[2] * b.R[2],
               y: r[0] * b.U[0] + r[1] * b.U[1] + r[2] * b.U[2],
               z: r[0] * b.F[0] + r[1] * b.F[1] + r[2] * b.F[2] };
    };
    const toScreen = (c) => ({ x: w / 2 + f * c.x / c.z, y: h / 2 - f * c.y / c.z });
    const gridSeg = (p0, p1, major) => {
      let c0 = camPt(p0), c1 = camPt(p1);
      if (c0.z < 25 && c1.z < 25) return;
      if (c0.z < 25) { const k = (25 - c0.z) / (c1.z - c0.z); c0 = { x: c0.x + (c1.x - c0.x) * k, y: c0.y + (c1.y - c0.y) * k, z: 25 }; }
      if (c1.z < 25) { const k = (25 - c1.z) / (c0.z - c1.z); c1 = { x: c0.x + (c1.x - c0.x) * k, y: c0.y + (c1.y - c0.y) * k, z: 25 }; }
      const mid = [(p0[0] + p1[0]) / 2 - eye[0], (p0[1] + p1[1]) / 2 - eye[1], (p0[2] + p1[2]) / 2 - eye[2]];
      const fade = Math.pow(Math.max(0, 1 - Math.hypot(...mid) / 14000), 2); // v11: quad fade
      if (fade < 0.02) return;
      const q0 = toScreen(c0), q1 = toScreen(c1);
      ctx.strokeStyle = `rgba(${WORLD.grid},${((major ? 0.42 : 0.22) * fade).toFixed(3)})`;
      ctx.beginPath(); ctx.moveTo(q0.x, q0.y); ctx.lineTo(q1.x, q1.y); ctx.stroke();
    };
    const gx = Math.round(eye[0] / 1000) * 1000, gz = Math.round(eye[2] / 1000) * 1000;
    ctx.lineWidth = 1;
    for (let k = -14; k <= 14; k++) { // clean 1000m squares over +/-14 km
      const major = (k % 4) === 0;
      for (let sg = -14; sg <= 13; sg++) {
        gridSeg([gx + k * 1000, 0, gz + sg * 1000], [gx + k * 1000, 0, gz + (sg + 1) * 1000], major);
        gridSeg([gx + sg * 1000, 0, gz + k * 1000], [gx + (sg + 1) * 1000, 0, gz + k * 1000], major);
      }
    }
    ctx.restore();
  }
  // --- horizon line + cardinals (N = +z 000deg, E = +x 090deg — matches hdg)
  ctx.strokeStyle = 'rgba(207,224,245,0.45)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  const R50 = 50000;
  let started = false;
  for (let i = 0; i <= 72; i++) {
    const th = (i / 72) * 2 * Math.PI;
    const q = projectRel(b, view, [Math.sin(th) * R50, 0, Math.cos(th) * R50]);
    if (!(q.depth > 0)) { started = false; continue; }
    if (!started) { ctx.moveTo(q.x, q.y); started = true; } else ctx.lineTo(q.x, q.y);
  }
  ctx.stroke();
  ctx.font = '10px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(207,224,245,0.6)';
  ctx.textAlign = 'center';
  for (const [lab, deg] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
    const th = deg / DEG;
    const q = projectRel(b, view, [Math.sin(th) * R50, 0, Math.cos(th) * R50]);
    if (q.depth > 0) ctx.fillText(lab, q.x, q.y - 4);
  }
  ctx.textAlign = 'left';
}

// v16.5.2 §F.1: shared near-plane-clipped segment + 3D jet renderer — close passes
// (12.6 m in replay222) no longer blow up vertices at z -> 0+; every jet (bandit +
// contacts) draws the same metric wireframe + orientation ticks, lerped smoothly.
function drawClippedSeg(ctx, p0, p1, eye, view, b) {
  const r0 = sub(p0, eye), r1 = sub(p1, eye);
  let x0 = dot(r0, b.R), y0 = dot(r0, b.U), z0 = dot(r0, b.F);
  let x1 = dot(r1, b.R), y1 = dot(r1, b.U), z1 = dot(r1, b.F);
  if (z0 < 1.5 && z1 < 1.5) return;
  if (z0 < 1.5) {
    const k = (1.5 - z0) / (z1 - z0);
    x0 += (x1 - x0) * k; y0 += (y1 - y0) * k; z0 = 1.5;
  } else if (z1 < 1.5) {
    const k = (1.5 - z1) / (z0 - z1);
    x1 += (x0 - x1) * k; y1 += (y0 - y1) * k; z1 = 1.5;
  }
  const f = focalPx(view);
  ctx.moveTo(view.w / 2 + f * x0 / z0, view.h / 2 - f * y0 / z0);
  ctx.lineTo(view.w / 2 + f * x1 / z1, view.h / 2 - f * y1 / z1);
}

const MIN_JET_PX = 15;   // a far jet is drawn at least this long

function drawCockpitJet(ctx, pos, quat, model, eye, view, b, friendly) {
  const lens = { focal: focalPx(view), cx: view.w / 2, cy: view.h / 2 };
  return paintJet(ctx, { model: model || 'generic', pos, quat, tint: tintOf(friendly), lens, minPx: MIN_JET_PX,
    toCam: p => { const r = sub(p, eye); return [dot(r, b.R), dot(r, b.U), dot(r, b.F)]; } });
}

function edgeArrow(ctx, view, p, size, color) {   // small pointer to a jet outside the view
  const ang = Math.atan2(-p.yc, p.xc), m = 18;
  ctx.save();
  ctx.translate(view.w / 2 + Math.cos(ang) * (view.w / 2 - m), view.h / 2 + Math.sin(ang) * (view.h / 2 - m));
  ctx.rotate(ang);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(size, 0); ctx.lineTo(-size * 0.6, -size * 0.6); ctx.lineTo(-size * 0.6, size * 0.6);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function drawBandit(ctx, g, view, b) {
  // Only the aircraft itself: the lock circle is HUD symbology (hud.js), and there is no
  // box or bracket when he is not locked. Off screen and unlocked, a small edge pointer.
  const p = projectRel(b, view, sub(g.opp.pos, g.dave.pos));
  drawCockpitJet(ctx, g.opp.pos, g.opp.quat, g.banditModel, g.dave.pos, view, b, false);
  const seen = p.depth > 0 && p.x > 0 && p.x < view.w && p.y > 0 && p.y < view.h;
  if (!seen && !g.radarLock) edgeArrow(ctx, view, p, 8, '#ff6666');
}

function drawPipper(ctx, g, view, vo) {
  // v4: viewBasis (was camBasis — the pipper drifted off-target when looking
  // around). LCOS: ring + crosshair ticks + radial range bar (full ring = gun range,
  // unwinds toward 0) + center dot.
  const p = projectRel(viewBasis(g, vo), view, sub(g.aim, g.dave.pos));
  if (!(p.depth > 0)) return; // pipper only meaningful ahead of the nose
  ctx.strokeStyle = g.gunOn ? '#3fb950' : 'rgba(63,185,80,0.55)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(p.x, p.y, 9, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(p.x - 13, p.y); ctx.lineTo(p.x - 5, p.y);
  ctx.moveTo(p.x + 5, p.y); ctx.lineTo(p.x + 13, p.y);
  ctx.moveTo(p.x, p.y - 13); ctx.lineTo(p.x, p.y - 5);
  ctx.moveTo(p.x, p.y + 5); ctx.lineTo(p.x, p.y + 13);
  ctx.stroke();
  const frac = Math.min(1, g.rng / GUN.RANGE_M); // range bar around the ring
  if (frac > 0.01) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 12, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * frac);
    ctx.stroke();
  }
  ctx.fillStyle = g.gunOn ? '#3fb950' : 'rgba(63,185,80,0.55)';
  ctx.beginPath();
  ctx.arc(p.x, p.y, 1.2, 0, 2 * Math.PI);
  ctx.fill();
}

// Debrief strip: everything here is ours, not the game's, so it stays out of the HUD
// symbology as one small block in the bottom-left corner.
function drawDebriefStrip(ctx, g, view, badge, hitFx, cue) {
  const lines = [[badge, '#8fc1ff']];
  if (g.opp) {
    lines.push([`Range ${Math.round(g.rng * 3.28084).toLocaleString('en-US')} ft   Closure ${g.closure >= 0 ? '+' : ''}${(g.closure * 1.94384).toFixed(0)} kt`, '#d5e2f2']);
    lines.push([`Nose off ${g.da.toFixed(0)}°   Aspect ${(180 - g.oa).toFixed(0)}°`, '#d5e2f2']);
  }
  const hit = hitFx && hitFx.until > 0 && typeof performance !== 'undefined' && performance.now() < hitFx.until;
  if (hit) lines.push([hitFx.taken ? 'HIT TAKEN' : 'HIT', hitFx.taken ? '#ff7b72' : '#7ee787']);
  else if (g.gunOn) lines.push(['In gun envelope', '#7ee787']);
  else if (cue === 'LEAD') lines.push(['Lead pull available', '#e3b341']);
  // a short view (phone on its side, or with the sheet open) has room for one line under the gun counter
  if (view.h < 420 && g.opp) lines.splice(0, lines.length, [`${lines[1][0]}   ${lines[2][0]}`, lines[3] ? lines[3][1] : '#d5e2f2']);
  const lh = 16;
  let y = view.h - 14 - (lines.length - 1) * lh;   // the view buttons sit at the top right
  ctx.font = '12px system-ui, sans-serif';
  ctx.textAlign = 'left';
  const w = Math.max(...lines.map(l => (ctx.measureText(l[0]) || {}).width || 0));
  ctx.fillStyle = 'rgba(8,14,26,0.55)';
  ctx.fillRect(6, y - 13, w + 14, lines.length * lh + 6);
  for (const [txt, col] of lines) { ctx.fillStyle = col; ctx.fillText(txt, 13, y); y += lh; }
}

export function drawCockpit(ctx, data, t, view, vo, hitFx, cue) {   // cue: hud.js pullCue(), or null
  const g = geometry(data, t);
  if (typeof window !== 'undefined') { // documented debug hook (harness asserts)
    window.__vfmCockpit = { gunOn: g.gunOn, rng: g.rng, da: g.da, oa: g.oa, radarLock: g.radarLock,
                            lead: g.lead, closure: g.closure,
                            banditVisible: g.banditVisible,
                            // E4 smoothness acceptance reads consecutive-frame pos
                            t: t, pos: g.dave ? g.dave.pos : [0, 0, 0],
                            alphaDeg: g.alphaDeg,
                            lookYaw: vo ? vo.yaw : 0, // v5: touch look-around case
                            pitchDeg: g.dave ? Math.asin(Math.min(1, Math.max(-1, fwd(g.dave.quat)[1]))) * 180 / Math.PI : 0, // v4: harness a=0 band

                            // F3a: attitude reference for the nose-frame HUD cases
                            bankDeg: bankDeg(g) };
  }
  ctx.fillStyle = '#060a14';
  ctx.fillRect(0, 0, view.w, view.h);
  if (!g.dave) {
    ctx.fillStyle = '#6e7681';
    ctx.font = '16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('no track data', view.w / 2, view.h / 2);
    ctx.textAlign = 'left';
    return;
  }
  drawWorldHorizon(ctx, g, view, viewBasis(g, vo)); // v9 §1.2: 3D world horizon
  drawRings(ctx, view, g, vo); // v9 §1.2: opt-in off-boresight rings
  const per0 = getPerspective();
  const jt0 = jetType(data);
  const air0 = k => { const m = jt0 && jt0[k]; return m && m !== 'generic' ? ` (${String(m).toUpperCase()})` : ''; };
  const sl0 = sideLabels(data, t);
  const vb = viewBasis(g, vo);
  // v16.5.3 paint order: contacts FIRST, then flares/missiles, bandit LAST —
  // distant contact wireframes used to paint over the locked target.
  if (isMulti(data)) {
    drawContacts(ctx, data, t, g, view, vb);
    const th = missileThreat(data, t, g.dave.pos, sl0.selfLabel);
    if (typeof window !== 'undefined' && window.__vfmCockpit)
      window.__vfmCockpit.missile = th ? { dist: th.dist, ttm: th.ttm, shooter: th.shooter } : null;
    if (th) drawMissileWarning(ctx, view, th);
  } else if (typeof window !== 'undefined' && window.__vfmCockpit) {
    window.__vfmCockpit.missile = null;
  }
  drawCockpitFlares(ctx, data, t, g, view, vb); // v16.5.1: flare events in EVERY view
  drawCockpitMissiles(ctx, data, t, g, view, vb); // v16.5.2 §F.3: missile flights in cockpit
  if (g.banditVisible) {
    drawBandit(ctx, g, view, vb); // scene rotates; rings/cue locked
    // v9 §2.2: the floating drawPipper circle is RETIRED when the EEGS funnel is
    // on — +/o/- carry the gun-sight language; drawPipper stays only as the
    // funnel-off fallback (one coherent gun sight on screen).
    if (!SETTINGS || SETTINGS.gunFunnel !== false) drawPipperOff(ctx, g, view, vo);
    else drawPipper(ctx, g, view, vo);
  }
  // v16.5.3: badge rides the ACM-LOCKED bandit (g.banditKey), not the nearest
  // hostile — and NONE when every hostile is down (labelFor(null) === '').
  const bkBadge = g.banditKey != null ? g.banditKey : null;
  const bLbl = bkBadge != null ? labelFor(data, bkBadge) : 'NONE';
  drawDebriefStrip(ctx, g, view,
    `COCKPIT: ${sl0.selfLabel}${air0(per0.self)}  \u00b7  BANDIT: ${bLbl}${air0(bkBadge)}`,
    hitFx, cue);
}

// ---- v16.5: multi-aircraft cockpit contacts + missile threat (addendum/spec §4) ----

export function missileThreat(data, t, selfPos, selfLabel) {
  // Nearest ACTIVE missile (tStart <= t <= tEnd) that is CLOSING on selfPos
  // within 1600 m. Pure + deterministic; null when nothing threatens.
  // v16.5: closing = vel . u with u = missile->self (>0 = bearing down); the
  // shooter's OWN missiles never trigger the shooter's warning (eid-11-class
  // launch-proximity false positive).
  const ms = data && data.missiles;
  if (!ms || !ms.length || !selfPos) return null;
  const selfL = String(selfLabel == null ? '' : selfLabel).trim().toLowerCase();
  let best = null, bestD = Infinity, bestTtm = Infinity;
  for (const m of ms) {
    if (t < m.tStart || t > m.tEnd || !m.kfs || m.kfs.length < 2) continue;
    const k = m.kfs[Math.max(0, nearestKfIdx(m.kfs, t))];
    const pos = [k[1], k[2], k[3]];
    if (selfL && String(m.shooter == null ? '' : m.shooter).trim().toLowerCase() === selfL)
      continue; // own missile — not a threat to self
    const d = Math.hypot(pos[0] - selfPos[0], pos[1] - selfPos[1], pos[2] - selfPos[2]);
    if (d > 1600) continue;
    const u = [(selfPos[0] - pos[0]) / (d || 1), (selfPos[1] - pos[1]) / (d || 1),
               (selfPos[2] - pos[2]) / (d || 1)];
    const closing = k[4] * u[0] + k[5] * u[1] + k[6] * u[2]; // >0 = closing on self
    if (closing <= 30) continue; // not bearing down on us
    const ttm = d / closing;
    if (d < bestD) { bestD = d; best = m; bestTtm = ttm; }
  }
  if (!best) return null;
  return { eid: best.eid, dist: bestD, ttm: bestTtm, shooter: best.shooter || null };
}

function nearestKfIdx(kfs, t) {
  if (!kfs.length) return -1;
  if (t <= kfs[0][0]) return 0;
  if (t >= kfs[kfs.length - 1][0]) return kfs.length - 1;
  let lo = 0, hi = kfs.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (kfs[m][0] <= t) lo = m; else hi = m; }
  return lo;
}

function drawContacts(ctx, data, t, g, view, b) {
  // v16.5.2 §F.1: every non-bandit ACTIVE aircraft gets the same near-plane-clipped
  // 3D wireframe as the bandit (lerpKf-smoothed, per-track planform), team-colored;
  // off-screen -> edge arrow. Sorted far-to-near so meshes paint in depth order.
  const per = getPerspective();
  const bk = g.banditKey != null ? g.banditKey : resolveBandit(data, t); // skip the bandit (drawn by drawBandit)
  const eye = g.dave.pos;
  const all = data.allTracks || [];
  const selfTr = all.find(x => x.key === per.self);
  const selfTeam = selfTr ? selfTr.team : null;
  const jt = jetType(data);
  const rows = [];
  for (const tr of all) {
    if (tr.key === per.self || tr.key === bk) continue;
    const kfs = trackKfs(data, tr); // allTracks rows are metadata — motion is in keyframes[tr.key]
    if (!kfs.length || !isTrackActive(data, tr, kfs, t)) continue;
    const st = lerpKf(kfs, t);      // v16.5.2: smooth lerp, not nearest-kf snap
    const rel = [st.pos[0] - eye[0], st.pos[1] - eye[1], st.pos[2] - eye[2]];
    const p = projectRel(b, view, rel);
    const friendly = selfTeam != null && tr.team != null
      && String(tr.team) === String(selfTeam);
    rows.push({ tr, st, p, friendly, d: Math.hypot(...rel) });
  }
  rows.sort((a, b2) => b2.d - a.d); // far-to-near
  let n = 0;
  for (const r of rows) {
    const col = r.friendly ? '#6db3ff' : '#ff7b74';
    if (r.p.depth > 0 && r.p.x > -40 && r.p.x < view.w + 40
        && r.p.y > -40 && r.p.y < view.h + 40) {
      drawCockpitJet(ctx, r.st.pos, r.st.quat, jt[r.tr.key], eye, view, b, r.friendly);
      ctx.fillStyle = col;
      ctx.font = '9px system-ui, sans-serif';
      // v16.5.3: distance in FEET — the HUD unit (drawBandit/RNG/MISSILE all
      // read ft; a km tag jumped 3.28x on radar-lock handoff). Furball SA glance.
      const dFt = r.d * 3.28084;
      const distTag = dFt >= 1000 ? `${(dFt / 1000).toFixed(1)}k ft` : `${Math.round(dFt)} ft`;
      ctx.fillText(`${r.tr.label != null ? String(r.tr.label) : ''} · ${distTag}`, r.p.x + 11, r.p.y + 3);
      n++;
    } else { // edge arrow at the camera-frame bearing
      edgeArrow(ctx, view, r.p, 6, col);
      n++;
    }
  }
  if (typeof window !== 'undefined') window.__vfmContacts = n;
}

function drawMissileWarning(ctx, view, th) {
  // RED MISSILE INBOUND banner + edge vignette while a missile bears down.
  const m = Math.min(view.w, view.h), M = Math.max(view.w, view.h);
  const grad = ctx.createRadialGradient(view.w / 2, view.h / 2, m * 0.42,
                                        view.w / 2, view.h / 2, M * 0.72);
  grad.addColorStop(0, 'rgba(248,81,73,0)');
  grad.addColorStop(1, 'rgba(248,81,73,0.30)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, view.w, view.h);
  ctx.fillStyle = '#f85149'; ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`MISSILE INBOUND${th.shooter && !SETTINGS.anonymizeNames ? ' — ' + th.shooter : ''}` +
               ` (${(th.dist * 3.28084).toFixed(0)} ft, TTM ${th.ttm.toFixed(1)}s)`,
               view.w / 2, 86);
  ctx.textAlign = 'left';
}

// v16.5.1: cockpit-space flare events — IR countermeasure blooms relative to the
// HUD, depth-scaled radius, bright golden-amber core + halo (matches drawFlares).
function drawCockpitFlares(ctx, data, t, g, view, b) {
  // v16.5.2 §F.4: cockpit-space flare events with 2.5 s trail + post-tEnd fade —
  // IR countermeasure blooms relative to the HUD, depth-scaled radius.
  const fls = (data && data.flares) || [];
  if (!fls.length || !g || !g.dave) return;
  const eye = g.dave.pos;
  const FLARE_PERSIST_S = 2.5, FLARE_TRAIL_S = 2.5;
  for (const fl of fls) {
    if (t < fl.tStart || t > fl.tEnd + FLARE_PERSIST_S || !fl.kfs || !fl.kfs.length) continue;
    const tClamped = Math.min(t, fl.tEnd);
    const fade = t <= fl.tEnd ? 1.0 : Math.max(0, 1 - (t - fl.tEnd) / FLARE_PERSIST_S);
    const st = lerpKf(fl.kfs, tClamped);
    // Persistent ember path in cockpit space (near-plane clipped)
    ctx.strokeStyle = `rgba(255,190,59,${(0.55 * fade).toFixed(3)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let prev = null;
    for (const k of fl.kfs) {
      if (k[0] > tClamped) break;
      if (k[0] < t - FLARE_TRAIL_S) continue;
      const pt = [k[1], k[2], k[3]];
      if (prev) drawClippedSeg(ctx, prev, pt, eye, view, b);
      prev = pt;
    }
    if (prev) drawClippedSeg(ctx, prev, st.pos, eye, view, b);
    ctx.stroke();
    const p = projectRel(b, view, sub(st.pos, eye));
    if (p.depth <= 1.5 || p.x < -30 || p.x > view.w + 30 || p.y < -30 || p.y > view.h + 30) continue;
    const glow = (0.72 + 0.28 * Math.sin((tClamped - fl.tStart) * 25)) * fade;
    const r = Math.max(2.5, Math.min(9, 1400 / Math.max(p.depth, 100))) * (0.55 + 0.45 * fade);
    ctx.globalAlpha = glow * 0.35;
    ctx.fillStyle = '#ff9d3f';
    ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.1, 0, 2 * Math.PI); ctx.fill();
    ctx.globalAlpha = glow;
    ctx.fillStyle = '#ffbe3b';
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.fill();
    if (t <= fl.tEnd) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.45, 0, 2 * Math.PI); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

// v16.5.2 §F.3: missile flights in cockpit space — clipped 1.8 s smoke/motor trail
// + plume dot + diamond marker; friendly launches tinted blue.
function drawCockpitMissiles(ctx, data, t, g, view, b) {
  const ms = (data && data.missiles) || [];
  if (!ms.length || !g || !g.dave) return;
  const eye = g.dave.pos;
  const sl = sideLabels(data, t);
  for (const m of ms) {
    if (t < m.tStart || t > m.tEnd || !m.kfs || m.kfs.length < 2) continue;
    const st = lerpKf(m.kfs, t);
    const friendly = sl.selfTeam != null && m.shooterTeam != null
      && String(m.shooterTeam) === String(sl.selfTeam);
    ctx.strokeStyle = friendly ? 'rgba(130,205,255,0.65)' : 'rgba(255,110,75,0.75)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    let prev = null;
    for (const k of m.kfs) {
      if (k[0] > t) break;
      if (k[0] < t - 1.8) continue;
      const pt = [k[1], k[2], k[3]];
      if (prev) drawClippedSeg(ctx, prev, pt, eye, view, b);
      prev = pt;
    }
    if (prev) drawClippedSeg(ctx, prev, st.pos, eye, view, b);
    ctx.stroke();
    const p = projectRel(b, view, sub(st.pos, eye));
    if (p.depth <= 1.5 || p.x < -30 || p.x > view.w + 30 || p.y < -30 || p.y > view.h + 30) continue;
    const r = Math.max(2.5, Math.min(7, 1100 / Math.max(p.depth, 100)));
    ctx.fillStyle = 'rgba(255,94,58,0.40)';
    ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.2, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = '#ff5e3a';
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = '#fff5e6';
    ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.45, 0, 2 * Math.PI); ctx.fill();
    const ds = 6;
    ctx.strokeStyle = friendly ? 'rgba(88,166,255,0.85)' : 'rgba(255,94,58,0.95)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - ds); ctx.lineTo(p.x + ds, p.y);
    ctx.lineTo(p.x, p.y + ds); ctx.lineTo(p.x - ds, p.y);
    ctx.closePath(); ctx.stroke();
  }
}

function drawPipperOff(ctx, g, view, vo) {
  // v9 §2.2: funnel-on -> the +/o/- pippers (hud.drawFunnel) are the gun sight;
  // the old floating ring/crosshair ahead of the bandit is retired. No-op hook
  // kept so the drawCockpit call site stays readable; drawPipper remains the
  // funnel-off fallback.
}