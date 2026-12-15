// ALL input for the VFM replay viewer (Phase 4): keyboard map, single shared
// rAF driver (playback + step tween), speed, replay cycling, injected buttons.
// Mouse orbit/scrub wiring stays in app.js. The app<->controls ESM cycle is
// deliberate and safe: neither module calls the other's bindings at eval time
// — every cross-call happens inside handlers or after loadIndex() resolves.
import { state, render, loadReplay, endT, segments, replayHooks } from './app.js';
import { getPerspective, setPerspective, listPlayers } from './perspective.js';
import { SETTINGS } from './settings.js';

const $ = id => document.getElementById(id);
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16]; // x realtime; default 1x
const play = { playing: false, speed: 1, lastTs: null, tween: null };
let playBtn = null;
let speedLabel = null; // v4: compact stepper label (was 7 speed buttons)

function setSpeed(x) {
  play.speed = x;
  if (speedLabel) speedLabel.textContent = `${x}x`;
}

function syncViewSeg() { // v4: Orbit|Cockpit segmented toggle sync (hotkey + click)
  const seg = document.getElementById('vfm-viewseg');
  if (!seg) return;
  for (const b of seg.children) b.classList.toggle('active', b.dataset.mode === state.viewMode);
}

function startPlayback() {
  if (!state.data || play.playing) return;
  play.playing = true;
  play.lastTs = null;
  playBtn.textContent = '❚❚';
  requestAnimationFrame(driver);
}

function pausePlayback() {
  play.playing = false;
  play.lastTs = null;
  if (playBtn) playBtn.textContent = '▶';
}

function driver(ts) {
  if (!state.data) return;
  if (play.tween) {
    const tw = play.tween;
    if (tw.t0 === null) tw.t0 = ts;
    const f = Math.min(1, (ts - tw.t0) / (tw.dur * 1000));
    const s = f * f * (3 - 2 * f); // smoothstep ease
    state.t = tw.from + (tw.to - tw.from) * s;
    render();
    if (f < 1) requestAnimationFrame(driver);
    else play.tween = null; // step always ends paused
    return;
  }
  if (!play.playing) return;
  const dt = play.lastTs === null ? 0 : Math.min((ts - play.lastTs) / 1000, 0.25);
  play.lastTs = ts;
  state.t = Math.min(endT(), state.t + dt * play.speed);
  render();
  if (state.t >= endT()) { pausePlayback(); return; } // end: auto-pause
  requestAnimationFrame(driver);
}

function tweenTo(target, dur = 0.25) {
  pausePlayback(); // tween owns the clock; step always ends paused
  play.tween = { from: state.t, to: Math.min(endT(), Math.max(0, target)), t0: null, dur };
  requestAnimationFrame(driver);
}

function stepSeg(dir) {
  if (!state.data) return;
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

function speedStep(dir) {
  const i = Math.max(0, SPEEDS.indexOf(play.speed));
  setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, i + dir))]);
}

function cycleReplay(dir) {
  const names = state.indexEntries.map(e => e.name);
  if (!names.length) return;
  const i = Math.max(0, names.indexOf(state.replayName));
  const next = names[(i + dir + names.length) % names.length];
  $('replay').value = next;
  loadReplay(next); // hook pauses playback + cancels tween
}

const KEYS = {
  ' ': () => {
    if (play.tween) play.tween = null;
    else if (play.playing) pausePlayback();
    else startPlayback();
  },
  ArrowRight: () => stepSeg(1),
  ArrowLeft: () => stepSeg(-1),
  ArrowUp: () => speedStep(1),
  ArrowDown: () => speedStep(-1),
  '[': () => cycleReplay(-1),
  ']': () => cycleReplay(1),
  Home: () => tweenTo(0),
  End: () => tweenTo(endT()),
};

