// VFM Debrief v6 BFM regime classifier — physically grounded 3D state machine
// (Gemini v6 spec §2; supersedes the v1 Shaw-verbatim port, which keyed on Euler
// heading rate + a fixed 250 m centre separation and mislabelled 1C/2C, straddled
// merges in HEAD-ON, hijacked circling fights into VERTICAL, and let short gun
// bursts fragment maneuvers). v6 core physics:
//  * 3D turn-rate vector  ω = cross(v, a⊥)/|v|²  — valid at ALL pitch angles, gives
//    turnAxis (plane-of-motion normal), radius = |v|/|ω|, planeTilt = acos(|ω̂·ŷ|).
//  * body roll rate from quaternion increments dq = q⁻¹⊗q′ (no Euler gimbal spikes).
//  * 1C vs 2C by SENSE OF ROTATION: turnAlign = ω̂_D·ω̂_O — opposite (< −0.35) =
//    nose-to-nose 1-CIRCLE radius fight; same (+0.35) = nose-to-tail 2-CIRCLE rate
//    fight / tail chase (AT-38B Figs 6-2/6-3; Shaw Fig 2-11). Centre separation is
//    RATIO-NORMALISED by the jets' own radii (csepRatio), never a metre constant.
//  * rounds split at teleports/invalid samples/>5 s gaps/lethal gun-kill timestamps
//    (ledger.gun_kills) — no post-kill crash-drift analysis.
//  * sliding-window MAJORITY filter (±1.0 s) replaces the pendN hysteresis counter:
//    transitions snap to the manoeuvre onset, no 2 s lag, no bounce lock-in.
//  * gun bursts are OVERLAYS: ≥3.0 s sustained fire inside gun range (5,000 ft, game-numbers.js)
//    relabels to GUN TRACKING; short bursts leave the maneuver regime intact.
// Doctrine annotation keys ('2-CIRCLE'/'1-CIRCLE'/'SCISSORS'/'GUN'/'TRANSIT'/
// 'DISENGAGE'/'VERTICAL' substrings + exact 'TAIL CHASE'/'FLAT SCISSORS') preserved
// for doctrine-engine.js. Pure, no DOM. Keyframe rows FLAT
// [t,x,y,z,vx,vy,vz,qx,qy,qz,qw] (cache shape); y = altitude.
import { TH } from './game-numbers.js';

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

const G = {
  TRANSIT_RANGE_M: 3200,  // v6: a 460–500 kt 2-circle legitimately reaches 2,200–2,800 m
  IDLE_TURN_RATE: 4,      // both below (deg/s) + rng > 1200 m = transit, not a fight
  HOA: 35, HOA_B: 35,     // head-on: own / bandit nose-to-LOS
  HCA_MIN: 120,           // head-on needs OPPOSITE headings (kills top-of-circle false HEAD-ON)
  CLOSURE_MIN: 50,        // head-on must actually be CONVERGING (m/s)
  SCI_RANGE: 1100,
  SCI_TURN: 6,            // scissors: BOTH jets manoeuvring
  TAIL_RANGE: 1800,
  TURN_MIN: 5,            // circling turn-rate floor
  C1_RANGE: 2400,         // v7 spec: 1-circle ceiling
  C2_RANGE: 3800, // v16.3 §2 (Gemini): 460-500 kt 2-circles reach 3.1-3.5 km across — 3000 split wide 2C into MANEUVERING
  OFF_RANGE: 1800,        // v7 OBFM/DBFM: rear-quarter control beats neutral 1C/2C
  OFF_DA: 45, OFF_AA: 60, OFF_CLOSURE: -80,
  DEF_OA: 45, DEF_DA: 120,
  OBL_TURN: 8, OBL_RANGE: 2600,   // orthogonal-plane transition (not transit!)
  SENSE: 0.35,            // |ω̂_D·ω̂_O| rotational-sense decision threshold
  CSEP_RATIO: 0.75,       // shared circle (<) vs separated (≥), radius-normalised
  VERT_PITCH: 40,         // |pitch| > 40° AND |pitch rate| > 10°/s, NOT matched circling
  VERT_PRATE: 10,
  PLANE_H: 25, PLANE_V: 60,   // plane tag: mean planeTilt < 25 H / > 60 V (else Oblique)
  GUN_SUSTAIN_S: 3.0,     // continuous fire-in-range window for GUN TRACKING
  GUN_RANGE_M: Math.round(TH.GUN_EFFECTIVE_FT * 0.3048),   // same limit as the HUD gun cue and the coaching
  MIN_SEG_S: 2.0,         // v6 §4: merge shorter segments into the more similar neighbour
  WINDOW_S: 1.0,          // sliding-window majority radius
  ROLL_EPS: 3,            // deg/s — |body roll| noise floor for sign tracking
};

