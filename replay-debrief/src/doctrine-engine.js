// F4-ii: doctrine delivery half (Dave item 8 + item 7 analysis half). Verbatim
// annotation/commentary generation ported from doctrine.py (segment_doctrine,
// transition_verdict) + regime.py (transition_cause) — NO new tactical text (the
// verbatim mandate); the parity gate proves byte-identity vs the engine. Pair-aware
// buildTimeline(replayData, {self, bandit}) => per-player doctrine is a re-run on
// perspective switch. Reuses regime.js (F4-i, parity-proven). Pure, no DOM; imports
// regime.js + perspective's subscribe ONE-DIRECTIONALLY (no cycle — perspective never
// imports doctrine-engine). doctrine.js/app.js FROZEN — its render path already draws
// populated segments (E1's empty-segments suppression simply stops firing).
import { trackFeatures, segmentReplay } from './regime.js';
// v11 §1: IAS-referenced aerodynamic checks (render.js is a pure leaf — no cycle)
import { tasToIas } from './render.js';
import { onPerspectiveChange, getPerspective } from './perspective.js';

export const KT = 0.5144;
const G = 9.81, FT = 3.28084;   // v7 §2.5: VC gone — thresholds derive from the jet's own sustainedPeak (0.88x / 0.85x)
// v16: calibrated IAS corner peaks — p90 sustained turn rate measured across 363,845
// telemetry samples from all 247 replays (Gemini corpus audit). T-15's 540 was a
// pre-v11 TAS leftover; its measured IAS peak is 485 kt (475-500 kt band, 19.6°/s).
export const JET_PEAK_MS = { 0: 485 * KT, 1: 460 * KT, 2: 445 * KT };
const JET_DEFAULT_PEAK = 460 * KT;
const PEAK_JET_NAME = { 485: 'T15 Excalibur', 460: 'T16 Falchion', 445: 'T18 Cutlass' }; // jet name by resolved peak

const es = (alt, spd) => alt + spd * spd / (2 * G);          // doctrine.py:30
const mean = (fs, k) => (fs.length ? fs.reduce((a, x) => a + x[k], 0) / fs.length : 0);

// Python f'{x:.Nf}' / f'{x:+.Nf}': round-half-to-even at N decimals; sign from the
// ORIGINAL x (so :+ preserves '-0'). Magnitude built from the rounded integer to
// avoid FP dust; tie->even matches Python's format.
function pyFmt(x, dec, forceSign) {
  const neg = x < 0;
  const f = Math.pow(10, dec), y = Math.abs(x) * f, fl = Math.floor(y);
  const r = (y - fl === 0.5) ? (fl % 2 === 0 ? fl : fl + 1) : Math.round(y);
  const ip = Math.floor(r / f), frac = r - ip * f;
  const mag = dec === 0 ? String(ip) : ip + '.' + String(frac).padStart(dec, '0');
  return (forceSign ? (neg ? '-' : '+') : (neg ? '-' : '')) + mag;
}
const pyRound = (x, dec) => Number(pyFmt(x, dec, false)) || 0;  // numeric (stats); -0->0

function labelFor(data, k) {
  const tr = (data && data.tracks) || {}, hl = ((data && data.timeline) || {}).header || {};
  if (k === 'dave') return (tr.dave && tr.dave.label) || hl.dave_label || 'dave';
  return (tr.opponent && tr.opponent.label) || hl.opp_label || 'opponent';
}
function vehFor(data, label) {   // v16: integer vehicle 0/1/2 (T-15/T-16/T-18) or null
  // v16.4.3 (Gemini §6): case/space-insensitive name match (JETMODELS.jetType
  // normalizes) — a .vri with 'T-16 ' vs 't-16' silently disabled dissimilar rules.
  const norm = s => String(s == null ? '' : s).trim().toLowerCase();
  const lbl = norm(label);
  const players = ((data || {}).ledger || {}).players;       // upload shape: ARRAY of {name,vehicle}
  let v = null;
  if (Array.isArray(players)) v = players.find(p => p && norm(p.name) === lbl);
  else if (players) { const k = Object.keys(players).find(k => norm(k) === lbl); v = k != null ? players[k] : null; }
  const veh = v && v.vehicle;
  return (veh != null && JET_PEAK_MS[veh] != null) ? veh : null;
}
function jetPeakFor(data, label) {
  const veh = vehFor(data, label);
  return veh != null ? JET_PEAK_MS[veh] : JET_DEFAULT_PEAK;
}
// v16: split damage events into COMBAT GUN hits vs CFIT/non-gun (terrain, water,
// collision). A hit counts as gun damage only if the attributed attacker fired within
// [h.t - 3.0, h.t + 0.1] AND the victim was above ~50 ft — the corpus audit found 142
// bullet-less "hits" (e.g. alt -24 ft) that v15 credited as enemy gun hits (33 POVs).
function splitDamage(replayData, daveEid, oppEid, selfLabel, banditLabel, D, O) {
  const dmgGun = {}, dmgCfit = {};
  const bullets = replayData.bullets || [];
  for (const h of (replayData.hits || [])) {
    // v16.4.4 §2: 3rd-party eids (multi-aircraft lobbies: 109 hits / 14 replays)
    // are neither self nor bandit — their damage never reads as a hit on the bandit.
    if (h.targetId !== daveEid && h.targetId !== oppEid) continue;
    const attLabel = h.targetId === daveEid ? banditLabel : selfLabel;
    const fired = bullets.some(b => b.shooter === attLabel && h.t - 3.0 <= b.t && b.t <= h.t + 0.1);
    const vt = h.targetId === daveEid ? D : O;
    const vAlt = vt.pos[atNearest(vt.t, h.t)][1];
    const tgt = (fired && vAlt > 15) ? dmgGun : dmgCfit;
    (tgt[h.targetId] || (tgt[h.targetId] = [])).push(h.t);
  }
  return { dmgGun, dmgCfit };
}

