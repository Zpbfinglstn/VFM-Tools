// Contract of what the pilot reads: at most two findings per segment, no contradictions,
// repeats collapsed, plain language, a citation, and the right story from either seat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline } from '../src/doctrine-engine.js';
import { cards, parseFinding } from '../src/coach.js';
import { FINDINGS, renderFinding } from '../src/findings.js';
import { corpusTest, loadCache } from './paths.mjs';
import { fly, aimAt, shoot, replay, UP, ME, HIM } from './flight.mjs';

const IDS = tl => tl.events.map(e => e.id);

test('gun findings count ROUNDS, not bullet events (ROUNDS_PER_EVENT = 2)', () => {
  const d = { rngFt: 2000, rounds: 10, secs: 0.5, hits: 0, missFt: 300, kt: 400 };
  for (const id of ['gun_too_far', 'gun_snap', 'gun_behind', 'gun_ahead', 'gun_off_plane']) {
    assert.match(FINDINGS[id].what(d), /20 rounds/, id);   // 10 events -> 20 rounds
  }
});

corpusTest('at most two findings per segment, never praise next to criticism except landed hits', () => {
  for (const n of ['replay141', 'replay194', 'replay232', 'replay255', 'replay257']) {
    const d = loadCache(n);
    for (const pair of [ME, HIM]) {
      const last = new Map();
      for (const s of buildTimeline(d, pair).segments) {
        assert.ok(s.annotations.length <= 2, `${n} ${s.start}: ${s.annotations.length} findings`);
        const f = s.annotations.map(parseFinding);
        assert.equal(new Set(f.map(x => FINDINGS[x.id].topic)).size, f.length, 'two findings on one topic');
        if (f.some(x => x.sev !== 'ok')) assert.ok(f.every(x => x.sev !== 'ok' || x.id === 'gun_hits'), `${n} ${s.start}: mixed message`);
        for (const x of s.findings) {
          const quiet = FINDINGS[x.id].sev !== 'error' && x.id !== 'gun_hits';
          if (quiet && last.has(x.id)) assert.ok(x.t - last.get(x.id) >= 29 || x.t < last.get(x.id), `${x.id} repeated after ${x.t - last.get(x.id)} s`);
          last.set(x.id, x.t);
        }
      }
    }
  }
});
corpusTest('no raw internals, metric units or blanks in anything the pilot reads', () => {
  for (const n of ['replay141', 'replay232', 'replay255']) for (const pair of [ME, HIM])
    for (const s of buildTimeline(loadCache(n), pair).segments) for (const a of s.annotations) {
      assert.ok(!/undefined|NaN|null|\bEs\b|\bda=|\boa=|\bm\/s\b|\d ?m\b/.test(a), a);
      const [c] = cards([a]);
      assert.ok(c.headline && c.why && c.try, a);
      assert.match(c.ref, /(Shaw|AT-38B).*(VFM replays, n=|doctrine only)/, 'manual citation plus evidence tag');
    }
});
test('every finding renders to a card that parses back to its own id', () => {
  const d = { rngFt: 2400, plane: 20, kt: 300, okt: 420, hits: 2, secs: 1.2, after: 3, rounds: 25, missFt: 80, angles: 40,
    lead: -6, gap: 60, lost: 40, turn: 12, oturn: 15, veh: 1, oveh: 0, g: 6, og: 8, ft: 5200, aa: 60 };
  for (const [id, f] of Object.entries(FINDINGS)) {
    const p = parseFinding(renderFinding(id, d));
    assert.equal(p.id, id); assert.equal(p.sev, f.sev);
    assert.ok(!/undefined|NaN/.test(p.text), `${id}: ${p.text}`);
  }
});
test('one duel, two stories: the shooter is praised, the target is told to jink', () => {
  const level = { axis: UP, rate: 12 };
  const him = fly({ p0: [0, 3000, 0], dir: [0, 0, 1], kt: 450, T: 16, turn: () => level });
  const me = aimAt(fly({ p0: [-60, 3000, -900], dir: [0, 0, 1], kt: 450, T: 16, turn: () => level }), him, 6, 12);
  const data = replay(me, him, shoot(me, 'Me', 8, 9), [{ t: 8.9, targetId: 1 }]);
  const mine = IDS(buildTimeline(data, ME)), his = IDS(buildTimeline(data, HIM));
  assert.ok(mine.includes('gun_hits') && !mine.some(i => /^hit_/.test(i)), String(mine));
  assert.ok(his.includes('hit_no_jink') && !his.includes('gun_hits'), String(his));
});
test('one-circle while faster than him: one_circle_fast for the fast jet only', () => {
  const T = 14, me = fly({ p0: [-60, 3000, 0], dir: [0, 0, 1], kt: 520, T, turn: t => (t > 1 ? { axis: UP, rate: -10 } : null) });
  const him = fly({ p0: [60, 3000, 1200], dir: [0, 0, -1], kt: 330, T, turn: t => (t > 1 ? { axis: UP, rate: 20 } : null) });
  const mine = IDS(buildTimeline(replay(me, him), ME)), his = IDS(buildTimeline(replay(me, him), HIM));
  assert.ok(mine.includes('one_circle_fast'), String(mine)); assert.ok(!his.includes('one_circle_fast'), String(his));
});
test('two-circle: the slower turn is told why; the text names speed only when speed is the reason', () => {
  const T = 9, spin = r => t => (t > 1 ? { axis: UP, rate: r } : null);
  const him = fly({ p0: [250, 3000, 0], dir: [0, 0, -1], kt: 450, T, turn: spin(17) });
  const lose = kt => buildTimeline(replay(fly({ p0: [-250, 3000, 0], dir: [0, 0, 1], kt, T, turn: spin(12) }), him), ME)
    .events.find(e => e.id === 'rate_losing');
  const slow = lose(330), fast = lose(640), fine = lose(470);   // true airspeed: about 285, 560, 410 kt indicated
  assert.ok(slow && fast && fine, `${!!slow} ${!!fast} ${!!fine}`);
  assert.match(renderFinding('rate_losing', slow.d), /you were below that/);
  assert.match(renderFinding('rate_losing', fast.d), /you were above that/);
  assert.match(renderFinding('rate_losing', fine.d), /Your speed was fine for turning\. He was simply pulling harder/);
});
