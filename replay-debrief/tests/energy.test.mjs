// node --test suite for energy.js (Dave's energy layer): Es math, series memoization +
// perspective swap, graph draw gating, readout line. Closure copy: energy + render +
// jetmodels + settings + perspective (import chain, node auto-detects ESM).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'energy-'));
for (const m of ['energy.js', 'render.js', 'jetmodels.js', 'settings.js', 'perspective.js'])
  copyFileSync(join(HERE, '..', 'static', m), join(dir, m));
const E = await import(join(dir, 'energy.js'));
const { setPerspective } = await import(join(dir, 'perspective.js'));
const { SETTINGS } = await import(join(dir, 'settings.js'));

const G = 9.81;
// rows: [t, x, y(alt), z, vx, vy, vz, qx, qy, qz, qw]
const KFS = [[0, 0, 1000, 0, 300, 0, 0, 0, 0, 0, 1],
             [2, 0, 2000, 0, 500, 0, 0, 0, 0, 0, 1]];
const es = (alt, spd) => alt + spd * spd / (2 * G);

test('esOf: Es = alt + v²/2g at a keyframe', () => {
  const r = E.esOf(KFS, 0);
  assert.ok(Math.abs(r.es - es(1000, 300)) < 1e-9);
  assert.equal(r.alt, 1000);
  assert.equal(r.spd, 300);
});

test('esOf: mid-span uses lerped pos/vel (Es of interpolated state, not lerp of Es)', () => {
  const r = E.esOf(KFS, 1);
  assert.ok(Math.abs(r.es - es(1500, 400)) < 1e-9);   // lerp: alt 1500, spd 400
  assert.ok(Math.abs(r.es - (es(1000, 300) + es(2000, 500)) / 2) > 1);  // discriminates
});

test('readoutLine: "ES <rounded meters>"', () => {
  assert.equal(E.readoutLine(KFS, 0), 'ES ' + Math.round(es(1000, 300) * 3.28084) + ' FT');
});

test('seriesFor: per-side polylines, memoized per (data, perspective)', () => {
  const data = { keyframes: { dave: KFS, opponent: [[0, 0, 500, 0, 200, 0, 0, 0, 0, 0, 1],
                                                   [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]] } };
  const s1 = E.seriesFor(data);
  assert.equal(E.seriesFor(data), s1);                       // identity-memoized
  assert.equal(s1.self.length, 2);
  assert.ok(Math.abs(s1.self[0][1] - es(1000, 300)) < 1e-9); // [t, Es] pair
  setPerspective('opponent');
  const s2 = E.seriesFor(data);
  assert.notEqual(s2, s1);
  assert.ok(Math.abs(s2.self[0][1] - es(500, 200)) < 1e-9);  // sides swapped
  setPerspective('dave');
});

test('drawEnergyGraph: OFF by default -> no drawing; ON -> draws bottom-right', () => {
  const calls = () => { const c = { n: 0 };
    for (const m of ['save', 'restore', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'fill',
                     'fillRect', 'fillText', 'arc', 'rect', 'roundRect', 'setLineDash'])
      c[m] = () => { c.n++; }; return c; };
  const data = { keyframes: { dave: KFS, opponent: KFS }, timeline: { header: { end_t: 2 } } };
  const view = { w: 1600, h: 900 };
  SETTINGS.energyGraph = false;
  const c0 = calls();
  const h0 = E.drawEnergyGraph(c0, data, 1, view);
  assert.equal(h0.drawn, false);
  assert.equal(c0.n, 0);
  SETTINGS.energyGraph = true;
  const c1 = calls();
  const h1 = E.drawEnergyGraph(c1, data, 1, view);
  assert.equal(h1.drawn, true);
  assert.ok(c1.n > 5);
  const [x0, y0] = h1.box;
  assert.ok(x0 > view.w - 300 && y0 > view.h - 150);        // bottom-right corner
  assert.ok(h1.esSelf > 0 && h1.esBandit > 0);
  SETTINGS.energyGraph = false;
});

test('drawEnergyGraph: empty keyframes never throw, never draw', () => {
  SETTINGS.energyGraph = true;
  const c = { n: 0, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {},
              stroke() {}, fill() {}, fillText() {}, arc() {}, rect() {}, roundRect() {} };
  const h = E.drawEnergyGraph(c, { keyframes: {} }, 1, { w: 800, h: 600 });
  assert.equal(h.drawn, false);
  SETTINGS.energyGraph = false;
});
