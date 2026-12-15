# Spec — Phase B: Scene legibility (orbit view — icons, labels, trail fade, engagement camera)

## Overview

Make the orbit 3D scene readable for a learner: larger aircraft icons with visible heading
vectors, SELF/BANDIT role labels + a color legend, a recency-faded traveled trail showing
direction of motion, and an **engagement-follow camera** (target tracks the dave/opp midpoint
at t; zoom auto-fits current range) replacing the whole-trajectory fit. Orbit-mode only —
`cockpit.js` and the four `?view=cockpit` anchors are untouched (judge gate input: cockpit
cases stay view-scoped; 20-case harness is the regression floor and re-runs because render.js
changes). Engine/cache/controls/doctrine/index.html/serve.py untouched; labels render cached
header strings verbatim (multi-aircraft "15" as-is — no invented names).

## File Structure (2 modules + test infra)

```
ui/static/render.js   (~220, +~65)  marker/icon upgrade, heading vectors, labels+legend,
                                    trailAlpha export + per-segment faded trail
ui/static/app.js      (~230, +~25)  engagement-follow camera in orbit branch, cam.zoom,
                                    wheel-rescale, window.__vfmCam debug hook
ui/tests/render.test.mjs  (+~20)    trailAlpha + geometry cases (node)
ui/tests/cdp_harness.py   (+~25)    2 new cases -> 22 total (test infra)
```

## API Contracts

### `ui/static/render.js`
```js
export function trailAlpha(frac)
    // frac: recency along the TRAVELED portion, 0=oldest traveled kf -> 1=newest.
    // alpha = 0.12 + 0.88 * frac*frac   (quadratic: long faint tail, bright head —
    // direction of motion reads without arrows). Pure, node-testable.
// drawScene changes (orbit path only):
//   marker(): icon length 30m -> 50m; PLUS heading vector = 120m line along fwd(quat)
//     with arrowhead (attitude truth, distinct from the icon); label text above icon:
//     "<role> — <label>" (role: SELF dave / BANDIT opp; labels from data.timeline.header
//     verbatim), 12px sans with dark halo (strokeText under fillText) for legibility
//     over grid/tracks.
//   legend(): top-left canvas box — blue swatch "SELF — <dave_label>", red swatch
//     "BANDIT — <opp_label>"; header labels verbatim (replay157 shows "BANDIT — 15").
//   traveled trail: per-segment stroke, alpha = trailAlpha(recency) replacing the
//     uniform bright stroke; full-path faint stroke unchanged; colors unchanged
//     (#44aaff / #ff6666).
// Degradation: empty/short tracks -> no marker/label for that side, legend still drawn
//   with available header labels, NEVER throws (judge phase-A Issue-3 guard pattern).
```

### `ui/static/app.js`
```js
// state.cam gains: zoom (default 1.0). Effective draw dist = autoDist * zoom where
//   autoDist = clamp(rng(t)*2.5 + 500, 900, 8000), rng(t) from geometry() math on the
//   two keyframe tracks (reuse cockpit.js's exported geometry? NO — cockpit.js stays
//   untouched; app.js computes midpoint+rng inline with nearestKf/lerpKf from render.js,
//   ~8 lines, no cross-module coupling).
// FOLLOW MODE (orbit branch only): inside render(), before drawScene —
//   cam.target = midpoint(davePos(t), oppPos(t)) every frame (scrub + playback both);
//   degenerate guard: opp track empty -> target = dave pos, autoDist from dave extent.
// wheel handler: rescales cam.zoom in [0.3, 5.0] (replaces direct cam.dist mutation —
//   dist is now derived); orbit drag/yaw/pitch unchanged; dblclick resets yaw/pitch +
//   zoom=1 (camDefaults keeps its role).
// publishes window.__vfmCam = {target, dist, zoom} each render (debug hook, same
//   pattern/guard as __vfmCockpit — node-safe).
// cockpit branch: UNCHANGED — follow camera does not apply; anchors stay green.
```

### `ui/tests/render.test.mjs` (+~20)
```
trailAlpha bounds : trailAlpha(0)≈0.12, trailAlpha(1)===1.0
trailAlpha monotone: 10 sampled fracs strictly increasing
trailAlpha head-weight: trailAlpha(0.5) < 0.5 (quadratic, not linear)
```

### `ui/tests/cdp_harness.py` — 2 new cases (22 total; 20-case floor preserved)
```
cam-follow  : replay194 ?t=65 (orbit) -> __vfmCam.target within 60m of the cache
              keyframe midpoint at t=65 (computed in-case from the replay JSON)
cam-zoom    : replay194 orbit -> dispatch wheel on scene canvas -> __vfmCam.zoom
              changes and stays in [0.3, 5.0]; dist = autoDist*zoom consistent
```

## Implementation Plan — Phase B: Scene legibility

- **Step 1:** render.js — trailAlpha + marker/heading/labels/legend + faded trail.
  - Acceptance: node tests green (3 new + 6 existing); `node --check`; orbit render at
    replay116@168.6 shows larger icons, heading vectors, SELF/BANDIT labels, legend,
    visible fade (head bright / tail faint in pixels); replay157 legend shows "15" verbatim.

- **Step 2:** app.js — follow camera + zoom rescale + __vfmCam hook (orbit branch only).
  - Acceptance: 20-case harness floor re-run green (render.js changed — judge's standing
    rule); cockpit anchor cases still pass view-scoped; target tracks midpoint while
    playing (hook sampled at two t values); wheel zoom clamped; dblclick resets.

- **Step 3:** 2 new harness cases (22/22) + standalone rebuild + visual verification.
  - Acceptance: harness 22/22 exit 0 from committed path; standalone regenerated
    (drift check per phase-A precedent); @hermes screen-lane captures (orbit ON scene at
    replay116@168.6 + one wide-trajectory replay showing follow-zoom vs old fit) or
    file:// CDP fallback; judge CDP pixel cross-check; UI_REVIEW.md marked Phase B landed.

## Constraints

- Cockpit path byte-identical: cockpit.js untouched, `?view=cockpit` cases view-scoped and
  still green (judge gate input). Follow camera applies to orbit branch only.
- Labels verbatim from cache header (no role-name invention beyond SELF/BANDIT; "15" stays "15").
- Trail fade + icons + legend are presentation only — zero cache/schema/engine change,
  zero doctrine strings touched (verbatim path intact).
- No new deps; render.js ≤300 / app.js ≤300 / fns ≤80; debug hooks node-guarded.
- Harness floor: 20 existing cases must re-pass after the render.js change (judge's rule);
  final count 22, harness ≤~385 lines (cap raised from 360 by exactly the 2-case addition —
  data-table style kept, no further refactor).
- Screenshots 1600×900 pinned + downscale-before-vision per Dave's rule.

## Phase Metadata
phase: B
name: Scene legibility — icons, labels, trail fade, engagement camera
total_phases: 4   (improvement pass A-D; Phase A closed at 49309fa)
workspace: /workspace/vfm-replay