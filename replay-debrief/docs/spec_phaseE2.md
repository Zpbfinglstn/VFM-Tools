# Spec — Phase E2: Gear/settings panel + scene visual options (path-independent)

## Overview

Dave's item 2: a [⚙] gear button opening a settings panel of toggleable/configurable visual
options, lessons panel moved to the left (not obscuring aircraft), and the "?" button
relabeled "Controls". **Decoupling ruling (architect, answers the judge's hold):** every E2
feature works identically on the cache path, the raw-.vrb upload path, AND a future engine
port — the gun cone/posture cues are computed UI-side from per-frame geometry (da<40/oa<40
thresholds mirroring regime.py:248-256, same class as the cockpit envelope), never read from
cache doctrine data. Dave's suppression confirmation gates only a future optional engine-port
phase, not this one.

## File Structure (2 real modules + 4 ruled micro-changes + test infra)

```
ui/static/settings.js   (~140, new)  leaf: [⚙] button, panel DOM, SETTINGS defaults, exports
ui/static/overlays.js   (~160, new)  pure draw fns: near-plane readouts, tracers, lift vector,
                                     gun cones, path horizon; imports { project } from render.js
                                     + SETTINGS from settings.js (no cycle — both leaves)
ui/static/app.js        (+~6)   MICRO: orbit branch calls overlays.drawAll after drawScene;
                                     __vfmOverlays debug hook publish
ui/static/lessons.js    (+1)   MICRO: overlay position -> left side (Dave directive)
ui/static/help.js       (+2)   MICRO: button text "?" -> "Controls", overlay title matches
ui/static/upload.js     (+~3)  MICRO (only if missing from E1): events -> bullets-shape bridge
                                     so tracers work on the raw-.vrb path
ui/build_standalone.py  (+2)   MICRO: module list
ui/tests/overlays.test.mjs (new)     cone-sampling + horizon-window node tests (~4 cases)
ui/tests/cdp_harness.py  (+~30)      3 new cases -> 33 total; ceiling 484 -> ~515
```
**render.js UNCHANGED** (caps safe at 213); cockpit.js/controls.js/doctrine.js untouched —
near-plane readouts and cones are orbit-view only (cockpit HUD rework is E4).

## Settings (decided defaults + semantics)

```js
SETTINGS = {
  speedReadout: true,   // "near aircraft by default" — Dave's words
  aoaReadout: true,     // α (NOT "OA" — opponent-aspect collision, hermes's fact); UI-computed
                        // angle between nose axis and velocity from lerpKf pos/vel/quat
  altReadout: false,    // toggleable, default off
  tracers: true,        // bullet streaks: bullets with t <= now <= endT drawn as short
                        // vel-direction lines at interpolated pos, alpha by recency;
                        // shooter-colored (#44aaff/#ff6666); cache path from bullets[],
                        // .vrb path from bridged events
  liftVector: false,    // q-rotated up-axis line from icon, fixed 80m, cyan
  offenseCone: false,   // 45°-half-angle cone around Dave fwd at 900m radius (GUN.RANGE_M),
                        // blue translucent; bandit-inside highlight when envelope gate on
  defenseCone: false,   // mirror cone around bandit fwd, red — where HE can shoot you
  pathHorizon: { on: true, seconds: 30 },  // future/past path window per side around t;
                        // off = today's behavior (traveled bright, full faint path);
                        // on = polylines clipped to [t-seconds, t+seconds]
}
```
No persistence (fresh defaults per load — decided; localStorage adds file:// variance).
Cone rendering: sample 16 rays on the cone surface (±45° from axis, all azimuths), project
at radius, draw translucent polygon — ~20 lines, no 3D-cone math dependency.

## API Contracts

### `ui/static/settings.js`
```js
export const SETTINGS          // object above; mutated only by panel UI
export function initSettings() // [⚙] button (beside DOC/LESSONS/Controls), panel DOM:
                               // 7 checkboxes + 1 toggle + horizon slider (5-120s, step 5);
                               // own keydown? NO — button click only (key map is full;
                               // 'g' reserved, not bound — decided)
                               // panel: fixed right below gear, dark, scrollable, default hidden
```

### `ui/static/overlays.js`
```js
import { project } from './render.js'; import { SETTINGS } from './settings.js';
export function computeAoa(kfs, t)        // α deg: angle(fwd(quat), vel) via lerpKf — pure,
                                          // node-testable, degenerate-guarded (vel≈0 -> null)
export function conePoints(axis, center, halfDeg, radius)  // 16-ray cone surface — pure
export function horizonWindow(kfs, t, s) // [t-s, t+s] clipped row indices — pure
export function drawAll(ctx, data, t, cam, view)
    // orbit branch only; reads SETTINGS live; draws per flags: readouts (SPD m/s + α° and/or
    // ALT m, 11px, halo, offset from icon), tracers, lift vector, cones, clipped horizons
    // (clipping replaces the uniform trail stroke when pathHorizon.on — trailAlpha fade
    //  unchanged within the window)
    // publishes window.__vfmOverlays = {flags: {...SETTINGS}, horizon} each call (node-guarded)
```

### `ui/tests/cdp_harness.py` — 3 new cases (33 total; ceiling ~515)
```
gear-panel      : [⚙] opens panel; 7 checkboxes + slider present; defaults match spec
                 (speed/aoa/tracers checked, alt/lift/cones unchecked, horizon on/30)
overlays-toggle : uncheck tracers -> __vfmOverlays.flags.tracers false + scene-canvas pixel
                 diff vs checked state non-zero (machine proof the toggle draws)
lessons-left    : lessons overlay rect x==0-side, width <= 25vw (not obscuring center);
                 Controls button text === 'Controls'
```

## Implementation Plan — Phase E2

- **Step 1:** settings.js + overlays.js pure fns (computeAoa, conePoints, horizonWindow) +
  overlays.test.mjs.
  - Acceptance: node tests green (α of a head-on crossing ≈ expected from synthetic geometry;
    cone points all at 45°±0.1 from axis; horizon window bounds); `node --check` all.

- **Step 2:** drawAll wiring (app.js orbit branch + hook) + panel UI + defaults.
  - Acceptance: harness 30-case floor re-green; toggles flip __vfmOverlays.flags and produce
    pixel diffs; α readout distinct from OA (glossary check: α labeled, no collision);
    tracers visible on replay194 (139 bullets) AND on a raw-.vrb upload (bridge present).

- **Step 3:** lessons-left + "Controls" label micro-changes; 3 harness cases (33/33);
  standalone rebuild (drift check) + visual lanes + UI_REVIEW.md marked.
  - Acceptance: lessons panel left-anchored at 1600×900 with aircraft visible center-frame;
    gear panel legible; hermes screen lane or file:// CDP fallback; judge cross-check.

## Constraints

- Zero deps; render.js/cockpit.js/controls.js/doctrine.js UNCHANGED; verbatim rule intact —
  settings/overlays add zero doctrine text; posture-derived cone states are UI-computed
  geometry, not cached commentary.
- Settings defaults: speed+α ON per Dave ("by default"); all others per spec table.
- file:// safe (no fetch; File-API data already in memory from E1); no persistence.
- overlays.js ≤300/fns ≤80; settings.js ≤300; micro-changes ≤6 lines each, noted in commit.
- Harness ceiling ~515 (3-case addition); data-table style kept.
- Screenshots 1600×900 pinned; downscale-before-vision.

## Phase Metadata
phase: E2
name: Gear/settings panel + scene visual options
total_phases: 5   (review pass E1-E5; E1 closed at a3df0a5)
workspace: /workspace/vfm-replay