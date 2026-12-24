// COACH — v3 presentation layer (Dave decision 2026-12-14: lift the verbatim mandate for UI
// coaching copy). Rule evaluation stays deterministic in doctrine(-engine); THIS module turns
// engine fact-strings + segment stats into human coaching copy. v8 §3: also the LIVE state
// source (playhead telemetry + advantage meter). Pure module: no DOM; imports are pure
// geometry/state leaves (cockpit geometry, render lerpKf, perspective) — no cycles.
// Display numbers in strict aviation units (kt / ft / deg / deg-s); engine internals stay SI.
import { geometry } from './cockpit.js';
import { lerpKf, tasToIas } from './render.js';
import { getPerspective, rawSideLabels } from './perspective.js';
import { FINDINGS } from './findings.js';
import { TURN_BAND, TH } from './game-numbers.js';
import { verdictOf, seatResult } from './library.js';

export const KT = 0.5144;          // m/s -> kt
export const FT = 3.28084;         // m -> ft
const fmt = (x, d = 0) => Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

// ---------------------------------------------------------------- regime naming
export const REGIME_PLAIN = {
  '2-CIRCLE (separate centres)': 'Two-Circle Rate Fight',
  '2-CIRCLE TURN': 'Two-Circle Rate Fight',
  '1-CIRCLE (shared centre)': 'One-Circle Radius Fight',
  '1-CIRCLE (inside)': 'One-Circle Radius Fight',
  '1-CIRCLE (opp inside)': 'One-Circle Radius Fight',
  'TAIL CHASE': 'Tail Chase',
  'TURN (even)': 'Even Turn',
  'FLAT SCISSORS': 'Flat Scissors',
  'ROLLING SCISSORS': 'Rolling Scissors',
  'VERTICAL/Oblique TURN': 'Vertical / Oblique Turn',
  'GUN ENGAGEMENT': 'Gun Engagement',
  'HEAD-ON': 'Head-On Merge',
  'DISENGAGE/TRANSIT': 'Disengage / Transit',
  'TRANSIT': 'Transit',
  // v6 classifier labels
  '2-CIRCLE (rate)': 'Two-Circle Rate Fight',
  '1-CIRCLE (radius)': 'One-Circle Radius Fight',
  'GUN TRACKING': 'Gun Tracking',
  'VERTICAL / ZOOM': 'Vertical / Zoom',
  'MANEUVERING': 'Maneuvering',
  // v7 §2.3 labels
  'OFFENSIVE PURSUIT': 'Offensive Pursuit (On His Tail)',
  'DEFENSIVE BREAK': 'Defensive Survival (Bandit on Your Tail)',
  'OBLIQUE / TRANSITION': 'Transition / Out-of-Plane Turn',
};
export const regimePlain = r => REGIME_PLAIN[r] || r;

const family = reg => /2-CIRCLE/.test(reg) ? '2C'
  : /OFFENSIVE PURSUIT/.test(reg) ? 'OBFM'
  : /DEFENSIVE BREAK/.test(reg) ? 'DBFM'
  : /OBLIQUE/.test(reg) ? 'OBLQ'
  : /1-CIRCLE|TAIL CHASE|^TURN/.test(reg) ? '1C'
  : /ROLLING SCISSORS/.test(reg) ? 'RSCI'   // v16.4 §2: egg coaching splits from flat
  : /FLAT SCISSORS/.test(reg) ? 'FSCI'
  : /SCISSORS/.test(reg) ? 'SCISSORS'
  : /VERTICAL/.test(reg) ? 'VERT'
  : /GUN/.test(reg) ? 'GUN'
  : /HEAD-ON/.test(reg) ? 'HEADON'
  : /MANEUVER/.test(reg) ? 'MANEV' : 'TRANSIT';

