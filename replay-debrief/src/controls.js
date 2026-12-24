// Playback and toolbar input: keyboard map, the single shared rAF driver (playback + step
// tween), speed, finding and replay stepping, and the buttons that do the same things.
// Mouse orbit/scrub wiring stays in app.js. The app<->controls ESM cycle is deliberate and
// safe: neither module calls the other's bindings at eval time.
import { state, endT, segments, replayHooks } from './state.js';
import { render, loadReplay } from './app.js';
import { getPerspective, setPerspective, listPlayers } from './perspective.js';
import { SETTINGS, setSetting, onSetting, prefs } from './settings.js';
import { findingMarks } from './doctrine.js';
import { h, icon, iconBtn, clock, cue, hideCue, typing, layerOpen, toast, initSide, sideToggleButton } from './ui.js';

const $ = id => document.getElementById(id);
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16]; // x realtime; default 1x
const PRE_ROLL_S = 3;                        // jumps land here before the moment itself
const play = { playing: false, speed: 1, lastTs: null, tween: null };
let playBtn = null, speedLabel = null;

export const playback = () => ({ playing: play.playing, speed: play.speed });

function setSpeed(x) {
  play.speed = x;
  speedLabel.textContent = `${x}x`;
  prefs.set('speed', x);
}
function speedStep(dir, wrap) {
  const i = SPEEDS.indexOf(play.speed) + dir;
  setSpeed(SPEEDS[wrap ? (i + SPEEDS.length) % SPEEDS.length : Math.min(SPEEDS.length - 1, Math.max(0, i))]);
}

function showPlaying(on) {
  play.playing = on;
  play.lastTs = null;
  if (!playBtn) return;
  playBtn.replaceChildren(icon(on ? 'pause' : 'play'));
  playBtn.setAttribute('aria-pressed', String(on));
}
function startPlayback() {
  if (!state.data || play.playing) return;
  if (state.t >= endT() - 0.05) state.t = 0;   // play at the end starts over
  showPlaying(true);
  kick();
}
const pausePlayback = () => showPlaying(false);
function togglePlay() {
  settle();
  if (play.playing) { pausePlayback(); render(); } else startPlayback();
}

let raf = 0; // one loop, however many things ask for it
const kick = () => { if (!raf) raf = requestAnimationFrame(driver); };
function settle() { // finish a jump at once instead of stranding it halfway
  if (!play.tween) return;
  state.t = play.tween.to; play.tween = null;
  render();
}

function driver(ts) {
  raf = 0;
  if (!state.data) return;
  if (play.tween) {
    const tw = play.tween;
    if (tw.t0 === null) tw.t0 = ts;
    const f = Math.min(1, (ts - tw.t0) / (tw.dur * 1000));
    const s = f * f * (3 - 2 * f); // smoothstep ease
    state.t = tw.from + (tw.to - tw.from) * s;
    render();
    if (f < 1) kick();
    else play.tween = null; // step always ends paused
    return;
  }
  if (!play.playing) return;
  const dt = play.lastTs === null ? 0 : Math.min((ts - play.lastTs) / 1000, 0.25);
  play.lastTs = ts;
  state.t = Math.min(endT(), state.t + dt * play.speed);
  render();
  if (state.t >= endT()) { pausePlayback(); return; } // end: auto-pause
  kick();
}

function tweenTo(target, dur = 0.25) {
  if (!state.data) return;
  pausePlayback(); // tween owns the clock; step always ends paused
  hideCue();
  play.tween = { from: state.t, to: Math.min(endT(), Math.max(0, target)), t0: null, dur };
  kick();
}

function stepSeg(dir) {
  if (!state.data) return;
  settle();   // quick repeats step on from where the last jump was going
  const starts = segments().map(s => s.start);
  let target;
  if (dir > 0) {
    target = starts.find(s => s > state.t + 0.5);
    if (target === undefined) target = endT();
  } else {
    const cur = segments().find(s => s.start <= state.t && state.t <= s.end);
    target = cur && state.t > cur.start + 0.5
      ? cur.start
      : starts.filter(s => s < state.t - 0.5).pop();
    if (target === undefined) target = 0;
  }
  tweenTo(target);
}

// Next / previous finding, landing 3 s early so the set-up is visible.
let cueMark = null; // the mark last jumped to: several can share one landing time
function stepFinding(dir) {
  if (!state.data) return;
  settle();
  const marks = findingMarks(state.data);
  if (!marks.length) { toast('No findings in this replay'); return; }
  const land = m => Math.max(0, m.t - PRE_ROLL_S);
  const at = cueMark && cueMark.data === state.data && state.t > land(cueMark.m) - 0.3 && state.t < cueMark.m.t + 0.3 ? marks.findIndex(m => m.t === cueMark.m.t && m.head === cueMark.m.head) : -1;
  let i;
  if (at >= 0) i = at + dir;
  else if (dir > 0) i = marks.findIndex(m => m.t > state.t + 0.3);
  else i = marks.reduce((best, m, k) => (land(m) < state.t - 0.5 ? k : best), -1);
  if (i < 0 || i >= marks.length) { toast(dir > 0 ? 'No more findings after this point' : 'No findings before this point'); return; }
  const m = marks[i];
  cueMark = { data: state.data, m };
  tweenTo(land(m));
  cue(m.head, `${i + 1} of ${marks.length}, at ${clock(m.t)}`, m.sev);
}

