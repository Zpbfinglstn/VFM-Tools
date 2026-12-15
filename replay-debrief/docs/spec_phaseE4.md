# Spec — Phase E4: F-16-style cockpit HUD + look-around + smoothness fix

## Overview

Dave's item 4: replace the current cockpit view with an **F-16-style HUD** — airspeed tape,
nose-horizon position (pitch ladder + boresight), **gun funnel + pipper**, and a **"can I pull
hard enough" cue** — with **look-around** (mouse-drag to see the bandit and its aspect) where
**the HUD stays locked to the screen and does not follow the vision** (Dave, verbatim: "the hud
should stay locked when looking arorund the cockpit and should not follow the vision"). Plus the
**smoothness fix** for the frame-to-frame jank Dave felt: cockpit motion interpolates between
keyframes (lerpKf position + slerp attitude) instead of snapping, and the fix is
**machine-checkable** per the judge's carried item (hook position deltas between consecutive
frames, not "looks smoother"). Judge's carried Issue-3 (raw-path cone) earns its case here.

**Sourced constant for the pull cue (hermes sign-off condition) — CORRECTED (fix: after
judge's measurement):** the first draft used `ω_max = g·tan(α_max)/v`, which is the
**bank-angle** relation (lat-g = tan φ), not an AoA→turn-rate relation; it understates an
F-16's sustained turn rate ~19× (judge measured at 200/300/400 m/s; constant ratio because
both sides scale 1/v) and would make "range-at-solve inside RANGE_M" NO in nearly every real
geometry except vanishing da — teaching the opposite of "can I pull hard enough." The
operative constant is now **`N_MAX = 9`** (public F-16C FBW load-factor limit, same
public-spec citation class), and the formula is the **structural turn-rate** form
`ω_max = g·√(N_MAX²−1)/v`. `ALPHA_MAX_DEG=25` is **retired from the pull cue** (it was the
wrong relation, not a fabricated number). A qualitative stall caveat stays in the tooltip
(at very low speed the structural limit over-predicts; real turn rate also stalls out) — no
second constant. The cue is a *computed* prediction, not doctrine text — verbatim rule
untouched. @hermes confirms the structural form or substitutes a stall-limited variant (the
judge's two options); the tan form is off the table — it's measured wrong.

## File Structure (1 real module + cockpit.js upgrade + 2 micro-changes + test infra)

```
ui/static/hud.js          (~160, new)  leaf: drawHud(ctx, state) — airspeed tape (right,
                                       vertical, m/s), pitch ladder + boresight pipper
                                       (nose-horizon position), gun funnel (circle around
                                       boresight, radius from the EXISTING gunGate envelope
                                       geometry — no new constants), bandit-inside-funnel
                                       highlight; pull cue "PULL: YES/NO" + tooltip "computed:
                                       structural turn rate (N_MAX=9) vs time-to-solution,
                                       from telemetry". imports { geometry, GUN } from cockpit.js
                                       (overlays.js pattern, no cycle)
ui/static/cockpit.js      (+~40 -> ~250)  smooth motion: lerpKf(pos) + slerp(quat) between
                                       keyframes (replaces nearest-kf snap); view-offset
                                       (look-around yaw/pitch) applied to SCENE only — HUD
                                       drawn after in fixed screen coords (locked-HUD
                                       contract); publishes __vfmCockpit = {t,pos,vel,
                                       alpha,pullCue} per frame (node-guarded hook)
ui/static/controls.js     (+~8)     MICRO: pointer-drag handler in cockpit view -> view
                                       offset (yaw/pitch); playback + all keys unaffected
ui/static/app.js          (+~6)     MICRO: wire hud.drawHud into the cockpit render path
ui/tests/hud.test.mjs     (new)    pull-cue math (YES at r116-like geometry, NO at aspect-off;
                                       α_max constant honored), funnel radius from envelope
ui/tests/cdp_harness.py   +3 cases -> 39; ceiling 634 -> ~665 (judge ratifies); UI_REVIEW.md
                                       ceiling corrected 634 at E4's first touch (Issue 1)
```
render.js/jetmodels.js/overlays.js/settings.js/index.html untouched; E2/E3 work frozen.

## API Contracts

### `ui/static/hud.js`
```js
import { geometry, GUN } from './cockpit.js';
export function drawHud(ctx, state)   // state = cockpit's per-frame geometry (pos/vel/quat/
    // bandit rel-vec/da/rng). Draws: airspeed tape, pitch ladder + boresight, gun funnel
    // (circle radius from gunGate envelope — reuses RANGE_M/ASPECT, zero re-typed numbers),
    // pipper, bandit-inside-funnel highlight, pull cue. Fixed screen coords (locked HUD).
export function pullCue(geom, nMax)  // -> 'YES'|'NO' pure, node-testable:
    // ω_max = g·√(nMax²−1)/v  (structural turn rate, nMax=9); t_solve = da_rad/ω_max ;
    // rng_at_solve = rng − closure·t_solve; YES iff 0 < rng_at_solve < RANGE_M.
    // Pure; nMax passed in (no hidden constant). Stall caveat is tooltip text only.
```

### `ui/static/cockpit.js` upgrade
```
smooth: each frame, pos = lerpKf(kfs, t) and quat = slerp between bracketing kfs (the same
  fns overlays/E2 use — cockpit.js gains the import; node-importable preserved).
look-around: viewOffset {yaw,pitch} from controls drag; scene (bandit, horizon, grid) rotates
  by it; HUD drawn AFTER in unrotated screen coords -> locked. Offset resets on replay switch.
__vfmCockpit hook per frame: {t, pos:[x,y,z], alphaDeg, pullCue} — the smoothness acceptance
  reads consecutive-frame pos deltas (judge's machine-checkable requirement).
```

### Harness — 3 new cases (39 total; ceiling ~665, judge ratifies)
```
cockpit-smooth    : play r194 for ~1s at 1x; read __vfmCockpit.pos per rAF frame; assert
                    (a) max |Δpos|/Δt ≤ maxTrackSpeed×1.2 (physical continuity), (b) no single
                    Δ spike > 3× median, AND (c) **hook position actually changes between
                    consecutive frames at nonzero speed** (judge's addition — a frozen-but-
                    smooth cockpit would pass a pure continuity bound; |Δpos| > 0 required)
                    — machine proof of the jank fix, not a vibe
cockpit-lookaround: drag in cockpit view -> scene-canvas pixels change AND HUD-region bbox
                    (airspeed tape + pipper columns) unchanged across the drag — locked-HUD
                    machine proof; playback t advances normally during/after drag
pull-cue          : r116@168.6 (gunOn) -> __vfmCockpit.pullCue == 'YES'; r194@65 (aspect-off,
                    da 164°) -> 'NO' — cue tracks geometry, both from cache path
raw-path-cone     : upload r116 raw .vrb, orbit, cones on -> hook cones:2 + pixel diff vs
                    cones off (judge Issue-3: raw-path cone earns its case here)
```

## Implementation Plan — Phase E4

- **Step 1 (first commit, judge Issue-1):** correct UI_REVIEW.md ceiling 576/592 → **634**
  (ratified) so the packet doesn't ship a stale number; then cockpit.js smooth interpolation +
  `__vfmCockpit` hook + node continuity test.
  - Acceptance: UI_REVIEW carries 634; node green (lerpKf/slerp continuity on synthetic kfs);
    `cockpit-smooth` case green (physical-continuity + no-spike assertions); 36-floor re-green.
- **Step 2:** hud.js (airspeed tape, pitch ladder + boresight, gun funnel from existing
  envelope, pipper, pull cue with N_MAX=9) + hud.test.mjs + app.js wiring.
  - Acceptance: hud.js ≤300; node tests green (pullCue YES/NO on synthetic geometry under the
    structural formula, funnel radius from envelope, nMax honored); HUD renders at
    r116@168.6 with funnel + PULL:YES; pytest 34/34; `node --check` all.
- **Step 3:** look-around (view offset, locked HUD) + controls.js drag handler.
  - Acceptance: `cockpit-lookaround` case green (scene changes, HUD bbox fixed, playback
    intact); drag does not break keys/playback; offset resets on replay switch; 36-floor +
    step-1/2 cases re-green (cockpit.js + controls.js changed).
- **Step 4:** raw-path-cone case + standalone rebuild (drift check) + visual lanes + UI_REVIEW.
  - Acceptance: 39/39 from committed path; hermes screen lane (or file:// CDP fallback):
    cockpit HUD at r116@168.6 (funnel + PULL:YES + airspeed tape legible), look-around shot
    (bandit visible, HUD locked), r194@65 PULL:NO, raw-.vrb cone shot; 1600×900 pinned,
    downscale-before-vision; judge cross-check; ceiling ~665 ratified in commit message.

## Constraints

- **Locked HUD is non-negotiable** (Dave verbatim): look-around moves the scene only; HUD is
  drawn in fixed screen coords after the scene transform. `cockpit-lookaround` machine-proves
  it (HUD bbox unchanged across drag) — not a screenshot claim.
- **Smoothness is machine-checkable** (judge carried item): `cockpit-smooth` asserts physical
  continuity (Δpos/Δt ≤ maxSpeed×1.2) + no-spike from the hook, not "looks smoother."
- **`N_MAX=9` is the one new constant**, public-F-16C-FBW-limit basis, cited in source +
  tooltip; pull cue is computed (structural turn-rate prediction), labeled "computed from
  telemetry" — zero new doctrine text (verbatim rule intact). `ALPHA_MAX_DEG=25` retired from
  the cue (wrong relation). @hermes confirms the structural form or substitutes a stall-limited
  variant; the tan form is measured wrong and off the table.
- Gun funnel reuses the EXISTING gunGate envelope (RANGE_M/ASPECT_LIMIT_DEG imported from
  cockpit.js, GLOSSARY↔GUN pattern) — no re-typed 900/45.
- cockpit.js ≤300 (~250), hud.js ≤300 (~160); controls/app micros ≤8 lines, noted in commit.
- 36-floor re-greens (cockpit.js/controls.js changed); step-1 UI_REVIEW ceiling fix first;
  post-step-4 ceiling ~665 ratified by judge; render.js/jetmodels/overlays/settings frozen.
- Zero deps; file:// safe (no fetch); screenshots 1600×900 pinned, downscale-before-vision.

## Phase Metadata
phase: E4
name: F-16 cockpit HUD + look-around + smoothness fix
total_phases: 5   (review pass E1-E5; E3 closed at 298a302)
workspace: /workspace/vfm-replay