function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const fwd = (q) => [2*(q[0]*q[2]+q[3]*q[1]), 2*(q[1]*q[2]-q[3]*q[0]), 1-2*(q[0]*q[0]+q[1]*q[1])];

// review.py:101 at() — NEAREST keyframe index (linear scan); windowFeatures pairs
// Dave sample i with the nearest opponent keyframe (engine's own rule).
function at(ts, t) { let best = 0, bd = Infinity;
  for (let k = 0; k < ts.length; k++) { const d = Math.abs(ts[k] - t); if (d < bd) { bd = d; best = k; } }
  return best; }

// q=(x,y,z,w) -> (heading, pitch, roll) radians, aerospace ZYX — review.py:20-28.
function qToEuler(q) {
  const [x, y, z, w] = q;
  const fx = 2 * (x * z + w * y), fy = 2 * (y * z - w * x), fz = 1 - 2 * (x * x + y * y);
  const ux = 2 * (x * y - w * z), uy = 1 - 2 * (x * x + z * z);
  return [Math.atan2(fx, fz), Math.asin(Math.max(-1, Math.min(1, fy))), Math.atan2(ux, uy)];
}

// Quaternion helpers for BODY-frame roll (v6 §2 step 2): dq = q⁻¹ ⊗ q′ expresses the
// increment in the prev body frame, whose z-axis is the nose → the signed rotation
// about the flight axis, immune to Euler gimbal lock near ±90° pitch.
function qconj(q) { return [-q[0], -q[1], -q[2], q[3]]; }
function qmul(a, b) {
  return [
    a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
    a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
    a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
    a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2],
  ];
}

/**
 * Track features (v6). Keeps the v1 array contract {n,t,pos,vel,quat,spd,euler,
 * pitchRate,fprate,center,valid} and REPLACES `turn` with the 3D turn rate (deg/s,
 * never pitch-gated); adds axis/radius/planeTilt/droll(body-roll). Cut detection
 * (gap > 1 s, jump > 3·spd·dt) invalidates teleport samples → round boundaries.
 */