// v7 §3: plain-English BFM instructor copy (AT-38B + Shaw grounded) — exact spec text.
const FAMILY_GOAL = {
  '2C': ['Two-Circle Rate Fight',
       "Both jets are turning nose-to-tail in separate circles. The faster turn has the edge, and you need energy to keep it up: stay in your jet's best-turn speed range, keep pulling, and start your turn just before each pass."],
  '1C': ['One-Circle Radius Fight',
       'Both jets are turning nose-to-nose inside the same tight space. The smaller turning circle, usually the slower jet, has the edge: pull hard and let speed bleed to cut inside him, but not below about 350 kt, where aimed shots hit about twice as often.'],
  OBFM: ['Offensive Pursuit (On His Tail)',
       'You are behind the bandit and controlling the fight. Match his turn plane and manage your speed so you can close into gun range without flying past him.'],
  DBFM: ['Defensive Survival (Bandit on Your Tail)',
       "The bandit is behind you and lining up a shot. Turn hard into him to ruin his gun angle. When his nose comes onto you, roll about 90° and pull: changing plane beats pulling harder. Do not reverse until he has flown past you."],
  FSCI: ['Flat Scissors',
       "Both jets are crossing back and forth at close range, trying to force the other out in front. Control your forward speed and time your roll reversals—don't stall out or overshoot past his nose."],
  RSCI: ['Rolling Scissors',
       "Both jets are spiraling in vertical/oblique barrel rolls trying to stay behind the other's 3/9 line. Roll canopy-to-canopy on the way up, point your lift vector slightly behind his flight path over the apex, check throttle on the downhill so you don't flush out in front, and keep enough speed at the bottom to carry over the top—or unload out of plane to extend if you hold the energy edge."],
  OBLQ: ['Transition / Out-of-Plane Turn',
       "The two jets are turning in different planes as the fight shifts geometry. Watch where the bandit's nose is moving so you can commit early to either a tight 1-circle or a fast 2-circle fight."],
  VERT: ['Vertical Fight',
       "The fight has pitched steeply up or down. Only pull straight up if you have more speed and energy than the bandit; otherwise you'll run out of airspeed at the top and become an easy target."],
  GUN: ['A gun solution is live.',
        'Put your nose ahead of him along his flight path and hold the trigger for about a second while he flies through.'],
  HEADON: ['Head-On Merge',
       "You and the bandit are flying straight toward each other. If your nose is on him, fire a short burst, then move out of his line. Start your turn just before you pass: turn across his tail for a two-circle fight (better if you are faster), or away from him for a nose-to-nose one-circle fight (better if you are slower)."],
  TRANSIT: ['No decisive maneuver yet.',
            'Use your energy position to dictate whether to engage or to break.'],
  MANEV: ['Only one jet is manoeuvring - no contest geometry yet.',
          'Use the turn to reposition and preserve energy; a solo maneuver wins nothing until a contest forms.'],
};
const POSTURE_SUFFIX = {
  OFFENSE: ' You hold the advantage - press it.',
  DEFENSE: ' You are behind - survive first.',
  MUTUAL: ' Neither side has the edge - mistakes decide this.',
};
export function goalFor(reg, posture) {
  const [h0, g] = FAMILY_GOAL[family(reg)] || FAMILY_GOAL.TRANSIT;
  const h = family(reg) === 'SCISSORS' ? (/ROLLING/.test(reg) ? 'Rolling Scissors' : 'Flat Scissors') : h0;
  const p = String(posture || '').toUpperCase().match(/^[A-Z]+/);   // cached postures are full sentences
  return { h, g: g + ((p && POSTURE_SUFFIX[p[0]]) || '') };
}

// ---------------------------------------------------------------- findings -> cards
// The engine writes "SEVERITY: headline — what happened. why. Next time: fix [manual] [evidence]"
// from findings.js. The headline is the key, so a finding cannot exist without its card.
const SEV_OF = { error: 'error', warning: 'warning', note: 'note', ok: 'ok' };
const RULES = Object.entries(FINDINGS).map(([id, f]) => [f.head, id]).sort((a, b) => b[0].length - a[0].length);
export const IMPACT = Object.assign({ generic: 10 }, ...Object.entries(FINDINGS).map(([id, f]) => ({ [id]: f.impact })));

export function parseFinding(a) {
  const s = String(a), m = s.match(/^(ERROR|WARNING|NOTE|OK):\s*/i);
  const sev = m ? SEV_OF[m[1].toLowerCase()] : 'tip', body = m ? s.slice(m[0].length) : s;
  const tail = (body.match(/(?:\s*\[[^\]]*\])+\s*$/) || [''])[0];
  const tag = (tail.match(/\[[^\]]*\]/g) || []).map(x => x.slice(1, -1)).join(' · ');
  const hit = RULES.find(([head]) => body.startsWith(head));
  return { id: hit ? hit[1] : 'generic', sev, tag, text: tail ? body.slice(0, -tail.length).trim() : body.trim() };
}
// Where the "why it matters" sentence starts inside "what happened. why it matters".
function whyStart(id, body) {
  const w = FINDINGS[id] && FINDINGS[id].why;
  return w ? body.indexOf((typeof w === 'function' ? w({}) : w).slice(0, 28)) : -1;
}
export function cardFor(a) {
  const f = parseFinding(a), cut = f.text.indexOf(' — ');
  if (cut < 0) return null;
  const [why, fix] = f.text.slice(cut + 3).split(' Next time: ');
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const at = whyStart(f.id, why);
  return { headline: cap(f.text.slice(0, cut)), why: cap(why.trim()), what: at > 0 ? why.slice(0, at).trim() : cap(why.trim()), reason: at > 0 ? why.slice(at).trim() : '', try: fix ? cap(fix.trim()) : '', ref: f.tag, sev: f.sev, id: f.id };
}
const SEV_RANK = { error: 3, warning: 2, note: 1, tip: 1, ok: 0 };
export function cards(annotations) {
  return (annotations || []).map(cardFor).filter(Boolean)
    .sort((x, y) => (SEV_RANK[y.sev] - SEV_RANK[x.sev]) || (IMPACT[y.id] - IMPACT[x.id])).slice(0, 2);
}