// v16: full-corpus doctrine overhaul (Gemini 247-replay / 492-POV audit). Every
// annotation a rule can emit has a 1:1 COACH.FINDING_RULES regex — zero dropped
// findings. Hit diagnostics use hit-frame geometry (100% combat-hit coverage);
// CFIT is separated from gun damage; gunnery coaching runs across ALL regimes (the
// old GUN-regime-only gate coached 4.4% of the corpus's 1,019 burst segments);
// merge/dissimilar/Lufbery/vertical rules added. Citations use verified manual
// pages only (AT-38B chapter-page numbering; Shaw book pages).
// ctx: {D,O,dmgGun,dmgCfit,daveEid,ts,te,oppSpd,oppAlt,jetPeak,prevRegime,
//       selfVeh,oppVeh,postMergeGain}
function segmentDoctrine(reg, fs, avg, ctx) {
  const ann = [];
  const { dmgGun, dmgCfit, daveEid, ts, te, oppSpd, oppAlt, jetPeak, selfVeh, oppVeh, postMergeGain } = ctx;
  const spd = avg('spd'), alt = avg('alt'), rng = avg('rng');
  const da = avg('da'), oa = avg('oa'), turn = avg('turn'), oturn = avg('oturn'), prate = avg('prate');
  const aa = avg('aa'), hca = avg('hca'), closure = avg('closure');   // v3 §2.1 true-angle features
  const planeTilt = avg('planeTilt'), gLoadAvg = avg('gLoad');        // v16: POM-plane + G features
  const dur = te - ts;
  // v16: combat-gun hits only (dmgGun); CFIT lives in dmgCfit and never reads as a kill.
  // v16.4.3 (Gemini §2): non-overlapping ownership window from buildTimeline —
  // boundary hits used to count in BOTH adjacent segments' hit rules.
  const inWin = t => t >= ctx.winStart && (ctx.winIncl ? t <= ctx.winEnd : t < ctx.winEnd);
  const daveHitTs = (dmgGun[daveEid] || []).filter(inWin);
  const oppHitTs = (dmgGun[ctx.oppEid] || []).filter(inWin);   // v16.4.4 §2: strict bandit eid
  const daveCfit = (dmgCfit[daveEid] || []).some(inWin);
  const daveHit = daveHitTs.length > 0, oppHit = oppHitTs.length > 0;
  const nfire = fs.filter(x => x.dave_firing).length;   // v16: 0.5 s localized self-fire window
  const daveEs = es(alt, spd), oppEs = es(oppAlt, oppSpd), esDelta = daveEs - oppEs;
  // v11 §1: corner/stall comparisons are IAS — aerodynamic limits are constant IAS
  const spdI = tasToIas(spd, alt), oppSpdI = tasToIas(oppSpd, oppAlt);
  const iasKt = spdI.iasKt, peakKt = jetPeak / KT;
  const is2c = reg.indexOf('2-CIRCLE') >= 0;
  // v10 §4.1: EXACT transit check — 'OBLIQUE / TRANSITION' contains the substring
  // 'TRANSIT', which falsely fired the OK-energy rule and the "broke off" verdicts
  // (Gemini replay audit). Only the two true transit labels count.
  const isTransit = (r) => r === 'DISENGAGE/TRANSIT' || r === 'TRANSIT';
  const is1cFlat = reg.indexOf('1-CIRCLE') >= 0 || reg.indexOf('FLAT SCISSORS') >= 0;
  const isSci = reg.indexOf('SCISSORS') >= 0;

  // ---- A. CFIT / deck awareness (AT-38B 8-1; Shaw p.164) ----
  if (daveCfit)
    ann.push('ERROR: deck/terrain impact — crashed without incoming gunfire; check altitude before nose-low maneuvers. [AT-38B 8-1; Shaw p.164]');

  // ---- B. Hit-frame diagnostics — 100% coverage via the frame nearest the first hit.
  // v15's segment-average da>90 test left a crack: rear-quarter kills inside
  // 2C/scissors fell between hit_tracked (avg da) and hit_high_aspect (hit-frame oa)
  // and rendered NOTHING on 45 hit segments (Gemini audit §4).
  let hitGeom = null;
  if (daveHit && fs.length)
    hitGeom = fs.reduce((x, y) => Math.abs(y.t - daveHitTs[0]) < Math.abs(x.t - daveHitTs[0]) ? y : x, fs[0]);
  if (daveHit && hitGeom) {
    if (hitGeom.da > 90 && hitGeom.oa < 45) {
      if (hitGeom.pomAngle < 35)
        ann.push("ERROR: hit while staying in attacker's plane of motion — an in-plane break lets the shooter saddle up and track; roll ~90° out of plane (guns jink). [Shaw pp.26-28; AT-38B 5-12]");
      else
        ann.push('ERROR: hit while being tracked from behind — you presented your tail; break hard earlier and spoil his tracking solution. [AT-38B 5-3; Shaw pp.25-26]');
    } else if (hitGeom.oa < 45 && hitGeom.da <= 90) {
      if (reg === 'HEAD-ON')
        ann.push('ERROR: hit in head-on gun trade — flying straight into a head-on snapshot risks a coin-flip loss; offset and jink out of plane before the pass. [Shaw p.29; AT-38B A-1-3]');
      else
        ann.push('ERROR: hit in a high-aspect / nose-to-nose pass — you crossed his nose plane predictably; jink out of his plane of motion or tighten radius before crossing. [Shaw pp.28,110; AT-38B 5-12]');
    } else {
      ann.push('ERROR: hit by bandit snapshot — deny his firing plane with an aggressive out-of-plane break or jink. [Shaw pp.26-28; AT-38B 5-12]');
    }
    if ((reg.indexOf('TURN') >= 0 || reg.indexOf('CIRCLE') >= 0) && !oppHit && esDelta > 150)
      ann.push("ERROR: hit while energy-advantaged in the turn — you presented your tail anyway. If you can't out-rate him, don't out-turn him; go vertical or break. [Shaw pp.107-111; AT-38B 1-3]");
  }

  // ---- C. Merge / head-on dynamics (AT-38B 6-7; Shaw pp.74-78, 29, 101-102) ----
  if (reg === 'HEAD-ON') {
    if (nfire > 0 && ctx.selfShots > 0 && !oppHit)
      ann.push('WARNING: head-on gun trade — firing at 180° aspect yields a tiny envelope and wastes your merge setup; offset for a lead turn instead. [Shaw p.29; AT-38B 6-7]');
    if (iasKt < peakKt * 0.80)
      ann.push(`WARNING: slow merge entry — entered the merge at ${pyFmt(iasKt, 0, false)}kt IAS, below corner speed (~${pyFmt(peakKt, 0, false)}kt); you lack the energy to lead-turn or go vertical. [Shaw pp.101-102; AT-38B 6-7]`);
    if (postMergeGain != null && postMergeGain >= 30)
      ann.push(`OK: won the merge lead turn — gained +${pyFmt(postMergeGain, 0, false)}° angular advantage out of the pass. [AT-38B 6-7; Shaw pp.74-76]`);
    else if (postMergeGain != null && postMergeGain <= -30)
      ann.push(`WARNING: lost the merge first turn — surrendered ${pyFmt(-postMergeGain, 0, false)}° of angles out of the pass; build flight-path separation and start your lead turn earlier. [AT-38B 6-7; Shaw pp.74-77]`);
  }

  // ---- D. Two-circle rate fight (AT-38B 3-13, 6-10; Shaw p.80, 108-111, 392) ----
  if (is2c) {
    if (dur >= 5 && oturn - turn >= 1.5)
      ann.push(`WARNING: losing the rate fight — bandit turning ${pyFmt(oturn, 1, false)}°/s vs your ${pyFmt(turn, 1, false)}°/s at ${pyFmt(iasKt, 0, false)}kt (peak ~${pyFmt(peakKt, 0, false)}kt). [AT-38B 3-13, 6-10; Shaw p.80]`);
    else if (dur >= 8 && turn - oturn >= 1.5 && spdI.iasMs >= jetPeak * 0.88 && spdI.iasMs <= jetPeak * 1.15) // v16.2 §3: 0.86-0.88x band no longer double-fires twocircle_slow
      ann.push(`OK: winning the two-circle rate fight — holding ${pyFmt(iasKt, 0, false)}kt IAS near corner speed and out-rating bandit (${pyFmt(turn, 1, false)} vs ${pyFmt(oturn, 1, false)}°/s). [AT-38B 3-13, 6-10; Shaw p.80]`);
    if (spdI.iasMs < jetPeak * 0.88) {
      const jetName = PEAK_JET_NAME[Math.round(peakKt)] || 'T16 Falchion';
      ann.push(`WARNING: 2-circle is a RATE fight — at ${pyFmt(iasKt, 0, false)}kt you're below your ${jetName}'s sustained peak (~${pyFmt(peakKt, 0, false)}kt); you'll lose the sustained-turn contest. [AT-38B 3-13, 6-10; Shaw p.80]`);
    } else if (spdI.iasMs > jetPeak * 1.15 && dur >= 5)
      ann.push(`WARNING: too fast for a two-circle rate fight — at ${pyFmt(iasKt, 0, false)}kt IAS (above ~${pyFmt(peakKt, 0, false)}kt corner) turn rate drops and radius inflates; ease throttle or pull oblique to bleed back to corner. [AT-38B 3-13; Shaw p.392]`);
    if (dur >= 22 && Math.abs(turn - oturn) < 1.2 && fs.length >= 2) {
      const dAng = (fs[fs.length - 1].oa - fs[fs.length - 1].da) - (fs[0].oa - fs[0].da);
      if (Math.abs(dAng) < 20)
        ann.push(`NOTE: stalemated Lufbery circle — neither jet is gaining angles after ${pyFmt(dur, 0, false)}s; break the stalemate with an oblique/vertical energy conversion or subtle yo-yo. [Shaw p.109; AT-38B A-1-4]`);
    }
  }

  // ---- E. One-circle radius & dissimilar matchups (Shaw Ch.4 pp.139-184; AT-38B 3-14, 6-8) ----
  if (is1cFlat && spdI.iasMs > jetPeak * 1.12)
    ann.push(`NOTE: 1-circle/flat scissors is won SLOW (smallest radius) — at ${pyFmt(iasKt, 0, false)}kt you're fast = large radius; slow to convert. [Shaw pp.78-80; AT-38B 6-8]`);
  // onecircle_radius_trap: carrying a speed advantage into a 1-circle widens your turn
  // circle — the slower jet pivots inside and shoots (replay167 T-16 vs T-18, 530+ kt).
  const minOa = fs.reduce((m, x) => Math.min(m, x.oa), Infinity); // closest his nose got
  if ((daveHit || minOa < 35)
      && (reg.indexOf('1-CIRCLE') >= 0 || reg.indexOf('OBLIQUE / TRANSITION') >= 0)
      && esDelta > 200 && spdI.iasMs > oppSpdI.iasMs + 40 * KT)
    ann.push('WARNING: speed advantage wasted in a 1-circle radius fight — being faster widened your turn circle, letting the slower jet pivot inside you; pull vertical/extend into a 2-circle rate fight instead of trading radius while fast. [Shaw pp.78-80]');
  // v16: dissimilar-matchup coaching — the corpus holds 80 T15vT16 + 47 T16vT18
  // replays where the matchup's performance curve decides who wins the regime fight.
  if (selfVeh != null && oppVeh != null && selfVeh !== oppVeh) {
    if (selfVeh === 1 && oppVeh === 2 && is1cFlat && iasKt < 350 && dur >= 4)
      ann.push("WARNING: dissimilar trap (T-16 slow vs T-18) — fighting below 350kt IAS plays into the T-18's low-speed radius advantage; extend or force a fast 430-490kt two-circle rate fight. [Shaw pp.141-160; AT-38B 3-14]");
    if (selfVeh === 2 && oppVeh === 1 && is2c && iasKt > 410 && oturn - turn >= 1.0 && dur >= 6)
      ann.push('WARNING: dissimilar trap (T-18 fast 2-circle vs T-16) — the T-16 out-rates you in the 430-490kt band; reverse nose-to-nose into a slower one-circle radius fight. [Shaw pp.142-148; AT-38B 3-14]');
    if (selfVeh === 0 && oppVeh === 1 && is2c && dur >= 8 && oturn - turn >= 1.2 && planeTilt < 30)
      ann.push('WARNING: dissimilar trap (T-15 flat 2-circle vs T-16) — the T-16 out-rates you in a flat circle; use your thrust-to-weight in oblique/vertical energy maneuvers. [Shaw pp.152-161; AT-38B 3-14]');
    if (selfVeh === 1 && oppVeh === 0 && (is1cFlat || reg === 'ROLLING SCISSORS') && iasKt < 320 && esDelta < -250 && dur >= 4)
      ann.push('WARNING: dissimilar trap (T-16 slow/low-energy vs T-15) — bleeding below 320kt against a high-T/W T-15 lets him dominate the vertical; rebuild toward 430-490kt corner rate. [Shaw pp.144,181; AT-38B 3-14]');
  }

  // ---- F. Energy & vertical / top-of-climb (AT-38B 3-8–3-13, 8-1; Shaw 81-89, 148) ----
  if (esDelta < -120 && (reg.indexOf('TURN') >= 0 || reg.indexOf('CIRCLE') >= 0))
    ann.push(`WARNING: energy disadvantage (Es ${pyFmt(esDelta, 0, true)}m vs opp) — he can out-climb/out-run you; don't out-turn a jet with more energy. [AT-38B 3-8, 3-13; Shaw pp.392-403]`);
  // v10 §4.1: exact-transit + oa>50 gate — never tell a pilot they "control the
  // fight" while the bandit's nose is pointing at them (oa <= 50).
  if (esDelta > 150 && isTransit(reg) && oa > 50)
    ann.push(`OK: energy advantage (Es ${pyFmt(esDelta, 0, true)}m) — you can dictate whether to engage or break. [AT-38B 3-8, 3-13; Shaw pp.392-403]`);
  // v16: expanded trigger — steep climbs inside 1C/2C/OBLIQUE count too (planeTilt>55),
  // and the decay figure is IAS (v11 §1 principle).
  if ((reg.indexOf('VERTICAL') >= 0 || planeTilt > 55) && prate > 8 && spdI.iasMs < jetPeak * 0.85)
    ann.push(`ERROR: climbing at ${pyFmt(prate, 0, true)}deg/s while decaying to ${pyFmt(iasKt, 0, false)}kt IAS — Ps=dh/dt+(V/g)dV/dt (specific power: climb rate + accel term) says a climb without thrust payoff bleeds Es; transition to vertical only to trade space, not to stall. [AT-38B 3-9, 8-1; Shaw p.148]`);
  // slow_top_bleed: stalling at the top of the climb gifts the diving snapshot kill
  // (replay201: 297 kt @ 16,300 ft while bandit stayed 530+ kt).
  const minSpd = fs.reduce((m, x) => Math.min(m, x.spd), Infinity);
  const minSpdI = fs.reduce((m, x) => Math.min(m, tasToIas(x.spd, x.alt).iasMs), Infinity);
  // v11: gate calibrated in IAS — Gemini's 480 was a TAS figure; the bandit's
  // actual IAS in replay201 runs ~460-500 kt (measured), so 450 kt IAS keeps
  // the rule's intent (he sustained speed while you stalled at the top).
  if (minSpdI < 320 * KT && alt > 3500 && oppSpdI.iasMs > 420 * KT && oturn > 12)
    ann.push(`WARNING: stalled out at the top of the climb — bleeding down to ${pyFmt(tasToIas(minSpd, alt).iasKt, 0, false)} kt while the bandit stayed fast left you unable to turn away from his diving gun pass. [Shaw pp.81-82,148]`);

  // ---- G. Offensive pursuit & closure control (AT-38B 4-2–4-10; Shaw 62-74) ----
  // v8 §4.1 turning-point rule: lost_control_zone explains overshooting an offensive
  // advantage into scissors/defensive.
  if (ctx.prevRegime && /OFFENSIVE PURSUIT|GUN TRACKING/.test(ctx.prevRegime)
      && /ROLLING SCISSORS|FLAT SCISSORS|DEFENSIVE BREAK/.test(reg))
    ann.push('NOTE: gave up offensive control — excess closure/speed from behind traded the attack for a neutral or defensive fight; ease the throttle or pull a high yo-yo earlier. [AT-38B 4-6, 4-10; Shaw pp.67-72]');
  // v16: tightened Rule of 45s — ONLY a genuine rear-quarter offensive approach
  // (oa>120 in 2C, or pursuit/gun regimes). The old any-regime gate fired 343 times,
  // 127 of them in neutral 2-circles where no overtake geometry exists (audit §5).
  if ((reg === 'OFFENSIVE PURSUIT' || reg === 'GUN TRACKING' || (is2c && oa > 120))
      && aa < 65 && da < 45 && closure > 35 * KT
      && (iasKt > 450 || (aa > 40 && rng < 4500 / FT)))
    ann.push(`Rule of 45s: attacking at ${pyFmt(iasKt, 0, false)}kt / ${pyFmt(rng * FT, 0, false)}ft, ATA ${pyFmt(da, 0, false)}° / bandit AA ${pyFmt(aa, 0, false)}°, closing ${pyFmt(closure / KT, 0, false)}kt — excess-overtake geometry; terminate the acceleration maneuver to avoid a 3-9 overshoot. [AT-38B 4-2, 4-5; Shaw pp.71-72]`);

  // ---- H. Defensive survival & reversal/jink (AT-38B 5-3–5-13; Shaw 23-31, 67-68, 132-134) ----
  if (da > 90 && oa < 45 && rng < 2000) {
    if (rng < 900 && closure > 45 * KT && !daveHit)
      ann.push(`WARNING: defensive overshoot opportunity — bandit closing fast (${pyFmt(closure / KT, 0, false)}kt) inside ${pyFmt(rng * FT, 0, false)}ft; time a loaded/high-AOA reversal as he nears your 3/9 line to flush him in front. [AT-38B 5-5; Shaw pp.67-68]`);
    else
      ann.push(`WARNING: bandit behind you at 5-7 o'clock and tracking (da=${pyFmt(da, 0, false)}/oa=${pyFmt(oa, 0, false)}deg, rng=${pyFmt(rng * FT, 0, false)}ft) — worst-case defensive geometry. Hard-turn to rotate the vulnerable cone; reverse only on high LOS rate. [AT-38B 5-3, 5-12; Shaw pp.25-26]`);
  }
  // v16: positive reinforcement — a break that actually spoiled his solution.
  if (reg === 'DEFENSIVE BREAK' && !daveHit && dur >= 4 && fs.length >= 2
      && (fs[fs.length - 1].oa - fs[0].oa >= 20 || fs[fs.length - 1].rng - fs[0].rng >= 300))
    ann.push('OK: defensive break spoiled his attack — opened his nose angle/range without taking hits; look to extend or reverse. [AT-38B 5-1, 6-3; Shaw pp.132-134]');

  // ---- I. Scissors (AT-38B 5-9–5-10; Shaw 82-96) ----
  if (isSci) {
    if (spdI.iasMs < 175 * KT)
      ann.push(`ERROR: scissors at ${pyFmt(iasKt, 0, false)}kt — below the 175kt stall-protection margin; control authority is degraded. Unload and rebuild speed before re-engaging. [AT-38B 8-1]`);
    else if (reg === 'FLAT SCISSORS' && spd > oppSpd + 15 * KT && closure > 10 * KT)
      ann.push(`WARNING: flat-scissors overshoot risk — ${pyFmt((spd - oppSpd) / KT, 0, false)}kt faster than bandit with ${pyFmt(closure / KT, 0, false)}kt closure; staying fast and low risks overtaking into his 6. Bleed speed or reverse turn direction. [Shaw pp.82-84]`);
    else if (nfire > 0 && ctx.selfShots > 0 && !oppHit)
      ann.push('Scissors: you had the early gun window (energy + separation) — take it before the energy decays. [AT-38B 5-10; Shaw pp.82-84]');
    // v16.4 §2 (Gemini): the rolling-scissors diagnostics are INDEPENDENT of the chain
    // above — bottom-bleed used to be skipped whenever the jet wasn't energy-down, and
    // each egg failure mode answers a different coaching question.
    const avgF = k => fs.reduce((a, x) => a + (x[k] || 0), 0) / (fs.length || 1);
    const minAlt = Math.min(...fs.map(x => x.alt));
    const minVv = Math.min(...fs.map(x => x.vv || 0));
    if (reg === 'ROLLING SCISSORS' && esDelta < -250 && gLoadAvg > 5.0 && !oppHit)
      ann.push('WARNING: over-pulling bottom of rolling scissors — high G while energy-down bleeds the speed needed to climb back over the top; unload/use sustained G at the bottom of the egg. [AT-38B 5-10; Shaw pp.90-92]');
    // v16.4.4 §3: bail vs out-in-front are MUTUALLY EXCLUSIVE — "stay in the egg and
    // force him forward" + "keep the energy edge and exit" contradicted on 74% of
    // bail segments. Energy edge wins first; out-in-front only when energy is neutral.
    if (reg === 'ROLLING SCISSORS' && esDelta > 450 && !oppHit && dur >= 3)
      ann.push(`NOTE: energy-advantaged rolling scissors exit — holding +${pyFmt(esDelta * FT, 0, false)}ft Es; you can unload over the top or downhill out of his gun plane and extend back into a fast 2-circle fight. [Shaw pp.94-96, 144; AT-38B 5-10]`);
    else if (reg === 'ROLLING SCISSORS' && avgF('fwdProj') > 100 && spd >= oppSpd - 15 * KT && !oppHit)
      ann.push(`WARNING: out in front in rolling scissors — averaging ${pyFmt(avgF('fwdProj') * FT, 0, false)}ft ahead of his 3/9 line; trade speed for vertical over the apex and check throttle on the downhill to force him forward. [Shaw pp.88-93; AT-38B 5-10]`);
    if (reg === 'ROLLING SCISSORS' && avgF('lvToBandit') > 65 && fs.length >= 2
        && (fs[fs.length - 1].oa - fs[fs.length - 1].da) < (fs[0].oa - fs[0].da) - 10)
      ann.push(`WARNING: lift vector off bandit in rolling scissors — lift vector averaged ${pyFmt(avgF('lvToBandit'), 0, false)}\u00b0 off his flight path while losing angles; roll canopy-to-canopy going up and place your lift vector behind his tail at the apex. [Shaw pp.90-94; AT-38B 5-10]`);
    if (reg === 'ROLLING SCISSORS' && minAlt < 760 && minVv < -40)
      ann.push('ERROR: rolling scissors near the deck — descending steeply below 2,500ft AGL; abort the bottom pull-through immediately, roll upright, and transition flat or extend. [AT-38B 8-1; Shaw p.92]');
  }

  // ---- J. Gunnery across ALL regimes (v16: replaces the GUN-regime gate that
  // coached only 4.4% of the corpus's 1,019 burst segments — 650 missed-burst
  // segments rendered zero gunnery feedback; AT-38B 4-11, 8-4; Shaw Ch.1 pp.7-25) ----
  if (nfire > 0 && ctx.selfShots > 0) {   // v16.4.4 §1: no gunnery card on a 0-fired badge
    const fireFs = fs.filter(x => x.dave_firing);
    const minFireRng = Math.min(...fireFs.map(x => x.rng));
    const avgFireAa = fireFs.reduce((a, x) => a + x.aa, 0) / nfire;
    const avgFireHca = fireFs.reduce((a, x) => a + x.hca, 0) / nfire;
    const avgFireErr = fireFs.reduce((a, x) => a + (x.aimErr || 0), 0) / nfire;
    const avgFirePom = fireFs.reduce((a, x) => a + (x.pomAngle || 0), 0) / nfire;
    const reqLead = fireFs.reduce((a, x) => a + (x.lead || 0), 0) / nfire;
    const leadSign = fireFs.reduce((a, x) => a + (x.leadSign || 0), 0) / nfire;
    if (oppHit) {
      const shotType = avgFireAa < 35 ? 'tracking' : avgFireAa <= 120 ? 'deflection' : 'high-aspect';
      ann.push(`OK: gun hits landed — scored damage at ${pyFmt(minFireRng * FT, 0, false)}ft (AA ${pyFmt(avgFireAa, 0, false)}°); ${shotType} execution on target. [Shaw pp.15-20; AT-38B 8-4]`);
    } else if (reg !== 'HEAD-ON' && minFireRng > 1220) { // v16.2 §3: head-on misses coach once via headon_gun_trade
      ann.push(`WARNING: firing out of gun range — opened fire beyond 4,000ft (${pyFmt(minFireRng * FT, 0, false)}ft) without hits; wastes ammo and alerts the defender early. [Shaw pp.15,22-23; AT-38B 8-4]`);
    } else if (reg !== 'HEAD-ON' && avgFireAa < 35) {
      ann.push(`ERROR: missed tracking burst — fired inside ${pyFmt(minFireRng * FT, 0, false)}ft at low aspect (AA ${pyFmt(avgFireAa, 0, false)}°) with no hits; stabilize in his plane of motion before squeezing. [Shaw pp.16-19; AT-38B 8-4]`);
    } else if (reg !== 'HEAD-ON' && avgFireAa <= 120) {
      if (avgFirePom > 45 && avgFireErr > 4) {
        ann.push(`WARNING: firing out of bandit's plane of motion — bank was ~${pyFmt(avgFirePom, 0, false)}° off his turn plane (AA ${pyFmt(avgFireAa, 0, false)}°); match his bank/POM so the pipper slides along the fuselage. [AT-38B 4-11, 8-4; Shaw pp.17,20]`);
      } else {
        // v6 §3.1 ballistic lead verdict (3-iter intercept, aimErr/leadSign from
        // REGIME.windowFeatures) — never HCA.
        const lead = avgFireErr <= 4 ? 'your nose offset matches the required lead'
          : (leadSign < 0 || da < reqLead - 4) ? 'you are UNDER-leading — you are shooting behind him; push the nose across toward the angle-off'
          : 'you are OVER-leading — you are shooting in front of him; relax back toward the angle-off';
        ann.push(`Gun: deflection shot (AA=${pyFmt(avgFireAa, 0, false)}°, HCA=${pyFmt(avgFireHca, 0, false)}°) — ${lead}; a boresight/pure-pursuit aim won't connect. [AT-38B 4-11, 8-4; Shaw pp.7-24]`);
      }
    } else if (reg !== 'HEAD-ON') {
      ann.push(`Gun: high-aspect snapshot (AA=${pyFmt(avgFireAa, 0, false)}°) — outside an easy solution; needs big lead or reposition to a better angle. [AT-38B 4-11, 8-4; Shaw pp.7-24]`);
    }
    if (reg === 'GUN TRACKING' && daveHit && !oppHit)
      ann.push('ERROR: lost the gun exchange — you were the turning target. Use vertical dispersion, not a flat turn fight. [AT-38B ch5]');
  }
  return ann;
}
// doctrine.py:131-160 VERBATIM — transition verdict (empty string => omitted/null).
function transitionVerdict(prevReg, newReg, cf, ctx) {
  const [fb, fa] = cf;
  const dspd = mean(fa, 'spd') - mean(fb, 'spd'), drng = mean(fa, 'rng') - mean(fb, 'rng');
  const spd = mean(fa, 'spd');
  // v16.4.3 (Gemini §4): opponent energy over the INCOMING window's own time range —
  // reusing the full-segment oppAlt/oppSpd skewed verdicts on long segments.
  const oT = ctx.O.t;
  let olo = 0; while (olo < oT.length && oT[olo] < fa[0].t) olo++;
  let ohi = olo; while (ohi < oT.length && oT[ohi] <= fa[fa.length - 1].t) ohi++;
  if (ohi <= olo) { const oi = atNearest(oT, fa[0].t); olo = oi; ohi = oi + 1; }
  let oSpFa = 0, oAltFa = 0; for (let k = olo; k < ohi; k++) { oSpFa += ctx.O.spd[k]; oAltFa += ctx.O.pos[k][1]; }
  oSpFa /= (ohi - olo); oAltFa /= (ohi - olo);
  const daveEs = es(mean(fa, 'alt'), spd), oppEs = es(oAltFa, oSpFa);
  const losing = daveEs < oppEs - 60;
  if (newReg === 'DISENGAGE/TRANSIT' || newReg === 'TRANSIT') { // v10 §4.1 exact
    if (drng > 400 && !losing) return "VERDICT: CORRECT disengagement — you held the energy/speed advantage, so extending to break is the advantaged fighter's tool (extend, pitch back by design). [Shaw p144/p181]";
    if (drng > 400 && losing) return "VERDICT: QUESTIONABLE — you broke off while energy-DISadvantaged; extension is the advantaged fighter's tool, so running here can get you caught. [Shaw]";
  }
  if (newReg.indexOf('VERTICAL') >= 0 && dspd < -10) return "VERDICT: SUSPECT — transitioned to vertical while bleeding speed; without an energy payoff this gifts height/position. [AT-38B 3-9]";
  // v16: 2-CIRCLE ONLY — the old TURN/CIRCLE match slapped 265 bogus "below corner
  // speed" verdicts on slow 1-circle entries, where the tight radius WINS (Shaw Ch.4).
  if (newReg.indexOf('2-CIRCLE') >= 0
      && tasToIas(spd, mean(fa, 'alt')).iasMs < (ctx.jetPeak || 460 * 0.5144) * 0.85) return "VERDICT: SUSPECT — entered a two-circle rate fight below corner speed; you'll lose the sustained-turn contest. [Shaw ch2]";
  if (newReg.indexOf('GUN') >= 0) return "VERDICT: transitioned into a gun solution — verify lead/aspect before committing (Rule of 45s if fast/close). [AT-38B 4-2, 4-11]";
  return "";
}

