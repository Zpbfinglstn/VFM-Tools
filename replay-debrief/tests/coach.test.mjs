// v8 §3: live coach state + advantage meter — pure-module tests (coach.js imports
// only pure geometry/state leaves: cockpit geometry, render lerpKf, perspective).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTimeline } from '../src/doctrine-engine.js';
import { FINDINGS, renderFinding } from '../src/findings.js';
import { liveState, advantageMeter, telemetryRows, cardFor, outcomeAt, goalFor } from '../src/coach.js';
import { setPerspective } from '../src/perspective.js';
import { TH } from '../src/game-numbers.js';

const GUN_FT = TH.GUN_EFFECTIVE_FT;   // 5,000 ft: one gun range for coaching, HUD and live meter
import { corpusTest, loadCache } from './paths.mjs';

const d194 = loadCache('replay194');
const d141 = loadCache('replay141');

corpusTest('liveState: playhead telemetry is finite, in-envelope, perspective-aware', () => {
  const { segments } = buildTimeline(d194, { self: 'dave', bandit: 'opponent' });
  const seg = segments[Math.floor(segments.length / 2)];
  const mid = (seg.start + seg.end) / 2;
  const L = liveState(d194, mid, seg);
  assert.ok(L, 'liveState returns a state');
  for (const k of ['selfSpdKt', 'oppSpdKt', 'selfAltFt', 'rngFt', 'closureKt',
                   'selfG', 'selfAoaDeg', 'selfTurnRate', 'oppTurnRate',
                   'esDeltaFt', 'ataDeg', 'banditAtaDeg', 'aaDeg', 'angleGainDegS', 'selfPsFps'])
    assert.equal(typeof L[k], 'number', `${k} numeric`);
  assert.ok(L.rngFt > 0 && L.rngFt < 200000, `rng ${L.rngFt}`);
  assert.ok(L.selfSpdKt > 60 && L.selfSpdKt < 800, `spd ${L.selfSpdKt}`);
  assert.ok(L.ataDeg >= 0 && L.ataDeg <= 180, `ata ${L.ataDeg}`);
  assert.ok(L.aaDeg >= 0 && L.aaDeg <= 180, `aa ${L.aaDeg}`);
  // perspective flip changes whose speed we report
  setPerspective('opponent');
  const L2 = liveState(d194, mid, seg);
  setPerspective('dave');
  assert.notEqual(L2.selfSpdKt, L.selfSpdKt, 'flipped perspective reports the other jet');
});

