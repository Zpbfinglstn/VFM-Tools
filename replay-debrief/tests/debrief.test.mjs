// Match-level debrief: what to fix, what went well, ranked, with a time and a drill.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchDebrief } from '../src/debrief.js';
import { FINDINGS } from '../src/findings.js';
import { buildTimeline } from '../src/doctrine-engine.js';
import { corpusTest, loadCache } from './paths.mjs';

const gun = { rngFt: 3000, plane: 10, kt: 430, hits: 0, secs: 0.6, rounds: 20, missFt: 60 };
const ev = (id, t, d = {}) => ({ id, t, d: { ...gun, secs: 6, angles: 40, lead: 0, okt: 440, after: 2, ...d } });
const seg = [{ start: 0, end: 60, annotations: [], stats: {} }];

test('three fixes at most, ranked by impact, each with a jump time and a drill', () => {
  const d = matchDebrief({ segments: seg, events: [ev('gun_too_far', 5), ev('merge_lost', 10), ev('slow_near_him', 20),
    ev('reversal_early', 30), ev('hit_no_jink', 40, { hits: 2 })] }, { won: false });
  assert.deepEqual(d.fix.map(f => f.id), ['hit_no_jink', 'reversal_early', 'merge_lost']);
  for (const f of d.fix) {
    assert.equal(typeof f.t, 'number'); assert.ok(f.drill.length > 30); assert.ok(f.what.length > 20); assert.ok(f.head);
  }
});
test('the same habit is one item with a count, not three items', () => {
  const d = matchDebrief({ segments: seg, events: [ev('shot_no_jink', 10), ev('shot_no_jink', 25), ev('hit_no_jink', 40, { hits: 1 })] }, { won: false });
  assert.equal(d.fix.length, 1);
  assert.equal(d.fix[0].id, 'hit_no_jink'); assert.equal(d.fix[0].count, 3); assert.deepEqual(d.fix[0].times, [10, 25, 40]);
});
test('in a lost duel the last hit taken outranks an earlier, equally bad one', () => {
  const events = [ev('hit_after_reversal', 12, { hits: 1 }), ev('hit_headon', 50, { hits: 3 })];
  assert.equal(matchDebrief({ segments: seg, events }, { won: false }).fix[0].id, 'hit_headon');
  assert.equal(matchDebrief({ segments: seg, events }, { won: true }).fix[0].id, 'hit_after_reversal');
  assert.ok(matchDebrief({ segments: seg, events }, { won: false }).fix[0].decisive);
});
test('one or two things done well; with nothing recorded it says so instead of inventing', () => {
  const d = matchDebrief({ segments: seg, events: [ev('gun_hits', 8, { hits: 2 }), ev('jink_worked', 20, { plane: 80 }), ev('angles_held', 30)] }, { won: true });
  assert.deepEqual(d.good.map(g => g.id), ['gun_hits', 'jink_worked']);
  assert.equal(d.fix.length, 0);
  const slow = matchDebrief({ segments: seg, events: [ev('slow_near_him', 20)] }, { won: false });
  assert.deepEqual(slow.good, []);
  assert.deepEqual(matchDebrief({ segments: seg, events: [] }, {}).good.map(g => g.id), ['kept_speed']);
});
test('every finding that can be a problem has a drill, a citation and an evidence tag rule', () => {
  for (const [id, f] of Object.entries(FINDINGS)) {
    assert.ok(/(Shaw|AT-38B)/.test(f.cite), `${id} citation`);
    if (f.sev !== 'ok') assert.ok(f.drill && f.drill.length > 30, `${id} has no drill`);
  }
  assert.equal(new Set(Object.values(FINDINGS).map(f => f.head)).size, Object.keys(FINDINGS).length, 'headlines are unique keys');
});
corpusTest('real duel: both seats get their own debrief', () => {
  const d = loadCache('replay232');
  const a = matchDebrief(buildTimeline(d, { self: 'dave', bandit: 'opponent' }), { won: false });
  const b = matchDebrief(buildTimeline(d, { self: 'opponent', bandit: 'dave' }), { won: true });
  assert.ok(a.fix.length >= 1 && a.fix.length <= 3, `fixes ${a.fix.length}`);
  assert.notDeepEqual(a, b);
  assert.ok(b.good.some(g => g.id === 'gun_hits'), 'the winner landed the hits');
});
