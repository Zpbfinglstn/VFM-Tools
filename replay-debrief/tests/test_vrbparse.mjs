// node --test suite for vrbparse.js — parser parity against the phase-1 cache
// ground truth (NOT the parser's own output). vrbparse.js is a pure ES module
// (imports nothing), copied to a temp .mjs for node ESM resolution.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { corpusTest, loadCache, REPLAYS as VRBS } from './paths.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'vrb-'));
const mod = join(dir, 'vrbparse.mjs');
copyFileSync(join(HERE, '..', 'src', 'vrbparse.js'), mod);
copyFileSync(join(HERE, '..', 'src', 'game-numbers.js'), join(dir, 'game-numbers.js'));   // vrbparse dep
const { parseVrb, mergeVri, pickTracks, nearestAt } = await import(mod);

const cache194 = loadCache('replay194');
const vrb194 = () => readFileSync(join(VRBS, 'replay194.vrb'));

corpusTest('replay194 parity: kf counts + first/last positions vs cache', () => {
  const p = parseVrb(vrb194());
  const byLabel = {};
  for (const t of p.tracks) byLabel[t.meta ? t.meta[1] : String(t.eid)] = t;
  const dave = byLabel['Dave'];
  const opp = byLabel[cache194.timeline.header.opp_label];
  assert.equal(dave.kfs.length, cache194.keyframes.dave.length);   // 396
  assert.equal(opp.kfs.length, cache194.keyframes.opponent.length); // 426
  const close = (a, b) => Math.abs(Math.round(a * 10) / 10 - b) <= 1e-6; // cache rounds pos to 1dp (_round_kfs)
  for (const [pk, ck] of [[dave, cache194.keyframes.dave], [opp, cache194.keyframes.opponent]]) {
    for (const i of [0, pk.kfs.length - 1]) {
      const a = pk.kfs[i], b = ck[i];
      assert.ok(close(a[1], b[1]) && close(a[2], b[2]) && close(a[3], b[3]),
        `pos mismatch track kf${i}: ${a.slice(1, 4)} vs ${b.slice(1, 4)}`);
    }
  }
});

corpusTest('replay194 parity: bullet count + 100% byte consumption', () => {
  const p = parseVrb(vrb194());
  assert.equal(p.events.filter(e => e.tidx === 3).length, cache194.bullets.length); // 139
  assert.equal(p.bytesConsumed, p.byteTotal);
});

corpusTest('quat integrity: all |q| ≈ 1 (the int32-carry fix proof)', () => {
  const p = parseVrb(vrb194());
  for (const t of p.tracks) for (const kf of t.kfs) {
    const n = Math.hypot(kf[7], kf[8], kf[9], kf[10]);
    assert.ok(Math.abs(n - 1) <= 1e-3, `|q|=${n} (per-component decode would corrupt this)`);
  }
});

corpusTest('replay157 gate: multi-aircraft (.vri 8 players) -> not 1v1', () => {
  const p = parseVrb(readFileSync(join(VRBS, 'replay157.vrb')));
  // 17 motion tracks: 6 meta (players) + 11 meta-less etype=2 (non-player entities);
  // the authoritative player count is the .vri (8), per the ledger.
  assert.equal(p.tracks.filter(t => t.meta).length, 6);
  const vri = JSON.parse(readFileSync(join(VRBS, 'replay157.vri'), 'utf8'));
  const m = mergeVri(p, vri);
  assert.equal(m.playerCount, 8);
  assert.equal(m.isOneVOne, false);
  // raw-.vrb-only fallback (no .vri) still gates: 6 labeled > 2 -> false
  assert.equal(mergeVri(p, null).isOneVOne, false);
});

corpusTest('bad input: garbage + truncated -> Error, no silent garbage', () => {
  assert.throws(() => parseVrb(new Uint8Array([1, 2, 3]).buffer), Error);
  const good = vrb194();
  assert.throws(() => parseVrb(good.subarray(0, good.length >> 1)), Error);
});

corpusTest('track attribution mirrors engine rules (regime.py:126-166)', () => {
  const [d194, o194] = pickTracks(parseVrb(vrb194()).tracks);
  assert.equal(d194.meta[1], 'Dave');
  assert.equal(o194.meta[1], JSON.parse(readFileSync(join(VRBS, 'replay194.vri'), 'utf8')).players.map(p => p.name).find(n => n !== 'Dave'));
  const p157 = parseVrb(readFileSync(join(VRBS, 'replay157.vrb')));
  const [d157, o157] = pickTracks(p157.tracks);
  assert.equal(String(d157.meta[1]), 'Dave'); // hermes finding: NOT labeled[0] (another player)
  assert.equal(o157.meta, null);              // meta-less track -> label = str(eid)
  assert.equal(String(o157.eid), '15');       // engine cache: opponent '15' (10 kfs)
  assert.ok(nearestAt(d157.kfs, 100) >= 0 && nearestAt(o157.kfs, 100) >= 0);
});