corpusTest('advantageMeter: regime-driven status + bounded score + plain reason', () => {
  const { segments: s194 } = buildTimeline(d194, { self: 'dave', bandit: 'opponent' });
  const { segments: s141 } = buildTimeline(d141, { self: 'dave', bandit: 'opponent' });
  for (const [segs, data] of [[s194, d194], [s141, d141]]) {
    for (const seg of segs) {
      const mid = (seg.start + seg.end) / 2;
      const L = liveState(data, mid, seg);
      if (!L) continue;
      const m = advantageMeter(seg, L);
      assert.ok(m, `meter for ${seg.regime}`);
      assert.ok(m.score >= -1 && m.score <= 1, `score bounds ${m.score}`);
      assert.ok(typeof m.status === 'string' && m.status.length > 3, 'status text');
      assert.ok(typeof m.reason === 'string' && m.reason.length > 10, 'reason text');
      assert.ok(m.priority >= 1 && m.priority <= 4, `priority ${m.priority}`); // v9 §3.2
      // v9: P1/P2 preempt the regime label when the geometry is gun-relevant;
      // long-range OBFM falls through to P4 energy.
      const gunRelevant = L.rngFt < GUN_FT && L.ataDeg < 40 && L.aaDeg < 115;  // v16.4 P2 gate
      const pressing = L.rngFt >= GUN_FT && L.rngFt < 10500 && L.ataDeg < 30   // v16.4 P2 press
        && L.banditAtaDeg > 65 && L.closureKt > 40;
      // v10 §3.1: P1 expanded to three nose-aware bands
      const survival = L.rngFt < 3500 && L.banditAtaDeg < 25 && L.ataDeg > 90;
      const noseThreat = L.rngFt < GUN_FT && L.banditAtaDeg < 25 && L.ataDeg > L.banditAtaDeg + 15;
      const snapshot = L.rngFt < GUN_FT && L.banditAtaDeg < 25 && L.ataDeg <= 25;
      const p1 = survival || noseThreat || snapshot;
      if (pressing)
        assert.ok(/PRESSING IN/.test(m.status), `press status: ${m.status}`);
      if (/2-CIRCLE/.test(seg.regime) && !gunRelevant && !pressing && !p1)
        assert.ok(/RATE FIGHT|OUT-RATING/.test(m.status), `2C status: ${m.status}`);
      if (/OFFENSIVE PURSUIT|GUN TRACKING/.test(seg.regime))
        assert.ok(gunRelevant || pressing || p1
          ? /GUN SOLUTION LIVE|OVERSHOOT RISK|OFFENSIVE — PRESSING IN|IN HIS GUN CONE|BANDIT NOSE THREAT|HEAD-ON SNAPSHOT RISK/.test(m.status)
          : /ENERGY (ADVANTAGE|DEFICIT|EVEN)/.test(m.status),
          `OBFM status: ${m.status} (gunRelevant=${gunRelevant})`);
      if (/DEFENSIVE BREAK/.test(seg.regime))
        assert.ok(/GUN CONE|SPOILING|HOLDING|UNDER PRESSURE/.test(m.status), `DBFM status: ${m.status}`);
    }
  }
});

test('advantageMeter v9: survival threat preempts any regime (priority 1)', () => {
  const m = advantageMeter({ regime: '2-CIRCLE RATE FIGHT' },
    { rngFt: 2000, banditAtaDeg: 15, ataDeg: 120, aaDeg: 60, closureKt: 100,
      selfTurnRate: 10, oppTurnRate: 20, selfRadiusFt: 1000, oppRadiusFt: 1500,
      esDeltaFt: 500, angleGainDegS: 0, selfSpdKt: 400 });
  assert.equal(m.priority, 1);
  assert.equal(m.status, 'IN HIS GUN CONE');
  assert.ok(m.score <= -0.55, `survival score ${m.score}`);
});

test('advantageMeter v9: color honesty — LOSING/DEFICIT labels never score positive', () => {
  const m = advantageMeter({ regime: '2-CIRCLE' },
    { rngFt: 5000, banditAtaDeg: 90, ataDeg: 90, aaDeg: 90, closureKt: 0,
      selfTurnRate: 5, oppTurnRate: 25, selfRadiusFt: 2000, oppRadiusFt: 2000,
      esDeltaFt: 0, angleGainDegS: 0, selfSpdKt: 400 });
  assert.equal(m.status, 'LOSING RATE FIGHT');
  assert.ok(m.score <= -0.18, `losing score ${m.score}`);
  const e = advantageMeter({ regime: 'HEAD-ON' },
    { rngFt: 5000, banditAtaDeg: 90, ataDeg: 90, aaDeg: 90, closureKt: 0,
      selfTurnRate: 5, oppTurnRate: 5, selfRadiusFt: 2000, oppRadiusFt: 2000,
      esDeltaFt: 1000, angleGainDegS: 0, selfSpdKt: 400 });
  assert.equal(e.status, 'ENERGY ADVANTAGE');
  assert.equal(e.priority, 4);
  assert.ok(e.score >= 0.18, `energy score ${e.score}`);
});

