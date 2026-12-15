# Spec — Phase 3: Playback (speed control + smooth interpolation)

## Overview

Continuous playback on top of the phase-2 viewer: a rAF loop advances `t` at a selectable speed,
markers move smoothly between keyframes (pos lerp + quat slerp via the already-exported
`lerpKf`), and the scrub cursor + traveled trail follow. Grounded in the shipped code
(`afc169b`): the only jitter source is `render.js` `marker()` snapping to `nearestKf`
(render.js:119-138); kf spacing is ~0.23s, so at 8-16x one frame advances 0.13-0.27s —
sub-keyframe interpolation is mandatory for smooth playback. @hermes design fact: corpus
durations span 32-430s (median 154s), so presets must include enough top speed that a 430s
replay isn't abandoned at 1x (16x -> 27s).

## Scope decision: exactly 2 non-test files

`ui/static/app.js` + `ui/static/render.js`. `index.html` is NOT touched: app.js injects the
play/pause button + speed presets via DOM API and a `<style>` block it creates itself
(decided — keeps the phase at the 2-file cap and avoids shell churn).

## File Structure

```
ui/static/render.js   (~155 lines, +3)   marker() switches nearestKf -> lerpKf
ui/static/app.js      (~215 lines, +65) playback state, rAF loop, speed UI injection
```

## API Contracts

### `ui/static/render.js` — one change, signature preserved
```js
// marker(): replace `const r = rows[nearestKf(rows, t)]` with lerpKf(rows, t):
//   const {pos, quat} = lerpKf(rows, t);  f = fwd(quat);
// Everything else in drawScene/project/lerpKf unchanged. nearestKf stays exported
// (used by lerpKf internally + phase-4 stepping).
```
Note: the bright traveled *trail* polylines remain kf-quantized (they break at row boundaries
by design — trails are discrete history; only the marker needs sub-frame smoothness).

### `ui/static/app.js` — playback additions
```js
// state additions: { playing: false, speed: 1, lastTs: null }
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16];   // x realtime; default 1x

function setSpeed(x)        // clamps to SPEEDS membership; re-renders active button
function startPlayback()    // playing=true, lastTs=null, requestAnimationFrame(tick)
function pausePlayback()    // playing=false (loop exits on next tick check)
function tick(ts)           // dt=(ts-lastTs)/1000 (first frame dt=0);
                            // t=min(endT, t+dt*speed); render();
                            // if t>=endT -> auto-pause + button reset; else rAF(tick)
// Injection (called once at boot, after loadIndex starts):
//   controls container appended to the HUD bar's parent: [> / ||] toggle button +
//   7 preset buttons (label "0.25x"..."16x"); active preset highlighted; inline
//   <style> for layout (flex, gap, no fixed px — rem/vh units only).
// Lifecycle rules (decided):
//   - loadReplay() pauses playback (lastTs=null, t from ?t= param as today)
//   - scrub drag/click during playback: sets t, playback CONTINUES from new t
//   - replay end: auto-pause, button shows ">", t stays at endT
//   - render() is already called per frame by tick(); no separate loop needed
```

## Implementation Plan — Phase 3: Playback

- **Step 1:** `render.js` marker interpolation
  - What to implement: `marker()` uses `lerpKf` (pos + quat), `fwd()` on the slerped quat.
  - Acceptance: at a mid-gap t (e.g. 45.10s on replay194, between kfs) the marker sits
    strictly between the bracketing kf positions — headless check: marker pixel position at
    t=45.10 differs from t=45.00 and from a nearest-kf snap; `node --check` passes.

- **Step 2:** `app.js` playback loop + controls injection
  - What to implement: playback state, `tick`/`startPlayback`/`pausePlayback`/`setSpeed`,
    DOM-injected controls + style, lifecycle rules above.
  - Acceptance: play button toggles; at 16x, HUD t advances ~16x realtime (headless: capture
    HUD t over 2s wall -> delta 32s ±25%); scrubbing during playback continues from new t;
    reaching end_t auto-pauses; switching replays pauses; all preset buttons switch active
    highlight; `node --check` passes; existing 30/30 tests unaffected (no python change).

- **Step 3:** Visual acceptance (judge gate)
  - What to implement: headless chromium screenshots: (a) mid-playback frame at 8x with
    markers mid-gap, (b) controls bar visible with active preset, (c) t=45.00 vs t=45.10
    marker displacement pair proving smooth interpolation.
  - Acceptance: screenshot artifacts attached; judge verifies motion is marker-smooth and
    UI matches contract; diff scope = `ui/static/app.js` + `ui/static/render.js` only.

## Constraints

- Zero new dependencies; no build step; ES modules as-is. No engine, no cache-schema change —
  phase 3 is pure frontend behavior on the existing schema-1 contract.
- Error handling: rAF loop must never throw on empty/short tracks (`lerpKf` on 0-1 row arrays
  returns the row/clamped state — verify guard); tab-backgrounded rAF stalls are fine (dt is
  timestamp-based, so t jumps by wall time on return — clamp dt to ≤0.25s per frame to avoid
  a huge skip after tab switch: `dt = Math.min(dt, 0.25)`).
- Performance: render() every frame at 60fps on a ≤1400-kf track pair is well within canvas
  budget (phase 2 already draws full polylines per frame on scrub); no throttling needed.
- Testing: JS has no runner — acceptance is headless screenshots + the wall-clock rate check
  above; python suite must stay green (30/30 + phase-2 fix tests).
- Sizes: app.js ≤300 lines total, all fns ≤80 lines; controls use rem/vh units (phase-6 owns
  final responsive polish, phase 3 must not regress it).

## Phase Metadata
phase: 3
name: Playback — speed control + smooth interpolation
total_phases: 6
workspace: /workspace/vfm-replay