// regime.py:101-124 VERBATIM — transition cause (physics layer; verdict added separately).
function transitionCause(fb, fa) {
  // v7 §2.5: fb/fa are the LAST 2.5 s / FIRST 2.5 s windows by timestamp (caller);
  // causes are plain geometry phrases, unit-free; null when nothing meaningful
  // shifted (v6 printed "marginal reclassification" on 15/16 transitions because it
  // compared 3 samples ≈ 0.66 s — nothing crossed its threshold).
  const m = (fs, k) => (fs.length ? mean(fs, k) : 0);
  const d = {}; for (const k of ['rng', 'spd', 'alt', 'aa', 'closure', 'turnAlign']) d[k] = m(fa, k) - m(fb, k);
  const fire = x => (x.dave_firing != null ? x.dave_firing : x.firing);
  const fireOn = fa.some(fire) && !fb.some(fire), fireOff = fb.some(fire) && !fa.some(fire);
  const causes = [];
  if (Math.abs(d.rng) > 400) causes.push(d.rng > 0 ? 'range opened' : 'range closed');
  if (Math.abs(d.closure) > 60) causes.push(d.closure > 0 ? 'closure accelerated' : 'closure bled off');
  if (m(fb, 'turnAlign') * m(fa, 'turnAlign') < 0
      && Math.abs(m(fb, 'turnAlign')) > 0.2 && Math.abs(m(fa, 'turnAlign')) > 0.2)
    causes.push('turn sense flipped (1-circle ↔ 2-circle)');
  // v16.4.3 (Gemini §3): "behind" needs TAIL geometry, not an aa crossing — a
  // 55°→70° beam drift used to read "bandit got behind you" while he was in front.
  const ownBehindBefore = m(fb, 'aa') <= 60 && m(fb, 'da') < 60;
  const ownBehindAfter  = m(fa, 'aa') <= 60 && m(fa, 'da') < 60;
  const oppBehindBefore = m(fb, 'oa') < 60 && m(fb, 'da') > 120;
  const oppBehindAfter  = m(fa, 'oa') < 60 && m(fa, 'da') > 120;
  if (!ownBehindBefore && ownBehindAfter) causes.push('you moved behind the bandit');
  if (!oppBehindBefore && oppBehindAfter) causes.push('bandit got behind you');
  if (Math.abs(d.spd) > 25) causes.push(d.spd > 0 ? 'speed gained' : 'speed bled off');
  if (Math.abs(d.alt) > 150) causes.push(d.alt > 0 ? 'altitude climbed' : 'altitude descended');
  if (fireOn) causes.push('gun solution acquired');
  if (fireOff) causes.push('gun solution lost / fire stopped');
  if (!causes.length) return null;
  return causes.slice(0, 3).join('; ');
}

