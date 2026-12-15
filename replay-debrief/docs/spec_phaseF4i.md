# Spec — Phase F4-i: Engine classification port (Dave's item 8, half 1 of 2)

## Overview

Dave's item 8: analysis must run on upload, offline, no dependencies — "just click and open." F4
ports the engine into the HTML file so uploaded raw `.vrb` replays get full doctrine (the E1-era
".json import / suppression" tradeoff dies). F4 splits into **F4-i (classification port)** and
**F4-ii (annotation generation + wiring)** by LOC + parity-gate discipline: the engine port is
~480 LOC (regime ~280 + annotations ~150 + wiring ~50), over one phase's budget, and the two
parity properties are distinct — geometry→labels/posture (F4-i) vs labels→verbatim-text (F4-ii).
F4-i ports regime.py's classification (window_features, classify, posture) → `regime.js`,
parity-gated against the LIVE engine; F4-ii adds verbatim annotation/commentary generation + wires
uploads to the doctrine panel.

## Step 0 — roster + trail (opens on hermes's validation; carries judge F3c Issue 1)

- **Roster faithfulness (DONE by hermes):** cache↔live-engine agreement on the 7 named edges,
  **266 fields / 0 miss** — the cache is a validated faithful shadow. F4-i's parity anchors to the
  LIVE engine (`regime.run()`); the cache roster is the scalable proxy across 247.
- **hits ≠ doctrine contamination (coder's line):** the cache now carries `hits` (F2 collision
  metadata, UI-side). F4-i's parity compares DOCTRINE fields (regime/posture) ONLY — `hits` is
  never consumed or compared by `regime.js`. Doctrine parity is engine-vs-engine; `hits` is
  orthogonal UI metadata and must not leak into the port.
- **Issue-1 trail fix:** `spec_phaseF3c.md`'s listPlayers "ALL tracks" → **dave/opp pair via
  toCacheShape (both paths)** — the pairs-only reading is correct (it's shipped behavior); corrected
  at F4's first commit so the maintenance trail doesn't inherit a false promise (same class as the
  E4 line-39 and trail-micro fixes).

## File Structure (1 new file + parity harness + trail fix)

```
ui/static/regime.js       (NEW, ~280)  port of regime.py: window_features, classify (Shaw BFM
                            thresholds, regime.py:59-96), posture (247-257). Imports fwd/quat +
                            pickTracks from vrbparse.js (no ESM cycle — vrbparse never imports
                            regime). Pure, no DOM. <=300.
ui/tests/regime.test.mjs  (NEW, node)  parity harness: JS classification == cache roster (regime
                            labels + posture) across 247 files + live engine on the 7 named edges.
spec_phaseF3c.md          (trail fix)  listPlayers "ALL tracks" -> dave/opp pair (Issue 1).
```
doctrine.js/doctrine-engine.js/upload.js **FROZEN** for F4-i (annotation generation + wiring =
F4-ii). No UI wiring in F4-i — the doctrine panel is unchanged (cache/suppressed); `regime.js` is
consumed by the parity harness (test-covered, not orphaned).

## API Contracts

### `ui/static/regime.js`
```js
export function windowFeatures(trackA, trackB, t) // geometry features (range, aspect, closure,
                                                  // bank, ...) over the interpolated tracks at t.
export function classify(wf)                      // -> regime label (one of the 10 exact labels).
export function posture(wf, ...)                  // -> offensive/defensive posture.
// Ports regime.py:59-96 (classify), 247-257 (posture); reuses vrbparse's fwd/quat/pickTracks.
// Pure, deterministic, no DOM. Parity: byte-match labels+posture vs cache roster (247) + live (7).
```

### Parity gate (F4-i) — `ui/tests/regime.test.mjs`
```
classification-parity-247 : JS labels+posture == cache roster across all 247 (scalable coverage)
classification-parity-7   : JS labels+posture == LIVE regime.run() on the 7 named edges
                            (replay230/90/148/157/187/194/116) — strict oracle, hermes's edges
hits-orthogonal           : `hits` never read/compared by regime.js (doctrine-vs-engine only)
```
Oracle: LIVE engine (`regime.run()`) is the anchor; the cache roster is the 247-file proxy (hermes
validated faithful, 266/0 on 7 edges). Both gates green = JS==live (edges) + JS==roster (247).

## Implementation Plan — Phase F4-i

- **Step 0:** Issue-1 trail fix (`spec_phaseF3c.md` listPlayers line) + confirm roster faithfulness
  (hermes's 266/0, done) + record the hits-orthogonal line.
  - Acceptance: spec line corrected + committed; roster validation cited; hits-orthogonal recorded.
- **Step 1:** `regime.js` classification port (window_features/classify/posture) + `regime.test.mjs`
  parity harness.
  - Acceptance: node green; JS labels+posture == cache roster across 247 + live on 7 edges; `hits`
    not compared; no ESM cycle (imports vrbparse); regime.js <=300; Shaw BFM thresholds verbatim
    (no improvised constants — parity proves faithfulness).

## Constraints

- **Verbatim thresholds** (Shaw BFM, regime.py:59-96) ported exactly — no improvised constants; the
  parity gate proves faithfulness (byte-match labels+posture).
- **`hits` is UI-side (F2), orthogonal to doctrine parity** — never consumed/compared by regime.js.
- **Oracle: live engine** (`regime.run()`); cache roster is the 247-file proxy (hermes validated
  faithful, 266/0 on 7 edges).
- **No ESM cycle** (regime.js imports vrbparse's fwd/quat/pickTracks; vrbparse never imports regime).
- **F4-i = classification only** (labels+posture); annotation/commentary generation + wiring = F4-ii.
  No UI wiring in F4-i; doctrine panel unchanged; regime.js is parity-harness-consumed (not orphan).
- **Engine never modified** (UI-side port only); file:// safe; no new commentary text (verbatim rule).
- regime.js <=300 (~280 projected); parity harness node-only (no CDP — F4-i has no UI surface).

## Phase Metadata
phase: F4-i
name: Engine classification port (item 8, half 1 of 2)
total_phases: F-pass = F1, F2, F3a, F3b, F3c, F4-i, F4-ii (F4 splits i/ii by LOC + parity-gate
            discipline; F3c closed 6e7b032, items 1-7 render-half landed)
workspace: /workspace/vfm-replay