// VFM Debrief v6 doctrine-engine gate — REPLACES the F4-i/F4-ii oracle parity suite.
// v6 (Gemini spec §2-§3) supersedes the v1 Python engine: classification parity against
// regime.py is obsolete BY DESIGN. What survives is invariant: the annotation TEXT
// generator (segmentDoctrine) is still the verbatim doctrine strings, now driven by v6
// segments — tested here for verbatim vocabulary, ballistic-lead fix, GUN TRACKING
// relabel, energy stats, and schema stamping.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTimeline, computeAndAttach, JET_PEAK_MS, KT } from '../static/doctrine-engine.js';
import { parseFinding } from '../static/coach.js';
import { trackFeatures, segmentReplay, ballisticAim } from '../static/regime.js';

const CACHE = '/workspace/vfm-replay/ui/cache/replays';
const PREFIXES = /^(WARNING|NOTE|OK|ERROR|Gun|Scissors|Rule of 45s:)/;

const d141 = JSON.parse(readFileSync(`${CACHE}/replay141.json`, 'utf8'));
const d194 = JSON.parse(readFileSync(`${CACHE}/replay194.json`, 'utf8'));

test('buildTimeline on cached v6 replays: segments, annotations, stats all present', () => {
  for (const d of [d141, d194]) {
    const { segments, transitions } = buildTimeline(d, { self: 'dave', bandit: 'opponent' });
    assert.ok(segments.length > 3, `${d.__name}: only ${segments.length} segments`);
    for (const s of segments) {
      assert.ok(Array.isArray(s.annotations), `${d.__name}: seg ${s.start} annotations`);
      for (const a of s.annotations)
        assert.ok(PREFIXES.test(a), `non-verbatim annotation: ${a.slice(0, 40)}`);
      // v6 §3: raw energy stats so COACH never regex-scrapes warnings
      assert.ok(typeof s.stats.peak_ms === 'number' && typeof s.stats.opp_spd_ms === 'number');
      assert.ok(typeof s.selfShots === 'number' && typeof s.oppShots === 'number');
    }
    for (const tr of transitions) {
      // v7 §2.5: cause is a plain phrase or null (nothing meaningful shifted) —
      // "marginal reclassification" noise is gone for good
      assert.ok(tr.cause == null || (typeof tr.cause === 'string' && tr.cause.length > 0), 'transition cause shape');
      assert.ok(!/marginal/i.test(tr.cause || ''), 'marginal reclassification noise (removed in v7)');
    }
  }
});
test('transitions never straddle the lethal kill round boundary (replay141)', () => {
  const { transitions } = buildTimeline(d141, { self: 'dave', bandit: 'opponent' });
  for (const tr of transitions)
    assert.ok(!(tr.t > 285.5 && tr.t < 287.0), `transition at kill: ${tr.t}`);
});
test('computeAndAttach stamps schema 10 and is idempotent-safe', () => {
  const d = JSON.parse(JSON.stringify(d194));
  delete d.timeline;
  computeAndAttach(d);
  assert.equal(d.timeline.schema, 10); // v16.4.4
  assert.ok(d.timeline.segments.length > 3);
});
test('v8: segments carry esDelta + esCarryover (energy onset tracking)', () => {
  for (const d of [d141, d194]) {
    const { segments } = buildTimeline(d, { self: 'dave', bandit: 'opponent' });
    for (const s of segments) {
      assert.equal(typeof s.esDelta, 'number', `esDelta on seg ${s.start}`);
      assert.equal(typeof s.esCarryover, 'boolean', `esCarryover on seg ${s.start}`);
    }
  }
});
test('v8 §1.4: 2.5s transition windows produce real causes (te_raw/ts_raw fix)', () => {
  // v7 read prev.te/s.ts (undefined) -> NaN window -> 1-frame fallback. The window
  // must now actually span 2.5s: replay194 has regime changes with geometry shifts.
  const { transitions } = buildTimeline(d194, { self: 'dave', bandit: 'opponent' });
  assert.ok(transitions.length > 0, 'replay194 has transitions');
  assert.ok(transitions.some(tr => tr.cause != null), 'at least one real cause phrase');
});
test('GUN TRACKING relabel + ballistic-lead annotation on synthetic crossing shot', () => {
  // Dave flies +x at 200 m/s through y=2000; bandit crosses +z at 600 m offset.
  // Sustained Dave fire 20-25 s → GUN TRACKING; da ~9° vs reqLead ~9-10° → lead call
  // must come from ballistic math, never HCA (v1 bug: every deflection shot read
  // "UNDER-leading" because da 12-19° < hca 70-110°).
  // parallel tracks, 600 m apart, both noses +z (crabbed): rng stays 600 through the
  // burst, da=90 vs reqLead=0 -> deterministic OVER-leading call
  const D = [], O = [], bullets = [];
  for (let k = 0; k < 140; k++) {
    const t = k * 0.2;
    D.push([t, 200 * t, 2000, 0, 200, 0, 0, 0, 0, 0, 1]);
    O.push([t, 600 + 200 * t, 2000, 0, 200, 0, 0, 0, 0, 0, 1]);
  }
  for (let t = 20; t < 25; t += 0.4) bullets.push({ t, shooter: 'Dave' });
  const Df = trackFeatures(D), Of = trackFeatures(O);
  const segs = segmentReplay(Df, Of, bullets, 'Dave', []);
  const gun = segs.find(s => s.regime === 'GUN TRACKING');
  assert.ok(gun, 'no GUN TRACKING segment produced');
  // run the full pipeline on synthetic data by injecting the segments
  const data = { keyframes: { dave: D, opponent: O }, bullets, ledger: { gun_kills: [] },
    tracks: { dave: { label: 'Dave' }, opponent: { label: 'Bandit' } },
    timeline: { header: {}, segments: segs, transitions: [], rounds: [] } };
  const { segments } = buildTimeline(data, { self: 'dave', bandit: 'opponent' });
  const g = segments.find(s => s.regime === 'GUN TRACKING');
  assert.ok(g && g.annotations.length, 'gun segment has no annotation');
  const txt = g.annotations.join(' ');
  assert.ok(/Gun: deflection shot \(AA=/.test(txt), `lead call missing: ${txt.slice(0, 80)}`);
  assert.ok(/matches ballistic lead|UNDER-leading|OVER-leading/.test(txt), 'no lead verdict');
  assert.ok(!/hca/.test(txt), 'lead text still references hca');
  // ballistic lead itself: 90° crossing at ~600 m, 150 m/s target ≈ 6-13°
  const lead = ballisticAim([0, 2000, 0], [230, 0, 0], [600, 2000, 50], [0, 0, 150]);
  assert.ok(lead > 5 && lead < 20, `lead ${lead}`);
});
test('energy cue uses raw stats, not warning scraping (COACH contract)', () => {
  const { segments } = buildTimeline(d141, { self: 'dave', bandit: 'opponent' });
  const withEnergy = segments.filter(s => s.stats.peak_ms != null && s.stats.opp_spd_ms != null);
  assert.ok(withEnergy.length > 3, 'segments missing raw energy stats');
  const s = withEnergy[0];
  const dEs = Math.sqrt(s.stats.peak_ms ** 2 + (1200 - s.stats.opp_alt) * 9.81)
          - Math.sqrt(s.stats.opp_spd_ms ** 2 + s.stats.opp_alt * 9.81);
  assert.ok(Number.isFinite(dEs), 'Es delta not computable from stats');
});
test('null-omission invariant: zero-hit segments get no fabricated verdict text', () => {
  // v1 gate carried over: segments without hits must not invent gun verdicts
  for (const d of [d141, d194]) {
    const { segments } = buildTimeline(d, { self: 'dave', bandit: 'opponent' });
    for (const s of segments) {
      if (!s.selfShots) {   // v7: selfShots lives on the segment, not stats (v6 typo was vacuous)
        assert.ok(!s.annotations.some(a => a.startsWith('Gun:')), 'gun verdict without firing');
      }
    }
  }
});

// ---- v16 regression gates (Gemini 247-replay audit fixes) ----
test('v16: T-15 corner peak is 485 kt IAS (not the 540 TAS leftover)', () => {
  assert.equal(JET_PEAK_MS[0], 485 * KT);
  assert.equal(JET_PEAK_MS[1], 460 * KT);
  assert.equal(JET_PEAK_MS[2], 445 * KT);
});
test('v16: zero dropped findings — every annotation maps 1:1 to a COACH rule (both POVs)', () => {
  for (const d of [d141, d194]) {
    for (const pair of [{ self: 'dave', bandit: 'opponent' }, { self: 'opponent', bandit: 'dave' }]) {
      const { segments } = buildTimeline(d, pair);
      for (const s of segments) for (const a of s.annotations || []) {
        const f = parseFinding(a);
        assert.notEqual(f.id, 'generic', `${d.__name || ''} ${pair.self}: DROPPED -> ${a.slice(0, 80)}`);
      }
    }
  }
});
test('v16: CFIT separation — bullet-less hit is terrain, not a gun hit', () => {
  const IDENT = [0, 0, 0, 1];
  const kf = (t, z) => [t, 0, 2000, z, 0, 0, 200, ...IDENT];
  const base = () => ({
    keyframes: { dave: Array.from({ length: 9 }, (_, i) => kf(8 + i * 0.5, i * 100)),
                 opponent: Array.from({ length: 9 }, (_, i) => kf(8 + i * 0.5, 600 + i * 100)) },
    tracks: { dave: { eid: 0, label: 'Dave' }, opponent: { eid: 1, label: 'Bandit' } },
    eids: {}, bullets: [],
    ledger: { players: [{ name: 'Dave', vehicle: 1 }, { name: 'Bandit', vehicle: 1 }], gun_kills: [] },
    timeline: { header: { dave_label: 'Dave', opp_label: 'Bandit' } },
  });
  // no bullet anywhere near the hit -> CFIT: hitsTaken stays 0, deck-impact card fires
  const dCfit = base();
  dCfit.hits = [{ t: 10.0, targetId: 0 }];
  const c = buildTimeline(dCfit, { self: 'dave', bandit: 'opponent' });
  const segs = c.segments.filter(s => s.start - 0.5 <= 10 && 10 <= s.end + 0.5);
  assert.ok(segs.length >= 1, 'segment covers the hit');
  assert.equal(segs.reduce((a, s) => a + s.hitsTaken, 0), 0, 'CFIT never counts as a gun hit');
  assert.ok(segs.some(s => (s.annotations || []).some(a => /deck\/terrain impact/.test(a))), 'cfit_deck fires');
  // attacker fired 0.2 s before the hit -> combat gun hit: badge counts, no CFIT card
  const dGun = base();
  dGun.hits = [{ t: 10.0, targetId: 0 }];
  dGun.bullets = [{ t: 9.8, shooter: 'Bandit' }];
  const g = buildTimeline(dGun, { self: 'dave', bandit: 'opponent' });
  const segsG = g.segments.filter(s => s.start - 0.5 <= 10 && 10 <= s.end + 0.5);
  assert.equal(segsG.reduce((a, s) => a + s.hitsTaken, 0), 1, 'gun hit counted');
  assert.ok(!segsG.some(s => (s.annotations || []).some(a => /deck\/terrain impact/.test(a))), 'no CFIT card');
  assert.ok(segsG.some(s => (s.annotations || []).some(a => /^ERROR: hit/.test(a))), 'hit diagnostic fires');
});

// v16.4.3 (Gemini §2): ownership windows — every bullet belongs to AT MOST one
// segment; per-player shot sums on the bundled demos equal the exact counts.
test('ownership windows: selfShots sums equal exact bullet counts (232/P2=80, 255/P1=107)', () => {
  const r232 = JSON.parse(readFileSync(`${CACHE}/replay232.json`, 'utf8'));
  const tl232 = buildTimeline(r232, { self: 'opponent', bandit: 'dave' });
  const sum232 = tl232.segments.reduce((a, s) => a + (s.selfShots || 0), 0);
  const exact232 = r232.bullets.filter(b => b.shooter === r232.tracks.opponent.label).length;
  assert.equal(sum232, exact232);
  assert.equal(exact232, 80);
  const r255 = JSON.parse(readFileSync(`${CACHE}/replay255.json`, 'utf8'));
  const tl255 = buildTimeline(r255, { self: 'dave', bandit: 'opponent' });
  const sum255 = tl255.segments.reduce((a, s) => a + (s.selfShots || 0), 0);
  const exact255 = r255.bullets.filter(b => b.shooter === r255.tracks.dave.label).length;
  assert.equal(sum255, exact255);
  assert.equal(exact255, 107);
  // v16.4.4 §1: no gunnery card may render on a segment whose badge reads 0 fired
  for (const s of tl232.segments.concat(tl255.segments)) {
    if ((s.annotations || []).some(a => /gun/.test(a)))
      assert.ok(s.selfShots > 0, `gun card with 0 fired @ ${s.start}`);
  }
});