// ---------------------------------------------------------------- telemetry grid
// v7 §3: plain-English labels, strict aviation units, zero metric strings.
export function telemetryRows(c) {
  // v8 §3.3: LIVE playhead values (c.live) — segment averages froze through the
  // whole 115 s two-circle fight. Fallback: segment stats (uploads w/o keyframes).
  const L = c.live;
  if (!L) {
    const aaLabel = c.aa >= 60 && c.aa <= 120 ? ' — Side-on' : c.aa < 30 ? ' — Dead six' : c.aa > 150 ? ' — Head-on' : '';
    return [
      ['Speed', `${fmt(c.spdKt)} kt`, 'average over this segment'],
      ['Altitude', `${fmt(c.altFt)} ft`, 'average over this segment'],
      ['Distance', `${fmt(c.rngFt)} ft`, 'average over this segment' + (c.closureKt == null ? '' : `; now ${c.closureKt >= 0 ? '+' : '-'}${fmt(Math.abs(c.closureKt))} kt ${c.closureKt >= 0 ? 'closing' : 'opening'}`)],
      ['Energy vs. Bandit', c.esFt == null ? '-' : `${c.esFt >= 0 ? '+' : '-'}${fmt(Math.abs(c.esFt))} ft`,
       c.esAltFt == null || c.esSpdKt == null ? ''
         : `(${c.esAltFt >= 0 ? '+' : '-'}${fmt(Math.abs(c.esAltFt))} ft alt, ${c.esSpdKt >= 0 ? '+' : '-'}${fmt(Math.abs(c.esSpdKt))} kt)`],
      ['Your Nose Off Bandit', `${fmt(c.ata)}°`, 'ATA — angle between your nose and the bandit'],
      ['Bandit Angle', `${fmt(c.aa)}°${aaLabel}`, ''],
      ['Turn Rate (You / Bandit)', `${fmt(c.turn, 1)} / ${fmt(c.oturn, 1)} °/s`, ''],
    ];
  }
  const aaLabel = L.aaDeg >= 60 && L.aaDeg <= 120 ? 'Side-on' : L.aaDeg < 30 ? 'Dead six' : L.aaDeg > 150 ? 'Head-on' : '';
  // the measured turn curves are plateaus: say whether he is on it, not how far off a "corner"
  const jet = TURN_BAND[{ 485: 0, 460: 1, 445: 2 }[Math.round(L.peakKt || 0)]], [lo, hi] = jet ? jet.band : [0, 0];
  const corner = !jet ? '' : L.selfSpdKt < lo ? `below best-turn range (${lo}-${hi} kt)`
    : L.selfSpdKt > hi ? `above best-turn range (${lo}-${hi} kt)` : 'in best-turn range';
  const sgn = (v, d = 0, u = '') => (v == null ? '—' : `${v >= 0 ? '+' : '-'}${fmt(Math.abs(v), d)}${u}`);
  // v16.5.1 (Discord feedback): structured color parts (row[3] = [[color, text], ...])
  // so gridPanel color-codes YOU (#44aaff blue) vs BANDIT (#ff6666 red) on every
  // aircraft-specific metric; Energy/Ps deltas go green/red on threshold.
  const esCol = L.esDeltaFt >= 150 ? '#3fb950' : L.esDeltaFt <= -150 ? '#f85149' : '#cfe0f5';
  const psCol = L.selfPsFps >= 10 ? '#3fb950' : L.selfPsFps <= -10 ? '#f85149' : '#8fa3bf';
  return [
    ['Speed', `${fmt(L.selfSpdKt)} kt IAS · M ${L.selfMach != null ? L.selfMach.toFixed(2) : '—'}`, corner,
      [['#44aaff', `${fmt(L.selfSpdKt)} kt`], ['#cfe0f5', ` IAS · M ${L.selfMach != null ? L.selfMach.toFixed(2) : '—'}`]]],
    ['Altitude', `${fmt(L.selfAltFt)} ft`, '',
      [['#44aaff', `${fmt(L.selfAltFt)} ft`]]],
    ['Distance', `${fmt(L.rngFt)} ft`, `${sgn(L.closureKt)} kt ${L.closureKt >= 0 ? 'closing' : 'opening'}`],
    ['Turn Rate', `${fmt(L.selfTurnRate, 1)} vs ${fmt(L.oppTurnRate, 1)} °/s`, '',
      [['#44aaff', fmt(L.selfTurnRate, 1)], ['#8fa3bf', ' vs '], ['#ff6666', fmt(L.oppTurnRate, 1)], ['#8fa3bf', ' °/s']]],
    ['Turn Radius', L.selfRadiusFt != null && L.oppRadiusFt != null
      ? `${fmt(L.selfRadiusFt)} vs ${fmt(L.oppRadiusFt)} ft` : '—', 'R = v/ω — tighter wins 1-circle',
      L.selfRadiusFt != null && L.oppRadiusFt != null
        ? [['#44aaff', fmt(L.selfRadiusFt)], ['#8fa3bf', ' vs '], ['#ff6666', fmt(L.oppRadiusFt)], ['#8fa3bf', ' ft']]
        : null],
    ['Load / AoA', `${fmt(L.selfG, 1)} G · ${fmt(L.selfAoaDeg, 1)}° α`, '',
      [['#44aaff', `${fmt(L.selfG, 1)} G · ${fmt(L.selfAoaDeg, 1)}° α`]]],
    ['Energy vs. Bandit', `${sgn(L.esDeltaFt)} ft · ${sgn(L.selfPsFps)} ft/s ${L.selfPsFps >= 0 ? 'gaining' : 'bleeding'}`, '',
      [[esCol, `${sgn(L.esDeltaFt)} ft`], ['#8fa3bf', ' · '], [psCol, `${sgn(L.selfPsFps)} ft/s ${L.selfPsFps >= 0 ? 'gaining' : 'bleeding'}`]]],
    ['Nose / Aspect', `ATA ${fmt(L.ataDeg)}° · Bandit AA ${fmt(L.aaDeg)}°${aaLabel ? ' ' + aaLabel : ''}`, '',
      [['#44aaff', `ATA ${fmt(L.ataDeg)}°`], ['#8fa3bf', ' · '], ['#ff6666', `Bandit AA ${fmt(L.aaDeg)}°`], ['#8fa3bf', aaLabel ? ` ${aaLabel}` : '']]],
  ];
}

