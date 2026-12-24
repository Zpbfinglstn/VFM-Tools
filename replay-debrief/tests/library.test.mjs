// Replay library model: pairing files, reading .vri metadata, results, dates, filters, sorting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pairFiles, mergeEntries, readMeta, resolveDates, resultFor, seatOf, pilotCounts, jetChoices, filterSort, matchups, NO_FILTER } from '../src/library.js';
import { corpusTest, REPLAYS } from './paths.mjs';

const P = (name, team, vehicle, kills = 0, deaths = 0) => ({ name, team, vehicle, kills, deaths });
const vri = (players, end, stamp = '2/22/2026 4:20:49 PM', duration = 60) => ({ players, duration, s_timeRecorded: stamp, logEvents: end ? [{ time: 1, message: 'Match ended: ' + end }] : [] });
const entry = (name, v) => ({ name, meta: readMeta(v) });

test('pairFiles: same name in the same folder, any case, orphan .vri ignored', () => {
  const out = pairFiles([{ name: 'a.vrb', path: 'x/a.vrb', file: 1 }, { name: 'A.VRI', path: 'x/A.VRI', file: 2 },
    { name: 'a.vrb', path: 'y/a.vrb', file: 3 }, { name: 'b.vri', path: 'x/b.vri', file: 4 }, { name: 'note.txt', path: 'x/note.txt', file: 5 }]);
  assert.deepEqual(out.map(e => [e.name, e.vrb, e.vri]), [['a', 1, 2], ['a', 3, null]]);
});
test('mergeEntries: a reload replaces, a different file with the same name is kept beside it', () => {
  const f = (size, lastModified) => ({ size, lastModified });
  const one = mergeEntries([], [{ name: 'r', path: '', vrb: f(10, 1), vri: null }]).list;
  assert.deepEqual(mergeEntries(one, [{ name: 'r', path: 'dir/r.vrb', vrb: f(10, 1), vri: null }]).list.map(e => e.name), ['r']);
  const two = mergeEntries(one, [{ name: 'r', path: 'old/r.vrb', vrb: f(99, 2), vri: null }]).list;
  assert.deepEqual(two.map(e => e.name), ['r', 'r (2)']);
  assert.deepEqual(mergeEntries(two, [{ name: 'r', path: 'old/r.vrb', vrb: f(120, 3), vri: null }]).list.map(e => [e.name, e.vrb.size]), [['r', 10], ['r (2)', 120]]);
});
test('result: the match log decides, the score is the fallback, otherwise unknown', () => {
  const A = P('Me', 0, 1, 0, 1), B = P('Him', 1, 0, 1, 0);
  assert.equal(resultFor(readMeta(vri([A, B], 'Alpha wins!')), ' me '), 'win');       // log beats the kill count
  assert.equal(resultFor(readMeta(vri([A, B], 'Alpha wins!')), 'Him'), 'loss');
  assert.equal(resultFor(readMeta(vri([A, B], 'Draw')), 'Me'), 'draw');
  assert.equal(resultFor(readMeta(vri([A, B])), 'Me'), 'loss');
  assert.equal(resultFor(readMeta(vri([P('Me', 0, 1), P('Him', 1, 0)])), 'Me'), null);
  assert.equal(resultFor(readMeta(vri([A, B], 'Alpha wins!')), 'Nobody'), null);
  assert.equal(resultFor(null, 'Me'), null);
});
test('readMeta survives junk', () => {
  for (const junk of [null, 5, {}, { players: 'x', logEvents: 3 }, { players: [null, {}], logEvents: [null, { message: 7 }] }]) assert.deepEqual(readMeta(junk).players, []);
});
test('dates: day/month order is settled over the whole library, then by AM/PM', () => {
  const at = (...stamps) => { const e = stamps.map((s, i) => entry('r' + i, vri([], '', s))); resolveDates(e); return e.map(x => { const d = new Date(x.meta.date); return x.meta.date && [d.getMonth() + 1, d.getDate(), d.getHours()]; }); };
  assert.deepEqual(at('2/3/2026 4:20:49 PM'), [[2, 3, 16]]);
  assert.deepEqual(at('02/03/2026 16:20:49', '22/02/2026 09:00:00'), [[3, 2, 16], [2, 22, 9]]);
  assert.deepEqual(at('02.03.2026 16:20:49'), [[3, 2, 16]]);
  assert.deepEqual(at('2026-02-22 12:05:00'), [[2, 22, 12]]);
  assert.deepEqual(at('2/22/2026 12:05:00 AM'), [[2, 22, 0]]);
  assert.deepEqual(at('soon'), [null]);
});

