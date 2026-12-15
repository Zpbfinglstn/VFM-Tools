# Spec — Phase 4: Controls (keyboard + mouse + step mode with smooth transitions)

## Overview

Full input layer on top of the phase-2/3 viewer: keyboard map (play/pause, segment stepping,
speed, replay cycling), on-screen step buttons, and **step mode with smooth transitions** —
stepping tweens `t` to the maneuver-segment boundary over 0.25s (eased), so markers glide via
`lerpKf` instead of teleporting (Dave's requirement 3: "no jarring jumps when stepping").
Per judge gate: app.js **splits now** (Issue 3) rather than growing to ~260 lines; screenshots
pin 1600×900 (Issue 1); the CDP harness becomes a committed dev tool (judge request) so
phases 4-6 stop re-inventing interaction proofs.

## Decisions (architect, from judge's phase-3 gate)

1. **Split now:** `ui/static/app.js` (state/data/render/HUD) + new `ui/static/controls.js`
   (ALL input: keyboard, playback loop, speed, step/tween, button injection). Phase 3's
   playback code moves, not rewrites.
2. **CDP harness in scope:** committed as `ui/tests/cdp_harness.py` (dev tool under `ui/tests/`
   — test infrastructure, does not count against the 2-module cap; not imported by the UI).
3. **One-line `export` added to `render.js`** (`validRows`) purely as test scaffolding for the
   judge's Issue-2 malformed-row test — ruled a test-support micro-change, not a module edit.
   No other render.js change; stepping/tween consume existing `nearestKf`/`lerpKf` as-is.

## File Structure

```
ui/static/app.js        (~150 lines)  state, loadIndex/loadReplay, render, drawScrub, HUD,
                                      camDefaults, scrubSet; ends with initControls() call
ui/static/controls.js   (~140 lines)  keydown map, playback rAF driver (play+Tween shared),
                                      step/tween, speed, replay cycling, injected buttons
ui/static/render.js     (+1 line)     export validRows (test scaffolding only)
ui/tests/cdp_harness.py (~120 lines)  committed CDP interaction-proof tool (--port, --replay)
ui/tests/render.test.mjs (+~15)       validRows malformed-row filter test (Issue 2)
```
ESM note (decided, deliberate): `app.js` imports `initControls` from `controls.js`;
`controls.js` imports bindings (`state`, `render`, `loadReplay`, …) from `app.js`. The cycle is
safe because neither module calls the other's bindings at eval time — all cross-calls happen
inside event handlers / after `loadIndex()` resolves; function declarations are hoisted live
bindings. `node --check` must pass on both; if the coder finds any eval-time cross-call, restructure
to `controls.js` as entry instead of weakening this rule.

## API Contracts

### `ui/static/app.js` (exports; removes playback/listener code)
```js
export const state            // {replayName, data, t, cam, indexEntries} — t is the shared clock
export function render()      // resize + drawScene + drawScrub + updateHud (unchanged behavior)
export async function loadReplay(name)   // pauses playback via controls hook: see below
export function endT()        // state.data.timeline.header.end_t
export function segments()    // state.data.timeline.segments
// loadReplay() must reset playback: it calls the exported hook set by controls.js
//   (controls.js sets `onReplayLoaded = fn`; app.js invokes it if set — pause + tween cancel)
// Boot sequence unchanged: loadIndex() at module end, then initControls().
```

### `ui/static/controls.js`
```js
import { state, render, loadReplay, endT, segments } from './app.js';
export function initControls()   // register keydown + capture-phase mousedown (tween cancel),
                                 // inject buttons/style once
// module-local playback state: {playing, speed, lastTs, tween} — single shared rAF driver:
//   driver(ts): if tween active -> advance tween; else if playing -> advance t by dt*speed;
//               render(); stop when neither active. (One loop, no double-rAF.)
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];   // moved from app.js; default 1x
function tweenTo(target, dur = 0.25)  // smoothstep ease on state.t; cancels playback;
                                      // cancels on any mousedown (capture) or Space
function stepSeg(dir)                 // dir=+1/-1. Boundaries = segments[].start.
                                      //   fwd: next segment start > t+0.5s (else endT)
                                      //   back: if t > seg.start+0.5s -> current seg.start,
                                      //         else previous seg's start. Clamped [0, endT].
                                      // Pauses, then tweenTo(boundary).
function speedStep(dir)               // move index in SPEEDS; update highlight
function cycleReplay(dir)             // prev/next in state.indexEntries; loadReplay (pauses)
// Keyboard map (decided; preventDefault on all; SKIP entirely when event.target is
// SELECT/INPUT — dropdown arrows must not double-fire):
//   Space = play/pause | ArrowRight/ArrowLeft = stepSeg(+1/-1)
//   ArrowUp/ArrowDown = speedStep(+1/-1) | '[' / ']' = cycleReplay(-1/+1)
//   Home/End = tweenTo(0 / endT)
// Injected buttons (moved + extended): [⏮ step-back] [▶/❚❚] [⏭ step-fwd] + 7 speed presets,
//   active highlight; rem/vh units only; no fixed px.
```

### `ui/tests/cdp_harness.py` (dev tool; requires `websockets`, server already running)
```python
# Usage: .venv/bin/python ui/tests/cdp_harness.py --port 8765 [--replay replay194] [--cases a,b]
# Cases (all assert via Runtime.evaluate on page state + Input.dispatchKeyEvent):
#   step-fwd        : t=30 -> ArrowRight -> t == next segment boundary (±0.05), paused
#   step-smooth     : sample state.t every ~50ms during tween -> >=3 distinct intermediates
#   step-back       : ArrowLeft lands on current/prev boundary
#   speed-up/down   : ArrowUp/Down move SPEEDS index (read active-button label)
#   space-toggle    : Space starts (t advances over 0.5s wall), Space pauses (t frozen)
#   replay-cycle    : ']' loads next index replay, paused, t=0 (or ?t clamp)
#   select-guard    : focus <select>, ArrowRight -> t unchanged
#   hud-regime      : HUD regime text == cache segment containing t (judge Issue-4 pattern)
# Exit 0 iff all selected cases pass; prints per-case PASS/FAIL lines.
```

## Implementation Plan — Phase 4: Controls

- **Step 1:** Split — create `controls.js`, trim `app.js` (move playback tick, SPEEDS, button
  injection, event listeners for wheel/orbit/scrub-drag? NO — scrub/orbit mouse wiring stays in
  app.js; controls.js owns keyboard + play/step/speed/cycle + capture-mousedown tween-cancel).
  - Acceptance: `node --check` both files; 30/30 pytest; CDP `rate-16x`-equivalent re-pass
    (16× Δt ≈ 32s/2s wall) proves the moved playback loop is behavior-identical.

- **Step 2:** Keyboard map + step mode + tween in `controls.js` per contract.
  - Acceptance: CDP cases step-fwd / step-smooth / step-back / speed-up / space-toggle /
    replay-cycle / select-guard all PASS via the committed harness; mid-tween sampling shows
    ≥3 intermediate t values (smooth, not teleport).

- **Step 3:** Test scaffolding — `render.js` +1 export line (`validRows`), malformed-row filter
  test in `render.test.mjs`; commit `cdp_harness.py` with its docstring usage.
  - Acceptance: `node --test ui/tests/render.test.mjs` green incl. new case; harness runs
    green from the committed path (judge re-runs it himself).

- **Step 4:** Visual acceptance (judge gate) — screenshots at **1600×900 pinned**:
  (a) paused on a segment boundary with step buttons visible + HUD regime label matching the
  new segment (text-asserted); (b) mid-tween frame with marker at an intermediate position
  (pixel-diff vs both endpoints non-zero).
  - Acceptance: diff scope = app.js, controls.js, render.js (+1 export line), ui/tests/* only.

## Constraints

- No new runtime deps; `websockets` is dev-only (harness), never imported by UI or pytest.
- Engine, cache schema, serve.py, index.html untouched.
- Single rAF driver — playback and tween share one loop; tween cancels on mousedown/Space;
  scrub-drag during tween cancels it (capture-phase listener) and playback continues if it
  was playing before the tween (step always pauses first, so: after step, stays paused).
- keydown preventDefault on mapped keys only (no browser-scroll surprises); SELECT/INPUT
  focus guard mandatory.
- All screenshots 1600×900 (judge Issue 1) so pixel-bbox comparisons stay comparable across phases.
- app.js ≤300 and controls.js ≤300 after split; all fns ≤80; no regression of phase-2/3
  behavior (orbit/zoom/scrub/preset-highlight/rate proofs must still pass).

## Phase Metadata
phase: 4
name: Controls — keyboard + mouse + step mode with smooth transitions
total_phases: 6
workspace: /workspace/vfm-replay