function injectButtons() {
  // v4 (Gemini pass 3): floating transport pill above #scrub + emblem badge +
  // Orbit|Cockpit segmented toggle. Topbar keeps: emblem | replay | view toggle |
  // View as | Coach/Lessons/Visuals/Controls | Load.
  const ASSET = (typeof window !== 'undefined' && window.ASSETS) || {};
  const style = document.createElement('style');
  style.textContent = `
    #transport { position: fixed; bottom: calc(7vh + 10px); left: 50%; transform: translateX(-50%);
      display: flex; gap: 0.3rem; align-items: center; padding: 0.3rem 0.8rem;
      background: rgba(13,21,38,0.78); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      /* v5 mobile: no GPU blur pass */ 
      border: 1px solid rgba(120,165,255,0.16); border-radius: 999px; z-index: 40;
      box-shadow: 0 8px 24px rgba(0,0,0,0.45); font-variant-numeric: tabular-nums; }
    #transport button { background: transparent; color: #cfe0f5; border: 1px solid transparent;
      border-radius: 999px; font: inherit; padding: 0.15rem 0.55rem; cursor: pointer; min-height: 0; }
    #transport button:hover { background: rgba(68,170,255,0.12); border-color: rgba(120,165,255,0.3); }
    #transport #hud { flex: 0 0 auto; text-align: left; opacity: 0.85; min-width: 0; }
    @media (max-width: 50rem) {
      /* v5 phase 3: inline row above the scrubber (never covers controls) */
      #transport { position: static; transform: none; left: auto; bottom: auto;
        width: 100%; border-radius: 0; border-left: none; border-right: none;
        justify-content: center; backdrop-filter: none; -webkit-backdrop-filter: none;
        background: rgba(11,16,32,0.96); }
      #transport #hud { display: none; } /* scrub chip carries the time */
      .m-drawer { display: none !important; }
      #topbar.m-open { flex-wrap: wrap; }
      #topbar.m-open .m-drawer { display: inline-flex !important; }
    }
    #vfm-menu-btn { display: none; }
    @media (max-width: 50rem) { #vfm-menu-btn { display: inline-flex; } }
    #vfm-speed { min-width: 3.4ch; text-align: center; opacity: 0.9; font-weight: 600; }
    .seg { display: flex; border: 1px solid #22334f; border-radius: 999px; overflow: hidden; flex: 0 0 auto; }
    .seg button { background: #16203a; color: #8fa3bf; border: none; border-radius: 0; font: inherit;
      padding: 0.15rem 0.6rem; cursor: pointer; min-height: 0; }
    .seg button.active { background: #2b4a7a; color: #cfe0f5; }
    #vfm-emblem { height: 28px; width: 28px; border-radius: 50%; flex: 0 0 auto; }`;
  document.head.appendChild(style);
  const topbar = $('topbar');
  const em = document.createElement('img'); // v4: squadron emblem, leftmost
  em.id = 'vfm-emblem'; em.alt = '';
  em.src = ASSET.emblem || '/static/assets/emblem.jpg';
  em.onerror = () => em.remove();
  topbar.insertBefore(em, topbar.firstChild);
  const bar = document.createElement('div');
  bar.id = 'transport';
  const mk = (label, aria, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.setAttribute('aria-label', aria);
    b.addEventListener('click', fn);
    bar.appendChild(b);
    return b;
  };
  mk('⏮', 'step back', () => stepSeg(-1));
  playBtn = mk('▶', 'play/pause', () => {
    if (play.playing) pausePlayback(); else startPlayback();
  });
  mk('⏭', 'step forward', () => stepSeg(1));
  const sep = () => {
    const sp = document.createElement('span');
    sp.textContent = '|'; sp.style.cssText = 'opacity:.3;margin:0 .25rem';
    bar.appendChild(sp);
  };
  sep();
  mk('−', 'slower', () => speedStep(-1));
  speedLabel = document.createElement('span');
  speedLabel.id = 'vfm-speed'; speedLabel.textContent = '1x';
  bar.appendChild(speedLabel);
  mk('+', 'faster', () => speedStep(1));
  sep();
  bar.appendChild($('hud')); // v4: live timestamp moves out of the topbar
  // v5 phase 3: inside #app (before #scrub) so mobile can dock it inline;
  // desktop keeps the fixed pill (positioning is viewport-relative either way)
  const appEl = document.getElementById('app');
  (appEl || document.body).insertBefore(bar, appEl ? $('scrub') : null);
  setSpeed(1);
  const seg = document.createElement('div'); // Orbit|Cockpit segmented toggle
  seg.className = 'seg'; seg.id = 'vfm-viewseg';
  seg.setAttribute('aria-label', 'view mode');
  for (const [label, mode] of [['Orbit', 'orbit'], ['Cockpit', 'cockpit']]) {
    const b = document.createElement('button');
    b.textContent = label; b.dataset.mode = mode;
    b.addEventListener('click', () => { // dispatch 'c': app.js owns the toggle (single source)
      if (state.viewMode !== mode)
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
    });
    seg.appendChild(b);
  }
  topbar.appendChild(seg);
  syncViewSeg();
  replayHooks.onViewModeChange = syncViewSeg;
  // v5 phase 3: mobile drawer — tag secondary controls, add the ☰ toggle.
  // rAF: all topbar inits (settings/lessons/help/perspective) run before this.
  requestAnimationFrame(() => {
    const tag = el => { if (el) el.classList.add('m-drawer'); };
    for (const sel of topbar.querySelectorAll('select'))
      if (sel.id !== 'replay') tag(sel); // perspective picker; replay stays put
    for (const b of topbar.querySelectorAll('button')) {
      const t = (b.textContent || '').trim();
      if (t === 'Coach' || t === 'Lessons' || t === 'Visuals' || t === 'Controls') tag(b);
      if (b.getAttribute('aria-label') === 'settings') tag(b);
    }
    const setTopH = () =>
      document.documentElement.style.setProperty('--topbar-h', topbar.offsetHeight + 'px');
    setTopH(); // v6 §1: mobile modals anchor below the WRAPPED topbar, not 10vh
    window.addEventListener('resize', setTopH);
    const menu = document.createElement('button');
    menu.id = 'vfm-menu-btn'; menu.textContent = '\u2630';
    menu.setAttribute('aria-label', 'menu');
    menu.addEventListener('click', () => {
      topbar.classList.toggle('m-open');
      requestAnimationFrame(setTopH); // drawer open/close changes topbar height
    });
    topbar.appendChild(menu);
    // v6 §1: tapping any drawer item acts on it and closes the drawer (it used
    // to stay open, covering the scene; collapsed drawer stranded open panels)
    for (const el of topbar.querySelectorAll('.m-drawer'))
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'click',
                          () => topbar.classList.remove('m-open'));
  });
}