const LIB = [
  entry('replay2', vri([P('Me', 0, 1, 1), P('Bo<b>', 1, 0)], 'Alpha wins!', '1/5/2026 1:00:00 PM', 90)),
  entry('replay10', vri([P('Me', 1, 1), P('Cy', 0, 2, 1)], 'Alpha wins!', '1/6/2026 1:00:00 PM', 30)),
  entry('replay3', vri([P('Me', 0, 2), P('Cy', 0, 1), P('Bo<b>', 1, 0), P('Di', 1, 0)], 'Bravo wins!', '1/7/2026 1:00:00 PM', 300)),
  entry('replay4', vri([P('Cy', 0, 1), P('Di', 1, 1, 1)], 'Bravo wins!', '1/8/2026 1:00:00 PM', 45)),
  { name: 'pending', meta: null },
];
resolveDates(LIB);
const names = q => filterSort(LIB, 'Me', Object.assign({}, NO_FILTER, q)).map(e => e.name);
test('filters: jets and result are from the chosen pilot\'s side; multi matches any hostile jet', () => {
  assert.deepEqual(names({}), ['replay4', 'replay3', 'replay10', 'replay2', 'pending']);
  assert.deepEqual(names({ mine: 'T-16' }), ['replay10', 'replay2']);
  assert.deepEqual(names({ theirs: 'T-15' }), ['replay3', 'replay2']);
  assert.deepEqual(names({ result: 'loss' }), ['replay3', 'replay10']);
  assert.deepEqual(names({ type: 'multi' }), ['replay3', 'pending']);
  assert.deepEqual(names({ text: 'cy T-18' }), ['replay3', 'replay10']);
});
test('sorting: unknown values stay last in both directions; names sort by number', () => {
  assert.deepEqual(names({ sort: 'duration', dir: 1 }), ['replay10', 'replay4', 'replay2', 'replay3', 'pending']);
  assert.deepEqual(names({ sort: 'duration', dir: -1 }), ['replay3', 'replay2', 'replay4', 'replay10', 'pending']);
  assert.deepEqual(names({ sort: 'result', dir: -1 }).slice(0, 1), ['replay2']);
  assert.deepEqual(names({ sort: 'name', dir: 1 }), ['pending', 'replay2', 'replay3', 'replay4', 'replay10']);
});
test('pilots, jet choices and matchups', () => {
  assert.deepEqual(pilotCounts(LIB).slice(0, 2).map(p => [p.name, p.count]), [['Cy', 3], ['Me', 3]]);
  assert.deepEqual(jetChoices(LIB, 'Me'), { mine: ['T-16', 'T-18'], theirs: ['T-15', 'T-18'] });
  assert.deepEqual(seatOf(LIB[2].meta, 'me').foes.map(f => f.name), ['Bo<b>', 'Di']);
  assert.deepEqual(matchups(LIB, 'Me').map(m => [m.mine, m.theirs, m.n, m.win, m.loss]), [['T-16', 'T-15', 1, 1, 0], ['T-16', 'T-18', 1, 0, 1]]);
});
corpusTest('real folder: every replay is listed, dated and counted once', () => {
  const list = pairFiles(readdirSync(REPLAYS).map(name => ({ name, path: 'Replays/' + name, file: name })));
  for (const e of list) e.meta = readMeta(JSON.parse(readFileSync(join(REPLAYS, e.vri), 'utf8')));
  resolveDates(list);
  const pilot = pilotCounts(list)[0];
  assert.equal(pilot.count, list.length, 'the owner is in every replay');
  assert.ok(list.every(e => e.meta.date > Date.UTC(2020, 0) && e.meta.duration > 0));
  const m = matchups(list, pilot.name), duels = filterSort(list, pilot.name, Object.assign({}, NO_FILTER, { type: 'duel' }));
  assert.equal(m.reduce((a, x) => a + x.n, 0), duels.length);
  for (const x of m) assert.equal(x.win + x.loss + x.draw + x.open, x.n);
});
