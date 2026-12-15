// F3c perspective module — pure state (no DOM, no app import). The selector's
// honest-availability + self/bandit flip that the render modules re-center on.
import test from 'node:test';
import assert from 'node:assert';
import { getPerspective, setPerspective, listPlayers, sideLabels, onPerspectiveChange, rawSideLabels }
  from '../static/perspective.js';

test('v8 §1.1: MULTIPLE listeners all fire, in registration order (no overwrite)', () => {
  // regression: single-callback slot let LESSONS overwrite DOCTRINE_ENGINE's rebuild
  const order = [];
  onPerspectiveChange(() => order.push('first'));
  onPerspectiveChange(() => order.push('second'));
  setPerspective('opponent');
  setPerspective('dave');
  assert.deepEqual(order, ['first', 'second', 'first', 'second']);
});
test('v8 §1.2: rawSideLabels returns REAL labels (anonymize-proof shooter matching)', () => {
  const data = { tracks: { dave: { label: 'CDRM13-DFC' }, opponent: { label: 'Enemy' } },
                 timeline: { header: {} } };
  setPerspective('dave');
  let r = rawSideLabels(data);
  assert.equal(r.selfLabel, 'CDRM13-DFC');
  assert.equal(r.banditLabel, 'Enemy');
  setPerspective('opponent');
  r = rawSideLabels(data);
  assert.equal(r.selfLabel, 'Enemy'); // follows perspective, never display aliases
  setPerspective('dave');
});

test('default perspective is dave = SELF (engine pair preserved)', () => {
  const p = getPerspective();
  assert.equal(p.self, 'dave');
  assert.equal(p.bandit, 'opponent');
});

test('listPlayers: cache path lists the renderable pair with header labels', () => {
  const data = { timeline: { header: { dave_label: 'Dave', opp_label: 'BANDIT — 15' } } };
  const ps = listPlayers(data);
  assert.equal(ps.length, 2); // honest: only the two keyframe tracks render
  assert.equal(ps[0].id, 'dave');
  assert.equal(ps[0].name, 'Dave');
  assert.equal(ps[1].id, 'opponent');
  assert.equal(ps[1].name, 'BANDIT — 15');
});

test('listPlayers: upload path prefers tracks.{k}.label over header', () => {
  const data = { tracks: { dave: { label: 'Alpha' }, opponent: { label: 'Bravo' } },
                 timeline: { header: { dave_label: 'stale', opp_label: 'stale' } } };
  const ps = listPlayers(data);
  assert.equal(ps[0].name, 'Alpha');
  assert.equal(ps[1].name, 'Bravo');
});

test('setPerspective flips self/bandit and is reversible', () => {
  assert.equal(setPerspective('opponent'), true);
  let p = getPerspective();
  assert.equal(p.self, 'opponent');
  assert.equal(p.bandit, 'dave');
  setPerspective('dave');
  p = getPerspective();
  assert.equal(p.self, 'dave');
  assert.equal(p.bandit, 'opponent');
});

test('setPerspective rejects non-renderable keys (viewpoint never points at no-keyframe track)', () => {
  assert.equal(setPerspective('nonsense'), false);
  assert.equal(getPerspective().self, 'dave'); // unchanged after rejection
});

test('sideLabels follows the perspective (self label swaps with the chosen track)', () => {
  const data = { timeline: { header: { dave_label: 'Dave', opp_label: 'Bandit' } } };
  setPerspective('dave');
  let sl = sideLabels(data);
  assert.equal(sl.self, 'dave');
  assert.equal(sl.selfLabel, 'Dave');
  assert.equal(sl.banditLabel, 'Bandit');
  setPerspective('opponent');
  sl = sideLabels(data);
  assert.equal(sl.selfLabel, 'Bandit'); // self is now the opponent track
  assert.equal(sl.banditLabel, 'Dave');
  setPerspective('dave'); // reset for any sibling file
});