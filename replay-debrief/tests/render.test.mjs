// node --test suite for src/render.js pure functions (Phase 3, judge
// Issue 1). render.js is an ES module with no package.json type field, so it
// is copied to a temp .mjs for node to resolve as ESM before import.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { corpusTest, loadCache } from './paths.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'render-'));
const mod = join(dir, 'render.mjs');
copyFileSync(join(HERE, '..', 'src', 'render.js'), mod);
// E3: render.js imports jetmodels.js + settings.js — copy them beside it (the
// './x.js' specifiers resolve as-is; node auto-detects ESM, no rewrite needed)
copyFileSync(join(HERE, '..', 'src', 'jetmodels.js'), join(dir, 'jetmodels.js'));
copyFileSync(join(HERE, '..', 'src', 'settings.js'), join(dir, 'settings.js'));
copyFileSync(join(HERE, '..', 'src', 'perspective.js'), join(dir, 'perspective.js')); // F3c dep
const R = await import(mod);

const kf = (t, x, q = [0, 0, 0, 1]) => [t, x, 0, 0, 0, 0, 0, ...q];
const fwd = q => [2 * (q[0] * q[2] + q[3] * q[1]), 2 * (q[1] * q[2] - q[3] * q[0]),
                  1 - 2 * (q[0] * q[0] + q[1] * q[1])];

test('nearestKf: boundaries (before/after/exact/empty)', () => {
  const rows = [kf(0), kf(1), kf(2)];
  assert.equal(R.nearestKf(rows, -5), 0);
  assert.equal(R.nearestKf(rows, 0), 0);
  assert.equal(R.nearestKf(rows, 0.999), 0);
  assert.equal(R.nearestKf(rows, 1.5), 1);
  assert.equal(R.nearestKf(rows, 2), 2);
  assert.equal(R.nearestKf(rows, 99), 2);
  assert.equal(R.nearestKf([], 1), -1);
});

test('project: target maps to screen center; behind-camera stays finite', () => {
  const cam = { yaw: 0.3, pitch: 0.5, dist: 1000, target: [10, 20, 30] };
  const s = R.project([10, 20, 30], cam, 800, 600);
  assert.ok(Math.abs(s.x - 400) < 1e-9 && Math.abs(s.y - 300) < 1e-9);
  const b = R.project([10, 20, 30 + 5000], cam, 800, 600);
  assert.ok(b.depth >= 1 && Number.isFinite(b.x) && Number.isFinite(b.y));
});

test('project: top-down handedness — North (+Z) UP, East (+X) RIGHT (v16.3 mirror fix)', () => {
  // Gemini v16.2 review §1: old y2/z2/depth signs gave det=-1 (mirrored orbit,
  // North DOWN in top-down). New proper rotation: N up, E right, chase-side cam.
  const camTD = { yaw: 0, pitch: Math.PI / 2, dist: 1000, target: [0, 0, 0] };
  const n = R.project([0, 0, 100], camTD, 800, 600);
  const e = R.project([100, 0, 0], camTD, 800, 600);
  assert.ok(n.y < 300, `north must be UP (y<300), got ${n.y}`);
  assert.ok(e.x > 400, `east must be RIGHT (x>400), got ${e.x}`);
  // oblique: proper rotation keeps E right of N (no chirality flip at any yaw/pitch)
  const camOB = { yaw: -0.6, pitch: 0.5, dist: 2000, target: [0, 0, 0] };
  const a = R.project([0, 0, 100], camOB, 800, 600), b = R.project([100, 0, 0], camOB, 800, 600);
  assert.ok(b.x > a.x, 'east right of north at oblique angles');
  // side view: +Y up, +X right (camera on chase side, looking along +Z)
  const camSV = { yaw: 0, pitch: 0, dist: 1000, target: [0, 0, 0] };
  const u = R.project([0, 100, 0], camSV, 800, 600);
  const r = R.project([100, 0, 0], camSV, 800, 600);
  assert.ok(u.y < 300 && r.x > 400, 'side view Y up / X right');
});

