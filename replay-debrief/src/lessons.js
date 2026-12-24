// Lessons tab: match debrief (debrief.js: what to fix, what went well, drills), flight card,
// then every phase with its findings. The maneuver glossary mirrors the regime.js classify()
// thresholds.
import { state } from './state.js';
import { lerpKf } from './render.js';
import { sideLabels, rawSideLabels, onPerspectiveChange, isMulti } from './perspective.js';
import { buildLobbyBoard, buildKillFeed, findingCard, jumpTo, colorFor } from './doctrine.js';
import { cards, KT, FT, regimePlain, outcomeAt } from './coach.js';
import { matchDebrief } from './debrief.js';
import { FINDINGS } from './findings.js';
import { ROUNDS_PER_EVENT } from './game-numbers.js';
import { h, clock, typing, layerOpen, mountSide, sideShows, toggleSide, setSide, isSheet } from './ui.js';

// technical definitions mirroring the v7 regime.js classify() ladder thresholds
export const MANEUVER_GLOSSARY = {
  'HEAD-ON': 'each nose within 35° of the other jet, opposite headings, closing faster than about 100 kt',
  'OFFENSIVE PURSUIT': 'you are in his rear quarter inside 5,900 ft with your nose within 45° of him',
  'DEFENSIVE BREAK': 'he is in your rear quarter inside 5,900 ft with his nose within 45° of you',
  '1-CIRCLE (radius)': 'turning in opposite directions, nose-to-nose — the smaller turning circle, usually the slower jet, has the edge',
  '2-CIRCLE (rate)': 'turning the same way, nose-to-tail — the faster turn has the edge, and you must keep the energy to hold it',
  'ROLLING SCISSORS': 'inside 3,600 ft, both turning and reversing their roll within 4 s, in a tilted plane',
  'FLAT SCISSORS': 'as rolling scissors, but level',
  'OBLIQUE / TRANSITION': 'both turning hard in different planes — the fight is changing shape',
  'GUN TRACKING': 'firing for 3 s or more inside 5,000 ft',
  'VERTICAL / ZOOM': 'one jet pitched more than 40° up or down, with no matching circles',
  'MANEUVERING': 'only one jet is turning',
  'DISENGAGE/TRANSIT': 'more than 10,500 ft apart, or neither jet turning beyond 3,900 ft',
};

let overlay = null, builtFor = null;

function selfKfs() { // perspective-aware: the View-as switch must move the energy cue too
  const sl = state.data ? sideLabels(state.data) : { self: 'dave' };
  const kf = state.data && state.data.keyframes && state.data.keyframes[sl.self];
  return Array.isArray(kf) ? kf : [];
}

// Δspd/Δalt over the segment's last 5s (whole segment if < 5s); world is y-up m
function energyCue(seg) {
  const kfs = selfKfs();
  if (!kfs.length) return null;
  const t0 = Math.max(seg.start, seg.end - 5);
  const a = lerpKf(kfs, t0), b = lerpKf(kfs, seg.end);
  const spd = v => Math.hypot(v[0], v[1], v[2]);
  return { seg: seg.start, dSpd: spd(b.vel) - spd(a.vel), dAlt: b.pos[1] - a.pos[1] };
}

function verdictFor(seg) {
  const tr = (state.data.timeline.transitions || [])
    .find(t => t.to === seg.regime && Math.abs(t.t - seg.start) <= 1.0);
  return tr && tr.verdict ? tr.verdict : null; // null omitted (phase-5 rule)
}

function jump(t) { // on a phone the sheet folds away so the scene is visible
  jumpTo(t);
  if (isSheet()) setSide(false, 'lessons', false);
}
const signed = x => (x >= 0 ? '+' : '-') + Math.round(Math.abs(x)).toLocaleString('en-US');

// One phase: a heading that jumps, the same cards as the Coach tab, and the energy trend.
function buildRow(seg) {
  const at = id => { const f = (seg.findings || []).find(x => x.id === id); return f ? f.t : seg.start; };
  const dot = h('span', { class: 'phase-dot' }), e = energyCue(seg), v = verdictFor(seg);
  dot.style.background = colorFor(seg.regime);
  return h('section', { class: 'lesson-row', 'data-start': seg.start.toFixed(1) },
    h('button', { type: 'button', class: 'lesson-head', title: 'Watch from 3 seconds before', onclick: () => jump(seg.start) }, dot,
      h('span', { class: 'when', text: clock(seg.start) }),
      h('span', { class: 'name', text: regimePlain(seg.regime) + (seg.posture ? ', ' + seg.posture.split(' — ')[0].toLowerCase() : '') })),
    ...cards(seg.annotations).map(c => findingCard(c, { t: at(c.id), onJump: jump })),
    v ? h('p', { class: 'lesson-verdict', text: v }) : null,
    e ? h('p', { class: 'lesson-energy muted', text: `Last 5 s: speed ${signed(e.dSpd / KT)} kt, height ${signed(e.dAlt * FT)} ft` }) : null);
}

function outcome(allSegs) {   // probe past the last segment: it ends just before the kill
  const end = ((state.data && state.data.timeline && state.data.timeline.header) || {}).end_t || 0;
  return state.data && allSegs.length ? outcomeAt(state.data, Math.max(end, allSegs[allSegs.length - 1].end + 1)) : null;
}

