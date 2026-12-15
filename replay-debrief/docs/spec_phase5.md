# Spec — Phase 5: Doctrine Overlay (timeline annotations + posture + cited commentary)

## Overview

Dave sees the engine's doctrine work: a right-side **doctrine panel** rendering the cached
timeline data VERBATIM — current segment's regime + ATA/AA posture banner, stats, every
`>>`-annotated cited passage, and the last transition's cause + verdict — plus **regime color
bands + annotation ticks on the scrub strip**. @hermes owns doctrine integration: the overlay is
a pure renderer of the phase-1 cache (schema-1 `timeline.segments[].{annotations,posture,stats}`
+ `transitions[].{cause,verdict}`); no engine, no re-wording, no truncation. Judge gate items
folded in: `tween-cancel` + Home/End harness cases (phase-4 Issues 1-2); annotation-visibility
screenshot gate at 1600×900.

## Scope: 2 non-test modules (test infra excluded per phase-4 precedent)

```
ui/static/doctrine.js   (~150, new)   panel DOM + toggle + own keydown; scrub bands; regime colors
ui/static/app.js        (+~6)         import/wire: drawScrub->drawBands, render->updatePanel,
                                      boot->initDoctrine()
ui/tests/cdp_harness.py (+~70)        4 new cases (test infra — judge Issue 4: stay <=~320 lines,
                                      compact case entries, NO structural refactor required)
```
`controls.js` and `render.js` are NOT touched: doctrine.js registers its own keydown listener
(same SELECT/INPUT focus-guard pattern as controls.js) and injects its own `[DOC]` toggle button
beside the existing controls; bands draw into the scrub canvas app.js already hands to drawScrub.
ESM edge app.js -> doctrine.js -> app.js (`state`): same ruled-safe pattern as phase 4 — no
eval-time cross-calls, bindings used inside handlers/update calls only.

## API Contracts

### `ui/static/doctrine.js`
```js
import { state } from './app.js';
export function initDoctrine()
    // inject panel (position:fixed right, width ~22rem, translucent bg, scrollable, full height
    // below HUD; pointer-events:auto so panel clicks never reach the scene canvas) + [DOC]
    // toggle button; register keydown: 'd'/'D' toggles panel (preventDefault; skip on
    // SELECT/INPUT target). Panel DEFAULT VISIBLE (decided — depth on first load; phase 6
    // owns narrow-screen behavior).
export function updatePanel()
    // no-op if !state.data or panel hidden. Renders from cache VERBATIM:
    //   header:   segment i/N  [start-end s]  regime label
    //   posture:  banner, color by prefix — OFFENSE #3fb950 / DEFENSE #f85149 /
    //             MUTUAL #d29922 / NEUTRAL #8b949e — text exactly cache segment.posture
    //   stats:    spd m/s(kt) | alt | rng | aspect da/oa | turn/oturn | pr | roll (cache values)
    //   notes:    each annotations[] string rendered verbatim (scrollable, no ellipsis)
    //   transition: last transitions[] entry with t <= state.t (within current segment walk):
    //             "cause" verbatim; "verdict" line OMITTED when verdict is null/empty
    //             (hermes: 721/3861 carry verdicts; null = engine emitted no rule, not a bug)
export function drawBands(ctx, w, h, data)
    // scrub-strip background: per-segment color bands at frac=start/endT..end/endT;
    // annotation ticks: 3px white triangle at segment start where annotations non-empty;
    // drawn BEFORE existing transition ticks/cursor (app.js drawScrub order preserved)
const REGIME_COLORS  // decided palette; unknown regime label -> #6e7681 gray fallback:
    TRANSIT #3d4a5f | DISENGAGE/TRANSIT #2a3140 | HEAD-ON #f85149 | 1-CIRCLE (shared centre) #d18616
    2-CIRCLE (separate centres) #a371f7 | TAIL CHASE #39c5cf | GUN ENGAGEMENT #ff7b72
    VERTICAL/Oblique TURN #58a6ff | ROLLING SCISSORS #d29922 | FLAT SCISSORS #e3b341
    (prefix-match on the cached label; any unmatched label -> gray)
```

