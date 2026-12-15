# Spec — Phase F4-ii: Doctrine generation + upload/per-player wiring (item 8 + item 7 analysis half)

## Overview

F4-i parity-proved the classification (geometry→labels/posture, JS==live-engine on 7 edges +
JS==roster on 247). F4-ii is the **delivery half**: verbatim annotation/commentary generation +
wiring, so uploaded raw `.vrb` replays get full doctrine (the E1-era ".json import / suppression"
tradeoff dies) AND the doctrine re-centers on the chosen perspective (item 7's "seperate analysis
per player" — the analysis half F3c deferred here). `buildTimeline` is **pair-aware** from the
start (it classifies a {self, bandit} pair), so per-player doctrine is a re-run on perspective
switch, not new machinery. F4-ii completes items 1-8.

Carries (already landed, not F4-ii content): judge F4-i Issue-1 (±0.11s bounds = keyframe-landing
granularity, documented) + Issue-2 (engine-frozen dependency) at `5aa38a1`. F4-ii specs against the
parity-proven classification — the geometry→labels leg is settled.

## File Structure (1 new + 2 micro + test infra)

```
ui/static/doctrine-engine.js  (NEW, ~200)  verbatim annotation/commentary generation + pair-aware
                             buildTimeline(replayData, pair) -> {segments, transitions}; ports the
                             engine's debrief() commentary (templated from regime labels + posture +
                             cause/verdict); computeAndAttach(replayData) builds + attaches to
                             state.data.timeline; subscribes to perspective onChange -> rebuild for
                             chosen pair. Reuses regime.js (F4-i, parity-proven). Pure.
ui/static/upload.js           (micro ~5)   call computeAndAttach(parsedData) on upload -> doctrine
                             panel renders (E1 suppressed path stops firing). 270 -> ~275.
ui/static/perspective.js      (micro ~5)   onChange hook — setPerspective calls a registered
                             callback; perspective.js stays pure (no doctrine-engine import).
ui/tests/doctrine_engine.test.mjs (NEW)   annotation parity: JS doctrine == cache roster byte-
                             identical (247) + live regime.run()+debrief() (7 edges)
ui/tests/cdp_harness.py        +cases      upload-renders-doctrine, perspective-doctrine-recenter
```
doctrine.js/app.js/render.js/overlays.js/cockpit.js/hud.js **FROZEN** — doctrine.js's existing
render path handles populated segments (E1's empty-segments suppressed message simply stops
firing). 3 files (1 new + 2 micro); the micros are the two wiring points, cohesive with delivery.

## API Contracts

### `ui/static/doctrine-engine.js`
```js
export function buildTimeline(replayData, pair) // pair = {self, bandit} track ids. Computes
                              // segments/transitions (regime/posture/annotations/cause/verdict)
                              // from regime.js classify + VERBATIM commentary. -> {segments,
                              // transitions}. Byte-identical to engine debrief() output. Pure.
export function computeAndAttach(replayData)    // buildTimeline(default pair) -> attach to
                              // state.data.timeline; upload calls this -> doctrine renders.
// Subscribes to perspective onChange -> buildTimeline(chosen pair) -> rebuild. No ESM cycle
// (doctrine-engine imports regime.js + perspective's subscribe; regime.js is pure/zero-import).
```

### Parity gate — `ui/tests/doctrine_engine.test.mjs` (extends F4-i's oracle)
```
annotation-parity-247   : JS segments/transitions/annotations == cache roster byte-identical (247)
annotation-parity-7     : JS doctrine == live regime.run()+debrief() byte-identical (7 edges)
annotation-parity-swapped: JS doctrine for the SWAPPED pair (bandit-as-self) == live engine with the
                          pair swapped, 7 edges — judge Condition 1. The roster holds dave/opp ONLY,
                          so the swapped-pair proof rides the LIVE-engine leg, not the roster; coder
                          shows the swapped-pair live invocation path (F4-i rigor). Per-player is
                          parity-proven off the default, not merely wired.
verbatim-null-omit      : 25 zero-verdict replays omit verdict strings (null-omission rule, 25x)
marginal-cause          : 94 marginal∧verdict (73 SUSPECT + 21 gun-solution) reproduced byte-identical
```
Oracle: `parity_oracle.py` (F4-i) — **engine-frozen dependency** (judge Issue 2): any engine edit
voids parity → re-run `node --test ui/tests/regime.test.mjs ui/tests/doctrine_engine.test.mjs`
before trusting. Bounds leg ±0.11s = keyframe-landing granularity (Issue 1, documented at `5aa38a1`);
labels/posture/annotations strict.

### Harness — new CDP cases (floor moves per judge ratification)
```
upload-renders-doctrine        : uploaded raw .vrb -> doctrine panel renders (E1 suppression dies)
perspective-doctrine-recenter  : switch perspective -> doctrine panel re-centers on chosen pair
```

## Implementation Plan — Phase F4-ii

- **Step 1:** doctrine-engine.js (annotation gen + pair-aware buildTimeline + computeAndAttach) +
  doctrine_engine.test.mjs parity harness.
  - Acceptance: node green; JS doctrine == cache roster byte-identical across 247 + live on 7 edges;
    null-omission (25) + marginal (94) reproduced; doctrine-engine.js ≤300; reuses regime.js
    (parity-proven); NO new commentary text (verbatim rule); no ESM cycle.
- **Step 2:** wiring — upload.js (computeAndAttach on upload) + perspective.js (onChange hook) +
  perspective-change rebuild.
  - Acceptance: upload renders doctrine (suppression dies); perspective switch re-centers doctrine;
    upload.js/perspective.js ≤300; no ESM cycle; app.js/doctrine.js frozen.
- **Step 3:** CDP cases + standalone rebuild (regime.js + doctrine-engine.js now IN the build) +
  visual lanes + UI_REVIEW.
  - Acceptance: new CDP cases green from committed path; standalone includes regime.js +
    doctrine-engine.js, 0 data tags, drift-identical; shots: upload→doctrine panel, perspective
    re-center; judge cross-check; ceiling ratified in commit message.

## Constraints

- **Verbatim-doctrine mandate**: cached commentary/annotation strings byte-identical; NEVER add new
  tactical commentary text. The parity gate (247 + 7, byte-match incl. annotations) proves faithfulness.
- **Pair-aware buildTimeline** → per-player doctrine (item 7 analysis half) rides F4-ii via
  perspective-change rebuild; no separate machinery.
- **Judge Condition 1 (swapped-pair parity, named above)**: the gate carries an explicit
  `annotation-parity-swapped` leg — JS doctrine for bandit-as-self == live engine with the pair
  swapped, 7 edges. Roster holds dave/opp only → this rides the live leg; per-player doctrine is
  parity-proven off the default, not merely wired. Coder shows the swapped-pair live path.
- **Judge Condition 2 (subscription home)**: doctrine-engine.js OWNS both computeAndAttach and the
  perspective onChange subscription — it imports perspective's subscribe ONE-DIRECTIONALLY (no cycle;
  perspective never imports doctrine-engine). upload.js is the computeAndAttach caller only (~5 lines,
  270→~275). The subscription does NOT land in upload.js (size budget) or app.js (frozen).
- **Reuses regime.js** (F4-i, parity-proven classification); doctrine-engine.js imports regime.js
  (no cycle — regime.js is pure/zero-import, fwd local).
- **doctrine.js/app.js/render.js FROZEN**; doctrine.js's existing render path handles populated
  segments (E1 suppressed path stops firing — no doctrine.js edit).
- **Engine never modified** (UI-side port only); **parity_oracle.py engine-frozen dependency**
  (judge Issue 2): any engine edit voids parity → re-run both parity suites.
- Standalone build now includes regime.js + doctrine-engine.js (build_standalone.py module list);
  file:// safe; 0 data tags (privacy invariant); screenshots 1600×900 pinned.
- doctrine-engine.js ≤300 (~200 projected); upload.js/perspective.js ≤300 (micros).

## Phase Metadata
phase: F4-ii
name: Doctrine generation + upload/per-player wiring (item 8 + item 7 analysis half)
total_phases: F-pass = F1, F2, F3a, F3b, F3c, F4-i, F4-ii (F4-i closed b71c7f8 + trail 5aa38a1)
workspace: /workspace/vfm-replay