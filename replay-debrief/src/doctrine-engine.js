// Timeline builder: cuts the duel into regimes (regime.js), collects what happened in it
// (tactics.js), and picks at most two findings per segment. Copy, citations and evidence
// live in findings.js. Pair-aware: buildTimeline(data, {self, bandit}) coaches whichever
// seat is passed as self. Pure, no DOM; perspective.js never imports this module.
import { trackFeatures, segmentReplay } from './regime.js';
import { tasToIas } from './render.js';
import { onPerspectiveChange, getPerspective } from './perspective.js';
import { detectEvents, fixShooters } from './tactics.js';
import { FINDINGS, renderFinding } from './findings.js';
import { TH } from './game-numbers.js';

// Stamped on every computed timeline; app.js and upload.js recompute anything older.
export const TIMELINE_SCHEMA = 12;
export const KT = 0.5144;
const G = 9.81, FT = 3.28084;
// Reference speeds for the live meter and the flight card. The measured sustained-turn
// curves are broad plateaus (game-numbers.js TURN_BAND), so no finding treats these as a
// sharp "corner speed".
export const JET_PEAK_MS = { 0: 485 * KT, 1: 460 * KT, 2: 445 * KT };
const JET_DEFAULT_PEAK = 460 * KT;
const REPEAT_S = 30;              // the same advice is not repeated within this time

const es = (alt, spd) => alt + spd * spd / (2 * G);
const mean = (fs, k) => (fs.length ? fs.reduce((a, x) => a + x[k], 0) / fs.length : 0);
const round = (x, dec) => { const f = 10 ** dec; return Math.round(x * f) / f || 0; };
function atNearest(ts, t) { let b = 0, bd = Infinity; for (let k = 0; k < ts.length; k++) { const dd = Math.abs(ts[k] - t); if (dd < bd) { bd = dd; b = k; } } return b; }

function labelFor(data, k) {
  const tr = (data && data.tracks) || {}, hl = ((data && data.timeline) || {}).header || {};
  if (k === 'dave') return (tr.dave && tr.dave.label) || hl.dave_label || 'dave';
  return (tr.opponent && tr.opponent.label) || hl.opp_label || 'opponent';
}
function vehFor(data, label) {   // integer vehicle 0/1/2 (T-15/T-16/T-18) or null
  const norm = s => String(s == null ? '' : s).trim().toLowerCase(), lbl = norm(label);
  const players = ((data || {}).ledger || {}).players;       // upload: array; cache: keyed by name
  let v = null;
  if (Array.isArray(players)) v = players.find(p => p && norm(p.name) === lbl);
  else if (players) { const k = Object.keys(players).find(n => norm(n) === lbl); v = k != null ? players[k] : null; }
  const veh = v && v.vehicle;
  return (veh != null && JET_PEAK_MS[veh] != null) ? veh : null;
}

// Damage with the attacker's rounds in the air is a gun hit; anything else (terrain,
// wreckage, the aftermath of a kill) never counts as one. Third-party ids are ignored.
export function gunDamage(data, bullets, side) {
  const gun = { self: [], bandit: [], unexplained: [] };
  for (const h of (data.hits || [])) {
    const who = h.targetId === side.self.eid ? 'self' : h.targetId === side.bandit.eid ? 'bandit' : null;
    if (!who) continue;
    const from = who === 'self' ? side.bandit.label : side.self.label, T = side[who].track;
    const fired = bullets.some(b => b.shooter === from && h.t - 3.0 <= b.t && b.t <= h.t + 0.1);
    if (fired && T.pos[atNearest(T.t, h.t)][1] > 15) gun[who].push(h.t);
    else if (!fired && who === 'self') gun.unexplained.push(h.t);
  }
  return gun;
}