export function trackFeatures(kfs) {
  const n = kfs.length;
  const t = kfs.map(k => k[0]);
  const pos = kfs.map(k => [k[1], k[2], k[3]]);
  const vel = kfs.map(k => [k[4], k[5], k[6]]);
  const quat = kfs.map(k => [k[7], k[8], k[9], k[10]]);
  const spd = vel.map(v => Math.hypot(v[0], v[1], v[2]));
  const euler = quat.map(qToEuler);
  // v16: body-up vector per keyframe (lift-plane alignment → pomAngle in windowFeatures).
  const up = quat.map(q => [2*(q[0]*q[1]-q[3]*q[2]), 1-2*(q[0]*q[0]+q[2]*q[2]), 2*(q[1]*q[2]+q[3]*q[0])]);
  const turn = new Array(n).fill(0), pitchRate = new Array(n).fill(0);
  const fprate = new Array(n).fill(0), center = new Array(n).fill(null);
  const axis = new Array(n).fill(null), radius = new Array(n).fill(null);
  const planeTilt = new Array(n).fill(0), droll = new Array(n).fill(0);
  const gLoad = new Array(n).fill(1);   // v16: |a + g·ŷ|/g — rolling-scissors bottom-bleed gate
  const valid = new Array(n).fill(true);
  for (let i = 0; i < n; i++) {
    if (i > 0 && i < n - 1) {
      const pre = t[i] - t[i - 1], post = t[i + 1] - t[i];
      let cut = pre > 1.0 || post > 1.0;
      if (pre > 0 && dist(pos[i], pos[i - 1]) > 3.0 * spd[i - 1] * pre) cut = true;
      if (post > 0 && dist(pos[i + 1], pos[i]) > 3.0 * spd[i] * post) cut = true;
      if (cut) valid[i] = false;
    } else valid[i] = false;   // endpoints carry no derivative (copy rule below)
  }
  for (let i = 0; i < n; i++) {
    if (i > 0 && i < n - 1) {
      const dt = t[i + 1] - t[i - 1];
      const dp = wrap(euler[i + 1][1] - euler[i - 1][1]);
      pitchRate[i] = dt > 0 ? dp * DEG / dt : 0;
      // ±0.4 s-ish central difference acceleration (smoothing keyframe jitter).
      const ax = [(vel[i+1][0]-vel[i-1][0])/dt, (vel[i+1][1]-vel[i-1][1])/dt, (vel[i+1][2]-vel[i-1][2])/dt];
      gLoad[i] = Math.hypot(ax[0], ax[1] + 9.81, ax[2]) / 9.81;
      const sp = Math.max(spd[i], 1e-6);
      const vh = [vel[i][0]/sp, vel[i][1]/sp, vel[i][2]/sp];
      const ad = ax[0]*vh[0] + ax[1]*vh[1] + ax[2]*vh[2];
      const ap = [ax[0]-ad*vh[0], ax[1]-ad*vh[1], ax[2]-ad*vh[2]];
      const aperp = Math.hypot(ap[0], ap[1], ap[2]);
      fprate[i] = aperp / sp * DEG;
      if (aperp > 1e-3) { const R = sp * sp / aperp;
        center[i] = [pos[i][0]+R*ap[0]/aperp, pos[i][1]+R*ap[1]/aperp, pos[i][2]+R*ap[2]/aperp];
        radius[i] = R; }
      // 3D turn-rate vector ω = cross(v, a⊥)/|v|² → rate, axis, plane tilt.
      if (aperp > 1e-3 && sp > 1) {
        const w = [vel[i][1]*ap[2]-vel[i][2]*ap[1], vel[i][2]*ap[0]-vel[i][0]*ap[2], vel[i][0]*ap[1]-vel[i][1]*ap[0]];
        const w2 = sp * sp;   // |v|²
        const wm = Math.hypot(w[0], w[1], w[2]) / w2 * sp; // |cross(v,a⊥)|/|v|² ·|v| … = |a⊥|/|v|
        const rate = aperp / sp;              // rad/s  (|ω| = |a⊥|/|v|)
        turn[i] = rate * DEG;
        const ux = w[0]/Math.hypot(w[0],w[1],w[2]), uy = w[1]/Math.hypot(w[0],w[1],w[2]), uz = w[2]/Math.hypot(w[0],w[1],w[2]);
        axis[i] = [ux, uy, uz];
        planeTilt[i] = Math.acos(Math.min(1, Math.abs(uy))) * DEG;
      }
      // body roll rate: dq = q⁻¹⊗q′ (BODY frame), rotation about local z (nose) / dt.
      const dq = qmul(qconj(quat[i - 1]), quat[i + 1]);
      droll[i] = dt > 0 ? 2 * Math.atan2(dq[2], dq[3]) * DEG / dt : 0;
    } else { const s = Math.min(i + 1, n - 1);
      turn[i] = turn[s]; pitchRate[i] = pitchRate[s]; fprate[i] = fprate[s];
      center[i] = center[s]; axis[i] = axis[s]; radius[i] = radius[s];
      planeTilt[i] = planeTilt[s]; droll[i] = droll[s]; gLoad[i] = gLoad[s]; }
  }
  return { n, t, pos, vel, quat, spd, euler, up, turn, pitchRate, fprate, center,
           axis, radius, planeTilt, droll, gLoad, valid };
}