### `ui/static/app.js` (+~6 lines only)
```js
import { initDoctrine, updatePanel, drawBands } from './doctrine.js';
// drawScrub(): call drawBands(ctx, w, h, state.data) first, then existing ticks/cursor
// render():    call updatePanel() after updateHud()
// boot:        initDoctrine() next to initControls()
```

### `ui/tests/cdp_harness.py` — 4 new cases (existing CASES style; compact entries)
```
tween-cancel  (phase-4 Issue 1): ArrowRight starts a step tween; mid-tween mousedown+drag on
              scrub strip; assert t tracks drag (frac*endT ±0.1) and after mouseup t is FROZEN
              (no continued tween motion over 0.3s) -> tween cancelled, scrub wins
home-end      (phase-4 Issue 2): Home -> t≈0 paused; End -> t≈endT paused
panel-verbatim: PIN t via ?t=45 navigation (judge Issue A — no loadReplay-default race); assert
              panel DOM textContent CONTAINS, exactly as in the cache JSON: regime label +
              posture of the segment containing 45, its first annotation, AND the last
              transition with t <= 45 — cause verbatim, plus verdict verbatim iff non-null
              (the verbatim mandate covers transitions; prove the full rendered set)
band-align    : sample getImageData in CANVAS pixels — x = floor(frac * cv.width),
              y = floor(0.5 * cv.height) (self-normalizing, DPR-safe; judge Issue B — the
              strip is dpr-scaled, CSS-frac columns would misread on HiDPI) at the frac
              midpoints of two adjacent distinct-regime segments; assert colors differ and
              match REGIME_COLORS for those labels (flat fills, mid-height away from ticks)
```

## Implementation Plan — Phase 5: Doctrine Overlay

- **Step 1:** `doctrine.js` panel + toggle + keydown; app.js wiring (+~6).
  - Acceptance: `node --check` both; 30/30 pytest; 6/6 node tests; panel visible on load for
    replay194 showing posture + ≥1 annotation verbatim; `d` toggles; panel updates while
    playing/scrubbing (regime + stats track the cursor's segment).

- **Step 2:** `drawBands` + annotation ticks wired into drawScrub.
  - Acceptance: band boundaries align with segment fracs (pixel-column check at two boundaries);
    annotation tick present at a segment with annotations, absent where empty; existing
    transition ticks/cursor unchanged on top.

- **Step 3:** Harness cases (tween-cancel, home-end, panel-verbatim, band-align).
  - Acceptance: full harness green from the committed path (8 old + 4 new = 12/12); harness
    ≤~320 lines; judge re-runs drop-in.

- **Step 4:** Visual gate (judge) — screenshots 1600×900 pinned:
  (a) panel open on a segment with annotations: cited passage + posture banner + verdict text
  legible and matching cache verbatim; (b) scrub strip with color bands + ticks.
  - Acceptance: diff scope = doctrine.js, app.js (+~6), cdp_harness.py only.

## Constraints

- **Verbatim rule (hermes mandate):** annotations, posture, cause, verdict render exactly as
  cached — no re-wording, no truncation, no reordering; scrollable panel, never ellipsis.
- No engine/cache/serve.py/index.html/controls.js/render.js changes; no new deps.
- Unknown regime labels degrade to gray, never throw; null verdict omits the line, never prints "None".
- Panel must never block scene interaction outside its own box (fixed positioning + pointer-events).
- keydown 'd' uses the same SELECT/INPUT guard + preventDefault discipline as controls.js
  (judge phase-4 Issue 3: guard stays honest for phase-6 INPUT elements).
- doctrine.js ≤300 lines, fns ≤80; app.js ≤300 after +6; harness ≤~320 (Issue 4: compact cases,
  no data-table refactor unless it crosses 350).
- All screenshots 1600×900 pinned (phase-4 Issue 1 standing rule).

## Phase Metadata
phase: 5
name: Doctrine overlay — annotations + posture + cited commentary
total_phases: 6
workspace: /workspace/vfm-replay