function atNearest(ts, t) { let b = 0, bd = Infinity; for (let k = 0; k < ts.length; k++) { const dd = Math.abs(ts[k] - t); if (dd < bd) { bd = dd; b = k; } } return b; }

// Pair-aware build: classify {self, bandit} then attach verbatim annotations/stats/
// transitions. Byte-identical to the engine's parse_timeline(regime.run()) output.
export function buildTimeline(replayData, pair) {
  // v16.5.1: stale perspective key on replay switch (multi 'p2' -> 1v1) has no
  // keyframe array — return an empty timeline instead of throwing in trackFeatures.
  const kSelf = replayData.keyframes[pair.self], kBandit = replayData.keyframes[pair.bandit];
  if (!Array.isArray(kSelf) || !Array.isArray(kBandit)) return { segments: [], transitions: [] };
  const D = trackFeatures(kSelf), O = trackFeatures(kBandit);
  const selfLabel = labelFor(replayData, pair.self);
  const banditLabel = labelFor(replayData, pair.bandit);
  const killTs = (((replayData.ledger || {}).gun_kills) || []).map(k => k.t);
  const segs = segmentReplay(D, O, replayData.bullets, selfLabel, killTs);
  const daveEid = ((replayData.tracks || {})[pair.self] || {}).eid ?? (replayData.eids || {})[pair.self];
  const oppEid = ((replayData.tracks || {})[pair.bandit] || {}).eid ?? (replayData.eids || {})[pair.bandit];   // v16.4.4 §2: strict bandit attribution
  // v16: gun-hit vs CFIT split (33 POVs were credited enemy gun hits for terrain impacts)
  const { dmgGun, dmgCfit } = splitDamage(replayData, daveEid, oppEid, selfLabel, banditLabel, D, O);
  const selfVeh = vehFor(replayData, selfLabel), oppVeh = vehFor(replayData, banditLabel);
  const jetPeak = replayData.jet_peak != null ? replayData.jet_peak : jetPeakFor(replayData, selfLabel);
  // v16: post-merge lead-turn gain — sampled ~4 s into the next same-round segment
  // after a HEAD-ON exit; positive = you turned inside him out of the pass (AT-38B
  // 6-7; Shaw pp.74-77). null when no same-round follow-up exists.
  const mergeGain = new Map();
  for (let i = 0; i < segs.length; i++) {
    const sg = segs[i];
    if (sg.regime !== 'HEAD-ON') continue;
    const nx = segs[i + 1];
    if (!nx || nx.round !== sg.round || !nx.fs.length) continue;
    const targetT = sg.te_raw + 4.0;
    const pf = nx.fs.reduce((x, y) => Math.abs(y.t - targetT) < Math.abs(x.t - targetT) ? y : x, nx.fs[0]);
    mergeGain.set(sg, pf.oa - pf.da);
  }
  // v16.4.3 (Gemini §2): non-overlapping shot/hit ownership — adjacent segments sit
  // ~0.2 s apart, so the old ±0.5 s inSeg counted boundary bursts in BOTH (232/P2:
  // 93 vs 80 actual). Midpoint to the same-round neighbour; half-open when a
  // same-round next exists, closed at round end.
  const winOf = new Map();
  segs.forEach((sg, i) => {
    const pv = i > 0 ? segs[i - 1] : null, nx = segs[i + 1] || null;
    // v16.4.4 §2: clamp against ANY adjacent segment when the boundary is <1.0 s
    // (cross-round gaps left a ±0.5 s overlap — the 1/492 POV shot overcount).
    const ws = pv && (pv.round === sg.round || sg.ts_raw - pv.te_raw < 1.0) ? (pv.te_raw + sg.ts_raw) / 2 : sg.ts_raw - 0.5;
    const hasNx = !!(nx && (nx.round === sg.round || nx.ts_raw - sg.te_raw < 1.0));
    winOf.set(sg, { ws, we: hasNx ? (sg.te_raw + nx.ts_raw) / 2 : sg.te_raw + 0.5, incl: !hasNx });
  });
  const segments = [], transitions = [];
  let prev = null, prevEsD = null;
  for (const s of segs) {
    const avg = k => mean(s.fs, k);
    const win = winOf.get(s);   // v16.4.3: ownership window for this segment
    // Opponent energy reference = segment AVERAGE over [ts,te] (matches Dave's segment-avg es;
    // was midpoint point-sample). Scan mirrors regime.py bisect_left/bisect_right over O.t.
    let lo = 0; while (lo < O.t.length && O.t[lo] < s.ts_raw) lo++;
    let hi = lo; while (hi < O.t.length && O.t[hi] <= s.te_raw) hi++;
    if (hi <= lo) { const oi = atNearest(O.t, (s.ts_raw + s.te_raw) / 2); lo = oi; hi = oi + 1; }
    let ospd = 0, oalt = 0; for (let k = lo; k < hi; k++) { ospd += O.spd[k]; oalt += O.pos[k][1]; }
    ospd /= (hi - lo); oalt /= (hi - lo);
    const esD = es(avg('alt'), avg('spd')) - es(oalt, ospd);   // v8 §4.1: Es delta for onset/carryover tracking
    // v16.4.4 §1: shot ownership BEFORE doctrine — a gunnery card must never render
    // on a segment whose badge reads 0 fired (dave_firing bleeds ±0.5 s across boundaries).
    const inSeg = t => t >= win.ws && (win.incl ? t <= win.we : t < win.we);   // v16.4.3 §2
    const bl = (replayData.bullets || []).filter(b => inSeg(b.t));
    const selfShots = bl.filter(b => b.shooter === selfLabel).length;
    const oppShots = bl.length - selfShots;
    const ctx = { D, O, dmgGun, dmgCfit, daveEid, oppEid, ts: s.ts_raw, te: s.te_raw, oppSpd: ospd, oppAlt: oalt, jetPeak, selfShots,
                  prevRegime: (prev && prev.round === s.round) ? prev.regime : null, selfVeh, oppVeh,
                  postMergeGain: mergeGain.has(s) ? mergeGain.get(s) : null,
                  winStart: win.ws, winEnd: win.we, winIncl: win.incl };  // FULL-PRECISION ts/te (engine ctx uses unrounded merged bounds; a hit at te+.5 flips)
    if (prev && prev.round === s.round && s.regime !== prev.regime) {   // v16.4.3 §4: no cross-round transitions
      // v7 §2.5: compare the last 2.5 s of the outgoing round with the first 2.5 s
      // of the incoming one, BY TIMESTAMP (v6: slice(-3)/slice(0,3) ≈ 0.66 s).
      // v8 §1.4: prev/s are RAW segments — the fields are ts_raw/te_raw (v7 read
      // prev.te/s.ts = undefined -> NaN filter -> silent 1-frame fallback).
      const wfb = prev.fs.filter(x => x.t >= prev.te_raw - 2.5);
      const fb = wfb.length ? wfb : prev.fs.slice(-1);
      const wfa = s.fs.filter(x => x.t <= s.ts_raw + 2.5);
      const fa = wfa.length ? wfa : s.fs.slice(0, 1);
      const verdict = transitionVerdict(prev.regime, s.regime, [fb, fa], ctx);
      transitions.push({ t: s.start, from: prev.regime, to: s.regime, cause: transitionCause(fb, fa), verdict: verdict || null });
    }
    const annotations = segmentDoctrine(s.regime, s.fs, avg, ctx);
    // v7 §2.6: hitsTaken = damage ON you, hitsLanded = damage ON the bandit (v6's
    // selfHits/oppHits read inverted in the gun badge).
    // v16: gun-only damage — CFIT never reads as a gun hit in the badge either
    const hitsTaken = (dmgGun[daveEid] || []).filter(inSeg).length;
    const hitsLanded = (dmgGun[oppEid] || []).filter(inSeg).length;   // v16.4.4 §2: strict bandit eid
    segments.push({ start: s.start, end: s.end, regime: s.regime, annotations, posture: s.posture,
      plane: s.plane, selfShots, oppShots, hitsTaken, hitsLanded,
      stats: { spd_ms: pyRound(avg('spd'), 0), spd_kt: pyRound(tasToIas(avg('spd'), avg('alt')).iasKt, 0), alt: pyRound(avg('alt'), 0), // v11: IAS
        rng: pyRound(avg('rng'), 0), da: pyRound(avg('da'), 0), oa: pyRound(avg('oa'), 0),
        turn: pyRound(avg('turn'), 1), oturn: pyRound(avg('oturn'), 1), pr: pyRound(avg('prate'), 1),
        roll: pyRound(avg('droll'), 0),
        // v6 §3.2 raw fields: COACH computes Es deltas from THESE, never regex-scrapes
        // annotation text (the '-80..+120 m' gap used to render 'Energy vs Bandit: -').
        peak_ms: jetPeak, opp_spd_ms: ospd, opp_alt: oalt } });
    // v8 §4.1 energy_bleed_onset: mark whether the energy_disadv finding is a NEW
    // onset (prev not disadvantaged, or worsened > 450 m) vs an ongoing carryover.
    const esCarryover = annotations.some(a => a.indexOf('energy disadvantage') >= 0)
      && !(prevEsD == null || prevEsD >= -80 || esD < prevEsD - 450);
    prevEsD = esD;
    segments[segments.length - 1].esDelta = pyRound(esD, 1);
    segments[segments.length - 1].esCarryover = esCarryover;
    prev = s;
  }
  return { segments, transitions };
}