// regime.py:19-54 shape — features paired on the Dave loop index i (engine passes i,
// not a time). v6 adds turnAlign / csepRatio / planeTilt / ballistic lead / opp pitch.
export function windowFeatures(D, O, i, bullets, daveLabel) {
  if (i < 0 || i >= D.n) return null;
  const j = at(O.t, D.t[i]);
  if (j < 0) return null;
  const lo = Math.max(0, i - 3), hi = Math.min(D.n, i + 4);
  let sp = 0, alt = 0;
  for (let k = lo; k < hi; k++) { sp += D.spd[k]; alt += D.pos[k][1]; }
  const cnt = hi - lo;
  const dp = [O.pos[j][0]-D.pos[i][0], O.pos[j][1]-D.pos[i][1], O.pos[j][2]-D.pos[i][2]];
  const rng = Math.hypot(dp[0], dp[1], dp[2]);
  let da = 0, oa = 0, aa = 0, hca = 0, closure = 0, fp = 0, lvb = 0;
  let lead = null, aimErr = null, leadSign = 0, pomAngle = 0;
  if (rng > 1) {
    const u = [dp[0]/rng, dp[1]/rng, dp[2]/rng];
    const df = fwd(D.quat[i]);
    da = Math.acos(Math.max(-1, Math.min(1, df[0]*u[0]+df[1]*u[1]+df[2]*u[2]))) * DEG;
    const of = fwd(O.quat[j]);
    oa = Math.acos(Math.max(-1, Math.min(1, of[0]*-u[0]+of[1]*-u[1]+of[2]*-u[2]))) * DEG;
    aa = 180 - oa;   // USAF aspect: 0° = dead six, 90° = beam, 180° = head-on
    hca = Math.acos(Math.max(-1, Math.min(1, df[0]*of[0]+df[1]*of[1]+df[2]*of[2]))) * DEG;
    // v16: plane-of-motion alignment — 0° = lift vectors co-planar (in-plane fight),
    // 90° = orthogonal. Guns defense + shooter POM key on it (AT-38B 5-12–5-13,
    // 4-11/8-4; Shaw pp.17, 20, 26-28).
    const uD = D.up[i], uO = O.up[j];
    pomAngle = Math.acos(Math.min(1, Math.abs(uD[0]*uO[0] + uD[1]*uO[1] + uD[2]*uO[2]))) * DEG;
    // v16.4 §2 (Gemini): rolling-scissors coaching geometry — meters ahead of the
    // bandit's 3/9 line (+ = out in front), own lift vector to bandit LOS, vertical
    // velocity. Flat turn radius is the wrong advantage metric inside the egg.
    fp = (D.pos[i][0]-O.pos[j][0])*of[0] + (D.pos[i][1]-O.pos[j][1])*of[1] + (D.pos[i][2]-O.pos[j][2])*of[2];
    lvb = Math.acos(Math.max(-1, Math.min(1, uD[0]*u[0] + uD[1]*u[1] + uD[2]*u[2]))) * DEG;
    const vel = (T, k) => { const a = Math.max(0, k-1), b = Math.min(T.n-1, k+1), dt = T.t[b]-T.t[a];
      return dt > 0 ? [(T.pos[b][0]-T.pos[a][0])/dt, (T.pos[b][1]-T.pos[a][1])/dt, (T.pos[b][2]-T.pos[a][2])/dt] : [0,0,0]; };
    const vD = vel(D, i), vO = vel(O, j);
    closure = -((vO[0]-vD[0])*u[0] + (vO[1]-vD[1])*u[1] + (vO[2]-vD[2])*u[2]);   // + = closing
    // v7 §2.4: true ballistic intercept (same model as COCKPIT.geometry: ownship-
    // velocity correction -dvel*tc + gravity drop +4.905*tc^2 + target motion, 3 iters).
    // reqLead `lead` = angle(LOS→aim) — 5-18° on crossing shots, NEVER 70-110°;
    // aimErr = angle(nose→aim); leadSign = signed nose offset along the target's
    // cross-range motion (+ = leading ahead of him, − = lagging behind).
    const MV = 1030;   // v16: matches COCKPIT.GUN.BULLET_MS (measured VFM ballistics)
    let tof = rng / MV;
    let disp = [dp[0], dp[1], dp[2]];
    for (let k = 0; k < 3; k++) {
      disp = [dp[0] + vO[0] * tof - vD[0] * tof,
              dp[1] + vO[1] * tof - vD[1] * tof + 4.905 * tof * tof,
              dp[2] + vO[2] * tof - vD[2] * tof];
      tof = Math.hypot(disp[0], disp[1], disp[2]) / MV;
    }
    const dm = Math.hypot(disp[0], disp[1], disp[2]) || 1;
    const ad = [disp[0] / dm, disp[1] / dm, disp[2] / dm];
    const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1,
      a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * DEG;
    lead = ang(u, ad);
    aimErr = ang(df, ad);
    const du = vO[0] * u[0] + vO[1] * u[1] + vO[2] * u[2];
    const vl = [vO[0] - du * u[0], vO[1] - du * u[1], vO[2] - du * u[2]];
    const vlm = Math.hypot(vl[0], vl[1], vl[2]);
    leadSign = vlm > 5
      ? ((df[0] - u[0]) * vl[0] + (df[1] - u[1]) * vl[1] + (df[2] - u[2]) * vl[2]) / vlm
      : 0;
  }
  const vvI = D.vel[i][1];   // v16.4: vertical velocity (m/s) for the deck-danger gate
  const firing = (bullets || []).some(b => Math.abs(b.t - D.t[i]) < 1.0);
  // v16: 0.5 s self-fire window — real VFM bursts last 0.3-1.8 s; the old 1.0 s
  // smeared bursts across segment boundaries (Gemini corpus audit §5).
  const daveFiring = daveLabel == null ? firing
    : (bullets || []).some(b => b.shooter === daveLabel && Math.abs(b.t - D.t[i]) < 0.5);
  const cD = i < D.center.length ? D.center[i] : null;
  const cO = j < O.center.length ? O.center[j] : null;
  const csep = (cD && cO) ? dist(cD, cO) : null;
  // v6: rotational sense + radius-normalised centre separation + plane tilt.
  const aD = D.axis[i], aO = O.axis[j];
  const turnAlign = (aD && aO) ? aD[0]*aO[0] + aD[1]*aO[1] + aD[2]*aO[2] : null;
  const rD = D.radius[i], rO = O.radius[j];
  const csepRatio = (csep != null && rD != null && rO != null)
    ? csep / Math.max(200, (rD + rO) / 2) : null;
  return { t: D.t[i], rng, da, oa, aa, hca, closure, spd: sp / cnt, alt: alt / cnt,
           droll: D.droll[i], prate: D.pitchRate[i], turn: D.turn[i], oturn: O.turn[j],
           firing, dave_firing: daveFiring, centre_sep: csep, lead, aimErr, leadSign, fpr: D.fprate[i], ofpr: O.fprate[j],
           turnAlign, csepRatio, planeTilt: (D.planeTilt[i] + O.planeTilt[j]) / 2,
           pitch: Math.abs(D.euler[i][1]) * DEG, pitchO: Math.abs(O.euler[j][1]) * DEG,
           prateO: O.pitchRate[j],
           gLoad: D.gLoad[i], pomAngle, pitchSigned: D.euler[i][1] * DEG, lead,
           // v16.4 §2: rolling-scissors fields (engine Section I + Coach P3 consume)
           fwdProj: fp, lvToBandit: lvb, vv: vvI };
}