// Findings that describe a whole turning segment rather than one moment.
function turnFindings(s, ctx) {
  const fs = s.fs, dur = s.te_raw - s.ts_raw, avg = k => mean(fs, k), out = [];
  if (fs.length < 4) return out;
  const edge = fs.length >= 10 ? 5 : 2, adv = list => mean(list, 'oa') - mean(list, 'da');
  const gained = adv(fs.slice(-edge)) - adv(fs.slice(0, edge));
  const kt = tasToIas(avg('spd'), avg('alt')).iasKt, gap = kt - tasToIas(ctx.oppSpd, ctx.oppAlt).iasKt;
  const turn = avg('turn'), oturn = avg('oturn');
  const add = (id, d) => out.push({ id, t: s.ts_raw, d: Object.assign({ secs: dur, kt, turn, oturn }, d) });
  if (/2-CIRCLE/.test(s.regime)) {
    if (dur >= 5 && oturn - turn >= TH.RATE_GAP_DPS && gained < 0)
      add('rate_losing', { veh: ctx.selfVeh, oveh: ctx.oppVeh, g: avg('gLoad'), og: ctx.oppG });
    else if (dur >= 8 && turn - oturn >= TH.RATE_GAP_DPS && gained > 0) add('rate_winning', {});
    else if (dur >= 22 && Math.abs(turn - oturn) < 1.2 && Math.abs(gained) < 20) add('lufbery', {});
  } else if (/1-CIRCLE/.test(s.regime) && dur >= 4 && gap >= TH.SPEED_GAP_KT && gained <= -20)
    add('one_circle_fast', { gap, lost: -gained });
  return out;
}

// At most two findings per segment: the biggest problem, plus either a second problem on a
// different topic or the hits you landed. Praise only stands where nothing went wrong, so a
// segment never says "well done" and "you got this wrong" about the same thing.
function pickFindings(events, shown) {
  const best = new Map();
  for (const e of events) {                       // one entry per id: the worst instance
    const o = best.get(e.id);
    if (!o || (e.d.hits || 0) > (o.d.hits || 0)) best.set(e.id, e);
  }
  if (best.has('gun_hits')) for (const id of [...best.keys()]) if (id !== 'gun_hits' && FINDINGS[id].topic === 'gun') best.delete(id);
  const fresh = [...best.values()].filter(e => FINDINGS[e.id].sev === 'error' || e.id === 'gun_hits'
    || !(e.t - shown.get(e.id) < REPEAT_S));
  fresh.sort((a, b) => FINDINGS[b.id].impact - FINDINGS[a.id].impact || a.t - b.t);
  const bad = fresh.filter(e => FINDINGS[e.id].sev !== 'ok'), good = fresh.filter(e => FINDINGS[e.id].sev === 'ok');
  const pick = bad.slice(0, 1), second = bad.find(e => pick[0] && FINDINGS[e.id].topic !== FINDINGS[pick[0].id].topic);
  const hits = good.find(e => e.id === 'gun_hits');
  if (!pick.length) pick.push(...good.slice(0, 1));
  else if (hits) pick.push(hits);
  else if (second) pick.push(second);
  for (const e of pick) shown.set(e.id, e.t);
  return pick;
}

// Leaving the fight is the only transition with a clear right and wrong: it needs an energy
// lead, because the jet with less energy gets run down (AT-38B 4-13).
function transitionVerdict(newReg, before, after, O) {
  if (newReg !== 'DISENGAGE/TRANSIT' || mean(after, 'rng') - mean(before, 'rng') <= 400) return null;
  const j = atNearest(O.t, after[0].t);
  const lead = (es(mean(after, 'alt'), mean(after, 'spd')) - es(O.pos[j][1], O.spd[j])) * FT;
  if (lead >= 0) return 'Good time to leave: you opened the range with at least as much energy as him. [AT-38B 4-13] [doctrine only]';
  if (lead <= -TH.ENERGY_FT) return 'Risky time to leave: you opened the range with much less energy than him, so he can run you down. [AT-38B 4-13] [doctrine only]';
  return null;
}

