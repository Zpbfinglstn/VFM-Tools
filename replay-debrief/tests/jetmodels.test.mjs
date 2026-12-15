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
writeFileSync(mod, readFileSync(join(HERE, '..', 'static', 'jetmodels.js'), 'utf8'));
const { PLANFORMS, INK_SCALE, jetType, silhouette } = await import(mod);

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
                                   Rean: { name: 'Rean', vehicle: 0 } } },
              timeline: { header: { dave_label: 'Dave', opp_label: 'Rean' } } };
  assert.deepEqual(jetType(d), { dave: 'T16', opponent: 'T15' });
});

test('jetType: .vri-bridge list shape resolves identically', () => {
  const d = { ledger: { players: [{ name: 'Dave', vehicle: 1 },
                                  { name: 'CDRM13-DFC', vehicle: 1 }] },
              timeline: { header: { dave_label: 'Dave', opp_label: 'CDRM13-DFC' } } };
  assert.deepEqual(jetType(d), { dave: 'T16', opponent: 'T16' });
});

test('jetType: exact match — r157 trap, "15" must NOT match "f-15destroyer"', () => {
  // no player literally named '15' (only the substring carrier) -> generic, not T18
  const d2 = { ledger: { players: { 'f-15destroyer': { name: 'f-15destroyer', vehicle: 2 } } },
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