// Ballistic required-lead angle (3-iteration intercept, 1250 m/s muzzle): angle
// between the LOS to target and the aim vector to the intercept point — the offset
// the nose must carry from the target's CURRENT position. Model matches
// COCKPIT.geometry().lead exactly (ownship-velocity correction + gravity drop).
// windowFeatures computes the same intercept inline because aimErr/leadSign need
// the nose direction. (v6's ballisticLeadDeg measured nose-to-impact ≈ ATA.)
export function ballisticAim(dpos, dvel, bpos, bvel) {
  const MV = 1030;   // v16: COCKPIT.GUN.BULLET_MS — keeps this helper's model identical to geometry().lead
  let tof = dist(dpos, bpos) / MV;
  let disp = [bpos[0]-dpos[0], bpos[1]-dpos[1], bpos[2]-dpos[2]];
  for (let k = 0; k < 3; k++) {
    disp = [ (bpos[0]+bvel[0]*tof) - dpos[0] - dvel[0]*tof,
             (bpos[1]+bvel[1]*tof) - dpos[1] - dvel[1]*tof + 4.905*tof*tof,
             (bpos[2]+bvel[2]*tof) - dpos[2] - dvel[2]*tof ];
    tof = Math.hypot(disp[0], disp[1], disp[2]) / MV;
  }
  const dm = Math.hypot(disp[0], disp[1], disp[2]) || 1;
  const tx = bpos[0]-dpos[0], ty = bpos[1]-dpos[1], tz = bpos[2]-dpos[2];
  const tm = Math.hypot(tx, ty, tz) || 1;
  const c = (tx*disp[0] + ty*disp[1] + tz*disp[2]) / (tm * dm);
  return Math.acos(Math.max(-1, Math.min(1, c))) * DEG;
}

/**
 * Regime ladder (v6 §3, priority order). `prevFlip` = whether the body-roll rate
 * flipped sign within the last 4 s (genuine scissoring reversal). Sense of rotation
 * (turnAlign) + radius-normalised csepRatio decide 1C vs 2C; plane is a TAG, never a
 * hijack; VERTICAL/ZOOM fires only without matched circling; gun is NOT a regime here.
 */