export function cycleReplay(dir) { // the library decides the order when it holds this replay
  const names = (replayHooks.order && replayHooks.order(state.replayName)) || state.indexEntries.map(e => e.name);
  if (!names.length) return;
  const i = names.indexOf(state.replayName), next = names[i < 0 ? 0 : (i + dir + names.length) % names.length];
  loadReplay(next); // hook pauses playback + cancels tween
}

const KEYS = {
  ' ': togglePlay,
  ArrowRight: () => stepSeg(1), ArrowLeft: () => stepSeg(-1),
  ArrowUp: () => speedStep(1), ArrowDown: () => speedStep(-1),
  '[': () => cycleReplay(-1), ']': () => cycleReplay(1),
  Home: () => tweenTo(0), End: () => tweenTo(endT()),
  n: () => stepFinding(1), N: () => stepFinding(-1),
};

function syncViewSeg() { // Orbit | Cockpit (hotkey + click)
  for (const b of $('vfm-viewseg').children) {
    const on = b.dataset.mode === state.viewMode;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on));
  }
}

function buildToolbar() {
  const bar = $('topbar'), more = $('tb-more'), emblem = (window.ASSETS && window.ASSETS.emblem) || '/static/assets/emblem.jpg';
  const img = h('img', { id: 'vfm-emblem', alt: '', src: emblem, onerror: () => img.remove() });
  more.append(
    h('button', { type: 'button', class: 'btn btn-quiet', id: 'vfm-home', 'aria-label': 'start screen', title: 'Start screen: load replays, demos',
      onclick: () => { if (replayHooks.home) replayHooks.home(); } }, img, h('span', { class: 'lbl', text: 'Start screen' })),
    iconBtn('left', 'previous replay', () => cycleReplay(-1), { id: 'vfm-prev', text: 'Previous', title: 'Previous replay ([)' }),
    iconBtn('right', 'next replay', () => cycleReplay(1), { id: 'vfm-next', text: 'Next', title: 'Next replay (])' }));
  const setOpen = on => { bar.classList.toggle('m-open', on); menu.setAttribute('aria-expanded', String(on)); };
  const menu = iconBtn('menu', 'menu', () => setOpen(!bar.classList.contains('m-open')), { id: 'vfm-menu-btn' });
  bar.append(sideToggleButton(), menu);
  // the folded menu closes after a choice, on Escape and on a tap outside
  more.addEventListener('click', ev => { if (ev.target.closest('button') && !ev.target.closest('#vfm-camfocus')) setOpen(false); });
  more.addEventListener('change', () => setOpen(false));
  window.addEventListener('pointerdown', ev => { if (!more.contains(ev.target) && !menu.contains(ev.target)) setOpen(false); }, true);
  window.addEventListener('keydown', ev => { if (ev.key === 'Escape') setOpen(false); });
}

function buildTransport() {
  const bar = $('transport'), hud = $('hud');
  playBtn = iconBtn('play', 'play/pause', togglePlay, { cls: 'btn-play', title: 'Play or pause (Space)' });
  speedLabel = h('button', { type: 'button', class: 'btn', id: 'vfm-speed', title: 'Playback speed, tap for the next step', onclick: () => speedStep(1, true) });
  bar.prepend(
    iconBtn('stepBack', 'step back', () => stepSeg(-1), { title: 'Previous phase (Left)' }), playBtn,
    iconBtn('stepFwd', 'step forward', () => stepSeg(1), { title: 'Next phase (Right)' }),
    h('span', { class: 'group' }, iconBtn('prevMark', 'previous finding', () => stepFinding(-1), { id: 'vfm-prevmark', title: 'Previous finding (Shift+N)' }),
      iconBtn('nextMark', 'next finding', () => stepFinding(1), { id: 'vfm-nextmark', text: 'Next finding', title: 'Next finding (N)' })),
    h('span', { class: 'group', id: 'vfm-speedset' }, iconBtn('minus', 'slower', () => speedStep(-1), { title: 'Slower (Down)' }), speedLabel,
      iconBtn('plus', 'faster', () => speedStep(1), { title: 'Faster (Up)' })),
    h('span', { id: 'vfm-time' }, h('b', { id: 'vfm-now', text: '0:00' }), h('span', { class: 'frac', id: 'vfm-frac', text: '.0' }), h('span', { id: 'vfm-end', text: ' / 0:00' })));
  bar.append(hud);
  const saved = prefs.get('speed', 1);
  setSpeed(SPEEDS.includes(saved) ? saved : 1);
}

