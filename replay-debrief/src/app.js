// State, fetch, render, HUD, scrub/orbit wiring for the VFM replay viewer
// (Phase 2; split in Phase 4 — ALL keyboard/play/step input lives in
// controls.js). Owns DOM state; never projects coordinates itself.
import { drawScene, lerpKf } from './render.js';
import { drawCockpit, geometry, camBasis } from './cockpit.js';
import { drawHud, pullCue, N_MAX } from './hud.js';
import { GUN_LOAD, ROUNDS_PER_EVENT } from './game-numbers.js';
import { state, replayHooks, endT } from './state.js';
import { initControls, playback } from './controls.js';
import { initDoctrine, updatePanel, drawBands, segIndexAt, findingMarks, phaseNameAt } from './doctrine.js';
import { setCurrentData, computeAndAttach, TIMELINE_SCHEMA } from './doctrine-engine.js';
import { getPerspective, isMulti, resolveBandit, sideLabels, rawSideLabels, listPlayers, setPerspective } from './perspective.js';
// v9 §2.3: pullCue corner-speed table key (jetType is a pure leaf import)
import { jetType } from './jetmodels.js';
import { initHelp } from './help.js';
import { initLessons } from './lessons.js';
import { initUpload } from './upload.js';
import { drawAll, drawCockpitTracers } from './overlays.js';
import { drawEnergyGraph } from './energy.js';
import { toggleSetting, restoreSettings, prefs, SETTINGS } from './settings.js';
import { initSettings } from './display.js';
import { initLibrary } from './libview.js';
import { clock, h, iconBtn, toast, hideToast, typing, layerOpen } from './ui.js';

const $ = id => document.getElementById(id);
const sceneCv = $('scene'), scrubCv = $('scrub');

let orbit = null, scrubDrag = false;

function hudError(msg) {
  $('hud').textContent = msg;
  toast(msg, true);
}

function validRows(kfs) { return (kfs || []).filter(r => Array.isArray(r) && r.length === 11); }
// phase C: duration formatter — kills raw float dropdown durations (93.48095703125s -> 93.5s)
function fmtDur(s) { return (Math.round(s * 10) / 10).toFixed(1); }

export function camDefaults() {
  const cam = state.cam, d = state.data.keyframes;
  const first = [validRows(d.dave)[0], validRows(d.opponent)[0]];
  cam.target = [0, 1, 2].map(k => (first[0][k] + first[1][k]) / 2);
  let ext = 0;
  for (const side of [d.dave, d.opponent])
    for (const r of validRows(side))
      ext = Math.max(ext, Math.hypot(r[1] - cam.target[0], r[2] - cam.target[1],
                                     r[3] - cam.target[2]));
  cam.yaw = -0.6; cam.pitch = 0.36; cam.zoom = 1.0; // dblclick/load reset; low enough to keep the horizon in view
  cam.dist = Math.min(20000, Math.max(200, ext * 2.5));
}

// Phase B engagement-follow camera (orbit branch only): target tracks the dave/opp
// midpoint at t; dist is DERIVED = autoDist*zoom. rng/midpoint computed inline from
// render.js lerpKf — deliberately NOT importing cockpit.js (modules stay decoupled).
function daveExtent(rows) {
  if (!rows.length) return 1000;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const r of rows) for (let k = 0; k < 3; k++) {
    mn[k] = Math.min(mn[k], r[1 + k]); mx[k] = Math.max(mx[k], r[1 + k]);
  }
  return Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2;
}

