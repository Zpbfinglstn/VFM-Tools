// VFM Debrief v6 classifier gate — REPLACES the F4-i parity harness.
// The v1 Python-engine parity (JS == regime.py across 247 + 7 edges) is OBSOLETE by
// design: v6 (Gemini spec §2) supersedes the Shaw-verbatim v1 classifier with 3D
// turn-plane physics, sense-of-rotation 1C/2C, radius-normalised csepRatio, round
// splits, and a sliding-window majority filter. regime.py stays as the historical v1
// reference; v6 is validated by physics unit tests + corpus symptom tests (the eight
// audit complaints) instead of engine parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { trackFeatures, windowFeatures, classify, ballisticAim, segmentReplay, posture } from '../static/regime.js';

const CACHE = '/workspace/vfm-replay/ui/cache/replays';
const V7_LABELS = ['DISENGAGE/TRANSIT', 'HEAD-ON', 'OFFENSIVE PURSUIT', 'DEFENSIVE BREAK',
  'ROLLING SCISSORS', 'FLAT SCISSORS', '2-CIRCLE (rate)', '1-CIRCLE (radius)',
  'OBLIQUE / TRANSITION', 'VERTICAL / ZOOM', 'MANEUVERING', 'GUN TRACKING'];

// ---------------------------------------------------------------- ladder units
const base = { rng: 1500, da: 60, oa: 60, aa: 120, hca: 60, closure: 0, turn: 12, oturn: 12,
  turnAlign: null, csepRatio: null, planeTilt: 10, pitch: 0, pitchO: 0, prate: 0, prateO: 0,
  droll: 0, firing: false, dave_firing: false };
const f = (over) => Object.assign({}, base, over);

test('ladder: 1-CIRCLE fires on OPPOSITE rotational sense (v1 never fired it)', () => {
  assert.equal(classify(f({ turnAlign: -0.8, csepRatio: 0.4 }), false), '1-CIRCLE (radius)');
  // the v1 bug: csep >= 250m overrode sense — v6 normalises by radius, sense decides
  assert.equal(classify(f({ turnAlign: -0.8, csepRatio: 3.0 }), false), '1-CIRCLE (radius)');
});
test('ladder: 2-CIRCLE on same sense; OFFENSIVE PURSUIT owns the rear quarter (v7 §2.3)', () => {
  assert.equal(classify(f({ turnAlign: 0.8, csepRatio: 1.2 }), false), '2-CIRCLE (rate)');
  // dead-six park: da 30 / aa 40 / 1500 m — OBFM beats the neutral 1C/2C labels
  assert.equal(classify(f({ turnAlign: 0.8, csepRatio: 0.4, da: 30, aa: 40 }), false), 'OFFENSIVE PURSUIT');
  // and it ignores csepRatio entirely (v6 bug: 0.82 pushed it to 2-CIRCLE)
  assert.equal(classify(f({ turnAlign: 0.8, csepRatio: 3.0, da: 30, aa: 40 }), false), 'OFFENSIVE PURSUIT');
  // bandit owns MY rear quarter → DEFENSIVE BREAK
  assert.equal(classify(f({ rng: 1500, da: 150, oa: 20, turnAlign: 0.5 }), false), 'DEFENSIVE BREAK');
  // orthogonal hard turns → OBLIQUE / TRANSITION, not DISENGAGE/TRANSIT (v6 bug)
  assert.equal(classify(f({ rng: 2000, turn: 10, oturn: 10, turnAlign: 0.1 }), false), 'OBLIQUE / TRANSITION');
});
test('ladder: HEAD-ON needs opposite headings AND closure (no top-of-circle false HEAD-ON)', () => {
  assert.equal(classify(f({ rng: 2000, da: 20, oa: 20, hca: 150, closure: 100, turn: 0, oturn: 0 }), false), 'HEAD-ON');
  const apex = classify(f({ rng: 2000, da: 20, oa: 20, hca: 90, closure: 30, turn: 0, oturn: 0 }), false);
  assert.notEqual(apex, 'HEAD-ON');
});
test('ladder: hard 20°/s turns never drop into TRANSIT at 1900 m (complaint D)', () => {
  assert.notEqual(classify(f({ rng: 1900, turn: 20, oturn: 20, turnAlign: 0.9 }), false), 'DISENGAGE/TRANSIT');
  // v10 §4.2: hard turns never disengage at ANY range — only rng>4200 or idle turns do
  assert.notEqual(classify(f({ rng: 3300, turn: 20, oturn: 20, turnAlign: 0.9 }), false), 'DISENGAGE/TRANSIT');
  assert.equal(classify(f({ rng: 4500, turn: 20, oturn: 20, turnAlign: 0.9 }), false), 'DISENGAGE/TRANSIT');
});
test('ladder: scissors needs BOTH turning + genuine reversal; plane splits ROLLING/FLAT', () => {
  const sc = { rng: 800, turn: 10, oturn: 10, hca: 60, planeTilt: 10 };
  assert.notEqual(classify(f(Object.assign(sc, { turnAlign: null })), false), 'FLAT SCISSORS');
  assert.equal(classify(f(Object.assign(sc, { turnAlign: null })), true), 'FLAT SCISSORS');
  assert.equal(classify(f(Object.assign(sc, { planeTilt: 50, turnAlign: null })), true), 'ROLLING SCISSORS');
  // dead-six camped is NOT scissors
  assert.notEqual(classify(f({ rng: 800, turn: 10, oturn: 10, hca: 60, da: 150, oa: 20, aa: 160, turnAlign: null }), true), 'ROLLING SCISSORS');
});
test('ladder: VERTICAL/ZOOM only without matched circling; solo turn = MANEUVERING', () => {
  assert.equal(classify(f({ rng: 900, turn: 2, oturn: 2, pitch: 50, prate: 15, turnAlign: null }), false), 'VERTICAL / ZOOM');
  assert.equal(classify(f({ turnAlign: 0.9, csepRatio: 1.0 }), false), '2-CIRCLE (rate)'); // circling wins
  assert.equal(classify(f({ turn: 8, oturn: 2, turnAlign: null }), false), 'MANEUVERING');
});
test('posture strings unchanged (verbatim doctrine keys)', () => {
  assert.ok(posture(20, 150).startsWith('OFFENSE'));
  assert.ok(posture(150, 20).startsWith('DEFENSE'));
});

