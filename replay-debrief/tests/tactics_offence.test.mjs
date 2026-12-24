// Offensive, merge and energy detections on synthetic geometry (see tactics.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { trackFeatures } from '../src/regime.js';
import { detectEvents } from '../src/tactics.js';
import { fly, aimAt, shoot, UP, KT } from './flight.mjs';

const run = (me, him, x = {}) => detectEvents({ D: trackFeatures(me), O: trackFeatures(him),
  shots: x.shots || [], oshots: x.oshots || [], hitsOn: x.hitsOn || [], hitsBy: x.hitsBy || [] });
const ids = ev => ev.map(e => e.id);
const has = (ev, id) => assert.ok(ids(ev).includes(id), `expected ${id}, got [${ids(ev)}]`);
const hasNot = (ev, id) => assert.ok(!ids(ev).includes(id), `unexpected ${id} in [${ids(ev)}]`);

// target flies straight; I sit off his beam-rear quarter with my nose swinging onto him
const target = fly({ p0: [0, 3000, 0], dir: [0, 0, 1], kt: 450, T: 14 });
const chaser = (back, from, to) => {
  const raw = fly({ p0: [-back * 0.5, 3000, -back], dir: [0, 0, 1], kt: 450, T: 14 });
  const away = raw.map(r => [...r.slice(0, 7), 0, 0, 0, 1]);
  return aimAt(away, target, from, to);
};

test('held a shot in range without firing: gun_held_fire; firing it or being too far: quiet', () => {
  const me = chaser(800, 5, 7);
  const ev = run(me, target);
  has(ev, 'gun_held_fire');
  assert.ok(ev.find(e => e.id === 'gun_held_fire').d.secs >= 0.8);
  hasNot(run(me, target, { shots: shoot(me, 'Me', 5.5, 6) }), 'gun_held_fire');
  hasNot(run(chaser(1900, 5, 7), target), 'gun_held_fire');      // ~7,000 ft
});
test('burst from beyond effective range with no hit: gun_too_far', () => {
  const me = chaser(1800, 5, 7), ev = run(me, target, { shots: shoot(me, 'Me', 5.2, 6) });
  has(ev, 'gun_too_far');
  assert.ok(ev.find(e => e.id === 'gun_too_far').d.rngFt > 5000);
});
test('missed burst in range is judged by where the rounds went', () => {
  const crossing = fly({ p0: [-300, 3000, 700], dir: [1, 0, 0], kt: 450, T: 14 });
  const me = fly({ p0: [0, 3000, 0], dir: [0, 0, 1], kt: 100, T: 14 });
  const lead = aimAt(me, crossing);
  const skew = deg => lead.map(r => {            // yaw the nose by deg about the vertical
    const s = Math.sin(deg * Math.PI / 360), c = Math.cos(deg * Math.PI / 360), [x, y, z, w] = r.slice(7);
    return [...r.slice(0, 7), c * x + s * z, c * y + s * w, c * z - s * x, c * w - s * y];
  });
  const fire = rows => run(rows, crossing, { shots: shoot(rows, 'Me', 0.6, 1.2) });
  const ahead = fire(skew(4)), behind = fire(skew(-4));
  has(ahead, 'gun_ahead'); has(behind, 'gun_behind');
  assert.ok(ahead.find(e => e.id === 'gun_ahead').d.missFt > 60);
  has(run(lead, crossing, { shots: shoot(lead, 'Me', 0.6, 1.2), hitsBy: [1.3] }), 'gun_hits');
  has(run(skew(4), crossing, { shots: shoot(skew(4), 'Me', 0.6, 0.7) }), 'gun_snap');
});
test('flying past his wing line from behind: overshoot for me, he_overshot for him', () => {
  const him = fly({ p0: [0, 3000, 0], dir: [0, 0, 1], kt: 380, T: 14 });
  const me = fly({ p0: [60, 3000, -400], dir: [0, 0, 1], kt: 560, T: 14 });
  const mine = run(me, him), his = run(him, me);
  has(mine, 'overshoot'); has(his, 'he_overshot');
  hasNot(his, 'overshoot'); hasNot(mine, 'he_overshot');
  assert.ok(Math.abs(mine.find(e => e.id === 'overshoot').d.kt - 155) < 30, 'speed excess reported in IAS knots');
  const slow = run(fly({ p0: [60, 3000, -400], dir: [0, 0, 1], kt: 385, T: 14 }), him);
  hasNot(slow, 'overshoot');
});
test('the jet that turns first at a head-on pass wins the angles; seats mirror', () => {
  const early = t => (t > 4.2 && t < 13 ? { axis: UP, rate: 18 } : null);
  const me = fly({ p0: [-250, 3000, -1500], dir: [0, 0, 1], kt: 480, T: 14, turn: early });
  const him = fly({ p0: [250, 3000, 1500], dir: [0, 0, -1], kt: 480, T: 14, turn: t => (t > 8 ? { axis: UP, rate: 18 } : null) });
  const a = run(me, him).find(e => /^merge_/.test(e.id)), b = run(him, me).find(e => /^merge_/.test(e.id));
  assert.equal(a && a.id, 'merge_won'); assert.equal(b && b.id, 'merge_lost');
  assert.ok(a.d.lead > 4 && b.d.lead < -4, `lead ${a.d.lead} / ${b.d.lead}`);
});
test('slow with him close: slow_near_him; same speed with him far away: quiet', () => {
  const me = fly({ p0: [0, 3000, 0], dir: [0, 0, 1], kt: 330, T: 12 });
  has(run(me, fly({ p0: [1200, 3000, 0], dir: [0, 0, 1], kt: 360, T: 12 })), 'slow_near_him');
  hasNot(run(me, fly({ p0: [4000, 3000, 0], dir: [0, 0, 1], kt: 360, T: 12 })), 'slow_near_him');
  hasNot(run(me, fly({ p0: [1200, 3000, 0], dir: [0, 0, 1], kt: 290, T: 12 })), 'slow_near_him');   // he is slower still
  const quick = fly({ p0: [0, 3000, 0], dir: [0, 0, 1], kt: 440, T: 12, speed: t => (t > 4 && t < 7 ? 330 : 440) });
  hasNot(run(quick, fly({ p0: [1200, 3000, 0], dir: [0, 0, 1], kt: 420, T: 12 })), 'slow_near_him');
});
test('only a big energy gap is reported, with the right sign per seat', () => {
  const hi = fly({ p0: [0, 4600, 0], dir: [0, 0, 1], kt: 480, T: 12 });
  const lo = fly({ p0: [1200, 3000, 0], dir: [0, 0, 1], kt: 440, T: 12 });
  has(run(hi, lo), 'energy_up'); has(run(lo, hi), 'energy_down');
  const near = fly({ p0: [0, 3500, 0], dir: [0, 0, 1], kt: 480, T: 12 });
  for (const e of ['energy_up', 'energy_down']) hasNot(run(near, lo), e);
});