// ---------------------------------------------------------------- v8 §3.1 live state
// Playhead telemetry from the raw keyframe tracks — the Coach panel stops freezing
// on segment averages. geometry() (cockpit.js) is the single source for rng/da/oa/
// closure/gLoad/AoA; turn rate/radius/Ps come from central differences.
export function liveState(data, t, seg) {
  const kf = (data && data.keyframes) || {};
  const per = getPerspective();
  const sk = kf[per.self] || [], ok = kf[per.bandit] || [];
  if (!sk.length || !ok.length) return null;
  const g = geometry(data, t);
  if (!g.banditVisible) return null;
  const DEG = 180 / Math.PI, G = 9.81;
  const turnOf = (K, tt) => {
    const h = 0.25;
    const v = lerpKf(K, tt).vel, vp = lerpKf(K, tt + h).vel, vm = lerpKf(K, Math.max(0, tt - h)).vel;
    const vn = Math.hypot(v[0], v[1], v[2]) || 1;
    const ax = (vp[0] - vm[0]) / (2 * h), ay = (vp[1] - vm[1]) / (2 * h), az = (vp[2] - vm[2]) / (2 * h);
    const dpar = (ax * v[0] + ay * v[1] + az * v[2]) / (vn * vn);
    const ap = Math.hypot(ax - dpar * v[0], ay - dpar * v[1], az - dpar * v[2]);
    const rate = ap / vn * DEG;
    return { rate, radius: rate >= 3 ? (vn * vn) / ap * FT : null, spd: vn };
  };
  // v9 §3.1: 1.5 s window [-0.75,+0.75] at 5 sample points — the noisy ±0.25 s
  // 2-frame difference made WINNING/LOSING flicker multiple times per second.
  const TS = [-0.75, -0.375, 0, 0.375, 0.75];
  const sTurn = [], oTurn = [], sRad = [], oRad = [], ps = [], gain = [];
  for (const off of TS) {
    const tt = Math.max(0, t + off);
    const a1 = turnOf(sk, tt), a2 = turnOf(ok, tt);
    sTurn.push(a1.rate); oTurn.push(a2.rate);
    if (a1.radius != null) sRad.push(a1.radius);
    if (a2.radius != null) oRad.push(a2.radius);
    const esAt = (K, u) => { const q = lerpKf(K, u); const v2 = q.vel[0] ** 2 + q.vel[1] ** 2 + q.vel[2] ** 2; return q.pos[1] + v2 / (2 * G); };
    const dts = Math.max(0.01, Math.min(tt + 0.5, t + 1.25) - Math.max(0, tt - 0.5));
    ps.push((esAt(sk, tt + 0.5) - esAt(sk, Math.max(0, tt - 0.5))) * FT / dts);
    const gP = geometry(data, tt + 0.75), gM = geometry(data, Math.max(0, tt - 0.75));
    if (gP.banditVisible && gM.banditVisible)
      gain.push(((gP.oa - gP.da) - (gM.oa - gM.da)) / 1.5);
  }
  const avg = arr => arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null;
  const ST = { rate: avg(sTurn), radius: avg(sRad), spd: turnOf(sk, t).spd };
  const OT = { rate: avg(oTurn), radius: avg(oRad), spd: turnOf(ok, t).spd };
  const selfPsFps = avg(ps) ?? 0;
  const angleGainDegS = avg(gain) ?? 0;
  const oSpd = OT.spd, oAlt = lerpKf(ok, t).pos[1];
  // v16.4 §2: meters/feet ahead of the bandit's 3/9 line (+ = out in front) — the
  // rolling-scissors advantage metric (flat turn radius is wrong inside the egg).
  const oq = lerpKf(ok, t);
  const ofwd = [2*(oq.quat[0]*oq.quat[2]+oq.quat[3]*oq.quat[1]),
                2*(oq.quat[1]*oq.quat[2]-oq.quat[3]*oq.quat[0]),
                1-2*(oq.quat[0]*oq.quat[0]+oq.quat[1]*oq.quat[1])];
  const fwdProjFt = ((g.dave.pos[0]-oq.pos[0])*ofwd[0]
                   + (g.dave.pos[1]-oq.pos[1])*ofwd[1]
                   + (g.dave.pos[2]-oq.pos[2])*ofwd[2]) * FT;
  return {
    // v11 §1: displayed speeds are IAS + Mach (physics/esDelta stay TAS)
    selfSpdKt: tasToIas(ST.spd, g.dave.pos[1]).iasKt, selfMach: tasToIas(ST.spd, g.dave.pos[1]).mach,
    oppSpdKt: tasToIas(oSpd, oAlt).iasKt,
    selfAltFt: g.dave.pos[1] * FT, oppAltFt: oAlt * FT,
    rngFt: g.rng * FT, closureKt: g.closure / KT,
    selfG: g.gLoad, selfAoaDeg: g.alphaDeg,
    selfTurnRate: ST.rate, oppTurnRate: OT.rate,
    selfRadiusFt: ST.radius, oppRadiusFt: OT.radius,
    esDeltaFt: (g.dave.pos[1] + (g.vel[0] ** 2 + g.vel[1] ** 2 + g.vel[2] ** 2) / (2 * G)
               - (oAlt + oSpd * oSpd / (2 * G))) * FT,
    altDeltaFt: (g.dave.pos[1] - oAlt) * FT,
    spdDeltaKt: tasToIas(ST.spd, g.dave.pos[1]).iasKt - tasToIas(oSpd, oAlt).iasKt,
    selfPsFps,
    ataDeg: g.da, banditAtaDeg: g.oa, aaDeg: 180 - g.oa,
    fwdProjFt,
    angleGainDegS,
    peakKt: seg && seg.stats && seg.stats.peak_ms != null ? seg.stats.peak_ms / KT : null,
  };
}