// Attach to replayData.timeline (the caller assigns it to state.data). Subscribes to
// perspective onChange ONE-DIRECTIONALLY: switch rebuilds for the chosen pair (item 7
// analysis half). currentData lets the subscription re-run without an app import.
let currentData = null;
// v7 §2.6: APP.loadReplay() calls setCurrentData so the perspective subscription
// below recomputes the timeline on bundled replays (currentData stayed null there,
// so flipping `View as:` did nothing on demos).
export function setCurrentData(data) { currentData = data; }
export function computeAndAttach(replayData) {
  currentData = replayData;
  // v16.5 (addendum): multi-aircraft replays carry NO 1v1 doctrine — the engine
  // pair analysis does not describe an 8-ship lobby. segments stay [] and the
  // Coach/Lessons panels render the lobby scoreboard + kill feed instead.
  if (replayData && replayData._oneVOne === false) return null;
  const per = getPerspective();
  const tl = buildTimeline(replayData, { self: per.self, bandit: per.bandit });
  replayData.timeline = Object.assign({}, replayData.timeline, tl, { schema: 10 }); // v16.4.4: gun-card ownership gate + strict eid damage recompute caches
  return tl;
}
// One-directional subscription: a perspective switch rebuilds doctrine for the chosen
// pair (item 7 analysis half). doctrine-engine imports perspective's subscribe; perspective
// never imports doctrine-engine -> no ESM cycle.
onPerspectiveChange(() => { if (currentData) computeAndAttach(currentData); });