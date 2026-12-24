// Detector tests on synthetic geometry: each new coaching detection must fire on the
// situation it describes, stay quiet on the nearest harmless one, and read correctly
// from the other seat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { trackFeatures } from '../src/regime.js';
import { fixShooters, detectEvents } from '../src/tactics.js';
import { fly, aimAt, shoot, UP, KT, FT } from './flight.mjs';

const run = (me, him, { shots = [], oshots = [], hitsOn = [], hitsBy = [], crashes = [] } = {}) =>
  detectEvents({ D: trackFeatures(me), O: trackFeatures(him), shots, oshots, hitsOn, hitsBy, crashes });
const ids = ev => ev.map(e => e.id);
const has = (ev, id) => assert.ok(ids(ev).includes(id), `expected ${id}, got [${ids(ev)}]`);
const hasNot = (ev, id) => assert.ok(!ids(ev).includes(id), `unexpected ${id} in [${ids(ev)}]`);

// ---- defending against a gun: he sits 3,000 ft behind a turning target and fires at t = 8 s
const level = { axis: UP, rate: 12 };
const defender = turn => fly({ p0: [0, 3000, 0], dir: [0, 0, 1], kt: 450, T: 16, turn });
const attacker = him => aimAt(fly({ p0: [-60, 3000, -900], dir: [0, 0, 1], kt: 450, T: 16, turn: () => level }), him, 6, 12);
const pull = t => (t < 8 ? level : { axis: [0, 0, 1], rate: 16 });       // rolls out of the turn plane

test('shot at while holding the same turn: shot_no_jink; a hit turns it into hit_no_jink', () => {
  const me = defender(() => level), him = attacker(me), oshots = shoot(him, 'Him', 8, 9);
  has(run(me, him, { oshots }), 'shot_no_jink');
  const hit = run(me, him, { oshots, hitsOn: [8.9] });
  has(hit, 'hit_no_jink'); hasNot(hit, 'shot_no_jink');
  const e = hit.find(x => x.id === 'hit_no_jink');
  assert.ok(e.d.plane < 20, `plane change ${e.d.plane}`);
  assert.ok(e.d.rngFt > 2000 && e.d.rngFt < 4000, `range ${e.d.rngFt}`);
});
test('rolling out of plane as he fires is credited as jink_worked, not faulted', () => {
  const me = defender(pull), him = attacker(me), ev = run(me, him, { oshots: shoot(him, 'Him', 8, 8.6) });
  has(ev, 'jink_worked'); hasNot(ev, 'shot_no_jink');
});
test('nobody firing means no gun-defence finding', () => {
  const me = defender(() => level), ev = run(me, attacker(me));
  for (const id of ['shot_no_jink', 'jink_worked', 'hit_no_jink']) hasNot(ev, id);
});
test('reversing with the bandit still behind: reversal_early; holding the turn: quiet', () => {
  const rev = defender(t => ({ axis: UP, rate: t < 8 ? 12 : -14 }));
  has(run(rev, attacker(rev)), 'reversal_early');
  const hold = defender(() => level);
  hasNot(run(hold, attacker(hold)), 'reversal_early');
});

// ---- hitting the ground: damage nobody fired, taken at ground level. Low flying alone is
// not a crash (several corpus jets skim the surface and fight on), and unexplained damage
// high up is not the ground.
test('cfit_deck needs ground level AND damage without rounds', () => {
  const him = fly({ p0: [2500, 3000, 0], dir: [0, 0, 1], kt: 450, T: 12 });
  const dive = fly({ p0: [0, 900, 0], dir: [0, -0.5, 1], kt: 400, T: 9.8 });      // reaches ~0 m at the end
  assert.ok(dive[dive.length - 1][2] < 60, `ends at ${dive[dive.length - 1][2]} m`);
  has(run(dive, him, { crashes: [9.8] }), 'cfit_deck');
  hasNot(run(dive, him), 'cfit_deck');
  hasNot(run(dive, him, { crashes: [2] }), 'cfit_deck');
});

// ---- shooter attribution
test('fixShooters: rounds go to the jet whose nose they left, not the nearest one', () => {
  const me = fly({ p0: [0, 3000, 0], dir: [0, 0, 1], kt: 450, T: 6 });
  const him = fly({ p0: [30, 3000, 900], dir: [0, 0, -1], kt: 450, T: 6 });
  const b = shoot(him, 'Me', 1, 1.5);                       // mislabelled as mine
  const out = fixShooters(b, trackFeatures(me), trackFeatures(him), 'Me', 'Him');
  assert.ok(out.every(x => x.shooter === 'Him'), JSON.stringify(out.map(x => x.shooter)));
  assert.equal(b[0].shooter, 'Me', 'input is not mutated');
  const mine = shoot(me, 'Me', 1, 1.5);
  assert.ok(fixShooters(mine, trackFeatures(me), trackFeatures(him), 'Me', 'Him').every(x => x.shooter === 'Me'));
  assert.equal(fixShooters([{ t: 1, shooter: 'Me' }], trackFeatures(me), trackFeatures(him), 'Me', 'Him')[0].shooter, 'Me');
});
