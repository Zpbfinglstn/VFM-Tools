# Spec — Phase F1: Overlay rework — cones/AB out + slider redefinition + vectors + plane type
# (Dave's items 1-3, first phase of the F-pass)

## Overview

Dave's items 1-3 — the first phase of the F-pass (his 8-item change request, which supersedes
parts of the closed E review pass). Pure overlay/settings level; no engine, no doctrine text.
- **Item 1:** remove the offense/defense **cones** and the **afterburner glow** altogether
  (cosmetic toggles Dave rejects). The gunOn "hot" emphasis rode on the offense cone (E2) —
  it is **retired with the cone**; gunOn state stays expressed by the existing HUD funnel +
  PULL cue (E4). No new indicator (ruled below).
- **Item 2:** redefine the horizon slider from a seconds-window to **trail length as a % of
  the match** — default **100%** (entire match visible), **0 = hidden**. Fixes the jank where
  slider 0 still showed gray trails for the whole match.
- **Item 3:** lift vector extends to the **screen edge** (unclipped projection = "infinity" at
  any zoom); new **nose vector** (attitude-forward, also to edge); **nose ON / lift OFF by
  default**. Plane type always beside the name: legend `SELF — Dave (T16)` from `.vri`
  players[].vehicle (exact-match; unidentifiable airframe reads `generic`, never a wrong type).

## File Structure (2 real files + 1 noted micro + test infra)

```
ui/static/overlays.js   (real)  remove cone draws + AB glow + gunOn hot block; slider reads
                               trail-% (replaces horizon seconds-window clip); lift/nose
                               vectors projected unclipped to screen edge
ui/static/settings.js   (real)  remove offenseCone/defenseCone/abGlow rows; horizon slider ->
                               trail % (0-100, default 100); noseVector ON / liftVector OFF
ui/static/render.js     (micro, 8 lines actual vs ~5 planned — corrected post-gate: 5 type +
                               3 trail; the gray stroke lives in drawScene, so an overlays-only
                               clip physically cannot kill the slider-0 residue)
ui/tests/cdp_harness.py (test)  retire ab-glow + raw-path-cone + gunRim-sample (its premise —
                               cone hot-alpha — died with the cone per the no-replacement
                               ruling); update gear-panel/overlays-toggle defaults;
                               floor 41 -> 38 (THREE removals, NOT regressions; judge ratified)
```
2 real files + 1 noted micro (render.js type) + test infra — the E2-E4 pattern.
cockpit.js/hud.js/app.js/controls.js/doctrine.js/upload.js/jetmodels.js FROZEN for F1.
(E4's `cockpit-lookaround` is untouched here — the item-5 inversion is F3.)

## API Contracts / Changes

### `ui/static/overlays.js`
- REMOVE: cone draws (offense/defense), AB tail glow, the gunOn hot-emphasis block.
- SLIDER: path-horizon seconds-window -> trail length %. Trail polylines draw only up to
  `trailPct%` of the match path; 100% = whole match, 0 = none (no gray-trail residue).
- VECTORS: lift vector (q-rotated up-axis) AND new nose vector (attitude-forward, +z body
  axis) projected **unclipped to the screen edge** (no radius cap); nose ON / lift OFF default.
### `ui/static/settings.js`
- REMOVE SETTINGS.offenseCone/defenseCone/abGlow rows + panel checkboxes.
- horizon slider -> trail % (min 0, max 100, default 100; step coder's call).
- noseVector default ON; liftVector default OFF (flip existing lift default).
### `ui/static/render.js` (micro — 8 lines actual, corrected post-gate)
- legend/marker appends ` (T16)` jet type from `jetType(data)` beside each player name (5 lines).
- trail-% stroke width in drawScene (3 lines) — the gray residue stroke is here, not in overlays.

### Harness
- RETIRE: ab-glow, raw-path-cone, gunRim-sample (premise died with the cone) — floor 41 -> 38,
  removals not regressions (judge ratified the measured count).
- UPDATE: gear-panel (defaults: nose ON, lift OFF, no cone/AB rows), overlays-toggle (vectors).

## Implementation Plan — Phase F1

- **Step 1:** remove cones + AB (overlays.js draws + settings.js rows); retire ab-glow +
  raw-path-cone cases; update gear-panel/overlays-toggle.
  - Acceptance: no cone/AB pixels; gear panel has no cone/AB rows; floor green at 38 post-removal.
- **Step 2:** slider redefinition (trail %, default 100, 0 = hidden).
  - Acceptance: slider 0 -> no gray trails; slider 100 -> whole-match path; default 100.
- **Step 3:** vectors (lift to edge, nose new to edge, nose ON / lift OFF) + render.js type.
  - Acceptance: lift/nose reach the screen edge at any zoom; nose ON / lift OFF by default;
    legend reads `SELF — Dave (T16)`; type exact-match (r157 -> `generic`, never T18).

## Constraints

- Pure overlay/settings level; no engine, no doctrine text, no logic beyond trail-%/vectors/type.
- REGIME_COLORS map, colorFor(), all strings, all selectors frozen (untouched here anyway).
- Type exact-match rule stands (the `f-15destroyer` trap: r157 -> `generic`, never T18).
- Floor 41 -> 38 from THREE removals (ab-glow, raw-path-cone, gunRim-sample — premise died with
  the cone) — judge ratified the measured number; removals, not regressions.
- overlays.js/settings.js <=300; render.js micro ran 8 vs the ≤6 budget — corrected as a
  spec-line (gray stroke in drawScene), judge accepted; the pattern stands: flag, don't bury.
- E4's `cockpit-lookaround` NOT touched in F1 (item-5 inversion is F3).
- gunOn loses its cone emphasis (ruled: no replacement indicator — funnel + PULL cue cover it).
- Screenshots 1600×900 pinned; hermes lane is visual bonus, not gate input (file:// equivalence).

## Phase Metadata
phase: F1
name: Overlay rework — cones/AB out + slider + vectors + plane type
total_phases: 4   (F-pass = Dave's 8-item change request, F1-F4; E review-pass E1-E5 closed)
workspace: /workspace/vfm-replay