// ---------------------------------------------------------------- v8 §3.2 advantage meter
// Regime-aware "who's winning?" — score in [-1, +1], bold status, plain-English reason.
const GUN_FT = TH.GUN_EFFECTIVE_FT;   // effective gun range, same number as the findings and the HUD cue
export function advantageMeter(seg, live) {
  // v9 §3.2: STRICT tactical priority ladder + single unified score/status/color
  // (threshold ±0.18: >= +0.18 green, <= -0.18 red, else amber — it must be
  // impossible for a LOSING/DEFICIT label to render green). A lower-priority
  // metric can never override an immediate gun threat.
  if (!seg || !live) return null;
  const reg = seg.regime || '';
  const clamp = x => Math.max(-1, Math.min(1, x));
  const fmt1 = x => fmt(x, 1);
  const dT = live.selfTurnRate - live.oppTurnRate;
  const dR = (live.oppRadiusFt != null && live.selfRadiusFt != null)
    ? live.oppRadiusFt - live.selfRadiusFt : null;
  // Priority 1 — survival threat (v10 §3.1: nose-aware expansion — three bands)
  if (live.rngFt < 3500 && live.banditAtaDeg < 25 && live.ataDeg > 90)
    return { priority: 1, severity: 'error',
      score: clamp(-0.6 - (25 - live.banditAtaDeg) / 60), status: 'IN HIS GUN CONE',
      reason: `His nose is ${fmt(live.banditAtaDeg)}° off yours at ${fmt(live.rngFt)} ft — break or reverse now.` };
  if (live.rngFt < GUN_FT && live.banditAtaDeg < 25 &&
      live.ataDeg > live.banditAtaDeg + 15)
    return { priority: 1, severity: 'error',
      score: clamp(-0.55 - (25 - live.banditAtaDeg) / 50), status: 'BANDIT NOSE THREAT',
      reason: `His nose is ${fmt(live.banditAtaDeg)}° off you at ${fmt(live.rngFt)} ft — don't stay predictable in his plane; break or jink out of plane.` };
  if (live.rngFt < GUN_FT && live.banditAtaDeg < 25 && live.ataDeg <= 25)
    return { priority: 1, severity: 'warn', score: 0, status: 'HEAD-ON SNAPSHOT RISK',
      reason: 'Both noses are converging — fire a short burst if you are on him, then jink out of his line and start your turn.' };
  // Priority 2 — active gun attack / overshoot
  if (live.rngFt < GUN_FT && live.ataDeg < 40 && live.aaDeg < 115) {  // includes deflection shots
    // speed excess in his rear quarter predicts the overshoot (EV.overtake); closure does not
    if (live.aaDeg < TH.REAR_DEG && live.spdDeltaKt > TH.OVERTAKE_KT)
      return { priority: 2, severity: 'warn', score: -0.35, status: 'OVERSHOOT RISK',
        reason: `You are ${fmt(live.spdDeltaKt)} kt faster at ${fmt(live.rngFt)} ft behind him — lag or pull up before you slide out in front.` };
    return { priority: 2, severity: 'ok', score: 0.75, status: 'GUN SOLUTION LIVE',
      reason: `You're on his tail at ${fmt(live.rngFt)} ft with the solution live — hold and fire.` };
  }
  // v16.4 §1: mid-range offensive press — nose on him beyond gun range while closing
  // (255's t=21-27s: ATA 36->7 deg, OA 115+, closure rising; old ladder said NEUTRAL).
  if (live.rngFt >= GUN_FT && live.rngFt < 10500 && live.ataDeg < 30
      && live.banditAtaDeg > 65 && live.closureKt > 40)
    return { priority: 2, severity: 'ok', score: 0.60, status: 'OFFENSIVE \u2014 PRESSING IN',
      reason: `Your nose is on him (ATA ${fmt(live.ataDeg)}\u00b0) and closing +${fmt(live.closureKt)} kt \u2014 manage closure to enter gun range cleanly.` };
  // Priority 3 — active contest (rate / radius / scissors / break)
  if (/DEFENSIVE BREAK/.test(reg)) {
    const score = clamp(live.angleGainDegS / 8 - (45 - live.banditAtaDeg) / 50);
    return { priority: 3, severity: score >= 0.18 ? 'ok' : score <= -0.18 ? 'error' : 'warn',
      score, status: score >= 0.18 ? 'SPOILING HIS SHOT' : score <= -0.18 ? 'UNDER PRESSURE' : 'HOLDING HIM OFF',
      reason: score >= 0.18
        ? `His angle is opening (+${fmt1(live.angleGainDegS)}°/s) — keep working him off.`
        : score <= -0.18
          ? `Bandit ATA ${fmt(live.banditAtaDeg)}° and closing the geometry — break hard.`
          : `Bandit ATA ${fmt(live.banditAtaDeg)}° — keep turning; don't let him re-establish.` };
  }
  if (/2-CIRCLE/.test(reg)) {
    // v10 §3.1: angle-aware scoring — nose position (angleAdv) joins the rate delta
    const angleAdv = live.banditAtaDeg - live.ataDeg;
    let score = clamp(dT / 3.0 + live.angleGainDegS * 0.06 + angleAdv / 90);
    // danger cap: his nose creeping onto you caps any "winning" claim
    if (live.banditAtaDeg < 45 && angleAdv < -15) {
      score = Math.min(score, 0.10);
      if (dT > 0.5)
        return { priority: 3, severity: 'warn', score,
          status: 'OUT-RATING \u2014 WATCH HIS NOSE',
          reason: `You're turning slightly faster, but his nose is closer to you (OA ${fmt(live.banditAtaDeg)}° vs your ATA ${fmt(live.ataDeg)}°) — defend his shot line before rating back.` };
    }
    return { priority: 3, severity: score >= 0.18 ? 'ok' : score <= -0.18 ? 'error' : 'warn',
      score, status: score >= 0.18 ? 'WINNING RATE FIGHT' : score <= -0.18 ? 'LOSING RATE FIGHT' : 'RATE FIGHT EVEN',
      reason: score >= 0.18
        ? `You're out-rating him (${fmt1(live.selfTurnRate)} vs ${fmt1(live.oppTurnRate)}°/s) and gaining angles.`
        : score <= -0.18
          ? `Bandit is out-rating you (${fmt1(live.oppTurnRate)} vs ${fmt1(live.selfTurnRate)}°/s) and eating your angles.`
          : `Rates are balanced (${fmt1(live.selfTurnRate)} vs ${fmt1(live.oppTurnRate)}°/s) — angles decide.` };
  }
  // v16.4 §2: rolling scissors is scored on 3/9-line position + angles + energy,
  // NOT flat turn radius (the generic 1-CIRCLE branch below is wrong inside the egg).
  if (/ROLLING SCISSORS/.test(reg)) {
    const behindScore = live.fwdProjFt != null ? clamp(-live.fwdProjFt / 1200) : 0;
    const angScore = (live.banditAtaDeg - live.ataDeg) / 90;
    const esScore = clamp(live.esDeltaFt / 3000) * 0.35;
    const score = clamp(behindScore * 0.65 + angScore * 0.45 + esScore);
    return { priority: 3, severity: score >= 0.18 ? 'ok' : score <= -0.18 ? 'error' : 'warn',
      score,
      status: score >= 0.18 ? 'WINNING SCISSORS \u2014 BEHIND 3/9'
            : score <= -0.18 ? 'OUT IN FRONT \u2014 FORCE OVERSHOOT' : 'ROLLING SCISSORS EVEN',
      reason: score >= 0.18
        ? `Staying behind his 3/9 line (${fmt(Math.max(0, -live.fwdProjFt))} ft aft) \u2014 keep your lift vector just behind his flight path over the apex and wait for the gun window.`
        : score <= -0.18
          ? `You're ${fmt(Math.max(0, live.fwdProjFt))} ft ahead of his 3/9 line \u2014 pull vertical over the apex and check throttle on the downhill to flush him out in front.`
          : 'Fly the apex: roll canopy-to-canopy going up, put your lift vector behind his tail, and don\u2019t over-pull the bottom.' };
  }
  if (/1-CIRCLE|SCISSORS/.test(reg)) {
    const ang = live.banditAtaDeg - live.ataDeg;
    const score = clamp((dR != null ? dR / 900 : 0) + ang / 70);
    const both = dR != null;
    return { priority: 3, severity: score >= 0.18 ? 'ok' : score <= -0.18 ? 'error' : 'warn',
      score, status: score >= 0.18 ? 'WINNING RADIUS' : score <= -0.18 ? 'LOSING RADIUS' : 'TURN FIGHT EVEN',
      reason: both
        ? (dR >= 0 ? `Your circle is tighter (${fmt(live.selfRadiusFt)} vs ${fmt(live.oppRadiusFt)} ft), cutting inside his nose.`
                   : `His circle is tighter (${fmt(live.oppRadiusFt)} vs ${fmt(live.selfRadiusFt)} ft) — slow down and cut inside, or he will.`)
        : `Angles: your ATA ${fmt(live.ataDeg)}° vs his ${fmt(live.banditAtaDeg)}°.` };
  }
  // Priority 4 — energy position (head-on / vertical / transit / oblique):
  // pure Es delta, NOT confounded by dive Ps (v8 mixed selfPsFps into the score)
  const score = clamp(live.esDeltaFt / 2500);
  return { priority: 4, severity: score >= 0.18 ? 'ok' : score <= -0.18 ? 'error' : 'warn',
    score, status: score >= 0.18 ? 'ENERGY ADVANTAGE' : score <= -0.18 ? 'ENERGY DEFICIT' : 'ENERGY EVEN',
    reason: `${live.esDeltaFt >= 0 ? '+' : '-'}${fmt(Math.abs(live.esDeltaFt))} ft Es · ${live.selfPsFps >= 0 ? '+' : '-'}${fmt(Math.abs(live.selfPsFps))} ft/s ${live.selfPsFps >= 0 ? 'gaining' : 'bleeding'}.` };
}