test('lerpKf: slerp identity -> yaw quat (regime.py:38 fwd convention)', () => {
  const rows = [kf(0, 0, [0, 0, 0, 1]), kf(1, 0, [0, 1, 0, 0])];
  const a = R.lerpKf(rows, 0), b = R.lerpKf(rows, 1), m = R.lerpKf(rows, 0.5);
  assert.deepEqual(a.quat.map(v => +v.toFixed(6)), [0, 0, 0, 1]);
  assert.deepEqual(b.quat.map(v => +v.toFixed(6)), [0, 1, 0, 0]);
  assert.ok(Math.abs(Math.hypot(...m.quat) - 1) < 1e-9);
  // (0,1,0,0) is a 180deg yaw; the slerp midpoint (90deg yaw) rotates forward
  // +z -> +x, and the endpoint flips it to -z — exactly regime.py:38 fwd()
  const fm = fwd(m.quat), fb = fwd(b.quat);
  assert.ok(Math.abs(fm[0] - 1) < 1e-9 && Math.abs(fm[2]) < 1e-9);
  assert.ok(Math.abs(fb[0]) < 1e-9 && Math.abs(fb[2] + 1) < 1e-9);
});

test('lerpKf: guards on 0-1 row arrays', () => {
  const empty = R.lerpKf([], 5);
  assert.equal(empty.pos.length, 3);
  assert.deepEqual(empty.quat, [0, 0, 0, 1]);
  const one = R.lerpKf([kf(3, 7)], 99);
  assert.deepEqual(one.pos, [7, 0, 0]);
});

test('validRows: skips malformed rows (len != 11), judge Issue 2', () => {
  const rows = [kf(0), [1, 2, 3], kf(2, 5), 'nope', null, kf(4, 9, [0, 1, 0, 0])];
  const out = R.validRows(rows);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], kf(0));
  assert.deepEqual(out[2], kf(4, 9, [0, 1, 0, 0]));
});

corpusTest('lerpKf: replay194 t=45.00 vs 45.10 moves strictly between bracketing kfs', () => {
  const data = loadCache('replay194');
  const rows = data.keyframes.dave;
  const between = t => {
    const i = R.nearestKf(rows, t);
    const p = R.lerpKf(rows, t).pos;
    const lo = rows[i].slice(1, 4), hi = rows[Math.min(i + 1, rows.length - 1)].slice(1, 4);
    for (let k = 0; k < 3; k++)
      assert.ok(Math.min(lo[k], hi[k]) - 1e-6 <= p[k] && p[k] <= Math.max(lo[k], hi[k]) + 1e-6);
    return p;
  };
  const a = between(45.0), b = between(45.1);
  assert.notDeepEqual(a, b); // sub-keyframe motion — nearest-kf snap would tie these
});

test('trailAlpha: bounds (phase B)', () => {
  assert.ok(Math.abs(R.trailAlpha(0) - 0.12) < 1e-9, `tail=${R.trailAlpha(0)}`);
  assert.equal(R.trailAlpha(1), 1.0);
});

test('trailAlpha: strictly monotone over 10 samples (phase B)', () => {
  let prev = -1;
  for (let i = 0; i <= 10; i++) {
    const a = R.trailAlpha(i / 10);
    assert.ok(a > prev, `not increasing at frac=${i / 10}`);
    prev = a;
  }
});

test('trailAlpha: quadratic head-weight, not linear (phase B)', () => {
  assert.ok(R.trailAlpha(0.5) < 0.5, `mid=${R.trailAlpha(0.5)} should be < 0.5`);
});

// Phase D (judge Issue 1): GLOSSARY <-> GUN envelope constants must not drift
// silently. help.js (leaf) + cockpit.js are node-importable via temp .mjs copies
// (cockpit.js's './render.js' import rewritten to the already-copied render.mjs).
function copyRewrite(name, from, to) {
  const src = readFileSync(join(HERE, '..', 'src', name), 'utf8')
    .split(`'./${from}'`).join(`'./${to}'`);
  const out = join(dir, name.replace(/\.js$/, '.mjs'));
  writeFileSync(out, src);
  return out;
}
for (const m of ['render.js', 'radar.js', 'game-numbers.js', 'ui.js'])   // cockpit.js and help.js deps
  copyFileSync(join(HERE, '..', 'src', m), join(dir, m));
const C = await import(copyRewrite('cockpit.js', 'render.js', 'render.mjs'));
const H = await import(copyRewrite('help.js'));

test('glossary-gun-constants: envelope drift in cockpit.js fails the suite', () => {
  // v3: glossary displays range in ft (aviation-units policy) — drift check accepts m OR
  // equivalent ft within 1% (a real envelope change still fails)
  const g = H.GLOSSARY.GUN;
  const mNum = g.match(/([\d,]+)\s*m\b/), ftNum = g.match(/([\d,]+)\s*ft\b/);
  const rangeOk = (mNum && Math.abs(+mNum[1].replace(/,/g, '') - C.GUN.RANGE_M) < 1)
    || (ftNum && Math.abs(+ftNum[1].replace(/,/g, '') - C.GUN.RANGE_M * 3.28084) < C.GUN.RANGE_M * 0.0328084);
  assert.ok(rangeOk, 'range drift');
  assert.ok(H.GLOSSARY.GUN.includes(String(C.GUN.ASPECT_LIMIT_DEG)), 'aspect drift');
  assert.ok(H.GLOSSARY.GUN.includes(String(C.GUN.LEAD_MAX_DEG)), 'lead drift');
});