function buildViewSwitch() {
  const seg = h('div', { class: 'seg', id: 'vfm-viewseg', role: 'group', 'aria-label': 'view mode' });
  for (const [text, mode] of [['Orbit', 'orbit'], ['Cockpit', 'cockpit']])
    seg.append(h('button', { type: 'button', 'data-mode': mode, text, title: `${text} view (C)`, onclick: () => {
      if (state.viewMode !== mode) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true })); // app.js owns the toggle
    } }));
  $('viewbar').append(seg);
  syncViewSeg();
  replayHooks.onViewModeChange = syncViewSeg;
}

// F3c: perspective selector — choose which track is SELF/BANDIT; and what the orbit camera follows.
let perspSel = null;
function fillPersp() {
  const players = state.data ? listPlayers(state.data) : [];
  let cur = getPerspective().self;
  // v16.5: replay switch can leave the perspective on a track the new replay doesn't carry
  if (players.length && !players.some(p => p.id === cur)) { setPerspective('dave', players.map(p => p.id)); cur = 'dave'; }
  perspSel.replaceChildren(...players.map(p => h('option', { value: p.id, text: `View as: ${p.name}` })));
  perspSel.value = cur;
}
function buildSeat() {
  perspSel = h('select', { id: 'vfm-persp', 'aria-label': 'perspective', title: 'Whose seat: coaching, colours and cockpit follow this pilot' });
  perspSel.addEventListener('change', () => {
    perspSel.blur(); // v8 §1.2: keep Space/C/arrows working after a pilot flip
    state.viewOffset.yaw = 0; state.viewOffset.pitch = 0;
    setPerspective(perspSel.value, (state.data ? listPlayers(state.data) : []).map(p => p.id)); render();
  });
  const cam = h('button', { type: 'button', class: 'btn', id: 'vfm-camfocus', 'aria-label': 'camera focus', title: 'What the orbit camera follows: your jet, or the middle of the fight',
    onclick: () => { setSetting('cameraFocus', SETTINGS.cameraFocus === 'self' ? 'midpoint' : 'self'); window.syncCamFocusBtn(); render(); } });
  window.syncCamFocusBtn = () => { cam.textContent = SETTINGS.cameraFocus === 'self' ? 'Camera: my jet' : 'Camera: both jets'; };
  window.syncCamFocusBtn();
  $('tb-more').append(perspSel, cam);
  onSetting(key => { if (key === 'anonymizeNames') fillPersp(); });
  fillPersp();
}

export function initControls() {
  initSide();
  buildToolbar();
  buildSeat();
  buildTransport();
  buildViewSwitch();
  window.__vfmJump = tweenTo; // phase D: lessons row jump
  window.addEventListener('keydown', ev => {
    if (typing(ev) || layerOpen()) return;
    const fn = KEYS[ev.key];
    if (!fn || !state.data) return;
    if (ev.key === ' ' && ev.target.matches && ev.target.matches('button:focus-visible, summary:focus-visible')) return; // tabbed to it: Space presses it
    ev.preventDefault();
    fn();
  });
  // capture phase: dragging the timeline cancels a running jump, any other tap completes it
  window.addEventListener('pointerdown', ev => { if (ev.target.id === 'scrub') play.tween = null; else settle(); }, true);
  // E4 step 3 look-around, v5 phase 2 on Pointer Events (touch drag = same path):
  // cockpit drag offsets the SCENE camera only (HUD locked, Dave verbatim);
  // offset resets on replay switch (app.loadReplay)
  let look = null;   // v7 §1: track the look pointerId — a second finger must not teleport the view
  window.addEventListener('pointerdown', ev => {
    if (state.viewMode === 'cockpit' && ev.target.id === 'scene' && !look) {
      look = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
      if (state.cockpitPadlock) state.cockpitPadlock = false; // v9 §1.3: manual drag releases padlock
    }
  });
  window.addEventListener('pointermove', ev => {
    if (!look || ev.pointerId !== look.id) return;
    state.viewOffset.yaw += (ev.clientX - look.x) * 0.003;
    state.viewOffset.pitch += (ev.clientY - look.y) * 0.003;
    look = { id: look.id, x: ev.clientX, y: ev.clientY }; render(); // v8 §1.3: keep id — v7 dropped it, freezing look after 1px
  });
  for (const t of ['pointerup', 'pointercancel'])
    window.addEventListener(t, ev => { if (look && ev.pointerId === look.id) look = null; });
  replayHooks.onReplayLoaded = () => { pausePlayback(); play.tween = null; cueMark = null; hideCue(); };
  replayHooks.onReplayReady = fillPersp; // v8: populate AFTER state.data lands
}