// Plain phrases for what changed between the last and first 2.5 s of two segments.
function transitionCause(fb, fa) {
  const m = (fs, k) => mean(fs, k), d = {};
  for (const k of ['rng', 'spd', 'alt', 'closure']) d[k] = m(fa, k) - m(fb, k);
  const fire = x => x.dave_firing;
  const causes = [];
  if (Math.abs(d.rng) > 400) causes.push(d.rng > 0 ? 'range opened' : 'range closed');
  if (Math.abs(d.closure) > 60) causes.push(d.closure > 0 ? 'closure accelerated' : 'closure bled off');
  const sb = m(fb, 'turnAlign'), sa = m(fa, 'turnAlign');
  if (sb * sa < 0 && Math.abs(sb) > 0.2 && Math.abs(sa) > 0.2) causes.push('turn sense flipped (1-circle ↔ 2-circle)');
  // "behind" needs tail geometry, not just an aspect crossing
  const own = fs => m(fs, 'aa') <= 60 && m(fs, 'da') < 60, opp = fs => m(fs, 'oa') < 60 && m(fs, 'da') > 120;
  if (!own(fb) && own(fa)) causes.push('you moved behind the bandit');
  if (!opp(fb) && opp(fa)) causes.push('bandit got behind you');
  if (Math.abs(d.spd) > 25) causes.push(d.spd > 0 ? 'speed gained' : 'speed bled off');
  if (Math.abs(d.alt) > 150) causes.push(d.alt > 0 ? 'altitude climbed' : 'altitude descended');
  if (fa.some(fire) && !fb.some(fire)) causes.push('gun solution acquired');
  if (fb.some(fire) && !fa.some(fire)) causes.push('gun solution lost / fire stopped');
  return causes.length ? causes.slice(0, 3).join('; ') : null;
}

