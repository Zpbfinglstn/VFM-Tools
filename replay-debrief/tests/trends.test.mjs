// Trends must repeat the Lessons tab, not invent anything: same items, same times, either seat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseDuel, aggregate } from '../src/trends.js';
import { matchDebrief, habitOf } from '../src/debrief.js';
import { computeAndAttach } from '../src/doctrine-engine.js';
import { outcomeAt } from '../src/coach.js';
import { setPerspective, getPerspective } from '../src/perspective.js';
import { corpusTest, loadCache } from './paths.mjs';

const item = (habit, head, t, count = 1) => ({ habit, id: habit, head, t, count });
const row = (name, date, fix, good = []) => ({ entry: { name, meta: { date } }, res: { fix, good } });

test('aggregate counts duels per habit, names the commonest variant, newest example first', () => {
  const a = aggregate([row('old', 1, [item('jink', 'Hit in the same turn', 10, 3)]), row('new', 9, [item('jink', 'Hit in the same turn', 20), item('merge', 'Lost the merge', 5)]),
    row('mid', 5, [item('jink', 'Shot at without jinking', 30)], [item('gun', 'Gun hits landed', 7)])]);
  assert.equal(a.n, 3);
  assert.deepEqual(a.fix.map(f => [f.habit, f.head, f.duels, f.times, f.variants]), [['jink', 'Hit in the same turn', 3, 5, 2], ['merge', 'Lost the merge', 1, 1, 1]]);
  assert.deepEqual(a.fix[0].examples.map(e => [e.entry.name, e.t]), [['new', 20], ['old', 10], ['mid', 30]]);
  assert.deepEqual(a.good.map(g => g.head), ['Gun hits landed']);
  assert.deepEqual(aggregate([]), { n: 0, fix: [], good: [] });
});
test('no seat, no analysis', () => {
  assert.equal(analyseDuel(null, 'x'), null);
  assert.equal(analyseDuel({ _oneVOne: false, timeline: { header: { dave_label: 'x' } } }, 'x'), null);
  assert.equal(analyseDuel({ timeline: { header: { dave_label: 'a', opp_label: 'b' } }, keyframes: {} }, 'x'), null);
});
corpusTest('same items and times as the Lessons tab, from both seats, without moving the current seat', () => {
  for (const name of ['replay116', 'replay194', 'replay232', 'replay255']) for (const seat of ['dave', 'opponent']) {
    const data = loadCache(name), hdr = data.timeline.header, pilot = seat === 'dave' ? hdr.dave_label : hdr.opp_label;
    setPerspective('dave');
    const res = analyseDuel(loadCache(name), pilot);
    assert.equal(getPerspective().self, 'dave');
    setPerspective(seat);
    computeAndAttach(data);
    const segs = data.timeline.segments, out = outcomeAt(data, Math.max(hdr.end_t, segs[segs.length - 1].end + 1));
    const deb = matchDebrief(data.timeline, out), pick = x => [habitOf(x.id), x.head, x.t, x.count];
    assert.deepEqual(res.fix.map(x => [x.habit, x.head, x.t, x.count]), deb.fix.map(pick), `${name} ${seat} fix`);
    assert.deepEqual(res.good.map(x => [x.habit, x.head, x.t, x.count]), deb.good.map(pick), `${name} ${seat} good`);
    assert.equal(res.won, out ? out.won : null);
  }
  setPerspective('dave');
});