// ---------------------------------------------------------------- physics units
test('ballisticAim: ~0° required lead in pure pursuit, ~8° beam at 600 m (v6 measured ATA instead)', () => {
  const pursuit = ballisticAim([0, 0, 0], [200, 0, 0], [600, 0, 0], [200, 0, 0]);
  assert.ok(pursuit < 2, `pursuit lead ${pursuit}`);
  // crossing target: required lead 5-20° (NOT the 70-110° HCA v1/v6 used)
  const beam = ballisticAim([0, 0, 0], [230, 0, 0], [600, 0, 50], [0, 0, 150]);
  assert.ok(beam > 5 && beam < 20, `crossing lead ${beam}`);
});

function circleTrack(cx, cz, R, omega, t0, n, dt, yawSign) {
  // circular path in the x-z plane; omega>0 = θ increasing (turn axis -y per regime math)
  const kfs = [];
  for (let k = 0; k < n; k++) {
    const t = t0 + k * dt, th = omega * (t - t0);
    const px = cx + R * Math.cos(th), pz = cz + R * Math.sin(th);
    const vx = -R * omega * Math.sin(th), vz = R * omega * Math.cos(th);
    const yaw = Math.atan2(vx, vz) * yawSign;   // nose along the flight path
    const q = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
    kfs.push([t, px, 2000, pz, vx, 0, vz, q[0], q[1], q[2], q[3]]);
  }
  return kfs;
}
test('trackFeatures: 3D turn rate matches geometry at ALL pitches; turnAlign sign = sense', () => {
  const D = trackFeatures(circleTrack(0, 0, 700, 0.26, 0, 150, 0.2, 1));
  const i = 75;
  assert.ok(Math.abs(D.turn[i] - 0.26 * 180 / Math.PI) < 1.5, `turn ${D.turn[i]}`);
  assert.ok(D.radius[i] > 600 && D.radius[i] < 800, `radius ${D.radius[i]}`);
  assert.ok(D.planeTilt[i] < 5, `planeTilt ${D.planeTilt[i]}`);   // horizontal circle
  // opposite sense → turnAlign < -0.35; same sense → > +0.35
  const Oopp = trackFeatures(circleTrack(1400, 0, 700, -0.26, 0, 150, 0.2, -1));
  const Osame = trackFeatures(circleTrack(1400, 0, 700, 0.26, 0, 150, 0.2, 1));
  const wfOpp = windowFeatures(D, Oopp, i, [], null);
  const wfSame = windowFeatures(D, Osame, i, [], null);
  assert.ok(wfOpp.turnAlign < -0.35, `opposite sense align ${wfOpp.turnAlign}`);
  assert.ok(wfSame.turnAlign > 0.35, `same sense align ${wfSame.turnAlign}`);
  // csepRatio is radius-normalised: centres 1400 m apart, radii ~700 → ratio ~2
  assert.ok(wfOpp.csepRatio > 1.5 && wfOpp.csepRatio < 2.5, `csepRatio ${wfOpp.csepRatio}`);
});
test('body roll from quaternion increments: pure roll detected, pitch motion is not', () => {
  // pure rotation about body Z (nose) axis at 30°/s: q = (0, 0, sin(a/2), cos(a/2))
  const rollZ = [], pitchY = [];
  for (let k = 0; k < 20; k++) {
    const t = k * 0.2, a = 0.5236 * t;       // 30°/s
    rollZ.push([t, 0, 2000, 0, 200, 0, 0, 0, 0, Math.sin(a / 2), Math.cos(a / 2)]);
    pitchY.push([t, 0, 2000, 0, 200, 0, 0, 0, Math.sin(a / 2), 0, Math.cos(a / 2)]);
  }
  const T = trackFeatures(rollZ), P = trackFeatures(pitchY);
  assert.ok(Math.abs(T.droll[10] - 30) < 2, `body roll rate ${T.droll[10]}`);
  assert.ok(Math.abs(P.droll[10]) < 2, `pitch motion leaks into roll: ${P.droll[10]}`);
});