export function buildTimeline(replayData, pair) {
  // a stale perspective key on replay switch has no keyframe array: empty timeline, no throw
  const kSelf = replayData.keyframes[pair.self], kBandit = replayData.keyframes[pair.bandit];
  if (!Array.isArray(kSelf) || !Array.isArray(kBandit)) return { segments: [], transitions: [], events: [] };
  const D = trackFeatures(kSelf), O = trackFeatures(kBandit);
  const eidOf = k => ((replayData.tracks || {})[k] || {}).eid ?? (replayData.eids || {})[k];
  const side = { self: { eid: eidOf(pair.self), label: labelFor(replayData, pair.self), track: D },
                 bandit: { eid: eidOf(pair.bandit), label: labelFor(replayData, pair.bandit), track: O } };
  const selfLabel = side.self.label;
  const bullets = replayData._shootersFixed ? replayData.bullets
    : fixShooters(replayData.bullets, D, O, selfLabel, side.bandit.label);
  const killTs = (((replayData.ledger || {}).gun_kills) || []).map(k => k.t);
  const segs = segmentReplay(D, O, bullets, selfLabel, killTs);
  const gun = gunDamage(replayData, bullets, side);
  const selfVeh = vehFor(replayData, selfLabel), oppVeh = vehFor(replayData, side.bandit.label);
  const jetPeak = replayData.jet_peak != null ? replayData.jet_peak : selfVeh != null ? JET_PEAK_MS[selfVeh] : JET_DEFAULT_PEAK;
  const byTime = (a, b) => a.t - b.t;
  const found = detectEvents({ D, O, hitsOn: gun.self, hitsBy: gun.bandit, crashes: gun.unexplained,
    shots: bullets.filter(b => b.shooter === selfLabel).sort(byTime),
    oshots: bullets.filter(b => b.shooter === side.bandit.label).sort(byTime) });
  // a crash ends the usable track, so it can fall just after the last segment: keep it there
  const end = segs.length ? segs[segs.length - 1].te_raw : 0;
  for (const e of found) if (e.id === 'cfit_deck' && e.t > end && e.t < end + 8) e.t = end;

  // every shot, hit and event belongs to exactly one segment: windows meet halfway between
  // neighbours (half-open), and close 0.5 s past the end of a round
  const near = (a, b) => b && (b.round === a.round || Math.abs(b.ts_raw - a.te_raw) < 1 || Math.abs(a.ts_raw - b.te_raw) < 1);
  const segments = [], transitions = [], events = [];
  let prev = null, prevEsD = null, shown = new Map();
  segs.forEach((s, i) => {
    const pv = segs[i - 1], nx = segs[i + 1], avg = k => mean(s.fs, k);
    const ws = near(s, pv) ? (pv.te_raw + s.ts_raw) / 2 : s.ts_raw - 0.5;
    const we = near(s, nx) ? (s.te_raw + nx.ts_raw) / 2 : s.te_raw + 0.5;
    const inSeg = t => t >= ws && (near(s, nx) ? t < we : t <= we);
    if (!prev || prev.round !== s.round) shown = new Map();

    let lo = 0; while (lo < O.t.length && O.t[lo] < s.ts_raw) lo++;
    let hi = lo; while (hi < O.t.length && O.t[hi] <= s.te_raw) hi++;
    if (hi <= lo) { lo = atNearest(O.t, (s.ts_raw + s.te_raw) / 2); hi = lo + 1; }
    let ospd = 0, oalt = 0, og = 0;
    for (let k = lo; k < hi; k++) { ospd += O.spd[k]; oalt += O.pos[k][1]; og += O.gLoad[k]; }
    ospd /= hi - lo; oalt /= hi - lo; og /= hi - lo;

    const here = found.filter(e => inSeg(e.t))
      .concat(turnFindings(s, { oppSpd: ospd, oppAlt: oalt, oppG: og, selfVeh, oppVeh })).sort(byTime);
    events.push(...here);
    const picked = pickFindings(here, shown);

    if (prev && prev.round === s.round && s.regime !== prev.regime) {
      const wb = prev.fs.filter(x => x.t >= prev.te_raw - 2.5), wa = s.fs.filter(x => x.t <= s.ts_raw + 2.5);
      const fb = wb.length ? wb : prev.fs.slice(-1), fa = wa.length ? wa : s.fs.slice(0, 1);
      transitions.push({ t: s.start, from: prev.regime, to: s.regime, cause: transitionCause(fb, fa),
        verdict: transitionVerdict(s.regime, fb, fa, O) });
    }
    const shotsIn = bullets.filter(b => inSeg(b.t)), selfShots = shotsIn.filter(b => b.shooter === selfLabel).length;
    const esD = es(avg('alt'), avg('spd')) - es(oalt, ospd);
    segments.push({ start: s.start, end: s.end, regime: s.regime, posture: s.posture, plane: s.plane,
      annotations: picked.map(e => renderFinding(e.id, e.d)), findings: picked.map(e => ({ id: e.id, t: round(e.t, 1) })),
      selfShots, oppShots: shotsIn.length - selfShots,
      hitsTaken: gun.self.filter(inSeg).length, hitsLanded: gun.bandit.filter(inSeg).length,
      stats: { spd_ms: round(avg('spd'), 0), spd_kt: round(tasToIas(avg('spd'), avg('alt')).iasKt, 0), alt: round(avg('alt'), 0),
        rng: round(avg('rng'), 0), da: round(avg('da'), 0), oa: round(avg('oa'), 0),
        turn: round(avg('turn'), 1), oturn: round(avg('oturn'), 1), pr: round(avg('prate'), 1), roll: round(avg('droll'), 0),
        peak_ms: jetPeak, opp_spd_ms: ospd, opp_alt: oalt },
      esDelta: round(esD, 1),
      esCarryover: esD * FT <= -TH.ENERGY_FT && prevEsD != null && prevEsD * FT <= -TH.ENERGY_FT });
    prevEsD = esD; prev = s;
  });
  return { segments, transitions, events };
}

// Attach to replayData.timeline. The perspective subscription re-runs it for the other seat.
let currentData = null;
export function setCurrentData(data) { currentData = data; }
export function computeAndAttach(replayData) {
  currentData = replayData;
  if (replayData && replayData._oneVOne === false) return null;   // lobbies carry no 1v1 coaching
  const per = getPerspective();
  // correct the shooter names once in the data itself, so tracers, scrub marks and the
  // coaching all agree on who fired
  const kd = (replayData.keyframes || {}).dave, ko = (replayData.keyframes || {}).opponent;
  if (!replayData._shootersFixed && Array.isArray(kd) && Array.isArray(ko)) {
    replayData.bullets = fixShooters(replayData.bullets, trackFeatures(kd), trackFeatures(ko),
      labelFor(replayData, 'dave'), labelFor(replayData, 'opponent'));
    replayData._shootersFixed = true;
  }
  const tl = buildTimeline(replayData, { self: per.self, bandit: per.bandit });
  replayData.timeline = Object.assign({}, replayData.timeline, tl, { schema: TIMELINE_SCHEMA, seat: per.self });
  return tl;
}
onPerspectiveChange(() => { if (currentData) computeAndAttach(currentData); });
