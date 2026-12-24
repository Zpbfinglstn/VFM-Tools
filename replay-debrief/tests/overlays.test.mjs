// node --test suite for overlays.js pure geometry (E2 step 1). Copies the import
// closure (render/cockpit/settings/overlays) to a temp .mjs and rewrites the
// specifiers — same pattern as render.test.mjs (no package.json type field).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const STATIC = join(HERE, '..', 'src');
const dir = mkdtempSync(join(tmpdir(), 'ov-'));
for (const m of ['render.js', 'cockpit.js', 'radar.js', 'game-numbers.js', 'settings.js', 'overlays.js', 'energy.js', 'jetmodels.js', 'perspective.js']) {
  const js = readFileSync(join(STATIC, m), 'utf8')
    .replace(/from '\.\/([\w.-]+)\.js'/g, "from './$1.mjs'");
  writeFileSync(join(dir, m.replace(/\.js$/, '.mjs')), js);
}
const { computeAoa, ballisticPos, computeStops, horizonWindow } = await import(join(dir, 'overlays.mjs'));

const row = (t, pos, vel) => [t, ...pos, ...vel, 0, 0, 0, 1]; // identity quat -> fwd +z

test('α: along nose ≈ 0, perpendicular ≈ 90, behind ≈ 180', () => {
  const kf = v => [row(0, [0, 0, 0], v), row(1, v, v)];
  assert.ok(Math.abs(computeAoa(kf([0, 0, 100]), 0.5)) < 0.01);
  assert.ok(Math.abs(computeAoa(kf([100, 0, 0]), 0.5) - 90) < 0.01);
  assert.ok(Math.abs(computeAoa(kf([0, 0, -100]), 0.5) - 180) < 0.01);
});

test('α degenerate: vel ≈ 0 -> null', () => {
  assert.equal(computeAoa([row(0, [0, 0, 0], [0, 0, 0])], 0), null);
});

test('ballisticPos: drop = 1/2*g*tau^2 in -y, x/z linear (F2 physics pin)', () => {
  const b = { pos: [0, 100, 0], vel: [10, 0, 50] };
  const p = ballisticPos(b, 2);
  assert.ok(Math.abs(p[0] - 20) < 1e-9, `x ${p[0]}`);
  assert.ok(Math.abs(p[2] - 100) < 1e-9, `z ${p[2]}`);
  assert.ok(Math.abs(p[1] - (100 - 0.5 * 9.81 * 4)) < 1e-9, `y ${p[1]}`);
});

test('ballisticPos: tau=0 returns the spawn pos exactly', () => {
  const b = { pos: [1, 2, 3], vel: [9, 9, 9] };
  assert.deepEqual(ballisticPos(b, 0), [1, 2, 3]);
});

test('computeStops: Damage event stops the nearest in-flight attacker bullet', () => {
  const daveKfs = [row(0, [0, 0, 0], [0, 0, 0])];
  const oppKfs = [row(0, [500, 0, 0], [0, 0, 0])];
  const eids = { dave: 0, opponent: 1 };
  const labels = { dave: 'Dave', opponent: 'Foe' };
  const bullets = [
    { t: 1.0, pos: [0, 0, -100], vel: [0, 0, 100], shooter: 'Foe' },   // toward dave
    { t: 1.0, pos: [500, 0, -100], vel: [0, 0, -100], shooter: 'Foe' }, // away
  ];
  const stops = computeStops(bullets, [{ t: 1.2, targetId: 0 }],
    daveKfs, oppKfs, eids, labels);
  assert.ok(Math.abs(stops[0].hitTau - 0.2) < 1e-9, `hitTau ${stops[0].hitTau}`);
  assert.ok(Math.abs(stops[0].impactPos[2] - (-80)) < 1e-6, `z ${stops[0].impactPos[2]}`);
  assert.equal(stops[1], undefined); // the away bullet flies on
});

test('computeStops: no hits -> none; simultaneous hits take distinct bullets', () => {
  const daveKfs = [row(0, [0, 0, 0], [0, 0, 0])];
  const oppKfs = [row(0, [500, 0, 0], [0, 0, 0])];
  const eids = { dave: 0, opponent: 1 };
  const labels = { dave: 'Dave', opponent: 'Foe' };
  const bullets = [
    { t: 1.0, pos: [0, 0, -100], vel: [0, 0, 100], shooter: 'Foe' },
    { t: 1.0, pos: [10, 0, -100], vel: [0, 0, 100], shooter: 'Foe' },
  ];
  assert.deepEqual(computeStops(bullets, [], daveKfs, oppKfs, eids, labels), []);
  const stops = computeStops(bullets, [{ t: 1.2, targetId: 0 }, { t: 1.2, targetId: 0 }],
    daveKfs, oppKfs, eids, labels);
  assert.ok(stops[0] && stops[1] && stops[0] !== stops[1]); // two distinct stops
});

test('horizonWindow: bounds [t-s, t+s], clamped, empty -> [-1,-1]', () => {
  const kfs = Array.from({ length: 101 }, (_, i) => [i, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(horizonWindow(kfs, 50, 10), [40, 60]);
  assert.deepEqual(horizonWindow(kfs, 5, 10), [0, 15]);
  assert.deepEqual(horizonWindow(kfs, 95, 10), [85, 100]);
  assert.deepEqual(horizonWindow(kfs, 200, 10), [-1, -1]);
});