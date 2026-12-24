// Radar lock state machine (src/radar.js) on synthetic tracks + the bundled-demo anchors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCK, lockAt, lockSpans, radarView } from '../src/radar.js';
import { corpusTest, loadCache } from './paths.mjs';

const Q = [0, 0, 0, 1], DEG = Math.PI / 180;
// waypoints -> keyframes every 0.25 s with matching velocity (a gap over 3 s means a respawn)
const track = pts => {
  const out = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dt = b[0] - a[0], v = [1, 2, 3].map(k => (b[k] - a[k]) / dt);
    for (let t = a[0]; t < b[0] - 1e-9; t += 0.25) out.push([t, ...[1, 2, 3].map(k => a[k] + v[k - 1] * (t - a[0])), ...v, ...Q]);
    if (i === pts.length - 1) out.push([b[0], b[1], b[2], b[3], ...v, ...Q]);
  }
  return out;
};
const me = T => track([[0, 0, 3000, 0], [T, 0, 3000, 0]]);   // parked, nose +z
const at = (t, r, az, el = 0) => [t, r * Math.sin(az * DEG) * Math.cos(el * DEG), 3000 + r * Math.sin(el * DEG),
  r * Math.cos(az * DEG) * Math.cos(el * DEG), 0, 0, 0, ...Q];
const duel = (his, T = his[his.length - 1][0], extra = {}) => ({ keyframes: { dave: me(T), opponent: track(his) }, ...extra });

test('acquires at 10,000 ft, the range read off the game video, not before', () => {
  const s = lockSpans(duel([at(0, 4000, 0), at(10, 2000, 0)]), 'dave');   // closing at 200 m/s
  assert.equal(s.length, 1);
  const r = 4000 - 200 * s[0].from;
  assert.ok(r <= LOCK.ACQ_M && r > LOCK.ACQ_M - 15, `locked at ${r.toFixed(0)} m`);
});

test('holds without a break while the target swings out to 60 deg and back', () => {
  const his = [at(0, 1500, 0)];
  for (let t = 1; t <= 20; t++) his.push(at(t, 1500, 60 * Math.sin(t / 20 * Math.PI)));
  const s = lockSpans(duel(his), 'dave');
  assert.equal(s.length, 1);
  assert.equal(s[0].to, Infinity);
});

test('loses the target past the gimbal limit and does not regain it outside the scan', () => {
  const s = lockSpans(duel([at(0, 1500, 0), at(10, 1500, 60), at(12, 1500, 80), at(20, 1500, 80)]), 'dave');
  assert.equal(s.length, 1);
  assert.ok(s[0].to > 10 && s[0].to < 12, `lost at ${s[0].to}`);
});

test('a held lock survives between 10,000 and 12,000 ft and ends beyond', () => {
  const s = lockSpans(duel([at(0, 3000, 0), at(10, 4000, 0)]), 'dave');
  const r = 3000 + 100 * s[0].to;
  assert.ok(r > LOCK.HOLD_M && r < LOCK.HOLD_M + 15, `lost at ${r.toFixed(0)} m`);
});

test('vertical scan reaches above the glass; beside it does not', () => {
  const D = { pos: [0, 0, 0], quat: Q }, O = r => ({ pos: r.slice(1, 4).map((v, i) => v - (i === 1 ? 3000 : 0)) });
  assert.ok(radarView(D, O(at(0, 1000, 3, 50))).scan);
  assert.ok(!radarView(D, O(at(0, 1000, 30, 0))).scan);
});

test('the lock goes when the target is shot down', () => {
  const d = duel([at(0, 1000, 0), at(10, 1000, 0)], 10, { timeline: { header: { dave_label: 'Me', opp_label: 'Him' } },
    ledger: { gun_kills: [{ t: 5, victim: 'Him' }] } });
  assert.ok(lockAt(d, 'dave', 5.2));
  assert.equal(lockAt(d, 'dave', 6), null);
});

test('same answer whichever way you scrub; empty and one-sided data never throw', () => {
  const d = duel([at(0, 1500, 0), at(10, 1500, 55), at(12, 1500, 80)]);
  const f = [1, 5, 9, 11.9].map(t => !!lockAt(d, 'dave', t)), b = [11.9, 9, 5, 1].map(t => !!lockAt(d, 'dave', t)).reverse();
  assert.deepEqual(f, b);
  assert.equal(lockAt(null, 'dave', 0), null);
  assert.equal(lockAt({ keyframes: { dave: me(1), opponent: [] } }, 'dave', 0), null);
});

test('lobby: friendlies are never locked; putting the nose on another hostile moves the lock', () => {
  const T = 10, tr = (key, team) => ({ key, team, label: key });
  const d = { allTracks: [tr('dave', 'A'), tr('p1', 'A'), tr('p2', 'B'), tr('p3', 'B')], keyframes: {
    dave: me(T), p1: track([at(0, 500, 0), at(T, 500, 0)]),
    p2: track([at(0, 1500, 0), at(4, 1500, 40), at(T, 1500, 40)]),
    p3: track([at(0, 2000, 60), at(4, 2000, 60), at(7, 2000, 0), at(T, 2000, 0)]) } };
  assert.equal(lockAt(d, 'dave', 1).key, 'p2');
  assert.equal(lockAt(d, 'dave', 5).key, 'p2', 'a glance is not a handoff');
  assert.equal(lockAt(d, 'dave', 9).key, 'p3');
});

corpusTest('bundled duels: lock before the first merge at ~10,000 ft, unbroken into the first pass, and before every burst', () => {
  for (const n of ['replay232', 'replay255', 'replay257']) {
    const d = loadCache(n);
    for (const k of ['dave', 'opponent']) {
      const s = lockSpans(d, k)[0];
      assert.ok(s.from < 2.3, `${n} ${k} first lock ${s.from}`);
      assert.ok(s.to > 7, `${n} ${k} first lock ends ${s.to}`);
    }
    for (const b of d.bullets) {
      const k = b.shooter === d.tracks.dave.label ? 'dave' : 'opponent';
      const burst = !d.bullets.some(o => o.shooter === b.shooter && o.t < b.t && b.t - o.t < 0.7);
      if (burst) assert.ok(lockAt(d, k, b.t), `${n} burst at ${b.t} without lock`);
    }
  }
});