export function classify(f, prevFlip) {
  const flip = !!prevFlip;
  const rng = f.rng, trD = f.turn, trO = f.oturn, sense = f.turnAlign;
  // 1) DISENGAGE / TRANSIT — raised ceiling: hard turns keep their fight regime.
  // v10 §4.2: wide high-speed turns are NOT transit — rng>3200 only disengages when
  // truly far (>4200) or both jets are idle-turning (replay141 @15.8s false transit).
  if ((rng > G.TRANSIT_RANGE_M && (rng > 4200 || (trD < 10 && trO < 10)))
      || (trD < G.IDLE_TURN_RATE && trO < G.IDLE_TURN_RATE && rng > 1200
          // converging head-on geometry is a merge, not a transit (v6 gate test)
          && !(f.da < G.HOA && f.oa < G.HOA_B && f.hca > G.HCA_MIN && f.closure > G.CLOSURE_MIN)))
    return 'DISENGAGE/TRANSIT';
  // 2) HEAD-ON MERGE — true convergence: both noses on the LOS, OPPOSITE headings,
  //    positive closure. Ends when the jets pass or pull into a turn.
  if (f.da < G.HOA && f.oa < G.HOA_B && f.hca > G.HCA_MIN
      && f.closure > G.CLOSURE_MIN && rng < G.TRANSIT_RANGE_M)
    return 'HEAD-ON';
  // 3) OFFENSIVE PURSUIT (OBFM) — you cleanly own his rear quarter. AT-38B ch4-6 /
  //    Shaw ch2-3: rear-quarter control takes precedence over neutral 1C/2C labels,
  //    REGARDLESS of csepRatio (v6 bug: dead-six parks at csepRatio 0.82 read 2-CIRCLE).
  if (rng < G.OFF_RANGE && f.da < G.OFF_DA && f.aa < G.OFF_AA && f.closure > G.OFF_CLOSURE)
    return 'OFFENSIVE PURSUIT';
  // 4) DEFENSIVE BREAK (DBFM) — bandit cleanly owns YOUR rear quarter.
  if (rng < G.OFF_RANGE && f.oa < G.DEF_OA && f.da > G.DEF_DA)
    return 'DEFENSIVE BREAK';
  // 5) SCISSORS — close, BOTH manoeuvring, not dead-six camped, genuine reversal.
  const camped = (f.da < 30 && f.aa < 35) || (f.oa < 25 && f.da > 100); // v10 §4.2: tighter — a bandit parked on your tail stays DEFENSIVE BREAK, not scissors
  if (rng < G.SCI_RANGE && trD > G.SCI_TURN && trO > G.SCI_TURN
      && f.hca < 120 && !camped && flip)
    return f.planeTilt > 35 ? 'ROLLING SCISSORS' : 'FLAT SCISSORS';
  const bothTurn = trD > G.TURN_MIN && trO > G.TURN_MIN;
  // 6) 2-CIRCLE (rate fight) — same rotational sense, NEUTRAL geometry (no rear-quarter
  //    owner — steps 3-4 already ran).
  if ((trD > G.TURN_MIN || trO > G.TURN_MIN) && sense != null && sense > G.SENSE
      && rng < G.C2_RANGE)
    return '2-CIRCLE (rate)';
  // 7) 1-CIRCLE (radius fight) — OPPOSITE rotational sense (nose-to-nose).
  // v10 §4.2: tilted/oblique 1-circles qualify too — (a) relaxed cutoff -0.20 when
  // both turning >10°/s at close range (hca cycling nose-to-nose), or (b) oblique
  // vertical loops with planeTilt>50 and csepRatio<1.15 (replay201 16.9-35.1s had
  // turnAlign -0.01..-0.41, just missing -0.35, and dumped into OBLIQUE/TRANSITION).
  if (bothTurn && sense != null && rng < G.C1_RANGE
      && (sense < -G.SENSE
          || (sense < -0.20 && trD > 10 && trO > 10 && rng < 2600)
          || (f.planeTilt > 50 && (f.csepRatio == null || f.csepRatio < 1.15) && sense < 0.2)))
    return '1-CIRCLE (radius)';
  // 8) OBLIQUE / TRANSITION — both turning hard in ORTHOGONAL planes (v6 bug: these
  //    fell through to DISENGAGE/TRANSIT mid-fight).
  if (trD > G.OBL_TURN && trO > G.OBL_TURN && rng < G.OBL_RANGE
      && sense != null && Math.abs(sense) <= G.SENSE)
    return 'OBLIQUE / TRANSITION';
  // 9) VERTICAL / ZOOM — only when NOT matched circling (steps 6-8 already ran).
  if ((f.pitch > G.VERT_PITCH && Math.abs(f.prate) > G.VERT_PRATE)
      || (f.pitchO > G.VERT_PITCH && Math.abs(f.prateO) > G.VERT_PRATE))
    return 'VERTICAL / ZOOM';
  // 10) Fallback: solo manoeuvring, else transit.
  if (trD > G.TURN_MIN || trO > G.TURN_MIN) return 'MANEUVERING';
  return 'DISENGAGE/TRANSIT';
}

export function rollSign(f) { return f.droll > G.ROLL_EPS ? 1 : (f.droll < -G.ROLL_EPS ? -1 : 0); }