corpusTest('telemetryRows: live grid has the v8 row set; segment fallback intact', () => {
  const { segments } = buildTimeline(d194, { self: 'dave', bandit: 'opponent' });
  const seg = segments[0];
  const L = liveState(d194, (seg.start + seg.end) / 2, seg);
  const rows = telemetryRows({ live: L });
  const labels = rows.map(r => r[0]);
  for (const want of ['Speed', 'Altitude', 'Distance', 'Turn Rate', 'Turn Radius',
                      'Load / AoA', 'Energy vs. Bandit', 'Nose / Aspect'])
    assert.ok(labels.includes(want), `live row ${want}`);
  const fallback = telemetryRows({ spdKt: 400, altFt: 10000, rngFt: 3000, ata: 30, aa: 90,
                                   esFt: -500, esAltFt: -200, esSpdKt: -30, peakKt: 460,
                                   closureKt: 50, turn: 12, oturn: 14, live: null });
  assert.ok(fallback.some(r => r[0] === 'Bandit Angle'), 'segment fallback keeps Bandit Angle');
});

test('phase goals: merge geometry matches Shaw p.78 / AT-38B 6-8, 6-10 and the replay evidence', () => {
  const { g } = goalFor('HEAD-ON', 'NEUTRAL');
  assert.match(g, /across his tail[^.]*two-circle/i);
  assert.match(g, /away from him[^.]*one-circle/i);
  assert.ok(!/don't trade head-on/.test(g), 'head-on bursts hit 42% in the corpus');
  assert.match(goalFor('DEFENSIVE BREAK', 'DEFENSE').g, /do not reverse/i);
  assert.match(goalFor('2-CIRCLE (rate)', '').g, /energy/i);          // AT-38B 6-10: an energy fight, won by turn rate
});
test('live speed hint uses the measured turn plateau, not a sharp corner speed', () => {
  const hint = (selfSpdKt, peakKt) => telemetryRows({ live: { selfSpdKt, peakKt, selfAltFt: 1, rngFt: 1, closureKt: 1, selfTurnRate: 1,
    oppTurnRate: 1, selfG: 1, selfAoaDeg: 1, esDeltaFt: 1, selfPsFps: 1, ataDeg: 1, aaDeg: 1 } })[0][2];
  assert.equal(hint(420, 460), 'in best-turn range');
  assert.match(hint(350, 460), /below best-turn range \(380-500 kt\)/);
  assert.equal(hint(350, 485), 'in best-turn range');                   // the T-15 curve is flat from 300 kt
  assert.match(hint(560, 460), /above best-turn range/);
});
test('v16.4.1: lift_misplaced card interpolates the engine value (no null)', () => {
  const a = 'WARNING: lift vector off bandit in rolling scissors \u2014 lift vector averaged 72\u00b0 off his flight path while losing angles; roll canopy-to-canopy going up and place your lift vector behind his tail at the apex. [Shaw pp.90-94; AT-38B 5-10]';
  const card = cardFor(a, {});
  assert.ok(card && !/null/.test(card.why), `why: ${card && card.why}`);
  assert.ok(card.why.includes('72\u00b0'), card.why);
});

corpusTest('outcomeAt: post-kill tail announces outcome; flips with perspective; null mid-fight', () => {
  const d255 = loadCache('replay255');
  const d232 = loadCache('replay232');
  const a = outcomeAt(d255, 35.0);
  assert.ok(a && a.won && a.isFinal && a.method === 'Gun', JSON.stringify(a));
  setPerspective('opponent');
  const b = outcomeAt(d255, 35.0);
  assert.ok(b && !b.won && b.isFinal, JSON.stringify(b));
  setPerspective('dave');
  assert.equal(outcomeAt(d255, 20.0), null);          // mid-fight — no outcome
  const c = outcomeAt(d232, 100.0);
  assert.ok(c && !c.won && c.isFinal, JSON.stringify(c));
  setPerspective('opponent');
  const e = outcomeAt(d232, 100.0);
  assert.ok(e && e.won && e.isFinal, JSON.stringify(e));
  setPerspective('dave');
});
test('live meter: the gun solution band ends at the measured gun range, not at the old 4,000 ft', () => {
  const live = rngFt => ({ rngFt, ataDeg: 10, banditAtaDeg: 150, aaDeg: 30, closureKt: 80, spdDeltaKt: 10, selfTurnRate: 10, oppTurnRate: 10, esDeltaFt: 0, selfPsFps: 0, angleGainDegS: 0 });
  assert.equal(TH.GUN_EFFECTIVE_FT, 5000);
  assert.equal(advantageMeter({ regime: 'OFFENSIVE PURSUIT' }, live(4900)).status, 'GUN SOLUTION LIVE');
  assert.match(advantageMeter({ regime: 'OFFENSIVE PURSUIT' }, live(5100)).status, /PRESSING IN/);
});
test('cardFor splits what happened from why it matters without losing or adding text', () => {
  const d = { rngFt: 3000, plane: 10, kt: 330, okt: 440, hits: 2, secs: 6, rounds: 20, missFt: 60, after: 2, angles: 40, lead: 5, gap: 60, lost: 40, turn: 12, oturn: 15, veh: 1, oveh: 0, g: 5, og: 6, ft: 5000 };
  for (const id of Object.keys(FINDINGS)) {
    const c = cardFor(renderFinding(id, d));
    assert.ok(c.what.length > 10 && c.reason.length > 10, id);
    assert.equal((c.what + ' ' + c.reason).toLowerCase(), c.why.toLowerCase(), id);
  }
});
test('outcomeAt can be asked about a named pair without touching the current seat', () => {
  const d = { timeline: { header: { dave_label: 'A', opp_label: 'B' }, segments: [{ start: 0, end: 30 }] }, ledger: { gun_kills: [{ t: 29, killer: 'B', victim: 'A' }] } };
  assert.equal(outcomeAt(d, 40).won, false);
  assert.equal(outcomeAt(d, 40, { selfLabel: 'B', banditLabel: 'A' }).won, true);
});

test('outcomeAt: the game verdict decides — a draw stays a draw, verdict beats the kill tally', () => {
  // v17 (review item 1): one shared rule with the library (resultFor) — the match
  // log verdict wins when the data carries it; kill/crash inference is the fallback.
  const players = { A: { name: 'A', team: 0, kills: 2, deaths: 1 }, B: { name: 'B', team: 1, kills: 1, deaths: 2 } };
  const mk = ledger => ({ timeline: { header: { dave_label: 'A', opp_label: 'B' }, segments: [{ start: 0, end: 30 }] }, ledger });
  // draw (replay27 pattern): the mutual kill must NOT announce a winner
  const dOut = outcomeAt(mk({ draw: true, players, gun_kills: [{ t: 29, killer: 'A', victim: 'B' }] }), 40);
  assert.equal(dOut.draw, true);
  assert.equal(dOut.won, null);
  // verdict beats the kills/deaths tally (replay15 pattern: A has more kills, but
  // the log says Bravo wins -> A lost; the old CFIT order inverted this)
  assert.equal(outcomeAt(mk({ winner: 'Bravo', players }), 40).won, false);
  assert.equal(outcomeAt(mk({ winner: 'Alpha', players }), 40).won, true);
  // no verdict anywhere: kill inference still announces the last killer, not a draw
  const noV = outcomeAt(mk({ gun_kills: [{ t: 29, killer: 'B', victim: 'A' }] }), 40);
  assert.equal(noV.won, false);
  assert.equal(noV.draw, false);
});

test('outcomeAt resolves anonymized bundle labels (Pilot 1/Pilot 2), not track keys', () => {
  const d = { timeline: { header: { end_t: 44, dave_label: 'Pilot 1', opp_label: 'Pilot 2' },
                          segments: [{ start: 0, end: 35.6 }] },
              tracks: { dave: { label: 'Pilot 1' }, opponent: { label: 'Pilot 2' } },
              ledger: { gun_kills: [{ t: 30.97, killer: 'Pilot 1', victim: 'Pilot 2', method: 'Gun' }] } };
  const a = outcomeAt(d, 35.0);
  assert.ok(a && a.won && a.isFinal, JSON.stringify(a));
  setPerspective('opponent');
  const b = outcomeAt(d, 35.0);
  assert.ok(b && !b.won && b.isFinal, JSON.stringify(b));
  setPerspective('dave');
});