// Match debrief: up to three things to fix and one or two done well, each with a jump.
function buildDebrief(allSegs) {
  const deb = matchDebrief(state.data.timeline, outcome(allSegs));
  const item = (x, i) => findingCard({ sev: (FINDINGS[x.id] || { sev: 'ok' }).sev, headline: x.head + (x.count > 1 ? ` (${x.count} times)` : ''), what: x.what },
    { t: x.t, onJump: jump, drill: x.drill, note: i == null ? 'Done well' : `Fix ${i + 1}` + (x.decisive ? ', the one that ended it' : '') });
  const box = h('section', { class: 'lesson-debrief' }, h('h3', { text: 'Fix these first' }),
    ...deb.fix.map((x, i) => item(x, i)), deb.fix.length ? null : h('p', { class: 'muted', text: 'No clear mistakes detected in this duel.' }),
    h('h3', { text: 'Done well' }), ...deb.good.map(x => item(x, null)),
    deb.good.length ? null : h('p', { class: 'muted', text: 'Nothing stood out this time.' }));
  return { box, deb };
}

function buildOverlay() {
  builtFor = state.data;
  const allSegs = ((state.data && state.data.timeline.segments) || []);
  const segs = allSegs.filter(s => (s.annotations || []).length);
  // v16.5: multi-aircraft lobby — scoreboard + kill feed replace the segment cards
  if (isMulti(state.data) || state.data._oneVOne === false) {
    const raw = rawSideLabels(state.data, state.t);
    overlay.replaceChildren(h('p', { class: 'muted', text: 'Lessons cover 1v1 duels. For this multi-aircraft replay you get the scoreboard and kills.' }),
      buildLobbyBoard(state.data, raw.selfLabel), buildKillFeed(state.data, raw.selfLabel, jump));
    window.__vfmLessons = { rows: 0, keys: 0, energies: [], collapsed: 0, summary: null, multi: true };
    return;
  }
  if (!allSegs.length) { overlay.replaceChildren(h('p', { class: 'muted', text: 'Nothing to debrief: this replay is too short or misses a track.' })); return; }
  const { box, deb } = buildDebrief(allSegs), summary = flightCard(allSegs);
  overlay.replaceChildren(box, summary.box, h('h3', { text: 'Phase by phase' }),
    ...(segs.length ? segs.map(buildRow) : [h('p', { class: 'muted', text: 'No findings in any phase.' })]),
    h('details', { class: 'lesson-glossary' }, h('summary', { text: 'What the phase names mean' }),
      h('dl', null, ...Object.entries(MANEUVER_GLOSSARY).flatMap(([k, v]) => [h('dt', { text: regimePlain(k) }), h('dd', { text: v })]))));
  window.__vfmLessons = { rows: segs.length, keys: deb.fix.length, energies: segs.map(energyCue).filter(Boolean),
    collapsed: 0, fix: deb.fix.map(f => [f.id, f.count, +f.t.toFixed(1)]), good: deb.good.map(g => g.id), summary: summary.hook };
}

// Compact flight card for the selected pilot: result, phase split, rates, gunnery.
function flightCard(allSegs) {
  const dur = s => Math.max(0, s.end - s.start);
  const total = allSegs.reduce((a, s) => a + dur(s), 0) || 1;
  const byRegime = {};
  for (const s of allSegs) byRegime[s.regime] = (byRegime[s.regime] || 0) + dur(s);
  const top3 = Object.entries(byRegime).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r, d]) => [r, Math.round(d / total * 100)]);
  const c2 = allSegs.filter(s => /2-CIRCLE/.test(s.regime || ''));
  const t2 = c2.reduce((a, s) => a + dur(s), 0);
  let turnW = 0, oturnW = 0;
  for (const s of c2) { const st = s.stats || {}; turnW += (st.turn || 0) * dur(s); oturnW += (st.oturn || 0) * dur(s); }
  const gun = allSegs.reduce((a, s) => ({ fired: a.fired + (s.selfShots || 0), landed: a.landed + (s.hitsLanded || 0), taken: a.taken + (s.hitsTaken || 0) }), { fired: 0, landed: 0, taken: 0 });
  const rate = t2 > 0 ? [+(turnW / t2).toFixed(1), +(oturnW / t2).toFixed(1)] : null;
  const out = outcome(allSegs), row = (k, v, cls) => h('div', { class: 'fact' }, h('span', { text: k }), h('b', { class: cls, text: v }));
  const box = h('section', { class: 'lesson-summary' }, h('h3', { text: 'Flight card' }),
    out ? row('Result', out.draw ? 'Draw' : out.won ? 'Won' : 'Lost', out.draw ? '' : out.won ? 'good' : 'bad') : null,
    row('Guns', `${gun.fired * ROUNDS_PER_EVENT} fired, ${gun.landed} landed`), row('Hits taken', String(gun.taken)),
    rate ? row('Two-circle turn rate', `you ${rate[0].toFixed(1)}, bandit ${rate[1].toFixed(1)} °/s`) : null,
    ...top3.map(([r, pct], i) => row(i ? '' : 'Where the time went', `${regimePlain(r)} ${pct}%`)));
  return { box, hook: { phases: top3, rate, gun } };
}

const refresh = () => { if (overlay && state.data && sideShows('lessons')) buildOverlay(); };

export function initLessons() {
  overlay = h('div', { id: 'lessonoverlay', role: 'region', 'aria-label': 'Lessons' });
  mountSide('lessons', overlay);
  window.addEventListener('keydown', ev => {
    if (typing(ev) || layerOpen() || (ev.key !== 'l' && ev.key !== 'L')) return;
    ev.preventDefault();
    toggleSide('lessons');
  });
  window.addEventListener('vfm-side', () => { if (builtFor !== state.data) refresh(); });
  window.addEventListener('vfm-replay', refresh);
  onPerspectiveChange(() => { builtFor = null; refresh(); });
}