test('layoutLabels: blocks avoid each other, the jets and the legend, and stay on a phone screen', () => {
  const view = { w: 412, h: 600 }, taken = [{ x: 7, y: 4, w: 180, h: 44 }];
  const cross = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const [dx, dy] of [[0, 0], [10, 6], [40, -20], [-30, 30], [90, 0]]) {
    const items = [{ key: 'a', x: 200, y: 300, size: 34, w: 130, h: 58 }, { key: 'b', x: 200 + dx, y: 300 + dy, size: 34, w: 130, h: 58 }];
    const [A, B] = R.layoutLabels(items, view, taken);
    assert.ok(!cross(A, B), `labels collide at ${dx},${dy}`);
    for (const b of [A, B]) { assert.ok(!cross(b, taken[0])); assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 412 && b.y + b.h <= 600); }
  }
});

test('camSpace agrees with project() and is not clamped behind the camera', () => {
  const cam = { yaw: 0.7, pitch: 0.4, dist: 900, target: [50, 2000, -30] }, p = [400, 2100, 200];
  const c = R.camSpace(cam)(p), q = R.project(p, cam, 800, 600);
  assert.ok(Math.abs(400 + 600 * c[0] / c[2] - q.x) < 1e-6 && Math.abs(300 - 600 * c[1] / c[2] - q.y) < 1e-6);
  assert.ok(R.camSpace(cam)([50 - Math.sin(0.7) * 5000, 2000, -30 - Math.cos(0.7) * 5000])[2] < 0);
});

test('trailPoints: starts at the jet, ends exactly at the length limit, stops at a respawn jump', () => {
  const rows = [0, 1, 2, 3].map(t => [t, t * 200, 0, 0, 200, 0, 0, 0, 0, 0, 1]);
  const pts = R.trailPoints(rows, 2.5, 350);
  assert.deepEqual(pts[0].p, [500, 0, 0]);
  assert.ok(Math.abs(pts[pts.length - 1].d - 350) < 1e-9 && Math.abs(pts[pts.length - 1].p[0] - 150) < 1e-9);
  assert.deepEqual(R.trailPoints(rows, 2.5, 0), []);
  rows[0][1] = -9000;
  assert.equal(R.trailPoints(rows, 2.5, 99999).length, 3);
});

test('pathPoints: past ends at the jet and holds nothing later, future starts at it, a respawn jump splits', () => {
  const rows = [0, 1, 2, 3].map(t => [t, t * 200, 0, 0, 200, 0, 0, 0, 0, 0, 1]);
  // past 0 -> 2.5: interpolated end exactly at lerpKf(rows, 2.5).pos, nothing beyond
  const past = R.pathPoints(rows, 0, 2.5);
  assert.equal(past.length, 1);
  assert.deepEqual(past[0][past[0].length - 1], [500, 0, 0]);
  assert.ok(past.every(s => s.every(p => p[0] <= 500 + 1e-9)));
  // future 2.5 -> end: starts exactly at the jet, nothing earlier
  const fut = R.pathPoints(rows, 2.5, 3);
  assert.equal(fut.length, 1);
  assert.deepEqual(fut[0][0], [500, 0, 0]);
  assert.ok(fut.every(s => s.every(p => p[0] >= 500 - 1e-9)));
  // degenerate ranges and empty rows
  assert.deepEqual(R.pathPoints(rows, 2.5, 2.5), []);
  assert.deepEqual(R.pathPoints([], 0, 1), []);
  // respawn jump (> 2000 m) splits the line, same rule as trailPoints
  const rows2 = [0, 1, 2, 3, 4].map(t => [t, t * 200, 0, 0, 200, 0, 0, 0, 0, 0, 1]);
  rows2[2][1] = 9000;   // teleport mid-path
  const segs = R.pathPoints(rows2, 0, 4);
  assert.equal(segs.length, 2);
  assert.ok(segs[0].every(p => p[0] <= 500), 'pre-jump segment stays before the jump');
  assert.ok(segs[1].every(p => p[0] >= 600), 'post-jump segment never bridges back');
});