// regime.py:246-257 — ATA/AA posture from mean da/oa (verbatim strings kept).
export function posture(meanDa, meanOa) {
  const daveHas = meanDa < 40, oppHas = meanOa < 40;
  if (oppHas && !daveHas) return "DEFENSE — he has the solution on you; break / defensive-turn, don't stay in his cone";
  if (daveHas && !oppHas) return "OFFENSE — you have the solution on him; press the attack";
  if (daveHas && oppHas) return "MUTUAL — both tracking; first correct solution wins";
  return "NEUTRAL — neither tracking; reposition to regain an angle";
}

const STAT_KEYS = ['rng', 'spd', 'alt', 'da', 'oa', 'turn', 'oturn', 'prate', 'droll', 'planeTilt'];
function restat(fs) {
  const stats = {};
  for (const k of STAT_KEYS) stats[k] = fs.reduce((a, f) => a + f[k], 0) / fs.length;
  return stats;
}

/**
 * Segment (v6 pipeline): rounds (teleport/invalid/>5 s gap/lethal gun-kill splits) →
 * per-keyframe samples → majority filter (±1.0 s) → boundaries → GUN TRACKING relabel
 * (≥3 s sustained fire in range) → merge <2.0 s into the more similar neighbour →
 * coalesce adjacent duplicates. Returns [{start,end,regime,posture,fs,ts_raw,te_raw,plane}].
 */