// ---------------------------------------------------------------- v16.4.5 outcome
// Post-kill tail: recordings usually keep rolling 12-13 s past the lethal
// kill; segmentReplay stops at the kill, so segIndexAt holds the last
// combat segment and the panel would coach a corpse. Announce the outcome instead.
// v17 (review item 1): ONE shared rule (library.js verdictOf/seatResult, the same rule
// the library list uses) — the game's own match-log verdict decides when the data
// carries it (a draw stays a draw, never win/loss wording); the kill/crash inference
// is only the fallback when no verdict exists.
export function outcomeAt(data, t, persp) {
  if (!data || t == null) return null;
  if (data._oneVOne === false) return null; // v16.5: no 1v1 duel outcome in a lobby
  const norm = s => String(s == null ? '' : s).trim().toLowerCase();
  // v16.4.6: rawSideLabels resolves the ACTIVE perspective to real ledger labels.
  // getPerspective() returns track keys ('dave'/'opponent') — comparing those against
  // gun_kills killer/victim only ever matched by callsign coincidence; the
  // anonymized bundle ('Pilot 1'/'Pilot 2') needs the resolved labels.
  // `persp` {selfLabel, banditLabel} asks about a named pair instead (trends.js).
  const raw = persp && persp.selfLabel ? persp : rawSideLabels(data);
  const selfLbl = norm(raw.selfLabel) || 'dave', banditLbl = norm(raw.banditLabel) || 'opponent';
  const segs = (data.timeline || {}).segments || [];
  const led = data.ledger || {};
  const players = led.players || {};
  const plist = Array.isArray(players) ? players : Object.values(players);
  const findP = lbl => plist.find(p => norm(p && p.name) === lbl);
  const ps = findP(selfLbl), pb = findP(banditLbl);
  const res = seatResult(verdictOf(led), ps, pb, true);   // 'win'|'loss'|'draw'|null
  const gks = (led.gun_kills || []).slice().sort((a, b) => a.t - b.t);
  let k = null;
  for (const g of gks) if (t >= g.t) k = g;
  if (k) {
    const lastEnd = segs.length ? segs[segs.length - 1].end : -Infinity;
    const over = t > lastEnd + 0.5;   // playhead past the final segment: the match is over
    const nextSeg = segs.find(s => s.start > k.t + 0.5);
    if (nextSeg && !over && t >= nextSeg.start) return null;   // new round began — resume live coaching
    let selfWon = null, draw = false;
    if (res) { // the game's verdict decides — including draws (mutual kills, both dead)
      draw = res === 'draw';
      selfWon = res === 'win' ? true : res === 'loss' ? false : null;
    } else {
      if (norm(k.killer) === selfLbl || norm(k.victim) === banditLbl) selfWon = true;
      else if (norm(k.victim) === selfLbl || norm(k.killer) === banditLbl) selfWon = false;
    }
    if (selfWon == null && !draw) return null;   // third-party kill / tied score — nothing to announce
    return { won: selfWon, draw, isFinal: over || !nextSeg, method: k.method || 'Gun', killT: k.t };
  }
  // CFIT fallback (18 corpus replays: deaths > 0, empty gun_kills): the verdict decides
  // (v17: before the kills/deaths tally — the old order inverted 6 crash verdicts);
  // with no verdict, seatResult falls back on kills/deaths.
  if (segs.length && t > segs[segs.length - 1].end + 0.5) {
    if (!res) return null;
    return { won: res === 'win' ? true : res === 'loss' ? false : null, draw: res === 'draw',
             isFinal: true, method: 'Crash', killT: segs[segs.length - 1].end };
  }
  return null;
}

