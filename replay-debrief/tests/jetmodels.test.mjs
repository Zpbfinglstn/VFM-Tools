// node --test suite for jetmodels.js (E3 step 1). Pure leaf module — copied to a
// temp .mjs (no package.json type field) and imported, same pattern as the others.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'jet-'));
const mod = join(dir, 'jetmodels.mjs');
writeFileSync(mod, readFileSync(join(HERE, '..', 'src', 'jetmodels.js'), 'utf8'));
const { PLANFORMS, INK_SCALE, jetType, silhouette, jetMesh, paintJet, tintOf } = await import(mod);

test('planforms: point counts + z-extent ~ length + x-extent ~ span', () => {
  for (const [k, pf] of Object.entries(PLANFORMS)) {
    assert.ok(pf.pts.length >= 10 && pf.pts.length <= 18, `${k} pts ${pf.pts.length}`);
    const zs = pf.pts.map(p => p[2]), xs = pf.pts.map(p => p[0]);
    assert.ok(Math.abs(Math.max(...zs) - Math.min(...zs) - pf.len) < 0.6, `${k} len`);
    assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - pf.span) < 0.6, `${k} span`);
    assert.ok(Math.max(...zs) > 0 && Math.min(...zs) < 0, `${k} nose/tail sides`);
  }
});

test('silhouette: identity quat == planform * INK_SCALE; 90deg roll about z rotates x/y', () => {
  const id = silhouette('T16', [0, 0, 0, 1], [0, 0, 0]);
  id[0].forEach((v, i) => assert.ok(Math.abs(v - PLANFORMS.T16.pts[0][i] * INK_SCALE) < 1e-9,
    `nose axis ${i}: ${v}`));
  const s = Math.SQRT1_2;
  const rolled = silhouette('T16', [0, 0, s, s], [0, 0, 0]); // +90 deg about z
  const exp = [0, 4.95 * INK_SCALE, -2.6 * INK_SCALE]; // wingtip [4.95,0,-2.6] -> [-y, x]
  rolled[3].forEach((v, i) => assert.ok(Math.abs(v - exp[i]) < 1e-9, `axis ${i}: ${v}`));
});

test('silhouette: extent == INK_SCALE x dims (all models); relative ratios; translation', () => {
  for (const [k, pf] of Object.entries(PLANFORMS)) {
    const pts = silhouette(k, [0, 0, 0, 1], [0, 0, 0]);
    const xs = pts.map(p => p[0]), zs = pts.map(p => p[2]);
    assert.ok(Math.abs((Math.max(...xs) - Math.min(...xs)) - pf.span * INK_SCALE) < 1e-9,
      `${k} span*INK_SCALE`);
    assert.ok(Math.abs((Math.max(...zs) - Math.min(...zs)) - pf.len * INK_SCALE) < 1e-9,
      `${k} len*INK_SCALE`);
  }
  // architect readability claim: T15 > T18 > T16 at base (sizes stay distinguishable)
  assert.ok(PLANFORMS.T15.span > PLANFORMS.T18.span && PLANFORMS.T18.span > PLANFORMS.T16.span);
  // drift guard: INK_SCALE normalizes to the 50 m phase-B icon (render.js MARKER_M)
  assert.ok(Math.abs(INK_SCALE * PLANFORMS.T16.span - 50) < 1e-9);
  // translation: pts offset by pos, finite
  const q = [0.3, 0.5, 0.1, 0.8];
  const pts = silhouette('T15', q, [100, 200, 300]);
  for (const p of pts) assert.ok(Number.isFinite(p[0] + p[1] + p[2]) && Math.abs(p[0] - 100) < 100);
});

test('jetType: cache dict ledger, vehicle 1 -> T16, vehicle 0 -> T15', () => {
  const d = { ledger: { players: { Dave: { name: 'Dave', vehicle: 1 },
                                   Wingman: { name: 'Wingman', vehicle: 0 } } },
              timeline: { header: { dave_label: 'Dave', opp_label: 'Wingman' } } };
  assert.deepEqual(jetType(d), { dave: 'T16', opponent: 'T15' });
});