// F3c: perspective selector (Dave item 7) — choose which track is SELF/BANDIT.
// Populated per replay from listPlayers (honest: the renderable dave/opp pair);
// change re-renders via the frozen app.js render() (the rAF picks up the new
// perspective on the next frame — app.js stays frozen, the size-budget answer).
let perspSel = null;
function fillPersp() {
  if (!perspSel) return;
  const players = state.data ? listPlayers(state.data) : [];
  let cur = getPerspective().self;
  // v16.5: replay switch can leave the perspective on a track the new replay
  // doesn't carry (multi 'p<eid>' key -> 1v1) — fall back to 'dave'.
  if (players.length && !players.some(p => p.id === cur)) {
    setPerspective('dave', players.map(p => p.id));
    cur = 'dave';
  }
  perspSel.textContent = '';
  for (const p of players) {
    const o = document.createElement('option');
    o.value = p.id; o.textContent = `View as: ${p.name}`;
    perspSel.appendChild(o);
  }
  perspSel.value = cur;
  // v5 phase 3: the selector is created lazily (after the rAF tagging pass) —
  // re-tag it here on every populate so mobile hides it in the drawer too.
  if (window.matchMedia && window.matchMedia('(max-width: 50rem)').matches)
    perspSel.classList.add('m-drawer');
}
// v8 §1.2: onReplayReady fires at the END of loadReplay (after state.data is
// assigned) — no more polling for data to land.
function fillPerspSoon() { fillPersp(); }
function injectPersp() {
  perspSel = document.createElement('select');
  perspSel.id = 'vfm-persp';
  perspSel.setAttribute('aria-label', 'perspective');
  perspSel.style.cssText = 'background:#16203a;color:#cfe0f5;border:1px solid #22334f;' +
    'border-radius:0.3rem;font:inherit;padding:0.15rem 0.3rem;cursor:pointer;flex:0 0 auto;';
  perspSel.addEventListener('change', () => {
    perspSel.blur(); // v8 §1.2: keep Space/C/arrows working after a pilot flip
    state.viewOffset.yaw = 0; state.viewOffset.pitch = 0; // v8 §1.1: cockpit look resets on perspective change
    // v16.5: allowed ids = the populated selector (multi-aircraft lists all pilots)
    const players = state.data ? listPlayers(state.data) : [];
    setPerspective(perspSel.value, players.map(p => p.id)); render();
  });
  // v16.5.1: camera focus toggle — 'self' frames the selected jet (chase look),
  // 'midpoint' frames the self+bandit engagement midpoint. Persists in SETTINGS.
  const camBtn = document.createElement('button');
  camBtn.id = 'vfm-camfocus';
  camBtn.setAttribute('aria-label', 'camera focus');
  camBtn.title = 'Toggle orbit camera target: Selected player vs Engagement midpoint';
  camBtn.style.cssText = 'background:#16203a;color:#cfe0f5;border:1px solid #22334f;' +
    'border-radius:0.3rem;font:inherit;padding:0.15rem 0.45rem;cursor:pointer;flex:0 0 auto;min-height:0;';
  window.syncCamFocusBtn = () => {
    camBtn.textContent = SETTINGS.cameraFocus === 'self' ? 'Cam: Selected' : 'Cam: Midpoint';
  };
  camBtn.addEventListener('click', () => {
    SETTINGS.cameraFocus = SETTINGS.cameraFocus === 'self' ? 'midpoint' : 'self';
    window.syncCamFocusBtn();
    render();
  });
  window.syncCamFocusBtn();
  const vs = $('vfm-viewseg'); // v4: #hud moved to the transport bar — anchor on the view toggle
  if (vs) { vs.before(perspSel); vs.before(camBtn); }
  else { $('topbar').appendChild(perspSel); $('topbar').appendChild(camBtn); }
  fillPersp();
}

export function initControls() {
  injectButtons();
  injectPersp(); // F3c: perspective selector (Dave item 7)
  if (typeof window !== 'undefined') window.__vfmJump = tweenTo; // phase D: lessons row jump
  window.addEventListener('keydown', ev => {
    const tag = ((ev.target && ev.target.tagName) || '').toUpperCase();
    if (tag === 'SELECT' || tag === 'INPUT') return; // dropdown guard
    const fn = KEYS[ev.key];
    if (!fn) return;
    ev.preventDefault();
    fn();
  });
  // capture phase: any pointerdown (incl. scrub-drag) cancels an active tween
  window.addEventListener('pointerdown', () => { play.tween = null; }, true);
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
  replayHooks.onReplayLoaded = () => { pausePlayback(); play.tween = null; };
  replayHooks.onReplayReady = fillPerspSoon; // v8: populate AFTER state.data lands
}