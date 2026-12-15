// node --test suite for upload.js parseReplaySet (F3b, Dave item 6).
// parseReplaySet is pure (no DOM / app state at call time), so the test stubs
// app.js, copies vrbparse.js + upload.js to a temp dir for ESM resolution, and
// feeds synthetic entries wrapping REAL .vrb bytes (LZ4 parse needs real bytes;
// the pairing / gate structure is the synthetic part under test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const VRBS = '/workspace/Replays';
const dir = mkdtempSync(join(tmpdir(), 'upload-'));
writeFileSync(join(dir, 'app.js'),
  'export const state = {}; export const render = () => {}; ' +
  'export const replayHooks = {}; export const camDefaults = () => {};\n');
copyFileSync(join(HERE, '..', 'static', 'vrbparse.js'), join(dir, 'vrbparse.js'));
copyFileSync(join(HERE, '..', 'static', 'perspective.js'), join(dir, 'perspective.js'));
copyFileSync(join(HERE, '..', 'static', 'settings.js'), join(dir, 'settings.js')); // v5: perspective imports SETTINGS
copyFileSync(join(HERE, '..', 'static', 'regime.js'), join(dir, 'regime.js'));
copyFileSync(join(HERE, '..', 'static', 'render.js'), join(dir, 'render.js'));   // v11: doctrine-engine imports tasToIas
copyFileSync(join(HERE, '..', 'static', 'jetmodels.js'), join(dir, 'jetmodels.js')); // render.js imports it
copyFileSync(join(HERE, '..', 'static', 'doctrine-engine.js'), join(dir, 'doctrine-engine.js'));
copyFileSync(join(HERE, '..', 'static', 'upload.js'), join(dir, 'upload.js'));
const { parseReplaySet } = await import(join(dir, 'upload.js'));

const ab = (p) => { const b = readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const txt = (p) => readFileSync(p, 'utf8');
const vrbFile = (p) => ({ arrayBuffer: async () => ab(p), text: async () => '' });
const vriFile = (s) => ({ arrayBuffer: async () => new ArrayBuffer(0), text: async () => s });

test('parseReplaySet pairs .vrb/.vri by basename; orphan .vri ignored', async () => {
  const out = await parseReplaySet([
    { name: 'alpha.vrb', file: vrbFile(join(VRBS, 'replay194.vrb')) },
    { name: 'alpha.vri', file: vriFile(txt(join(VRBS, 'replay194.vri'))) },
    { name: 'beta.vri', file: vriFile(txt(join(VRBS, 'replay157.vri'))) }, // no .vrb
  ]);
  assert.deepEqual(out.map(r => r.name), ['alpha'], 'only the paired .vrb loads');
  assert.equal(out[0].gated, false, 'r194 1v1 not gated');
});

test('parseReplaySet: multi-aircraft .vri -> gated + playerCount', async () => {
  const out = await parseReplaySet([
    { name: 'x.vrb', file: vrbFile(join(VRBS, 'replay157.vrb')) },
    { name: 'x.vri', file: vriFile(txt(join(VRBS, 'replay157.vri'))) },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].gated, true, 'multi-aircraft suppressed');
  assert.equal(out[0].playerCount, 8, 'r157 has 8 players');
});

test('parseReplaySet: missing .vri -> render-only fallback, no gate flag', async () => {
  const out = await parseReplaySet([
    { name: 'y.vrb', file: vrbFile(join(VRBS, 'replay194.vrb')) }, // no .vri
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].gated, false, 'labeled-track fallback: 2 tracks -> not multi-ac');
  assert.equal(out[0].playerCount, 2, 'mergeVri labeled fallback');
});

test('parseReplaySet: unparseable .vrb skipped, good ones survive', async () => {
  const out = await parseReplaySet([
    { name: 'bad.vrb', file: vrbFile('/dev/null') }, // empty -> LZ4 fails
    { name: 'good.vrb', file: vrbFile(join(VRBS, 'replay194.vrb')) },
  ]);
  assert.deepEqual(out.map(r => r.name), ['good'], 'bad .vrb skipped, good kept');
});