test('jetType: .vri-bridge list shape resolves identically', () => {
  const d = { ledger: { players: [{ name: 'Dave', vehicle: 1 },
                                  { name: 'Bandit-A', vehicle: 1 }] },
              timeline: { header: { dave_label: 'Dave', opp_label: 'Bandit-A' } } };
  assert.deepEqual(jetType(d), { dave: 'T16', opponent: 'T16' });
});

test('jetType: exact match — r157 trap, "15" must NOT match "viper-15x"', () => {
  // no player literally named '15' (only the substring carrier) -> generic, not T18
  const d2 = { ledger: { players: { 'viper-15x': { name: 'viper-15x', vehicle: 2 } } },
               timeline: { header: { dave_label: 'Dave', opp_label: '15' } } };
  assert.deepEqual(jetType(d2), { dave: 'generic', opponent: 'generic' });
});

test('jetType: missing ledger / null vehicle / case+space labels never throw', () => {
  assert.deepEqual(jetType({}), { dave: 'generic', opponent: 'generic' });
  assert.deepEqual(jetType(null), { dave: 'generic', opponent: 'generic' });
  assert.deepEqual(jetType({ ledger: { players: { Dave: { name: 'Dave', vehicle: null } } },
                             timeline: { header: { dave_label: ' Dave ', opp_label: 'X' } } }),
                       { dave: 'generic', opponent: 'generic' });
  assert.deepEqual(jetType({ ledger: { players: { DAVE: { name: 'DAVE', vehicle: 2 } } },
                             timeline: { header: { dave_label: 'dave', opp_label: 'x' } } }),
                       { dave: 'T18', opponent: 'generic' });
});

test('solid meshes: real length and span, nose forward, right number of fins, cheap enough for a phone', () => {
  for (const [k, pf] of Object.entries(PLANFORMS)) {
    const { verts, faces } = jetMesh(k), ext = i => [Math.min(...verts.map(v => v[i])), Math.max(...verts.map(v => v[i]))];
    const [z0, z1] = ext(2), [x0, x1] = ext(0);
    assert.ok(Math.abs(z1 - z0 - pf.len) < 0.6, `${k} length ${z1 - z0}`);
    assert.ok(Math.abs(x1 - x0 - pf.span) < 0.6, `${k} span ${x1 - x0}`);
    assert.ok(faces.length < 190, `${k} faces ${faces.length}`);
    for (const f of faces) assert.ok(Math.abs(Math.hypot(...f.n) - 1) < 1e-6, `${k} degenerate ${f.part} face`);
    const nose = verts.reduce((a, b) => (b[2] > a[2] ? b : a));
    assert.ok(Math.abs(nose[0]) < 1e-9 && Math.abs(nose[1]) < 0.3, `${k} nose tip on the centreline`);
    const tops = verts.filter(v => v[1] > ext(1)[1] - 0.01).map(v => Math.sign(Math.round(v[0] * 10)));
    assert.deepEqual([...new Set(tops)].sort(), k === 'T15' || k === 'T18' ? [-1, 1] : [0], `${k} fins`);
  }
  const lean = k => { const v = jetMesh(k).verts, y = Math.max(...v.map(p => p[1])); return Math.max(...v.filter(p => p[1] > y - 0.01).map(p => p[0])); };
  assert.ok(lean('T18') > lean('T15'), 'T18 fins cant outward');
});

test('paintJet: one colour family per side, a minimum size far away, nothing drawn behind the camera', () => {
  const fills = [], ctx = { beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, stroke() {}, fill() { fills.push(this.fillStyle); } };
  const draw = (z, friendly, minPx) => { fills.length = 0; return paintJet(ctx, { model: 'T16', pos: [0, 0, z], quat: [0, 0, 0, 1], tint: tintOf(friendly),
    toCam: p => p, lens: { focal: 700, cx: 0, cy: 0 }, minPx }); };
  const sum = i => fills.reduce((a, c) => a + +c.match(/\d+/g)[i], 0);
  assert.ok(Math.abs(draw(100, true).size - 15 * 7) < 1); assert.ok(sum(2) > sum(0), 'self is blue');
  draw(100, false); assert.ok(sum(0) > sum(2), 'bandit is red');
  assert.ok(draw(8000, false, 15).size > 13, 'still visible at 8 km');
  assert.equal(draw(-100, false, 15), null); assert.equal(fills.length, 0);
});