function followCamera() {
  const d = state.data.keyframes;
  const per = getPerspective();
  const selfKey = per.self || 'dave';
  const banditKey = isMulti(state.data) ? resolveBandit(state.data, state.t) : (per.bandit || 'opponent');
  // v16.5.2: banditKey may be null (multi lobby, all hostiles down) — no ghost
  // fallback to the stale 'opponent' pair track.
  const dv = validRows(d[selfKey] || d.dave), op = validRows(banditKey ? d[banditKey] : null);
  const dp = dv.length ? lerpKf(dv, state.t).pos : null;
  const opp = op.length ? lerpKf(op, state.t).pos : null;
  let rng;
  if (SETTINGS.cameraFocus === 'self' && dp) {
    // v16.5.1: focus camera directly on the selected player (default; toggleable
    // anytime via the Cam button). Range caps at 1800 m so the chase stays tight.
    state.cam.target = dp;
    rng = opp ? Math.min(Math.hypot(dp[0] - opp[0], dp[1] - opp[1], dp[2] - opp[2]), 1800) : 900;
  } else if (dp && opp) {
    state.cam.target = [(dp[0] + opp[0]) / 2, (dp[1] + opp[1]) / 2, (dp[2] + opp[2]) / 2];
    rng = Math.hypot(dp[0] - opp[0], dp[1] - opp[1], dp[2] - opp[2]);
  } else if (dp) { // degenerate: opp empty -> target self, autoDist from extent
    state.cam.target = dp;
    rng = daveExtent(dv);
  } else return; // no self track either — leave cam untouched
  state.cam.dist = Math.min(8000, Math.max(850, rng * 2.5 + 500)) * state.cam.zoom;
}

// Phase 7 (standalone): data tags embedded in the built HTML win over fetch —
// file:// forbids fetch, and the dev server has no tags, so behavior is unchanged
// in both modes. Tags are inert JSON until parsed on demand (~150 KB, ms each).
function embeddedIndex() {
  const t = document.getElementById('vfm-index');
  return t ? JSON.parse(t.textContent) : null;
}

function embeddedReplay(name) {
  let t = document.getElementById('vfm-data-' + name);
  if (!t) { // bundle-tag fallback: sanitized titles carry bundleIdx in the index
    const idx = embeddedIndex();
    const e = idx && Array.isArray(idx.replays) && idx.replays.find(x => x.name === name);
    if (e && e.bundleIdx !== undefined)
      t = document.getElementById('vfm-data-' + e.bundleIdx);
  }
  return t ? JSON.parse(t.textContent) : null;
}

