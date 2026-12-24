// Shooter attribution at the source: muzzle direction against each jet's nose.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shooterOf, parseVrb, pickTracks } from '../src/vrbparse.js';
import { fixShooters } from '../src/tactics.js';
import { trackFeatures } from '../src/regime.js';
import { fly, shoot, noseQuat } from './flight.mjs';
import { corpusTest, loadCache, REPLAYS } from './paths.mjs';

test('a round spawning beside the target still belongs to the jet whose nose it left', () => {
  const A = { id: 'A', kfs: fly({ p0: [0, 3000, 0], dir: [0, 0, 1], kt: 400, T: 4 }) };
  const B = { id: 'B', kfs: fly({ p0: [40, 3000, 300], dir: [1, 0, 0], kt: 400, T: 4 }) };
  const r = shoot(A.kfs, 'A', 1, 1)[0];
  r.pos = B.kfs[5].slice(1, 4);                       // recorded right on top of B
  assert.equal(shooterOf(r, [A, B]).jet.id, 'A');
  assert.equal(shooterOf(r, [B, A]).jet.id, 'A');
});

test('noses within 10 deg of each other: the nearer jet fired', () => {
  const A = { id: 'A', kfs: fly({ p0: [0, 3000, 0], dir: [0, 0, 1], kt: 400, T: 4 }) };
  const B = { id: 'B', kfs: fly({ p0: [0, 3000, 900], dir: [0.1, 0, 1], kt: 400, T: 4 }) };
  assert.equal(shooterOf(shoot(A.kfs, 'A', 2, 2)[0], [A, B]).jet.id, 'A');
  assert.equal(shooterOf(shoot(B.kfs, 'B', 2, 2)[0], [A, B]).jet.id, 'B');
});

test('reports how badly the best nose fits, so a lobby can say unknown', () => {
  const A = { kfs: [[0, 0, 0, 0, 0, 0, 0, ...noseQuat([0, 0, 1])]] };
  assert.ok(shooterOf({ t: 0, pos: [0, 0, 0], vel: [1000, 0, 0] }, [A]).off > 80);
  assert.equal(shooterOf({ t: 0, pos: [0, 0, 0], vel: [1000, 0, 0] }, []), null);
});

corpusTest('raw file, exported cache and the coaching agree on every round', () => {
  for (const n of ['replay255', 'replay232', 'replay194', 'replay116']) {
    const b = readFileSync(join(REPLAYS, n + '.vrb')), p = parseVrb(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    const pair = pickTracks(p.tracks), d = loadCache(n);
    const js = p.events.filter(e => e.tidx === 3).map(e => String(shooterOf(e, pair).jet.meta[1]));
    assert.deepEqual(js, d.bullets.map(q => q.shooter), `${n}: src/vrbparse.js vs tools/shooter.py`);
    const again = fixShooters(d.bullets, trackFeatures(d.keyframes.dave), trackFeatures(d.keyframes.opponent), d.tracks.dave.label, d.tracks.opponent.label);
    assert.deepEqual(again.map(q => q.shooter), js, `${n}: fixShooters has nothing left to correct`);
  }
});