// ---------------------------------------------------------------- segmentation
test('segmentReplay: round split at lethal gun-kill — no segment straddles it', () => {
  const D = trackFeatures(circleTrack(0, 0, 700, 0.26, 0, 60, 0.2, 1)
    .concat(circleTrack(5000, 0, 700, 0.26, 12, 60, 0.2, 1)));  // teleport at t=12
  const O = trackFeatures(circleTrack(1400, 0, 700, -0.26, 0, 120, 0.2, -1));
  const segs = segmentReplay(D, O, [], 'Dave', [10]);
  for (const s of segs) assert.ok(!(s.start < 10 && s.end > 10.5), `straddles kill: ${s.start}-${s.end}`);
  assert.ok(segs.length >= 2, `expected round split, got ${segs.length}`);
});
test('segmentReplay: sustained fire in envelope relabels GUN TRACKING; short bursts do not', () => {
  const straight = (off) => { const k = [];
    for (let n = 0; n < 140; n++) k.push([n * 0.2, off + n * 0.2 * 200, 2000, 0, 200, 0, 0, 0, 0, 0, 1]);
    return k; };
  const D = trackFeatures(straight(0)), O = trackFeatures(straight(600));
  const longBurst = []; for (let t = 20; t < 25; t += 0.4) longBurst.push({ t, shooter: 'Dave' });
  const segs = segmentReplay(D, O, longBurst, 'Dave', []);
  assert.ok(segs.some(s => s.regime === 'GUN TRACKING'), 'no GUN TRACKING for 5 s of fire');
  const shortBurst = [{ t: 20.0, shooter: 'Dave' }, { t: 20.8, shooter: 'Dave' }];
  const segs2 = segmentReplay(D, O, shortBurst, 'Dave', []);
  assert.ok(!segs2.some(s => s.regime === 'GUN TRACKING'), 'short burst fragmented the regime');
});
test('segmentReplay: no adjacent same-regime duplicates, no <2 s segments (replay141)', () => {
  const d = JSON.parse(readFileSync(`${CACHE}/replay141.json`, 'utf8'));
  const kills = ((d.ledger || {}).gun_kills || []).map(k => k.t);
  const D = trackFeatures(d.keyframes.dave), O = trackFeatures(d.keyframes.opponent);
  const segs = segmentReplay(D, O, d.bullets, 'Dave', kills);
  assert.ok(segs.length > 5, `too few segments: ${segs.length}`);
  for (const s of segs) {
    assert.ok(V7_LABELS.includes(s.regime), `unknown label ${s.regime}`);
    assert.ok(['Horizontal', 'Oblique', 'Vertical'].includes(s.plane), `plane ${s.plane}`);
    assert.ok(s.end - s.start >= 2.0, `fragment <2 s: ${s.start}-${s.end} ${s.regime}`);
  }
  for (let k = 1; k < segs.length; k++) {
    if (segs[k].regime === segs[k - 1].regime) {
      // only legal across a round split (the lethal kill boundary)
      assert.ok(segs[k - 1].end <= 286.3 && segs[k].start >= 286.2,
        `adjacent dup inside a round: ${segs[k - 1].start}-${segs[k].end}/${segs[k].start}-${segs[k].end}`);
    }
  }
});

