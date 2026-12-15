# Spec — Phase D: Learning overlays (lessons review, energy cues, maneuver glossary)

## Overview

Final phase of the improvement pass. A **lessons overlay** (`l` key) turns the cached doctrine
into a reviewable learning surface: every segment carrying annotations, listed chronologically
with time range, regime, posture, the cached annotations VERBATIM, and transition verdicts —
rows click-to-jump (smooth tween). Per-row **energy cues** computed UI-side from Dave's
keyframes (Δspd/Δalt over the segment's last 5s, labeled "computed from telemetry"). A
**maneuver glossary** of technical regime definitions mirroring the classifier's own
thresholds. Judge fold-in: GLOSSARY↔GUN constants node test (Issue 1). Judge Issue 2
(band-label narrow branch) stays deferred — Phase D does not touch drawBands; recorded.

**Verbatim rule (absolute, judge's gate):** "what should I have done" content = CACHED
annotations/verdicts rendered byte-identical, under the heading "what the doctrine says".
No invented tactical advice anywhere. Energy cues are computed telemetry, explicitly labeled
as such (never presented as doctrine). Maneuver definitions are glossary-style technical text
(like Phase C's GLOSSARY), grounded in regime.py classify() thresholds — not tactics.

## File Structure (1 real module + 3 ruled micro-changes + test infra)

```
ui/static/lessons.js      (~140, new)  overlay + rows + energy cue + MANEUVER_GLOSSARY export;
                                       imports { nearestKf, lerpKf } from render.js only (no cycle)
ui/static/controls.js     (+2)         MICRO-CHANGE: window.__vfmJump = tweenTo (node-guarded
                                       debug hook, __vfmCam/__vfmCockpit precedent) — rows jump
                                       smoothly instead of teleporting state.t
ui/static/app.js          (+2)         MICRO-CHANGE: initLessons() boot wiring
ui/static/help.js         (+1)         MICRO-CHANGE: CONTROLS list documents 'l'
ui/tests/render.test.mjs  (+~12)       GLOSSARY↔GUN constants case (judge Issue 1)
ui/tests/cdp_harness.py   (+~30)       2 new cases -> 27 total; cap raised 425 -> ~455
ui/build_standalone.py    (+1)         generator module list (phase-A/C precedent)
```
cockpit.js / render.js / doctrine.js / index.html / serve.py untouched. 22→25 floor re-runs
because controls.js changed (micro-change still triggers the standing rule).

## API Contracts

### `ui/static/lessons.js`
```js
import { nearestKf, lerpKf } from './render.js';
export const MANEUVER_GLOSSARY  // technical definitions mirroring regime.py classify()
    // thresholds (source comment cites regime.py:59-96) — decided text, glossary-style:
    //   HEAD-ON: both nose-to-nose, aspects < 40° each side
    //   1-CIRCLE (shared centre): both turning inside one circle; inside/outside decides
    //   2-CIRCLE (separate centres): turning about separate circles; neither fits inside the other's
    //   TAIL CHASE: coincident centres, same turn sense — one aircraft behind the other
    //   ROLLING/FLAT SCISSORS: roll reversals + yaw; an energy-management contest
    //   VERTICAL/Oblique TURN: sustained pitch rate > 8°/s
    //   GUN ENGAGEMENT: gun-solution firing activity detected
    //   TRANSIT / DISENGAGE/TRANSIT: range > 3000 m or no sustained turn — repositioning
export function initLessons()
    // '[LESSONS]' button + 'l' keydown toggle (own listener, SELECT/INPUT guard, same
    // discipline as help.js); overlay DOM (default HIDDEN, fixed, centered, max 80vh,
    // scrollable). Content when open (replay data present):
    //   title: "LESSONS — doctrine annotations, verbatim"
    //   one row per segment with annotations.length > 0:
    //     [start-end s] regime | posture prefix | "what the doctrine says:" + each
    //     annotation VERBATIM + transition verdict VERBATIM (if the transition INTO the
    //     segment carries one; null omitted per phase-5 rule)
    //     ENERGY (computed from telemetry): Δspd / Δalt over the segment's last 5s
    //       (dave track; lerpKf at seg.end vs seg.end-5; segment < 5s -> whole segment;
    //       bleed amber #d29922, gain green #3fb950, flat gray) — labeled "computed",
    //       never styled as doctrine
    //   row click -> window.__vfmJump(seg.start) (smooth tween, pauses); no jump fn ->
    //     state.t = seg.start fallback + render (degraded, no throw)
    //   footer: MANEUVER_GLOSSARY section (collapsible <details>)
    //   publishes window.__vfmLessons = {rows: n, energies: [{seg, dSpd, dAlt}]} each open
    //     (node-guarded debug hook)
```

### `ui/tests/render.test.mjs` (+~12 — judge Issue 1)
```
glossary-gun-constants : import GLOSSARY (help.js) + GUN (cockpit.js) — both node-importable
                         (help.js imports nothing; cockpit.js -> render.js only); assert
                         GLOSSARY.GUN text contains String(GUN.RANGE_M), String(GUN.ASPECT_LIMIT_DEG),
                         String(GUN.LEAD_MAX_DEG) — envelope drift in cockpit.js now FAILS the suite
```

### `ui/tests/cdp_harness.py` — 2 new cases (27 total; cap ~455)
```
lessons-overlay : replay194 ?t=45 -> 'l' -> overlay visible; row count === cache count of
                  segments with annotations (computed in-case from the replay JSON); first
                  row's annotation text === cache string verbatim; energy values match
                  in-case lerpKf computation from cache keyframes (±1 m/s, ±2 m)
lessons-jump    : lessons open -> click row 2 -> __vfmJump lands t within ±0.6 of that
                  segment's start, paused (tween, not teleport — step-smooth precedent)
```

## Implementation Plan — Phase D: Learning overlays

- **Step 1:** lessons.js + micro-changes (controls __vfmJump hook, app boot, help 'l' doc).
  - Acceptance: `node --check` all; 'l' opens overlay on replay194 with verbatim rows;
    row click tweens (hook present); energy row matches in-case cache computation; degraded
    no-jump-hook fallback doesn't throw; node 14/14 + pytest 34/34 unaffected.

- **Step 2:** GLOSSARY↔GUN node test (judge Issue 1).
  - Acceptance: node 15/15; coder demonstrates the test FAILS when GUN.RANGE_M is temporarily
    mutated (mutation proof, then revert) — drift can no longer pass silently.

- **Step 3:** 2 harness cases (27/27) + standalone rebuild (drift check) + visual lanes +
  UI_REVIEW.md marked Phase D landed.
  - Acceptance: harness 27/27 exit 0 from committed path; 22/25 floor re-green (controls.js
    changed); standalone regen sha256 drift check; @hermes screen-lane capture: lessons
    overlay open on replay194 (verbatim rows + energy labels legible, 1600×900,
    downscale-before-vision) or file:// CDP fallback; judge CDP cross-check; **pipeline
    complete: handoff packet to Dave** (artifact path, usage line, harness as regression
    suite, specs spec_phase1..D + README §8 build record current).

## Constraints

- Verbatim absolute: cached annotations/verdicts byte-identical; no invented tactical text;
  energy cues labeled "computed from telemetry"; maneuver glossary technical-only, cites
  regime.py:59-96 as its basis.
- Engine/cache/serve.py/index.html/cockpit.js/render.js/doctrine.js untouched; cockpit
  anchors view-scoped green; 25-case floor re-runs (controls.js micro-change).
- No new deps; lessons.js ≤300/fns ≤80; micro-changes ≤3 lines each; file:// safe (no fetch,
  generator IIFE-wrap covers lessons.js).
- Harness cap ~455 (raised by exactly the 2-case addition; data-table style kept).
- Screenshots 1600×900 pinned + downscale-before-vision.
- Judge Issue 3 standing note: "__vfmLessons hook green" ≠ "overlay pixels green" — vision
  lanes still required for legibility claims.

## Phase Metadata
phase: D
name: Learning overlays — lessons review, energy cues, maneuver glossary
total_phases: 4   (improvement pass A-D; final phase — C closed at 46e50d3)
workspace: /workspace/vfm-replay