// ---------------------------------------------------------------- transition prose
export function transitionProse(cause) {
  let s = String(cause || '');
  s = s.replace(/range (closed|opened) ([\d.]+)m/gi, (_, d, v) => `range ${d} ${fmt(parseFloat(v) * FT)} ft`);
  s = s.replace(/speed (gained|bled) ([\d.]+)m\/s/gi, (_, d, v) => `speed ${d} ${fmt(parseFloat(v) / KT)} kt`);
  s = s.replace(/altitude (climbed|descended) ([\d.]+)m/gi, (_, d, v) => `altitude ${d} ${fmt(parseFloat(v) * FT)} ft`);
  s = s.replace(/opp aspect shifted ([+-]?[\d.]+)deg/gi, (_, v) => `bandit aspect shifted ${v} deg`);
  s = s.replace(/opp turn rate ([+-]?[\d.]+)deg\/s/gi, (_, v) => `bandit turn rate ${v} deg/s`);
  return s;
}

// ---------------------------------------------------------------- live closure
// Raw keyframe rows: [t, x, y, z, vx, vy, vz, qw, qx, qy, qz]. Closure = -dot(vO - vD, u), + = closing.
export function closureAt(kfsSelf, kfsBandit, t) {
  if (!kfsSelf || !kfsBandit || !kfsSelf.length || !kfsBandit.length) return null;
  const at = T => { let b = 0, bd = Infinity; for (let k = 0; k < T.length; k++) { const d = Math.abs(T[k][0] - t); if (d < bd) { bd = d; b = k; } } return b; };
  const i = at(kfsSelf), j = at(kfsBandit);
  const D = kfsSelf[i], O = kfsBandit[j];
  const dp = [O[1] - D[1], O[2] - D[2], O[3] - D[3]];
  const rng = Math.hypot(dp[0], dp[1], dp[2]);
  if (rng <= 1) return null;
  const u = [dp[0] / rng, dp[1] / rng, dp[2] / rng];
  return -((O[4] - D[4]) * u[0] + (O[5] - D[5]) * u[1] + (O[6] - D[6]) * u[2]);
}