// ---------------------------------------------------------------- symptom tests (Gemini §2 audit)
test('symptom A: no HEAD-ON segment straddles the merge turn >6.5 s (replay141)', () => {
  const d = JSON.parse(readFileSync(`${CACHE}/replay141.json`, 'utf8'));
  const kills = ((d.ledger || {}).gun_kills || []).map(k => k.t);
  const D = trackFeatures(d.keyframes.dave), O = trackFeatures(d.keyframes.opponent);
  const segs = segmentReplay(D, O, d.bullets, 'Dave', kills);
  for (const s of segs)
    assert.ok(!(s.regime === 'HEAD-ON' && s.end - s.start > 6.5), `long HEAD-ON ${s.start}-${s.end}`);
});
test('symptom B: 1-CIRCLE (radius) actually fires on a nose-to-nose corpus replay', () => {
  // v7: replay141's old 1C samples are rear-quarter captures -> OFFENSIVE PURSUIT
  // (OBFM outranks neutral labels per AT-38B). replay103 keeps a true high-aspect
  // nose-to-nose radius fight (corpus scan: 146 replays still produce 1-CIRCLE).
  const d = JSON.parse(readFileSync(`${CACHE}/replay103.json`, 'utf8'));
  const kills = ((d.ledger || {}).gun_kills || []).map(k => k.t);
  const D = trackFeatures(d.keyframes.dave), O = trackFeatures(d.keyframes.opponent);
  const segs = segmentReplay(D, O, d.bullets, 'Dave', kills);
  assert.ok(segs.some(s => s.regime === '1-CIRCLE (radius)'), '1-CIRCLE never fires');
});
test('symptom v7-1: dead-six rear-quarter parks are NOT 2-CIRCLE (replay141 seg 12/16 era)', () => {
  const d = JSON.parse(readFileSync(`${CACHE}/replay141.json`, 'utf8'));
  const kills = ((d.ledger || {}).gun_kills || []).map(k => k.t);
  const D = trackFeatures(d.keyframes.dave), O = trackFeatures(d.keyframes.opponent);
  const segs = segmentReplay(D, O, d.bullets, 'Dave', kills);
  // 118.1-146.9s: Dave parked dead-six firing 36 rounds — OBFM (or the sustained-fire
  // GUN TRACKING overlay), NEVER the neutral 2-CIRCLE v6 printed
  const off = segs.find(s => s.start <= 132.8 && s.end >= 140
    && /OFFENSIVE PURSUIT|DEFENSIVE BREAK|GUN TRACKING/.test(s.regime));
  assert.ok(off, `dead-six park mislabeled: ${segs.filter(s => s.start < 147 && s.end > 118).map(s => s.regime).join(',')}`);
  assert.ok(!segs.some(s => s.start < 147 && s.end > 118 && s.regime === '2-CIRCLE (rate)'),
    'dead-six park still reads 2-CIRCLE');
  // 274.7-286.2s: bandit on Dave's 6 firing 39 rounds to the kill — must read DEFENSIVE BREAK
  const def = segs.find(s => s.start >= 270 && s.end <= 286.3 && s.regime === 'DEFENSIVE BREAK');
  assert.ok(def, 'final defensive park not DEFENSIVE BREAK');
});
test('symptom G: post-kill crash drift is not classified (replay141 kill@286.2)', () => {
  const d = JSON.parse(readFileSync(`${CACHE}/replay141.json`, 'utf8'));
  const kills = ((d.ledger || {}).gun_kills || []).map(k => k.t);
  const D = trackFeatures(d.keyframes.dave), O = trackFeatures(d.keyframes.opponent);
  const segs = segmentReplay(D, O, d.bullets, 'Dave', kills);
  for (const s of segs)
    assert.ok(!(s.start < 286.24 && s.end > 286.35), `analyzes post-kill drift: ${s.start}-${s.end}`);
});

test('hits-orthogonal: regime.js never reads hits (doctrine parity is engine-vs-engine)', () => {
  const src = readFileSync(new URL('../static/regime.js', import.meta.url), 'utf8');
  assert.ok(!/\.hits\b/.test(src), 'regime.js accesses .hits');
  assert.ok(!/\[['"]hits['"]\]/.test(src), "regime.js accesses ['hits']");
});