export function segmentReplay(D, O, bullets, daveLabel, killTs) {
  const oEnd = O.n ? O.t[O.n - 1] : D.t[D.n - 1];
  const kills = (killTs || []).filter(t => typeof t === 'number').sort((a, b) => a - b);
  let ki = 0, roundId = 0;
  const segs = [];
  let i = 0;
  while (i < D.n && D.t[i] <= oEnd) {
    // Round boundary: invalid sample, >5 s gap, or a lethal gun-kill timestamp.
    const rid = roundId++;
    const roundEnd = i;
    const roundFs = [];
    let lethalHit = false;
    while (i < D.n && D.t[i] <= oEnd) {
      const jj = at(O.t, D.t[i]);
      const gap = i > 0 && D.t[i] - D.t[i - 1] > 5;
      const lethal = ki < kills.length && D.t[i] >= kills[ki];
      if (i > roundEnd && (!D.valid[i] || !O.valid[jj] || gap || lethal)) break;
      const f = windowFeatures(D, O, i, bullets, daveLabel);
      if (f && D.valid[i] && O.valid[jj]) roundFs.push(f);
      i++;
      if (lethal) { ki++; lethalHit = true; break; }   // end the round AT the kill
    }
    if (lethalHit) {
      // v7 §2.2: skip the WRECK — dead/tumbling flight after a lethal kill is never
      // analysed (v6 bug: ghost rounds rolled at ±100°/s and double-counted kill hits).
      // Advance to the respawn cut (invalid sample / >5 s gap) or end of track.
      while (i < D.n) {
        const jj2 = at(O.t, D.t[i]);
        const gap2 = i > 0 && D.t[i] - D.t[i - 1] > 5;
        if (!D.valid[i] || (jj2 >= 0 && !O.valid[jj2]) || gap2) break;
        i++;
      }
      continue;
    }
    if (roundFs.length < 2) { i = Math.max(i, roundEnd + 1); if (i >= D.n) break; continue; }
    // Raw labels with 4 s roll-flip history.
    const raw = [], rollHist = [];
    for (const f of roundFs) {
      const rs = rollSign(f);
      while (rollHist.length && f.t - rollHist[0].t > 4) rollHist.shift();
      // v7 §2.1: reversal = a PRIOR OPPOSITE roll within 4 s (v6 pushed bare numbers,
      // so expiry compared undefined and `h !== -rs` fired on SAME-direction rolls —
      // flip stuck true forever, turning offensive passes into fake scissors).
      const flip = rs !== 0 && rollHist.some(h => h.rs === -rs);
      if (rs !== 0) rollHist.push({ t: f.t, rs });
      raw.push(classify(f, flip));
    }
    // Sliding-window majority (±1.0 s); ties keep the sample's own label.
    const sm = roundFs.map((f, k) => {
      let j0 = k; while (j0 > 0 && f.t - roundFs[j0 - 1].t <= G.WINDOW_S) j0--;
      let j1 = k; while (j1 < roundFs.length - 1 && roundFs[j1 + 1].t - f.t <= G.WINDOW_S) j1++;
      const counts = Object.create(null);
      for (let m = j0; m <= j1; m++) counts[raw[m]] = (counts[raw[m]] || 0) + 1;
      let best = raw[k], bestN = -1;
      for (const lab of Object.keys(counts)) {
        const cN = counts[lab];
        if (cN > bestN || (cN === bestN && lab === raw[k])) { best = lab; bestN = cN; }
      }
      return best;
    });
    // Boundaries on the smoothed stream → runs [a0, a1).
    const runs = [];
    let s = 0;
    for (let k = 1; k <= sm.length; k++)
      if (k === sm.length || sm[k] !== sm[s]) { runs.push([s, k]); s = k; }
    for (const [a0, a1] of runs) {
      const segFs = roundFs.slice(a0, a1);
      if (segFs.length < 2) continue;
      const stats = restat(segFs);
      const plane = stats.planeTilt < G.PLANE_H ? 'Horizontal'
                  : stats.planeTilt > G.PLANE_V ? 'Vertical' : 'Oblique';
      // GUN TRACKING: ≥3.0 s contiguous fire inside the gun envelope.
      let regime = sm[a0], runS = -1;
      for (let k = a0; k <= a1; k++) {
        const on = k < a1 && segFs[k - a0].dave_firing && segFs[k - a0].rng < G.GUN_RANGE_M;
        if (on && runS < 0) runS = k;
        if ((!on || k === a1) && runS >= 0) {
          if (segFs[k - 1 - a0].t - segFs[runS - a0].t >= G.GUN_SUSTAIN_S) regime = 'GUN TRACKING';
          runS = -1;
        }
      }
      const t0 = segFs[0].t, t1 = segFs[segFs.length - 1].t;
      segs.push({ start: t0, end: t1, regime, round: rid,
        posture: posture(stats.da, stats.oa), fs: segFs, ts_raw: t0, te_raw: t1, plane });
    }
    if (i >= D.n) break;
  }
  // Merge <MIN_SEG_S into the more similar neighbour (same regime, else longer).
  // Repeat sweeps until stable (one merge per sweep).
  {
    let merged = true;
    while (merged) {
      merged = false;
      for (let k = 0; k < segs.length; k++) {
      const sg = segs[k];
      if (sg.end - sg.start >= G.MIN_SEG_S) continue;
      const cands = [segs[k - 1], segs[k + 1]].filter(c => c && c.round === sg.round);
      if (!cands.length) continue;
      let best = cands[0];
      for (const c of cands) {
        const cS = c.regime === sg.regime ? 1 : 0, bS = best.regime === sg.regime ? 1 : 0;
        if (cS > bS || (cS === bS && (c.end - c.start) > (best.end - best.start))) best = c;
      }
      const intoPrev = segs.indexOf(best) < k;
      if (intoPrev) { best.end = sg.end; best.fs = best.fs.concat(sg.fs); }
      else { best.start = sg.start; best.fs = sg.fs.concat(best.fs); }
      const st = restat(best.fs);
      best.ts_raw = Math.min(best.ts_raw, sg.ts_raw); best.te_raw = Math.max(best.te_raw, sg.te_raw);
      best.plane = st.planeTilt < G.PLANE_H ? 'Horizontal' : st.planeTilt > G.PLANE_V ? 'Vertical' : 'Oblique';
      best.posture = posture(st.da, st.oa);
      segs.splice(k, 1);
      merged = true;
      break;
    }
    }
  }
  // Coalesce adjacent duplicates.
  for (let k = segs.length - 1; k > 0; k--) {
    if (segs[k].regime === segs[k - 1].regime && segs[k].round === segs[k - 1].round) {
      const a = segs[k - 1], c = segs[k];
      a.end = c.end; a.fs = a.fs.concat(c.fs);
      const st = restat(a.fs);
      a.ts_raw = Math.min(a.ts_raw, c.ts_raw); a.te_raw = Math.max(a.te_raw, c.te_raw);
      a.plane = st.planeTilt < G.PLANE_H ? 'Horizontal' : st.planeTilt > G.PLANE_V ? 'Vertical' : 'Oblique';
      a.posture = posture(st.da, st.oa);
      segs.splice(k, 1);
    }
  }
  return segs.filter(s => s.end - s.start >= 0.8)
    .map(s => ({ start: Math.round(s.start * 10) / 10, end: Math.round(s.end * 10) / 10,
      regime: s.regime, posture: s.posture, fs: s.fs, ts_raw: s.ts_raw, te_raw: s.te_raw,
      plane: s.plane, round: s.round }));  // v16.2 §2: keep round so the cross-round postMergeGain guard works
}