let loadSeq = 0;
// opts: { t: start time, pilot: callsign whose seat to take }
export async function loadReplay(name, opts = {}) {
  const seq = ++loadSeq;
  if (replayHooks.onReplayLoaded) replayHooks.onReplayLoaded();
  $('hud').textContent = `Loading ${name}`; // replaced by render() -> updateHud
  let data = null;
  try {
    data = (replayHooks.provide && await replayHooks.provide(name)) || embeddedReplay(name);
    if (!data) {
      const res = await fetch(`/cache/replays/${encodeURIComponent(name)}.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    }
  } catch (err) {
    if (seq === loadSeq) hudError(`Could not open ${name}: ${(err && err.message) || err}`);
    return false;
  }
  hideToast();   // an older error no longer applies
  if (seq !== loadSeq) return false;   // another replay was chosen while this one was loading
  state.data = data; state.replayName = name;
  state.viewOffset.yaw = 0; state.viewOffset.pitch = 0; // E4: reset on replay switch
  // v16.5.1: settle the seat BEFORE computeAndAttach/render — a stale key from the previous
  // replay (multi 'p0' -> 1v1) has no keyframes here and froze the viewer.
  const players = listPlayers(data), ids = players.map(p => p.id), raw = String(opts.pilot || '').trim().toLowerCase();
  const wanted = raw && ids.find(id => rawLabel(data, id) === raw), cur = getPerspective().self;
  setCurrentData(null);   // the perspective change below must not recompute the previous replay
  if (ids.length && (wanted ? wanted !== cur : !ids.includes(cur))) setPerspective(wanted || ids[0], ids);
  else if (ids.length) setPerspective(cur, ids);   // refreshes who the bandit is for this kind of replay
  SETTINGS.cameraFocus = isMulti(data) ? 'self' : prefs.get('settings', {}).cameraFocus === 'midpoint' ? 'midpoint' : 'self';
  if (window.syncCamFocusBtn) window.syncCamFocusBtn();
  setCurrentData(data);   // v7 §2.6: View-as recompute works on bundled demos too
  // Recompute the coaching when it is missing, from an older engine, or for the other seat.
  // Multi-aircraft lobbies carry no 1v1 doctrine.
  const tl = data.timeline;
  if (data._oneVOne !== false && tl && ((tl.schema || 1) < TIMELINE_SCHEMA || !(tl.segments || []).length || (tl.seat || 'dave') !== getPerspective().self)) computeAndAttach(data);
  const e = endT(), qs = new URLSearchParams(location.search);
  const want = opts.t != null ? opts.t : parseFloat(qs.get('t'));
  state.t = Number.isFinite(want) ? Math.min(e, Math.max(0, want)) : 0;
  if (qs.get('view') === 'cockpit') state.viewMode = 'cockpit'; // file://-safe param
  const sel = $('replay');
  if ([...sel.options].some(o => o.value === name)) sel.value = name;
  $('vfm-notice').hidden = !isMulti(data) && data._oneVOne !== false;
  camDefaults();
  render();
  if (replayHooks.onReplayReady) replayHooks.onReplayReady(); // v8 §1.2: data has landed
  window.dispatchEvent(new CustomEvent('vfm-replay', { detail: name }));
  return true;
}
function rawLabel(data, id) {
  const hl = data.timeline.header, tr = (data.allTracks || []).find(t => t.key === id);
  return String((isMulti(data) && tr ? tr.label : id === 'dave' ? hl.dave_label : hl.opp_label) || '').trim().toLowerCase();
}

async function loadIndex() { // dev server only: the exported cache
  try {
    const idx = await (await fetch('/cache/index.json')).json();
    state.indexEntries = idx.replays || [];
    const sel = $('replay');
    sel.replaceChildren(...state.indexEntries.map(ent => h('option', { value: ent.name,
      text: `${ent.name} (${ent.duration != null ? fmtDur(ent.duration) : '?'}s)` })));
    const def = state.indexEntries.find(x => x.name === 'replay194') || state.indexEntries[0];
    if (!def) { hudError('index is empty'); return; }
    sel.value = def.name;
    await loadReplay(def.name);
  } catch (err) {
    hudError(`index load failed: ${err}`);
  }
}

function updateHud() {
  const d = state.data, hdr = d.timeline.header;
  const seg = d.timeline.segments[segIndexAt(d.timeline.segments, state.t)];  // v16.4.2: nearest-segment — HUD never blanks in inter-segment gaps
  const e = state.indexEntries.find(x => x.name === state.replayName) || {};
  // v5 phase 3: display-only anonymization — LEDGER MATCHING stays on real labels
  // v8 §1.2: readout ordered by perspective — SELF first, BANDIT second.
  const per = getPerspective();
  // v16.5: multi-aircraft — sideLabels resolves the bandit (nearest hostile) and
  // allTracks labels; 1v1 output is unchanged (same labels, same K/D lookup).
  const multi = isMulti(d);
  const sl = multi ? sideLabels(d, state.t) : per;
  const raw = multi ? rawSideLabels(d, state.t) : null;
  const lblFor = k => SETTINGS.anonymizeNames ? (k === 'dave' ? 'Pilot 1' : 'Pilot 2')
    : (k === 'dave' ? (hdr.dave_label || 'Dave') : (hdr.opp_label || 'Opponent'));
  const realLbl = k => (multi ? (raw && (k === sl.self ? raw.selfLabel : raw.banditLabel))
    : (k === 'dave' ? hdr.dave_label : hdr.opp_label));
  const killsFor = (k, label) => {
    // v16.5.1: ledger.players is the authoritative K/D source (dict = cache shape,
    // list = .vri-bridge); kills_ledger only carries kill counts, no deaths.
    const pl = (d.ledger && d.ledger.players) || {};
    const plist = Array.isArray(pl) ? pl : Object.values(pl);
    const p = plist.find(x => x && String(x.name || '').trim().toLowerCase() === String(label || '').trim().toLowerCase());
    if (p && p.kills != null) return multi ? `${p.kills}K/${p.deaths || 0}D` : `${p.kills}K`;
    const ent = ((d.ledger.kills_ledger || []).find(x => x.player === label) || {});
    if (ent.kills != null) return `${ent.kills}K`;
    return (!multi && k === 'dave' && e.dave) ? `${e.dave.kills}K/${e.dave.deaths}D` : '?';
  };
  const selfLbl = multi ? sl.selfLabel : lblFor(per.self);
  const banditLbl = multi ? sl.banditLabel : lblFor(per.bandit);
  // v16.5.1: multi lobby readout — SELF K/D + winner (the bandit slot churns as the
  // nearest-hostile ladder re-resolves; per-pilot K/D lives in the scoreboard).
  const end = endT(), now = clock(state.t, true), dot = now.indexOf('.');
  $('vfm-now').textContent = now.slice(0, dot); $('vfm-frac').textContent = now.slice(dot);
  $('vfm-end').textContent = ' / ' + clock(end);
  const score = s => String(s).replace(/K\/(\d+)D/, ' kills, $1 deaths').replace(/K$/, ' kills').replace(/\b1 kills/, '1 kill').replace(/\b1 deaths/, '1 death');
  const foeScore = multi ? '' : killsFor(per.bandit, realLbl(per.bandit)), selfScore = killsFor(per.self, multi ? (raw ? raw.selfLabel : sl.selfLabel) : realLbl(per.self));
  const txt = multi ? `Multi-aircraft, ${(d.allTracks || []).length} pilots. ${selfLbl}: ${score(selfScore)}`
    : `${seg ? phaseNameAt(d, state.t) : 'No phases'}. ${selfScore === '?' && foeScore === '?' ? 'Score not recorded' : `Final score: ${selfLbl} ${score(selfScore)}, ${banditLbl} ${score(foeScore)}`}`;
  if ($('hud').textContent !== txt) $('hud').textContent = txt;
  const pb = playback();
  window.__vfmHud = { t: state.t, end, regime: seg ? seg.regime : null, playing: pb.playing, speed: pb.speed, text: txt }; // harness hook
}

// v5 perf: the static strip (bg + regime bands + transition ticks) only changes on
// replay load / resize — cache it offscreen and blit; per-frame = playhead + chip only.
let scrubStrip = null, scrubStripKey = '';
function drawScrub() {
  const cv = scrubCv, ctx = cv.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, hh = cv.clientHeight;
  const key = `${state.replayName}|${getPerspective().self}|${w}x${hh}|${dpr}`;   // v7 §2.6: bands+ticks redraw on View-as flip
  if (!scrubStrip || scrubStripKey !== key) {
    scrubStrip = document.createElement('canvas');
    scrubStrip.width = Math.max(1, Math.round(w * dpr));
    scrubStrip.height = Math.max(1, Math.round(hh * dpr));
    const c2 = scrubStrip.getContext('2d');
    c2.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBands(c2, w, hh, state.data); // phases, finding marks, gunfire
    scrubStripKey = key;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(scrubStrip, 0, 0);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const x = Math.min(w - 1, Math.max(1, state.t / endT() * w));
  ctx.fillStyle = 'rgba(11,15,23,0.55)'; ctx.fillRect(x - 2.5, 0, 5, hh);   // playhead: white line, dark edge, blue grip
  ctx.fillStyle = '#ffffff'; ctx.fillRect(x - 1, 0, 2, hh);
  ctx.fillStyle = '#58a6ff';
  ctx.beginPath(); ctx.moveTo(x - 6, 0); ctx.lineTo(x + 6, 0); ctx.lineTo(x, 8); ctx.closePath(); ctx.fill();
}

// Time, phase and nearby finding under the pointer; sits above the strip, never on the labels.
function scrubTip(ev) {
  const tip = $('scrubtip');
  if (!state.data || !ev) { tip.hidden = true; return; }
  const r = scrubCv.getBoundingClientRect(), x = Math.min(r.width, Math.max(0, ev.clientX - r.left)), t = x / r.width * endT();
  const near = findingMarks(state.data).filter(m => Math.abs(m.t - t) / endT() * r.width < 8).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  tip.replaceChildren(h('b', { text: clock(t, true) }), h('span', { text: near ? near.head : phaseNameAt(state.data, t) }));
  tip.hidden = false;
  tip.style.left = Math.min(r.width - tip.offsetWidth - 4, Math.max(4, x - tip.offsetWidth / 2)) + 'px';
}

// Gun counter: each recorded bullet event is TWO rounds (ROUNDS_PER_EVENT, game-numbers.js);
// a respawn (jump in the track) reloads the gun.
function roundsLeft(data, t) {
  const me = rawSideLabels(data, t).selfLabel, rows = (data.keyframes || {})[getPerspective().self] || [];
  let life = -Infinity;
  for (let i = 1; i < rows.length && rows[i][0] <= t; i++) if (rows[i][0] - rows[i - 1][0] > 3) life = rows[i][0];
  let n = 0;
  for (const b of data.bullets || []) if (b.shooter === me && b.t <= t && b.t >= life) n++;
  return Math.max(0, GUN_LOAD - n * ROUNDS_PER_EVENT);
}

export function render() {
  if (!state.data) return;
  if (typeof window !== 'undefined') { // phase C: legend-label hook (data→label fidelity)
    const hl = state.data.timeline.header;
    window.__vfmLegend = [SETTINGS.anonymizeNames ? 'Pilot 1' : hl.dave_label,
                          SETTINGS.anonymizeNames ? 'Pilot 2' : hl.opp_label];
  }
  // v5 perf: dpr cap on coarse/narrow (mobile GPU realloc at 3x DPR was the #1
  // frame-rate killer) + resize guard — canvas buffers only reallocate on change.
  const dprRaw = window.devicePixelRatio || 1;
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  const dpr = (coarse || window.innerWidth < 800) ? Math.min(dprRaw, 2) : dprRaw;
  for (const cv of [sceneCv, scrubCv]) {
    const nw = Math.max(1, Math.round(cv.clientWidth * dpr));
    const nh = Math.max(1, Math.round(cv.clientHeight * dpr));
    if (cv.width !== nw || cv.height !== nh) { cv.width = nw; cv.height = nh; }
  }
  const ctx = sceneCv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const view = { dpr, w: sceneCv.clientWidth, h: sceneCv.clientHeight,
                 fov: state.cockpitFov || 50 }; // v10 §2.1: cockpit FOV rides view
  if (state.viewMode === 'cockpit') {
    // v9 §1.3: Padlock — point the look basis at the bandit inside neck limits
    // (+/-135deg yaw, -25/+85deg pitch); manual drag turns it off (controls.js).
    if (state.cockpitPadlock && state.data) {
      const per = getPerspective();
      // v16.5.3: padlock rides the ACM-LOCKED bandit (geometry.banditKey) —
      // resolveBandit's nearest hostile could disagree with the radar lock and
      // snap the view away from the locked target.
      const bk = isMulti(state.data) ? geometry(state.data, state.t).banditKey : per.bandit;
      const D = lerpKf((state.data.keyframes || {})[bk] || [], state.t);
      const S = lerpKf((state.data.keyframes || {})[per.self] || [], state.t);
      if (bk && D && D.pos && S && S.pos) { // v16.5.2: null bandit -> no padlock target
        const b = camBasis({ dave: { quat: S.quat } }); // cockpit's authoritative basis
        const dl = [D.pos[0]-S.pos[0], D.pos[1]-S.pos[1], D.pos[2]-S.pos[2]];
        const dn = Math.hypot(...dl) || 1;
        const u = [dl[0]/dn, dl[1]/dn, dl[2]/dn];
        const yawT = Math.atan2(u[0]*b.R[0]+u[1]*b.R[1]+u[2]*b.R[2],
                                u[0]*b.F[0]+u[1]*b.F[1]+u[2]*b.F[2]);
        const pitT = Math.asin(Math.min(1, Math.max(-1,
          u[0]*b.U[0]+u[1]*b.U[1]+u[2]*b.U[2])));
        state.viewOffset.yaw = Math.min(135*Math.PI/180, Math.max(-135*Math.PI/180, yawT));
        state.viewOffset.pitch = Math.min(85*Math.PI/180, Math.max(-25*Math.PI/180, pitT));
      }
    }
    const hg = geometry(state.data, state.t);
    const jetSelf = jetType(state.data)[getPerspective().self]; // v9 §2.3
    const cue = pullCue(hg, { jet: jetSelf, nMax: N_MAX });
    drawCockpit(ctx, state.data, state.t, view, state.viewOffset, null, cue);
    // E4: F-16 HUD chrome (locked screen coords) + pull cue appended to the
    // cockpit hook here — hud owns the formula; cockpit never imports hud
    if (typeof window !== 'undefined' && window.__vfmCockpit)
      window.__vfmCockpit.pullCue = cue;
    drawCockpitTracers(ctx, state.data, state.t, hg, view, state.viewOffset); // v8 §2: ballistic tracers + hit FX
    drawHud(ctx, { g: hg, view, vo: state.viewOffset, rounds: roundsLeft(state.data, state.t) });
    updateCockpitPills(); // v9 §1.3: Padlock / Center visibility + placement
  } else {
    updateCockpitPills(); // v10 §1: hide the cockpit toolbar on switching to orbit
    followCamera(); // orbit branch only — cockpit path stays byte-identical
    if (typeof window !== 'undefined')
      window.__vfmCam = { target: state.cam.target, dist: state.cam.dist,
                          zoom: state.cam.zoom, yaw: state.cam.yaw, pitch: state.cam.pitch };
    const scene = drawScene(ctx, state.data, state.t, state.cam, view);
    drawAll(ctx, state.data, state.t, state.cam, view, scene); // E2: orbit-only overlays
  }
  drawEnergyGraph(ctx, state.data, state.t, view); // Dave: Es graph bottom-right (SETTINGS.energyGraph)
  drawScrub();
  updateHud();
  updatePanel();
}

function scrubSet(ev) {
  const r = scrubCv.getBoundingClientRect();
  const frac = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
  state.t = frac * endT();
  render();
}

// v5 phase 2: Pointer Events unify mouse + touch. setPointerCapture keeps the drag
// alive outside the element; 2 active pointers on #scene = pinch-to-zoom (orbit only,
// no orbiting while pinching). touch-action:none on both canvases stops the browser
// stealing the gesture (scroll/pull-to-refresh).
const pointers = new Map();
let pinchDist = 0;
const twoDist = () => {
  const [a, b] = [...pointers.values()];
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
};
scrubCv.addEventListener('pointerdown', ev => {
  if (!state.data) return;
  try { scrubCv.setPointerCapture(ev.pointerId); } catch (e) {}
  scrubDrag = true; scrubSet(ev); scrubTip(ev);
});
// window-level (not canvas): drag continues outside the element even when
// setPointerCapture is unavailable (synthetic pointers, edge cases)
window.addEventListener('pointermove', ev => { if (scrubDrag && state.data) { scrubSet(ev); scrubTip(ev); } });
scrubCv.addEventListener('pointermove', ev => { if (!scrubDrag && ev.pointerType === 'mouse') scrubTip(ev); });
scrubCv.addEventListener('pointerleave', () => { if (!scrubDrag) scrubTip(null); });
for (const t of ['pointerup', 'pointercancel']) {
  scrubCv.addEventListener(t, ev => {
    scrubDrag = false;
    if (ev.pointerType !== 'mouse') scrubTip(null);
    try { scrubCv.releasePointerCapture(ev.pointerId); } catch (e) {}
  });
}
sceneCv.addEventListener('pointerdown', ev => {
  if (!state.data || state.viewMode !== 'orbit') return;   // v7 §1: cockpit look owns its pointers
  try { sceneCv.setPointerCapture(ev.pointerId); } catch (e) {}
  pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
  // v7 §1: seed orbit from the FIRST pointerdown coordinate (v6 dropped the first frame)
  if (pointers.size === 1) orbit = { last: [ev.clientX, ev.clientY] };
  else if (pointers.size === 2) { orbit = null; pinchDist = twoDist(); }
});
sceneCv.addEventListener('pointermove', ev => {
  if (state.viewMode !== 'orbit' || !pointers.has(ev.pointerId)) return;
  pointers.set(ev.pointerId, [ev.clientX, ev.clientY]);
  if (pointers.size === 2) {
    const d = twoDist();
    if (pinchDist > 0 && d > 0) {
      state.cam.zoom = Math.min(5.0, Math.max(0.3, state.cam.zoom * (pinchDist / d)));
      pinchDist = d;
      render();
    }
    return;
  }
  if (!orbit || !state.data) return;
  if (orbit.last) {
    state.cam.yaw += (ev.clientX - orbit.last[0]) * 0.005;
    state.cam.pitch = Math.min(1.45, Math.max(-1.45,
      state.cam.pitch + (ev.clientY - orbit.last[1]) * 0.005));
    render();
  }
  orbit.last = [ev.clientX, ev.clientY];
});
for (const t of ['pointerup', 'pointercancel']) {
  sceneCv.addEventListener(t, ev => {
    pointers.delete(ev.pointerId);
    try { sceneCv.releasePointerCapture(ev.pointerId); } catch (e) {}
    if (pointers.size < 2) pinchDist = 0;
    if (pointers.size === 0) orbit = null;
    else if (state.viewMode === 'orbit') {
      // v7 §1: lifting one finger after a pinch resumes orbiting from the survivor
      const [px, py] = [...pointers.values()][0];
      orbit = { last: [px, py] };
    }
  });
}
sceneCv.addEventListener('wheel', ev => {
  if (!state.data) return;
  ev.preventDefault();
  if (state.viewMode === 'cockpit') { // v10 §2.1: wheel = cockpit FOV zoom
    setCockpitFov((state.cockpitFov || 50) + (ev.deltaY > 0 ? 3 : -3));
    return;
  }
  const k = ev.deltaY > 0 ? 1 / 0.9 : 0.9;
  // phase B: wheel rescales zoom (dist is derived by followCamera — user zoom
  // survives the follow update instead of fighting it)
  state.cam.zoom = Math.min(5.0, Math.max(0.3, state.cam.zoom * k));
  render();
}, { passive: false });
// v7 §1: touch-action:none covers Chrome/Safari; this kills the iOS gesture-chain
// pinch-zoom / scroll fallback while a replay is loaded.
// v10 §2.1: two-finger pinch = cockpit FOV zoom (spread out = narrower FOV).
let lastPinch = null;
sceneCv.addEventListener('touchmove', ev => {
  if (!state.data) { return; }
  ev.preventDefault();
  if (state.viewMode === 'cockpit' && ev.touches.length === 2) {
    const d = Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX,
                         ev.touches[0].clientY - ev.touches[1].clientY);
    if (lastPinch != null) setCockpitFov((state.cockpitFov || 50) + (lastPinch - d) * 0.12);
    lastPinch = d;
  }
}, { passive: false });
sceneCv.addEventListener('touchend', () => { lastPinch = null; });
sceneCv.addEventListener('dblclick', () => { // v9 §1.3: cockpit dblclick resets LOOK, not just orbit cam
  if (state.data) {
    if (state.viewMode === 'cockpit') {
      state.viewOffset.yaw = 0; state.viewOffset.pitch = 0;
      state.cockpitPadlock = false;
    } else camDefaults();
    render();
  }
});
$('replay').addEventListener('change', ev => { ev.target.blur(); loadReplay(ev.target.value); });
window.addEventListener('resize', render);
if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => render()).observe(sceneCv); // panel opened, closed or dragged
window.addEventListener('vfm-settings-trail', render); // v16.3 §5: trail slider live update
window.addEventListener('keydown', ev => { // Phase A 'c' cockpit; E/G energy toggles (Dave)
  if (typing(ev) || layerOpen()) return;
  const k = ev.key.toLowerCase();
  if (k === 'c') {
    ev.preventDefault();
    state.viewMode = state.viewMode === 'cockpit' ? 'orbit' : 'cockpit';
    render();
    if (typeof replayHooks.onViewModeChange === 'function') replayHooks.onViewModeChange(); // v4: toggle sync
  } else if (k === 'e' || k === 'g') { // Dave: energy readout / Es-vs-time graph
    ev.preventDefault();
    toggleSetting(k === 'e' ? 'energyReadout' : 'energyGraph');
    render();
  }
});
// ---------------------------------------------------------------- v10 §1 pills
// NOTE: this block MUST live above the "// E1 boot" marker — build_standalone.py's
// TRAIL_BOOT strips everything from that comment to EOF (dev boot lines are replaced
// by the inline BOOTSTRAP). v9 shipped the pills below the marker -> the standalone
// artifact lost updateCockpitPills/padlockBtn -> ReferenceError killed cockpit
// render frame 1 (Gemini's crash report). Above the marker = survives the strip.
const cpills = h('div', { id: 'vfm-cockpit-pills' });
const padlockBtn = h('button', { type: 'button', class: 'btn', text: 'Padlock', title: 'Keep looking at the bandit', onclick: () => {
  state.cockpitPadlock = !state.cockpitPadlock;
  render(); // v16.1 §1: toggle reflects immediately even while playback is paused
} });
const centerBtn = h('button', { type: 'button', class: 'btn', text: 'Center', title: 'Look straight ahead again', onclick: () => {
  state.viewOffset.yaw = 0; state.viewOffset.pitch = 0;
  state.cockpitPadlock = false;
  render();
} });
const fovLabel = h('span', { title: 'Field of view' });
cpills.append(centerBtn, padlockBtn, h('span', { class: 'group' },
  iconBtn('minus', 'narrower view (zoom in)', () => setCockpitFov((state.cockpitFov || 50) - 5)), fovLabel,
  iconBtn('plus', 'wider view (zoom out)', () => setCockpitFov((state.cockpitFov || 50) + 5))));
$('viewbar').appendChild(cpills);
function setCockpitFov(v) {
  state.cockpitFov = Math.min(75, Math.max(25, Math.round(v)));
  render();
}
function updateCockpitPills() {
  const show = state.viewMode === 'cockpit' && !!state.data, vo = state.viewOffset;
  cpills.style.display = show ? '' : 'none';
  if (!show) return;
  centerBtn.hidden = !(Math.abs(vo.yaw) > 0.03 || Math.abs(vo.pitch) > 0.03 || state.cockpitPadlock);
  padlockBtn.classList.toggle('active', state.cockpitPadlock); padlockBtn.setAttribute('aria-pressed', String(!!state.cockpitPadlock));
  fovLabel.textContent = (state.cockpitFov || 50) + '\u00b0';
}
// v10 §1: clean double-tap — cockpit resets look + padlock; orbit camDefaults()
let lastTap = null;
sceneCv.addEventListener('pointerdown', ev => {
  if (ev.pointerType === 'mouse' && ev.button !== 0) return;
  const now = performance.now();
  if (lastTap && now - lastTap.t < 300 &&
      Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) < 25) {
    lastTap = null;
    if (state.viewMode === 'cockpit') {
      state.viewOffset.yaw = 0; state.viewOffset.pitch = 0;
      state.cockpitPadlock = false;
    } else if (state.data) camDefaults();
    if (state.data) render();
    return;
  }
  lastTap = { t: now, x: ev.clientX, y: ev.clientY };
});

// E1 boot (amended v4): dev (http://) auto-loads the cache; standalone (file://) or
// ?upload=1 shows the start screen. Privacy: only the approved BUNDLED_REPLAYS are
// embedded (vfm-index/vfm-data tags); user replays are never preloaded.
restoreSettings();
const _qs = new URLSearchParams(location.search);
initControls();
initDoctrine();
initLessons();
initLibrary();
initHelp();
initUpload(!(location.protocol === 'file:' || _qs.get('upload')));
if (location.protocol !== 'file:' && !_qs.get('upload')) loadIndex();
initSettings();
