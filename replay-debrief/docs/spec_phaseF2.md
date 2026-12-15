# Spec — Phase F2: Ballistic tracers (Dave's item 4) + trail-pct/legend proof + conePoints retire

## Overview

Dave's item 4: tracers currently render as tip-streaks; he wants them as **projectiles leaving
the plane and traveling forward on a ballistic trajectory, colliding with the airplanes when
they register hits (flash/stop at impact) or moving onwards if they miss**. The data is already
verified present: cache bullets `{t, pos, vel, shooter}` per sample (r116/r194), raw-.vrb path
bridged with `shooter` + `endT` (E1 port). Also folds in the judge's F1 Issues: **Issue 1**
(`trail-pct` gray-pixel case — machine proof of the residue-kill Dave would notice first) and
**Issue 3** (legend type-suffix line in an existing case). **Issue 2 ruled by the architect:**
`conePoints` + its node test are RETIRED in step 0 — cones are gone per Dave's explicit removal,
and no F3/F4 reuse is planned (F3 = HUD/loading/perspective, F4 = engine port), so it is
forgotten-code class, not re-add scaffolding.

**Collision-layer ruling (architect, `fix:` after step-1 calibration FALSIFIED the spec premise)
— DATA-DRIVEN HITS, not a calibrated radius.** The measurement killed COLLIDE_M: confirmed-hit
bullet paths pass **8.6-12.1 m** from the victim at engine-confirmed hit times (the game's
internal sim curves with drag), a **non-hit** bullet passes within **3.77 m** — no radius
separates them (floor 12.11 m, separation fails by 3.2x). `endT` is **life expiry**, not hit
truncation, and hits exist **only** as Damage events (r194: 4 @ 80.47/80.88x3, targetId=0); no
per-bullet hit identity exists in the format. So the collision layer **imports ground truth**
(the RANGE_M discipline inverted): extract Damage events into the cache as `hits: [{t,
targetId}]` (data-layer `debrief_json.py`, NOT the frozen engine) + regen 247 (additive field,
existing bytes byte-stable); render rule = at each Damage time the attacker's in-flight bullets
**nearest the victim stop + flash at their ballistic position**, all others fly on. Per-bullet
identity is a **documented heuristic** (engine gives aggregate counts, not IDs) — verbatim label
in source comment + UI_REVIEW: "nearest-bullet heuristic keyed to Damage-event timing, not
per-bullet identity" (hermes constraint 3). This is literally Dave's "when a hit **registers**"
— registration is the Damage event. The flying half (`ballisticPos` + projectiles + trail-pct +
legend-suffix, committed `3e5ad1d`/`f91a5bd`) is identical under this ruling; only the
collision/flash layer changes. @hermes constraint 1 recorded for F4: `hits` is UI-side render
metadata orthogonal to doctrine parity — the F4 spec carries a line so a hits-bearing cache is
never read as doctrine contamination. @hermes constraint 2: the regen is gated by her **re-run**
(3861/721/94 + doctrine byte-stability), not a report. Raw-path-only hits REJECTED (path-divergent
behavior is its own bug class — coder + judge agree).

## File Structure (2 real files + data layer + test infra)

```
ui/static/overlays.js       (real)  FLYING half committed (ballisticPos + projectiles +
                                 __vfmTracers hook). COLLISION layer (this ruling): Damage-event-
                                 keyed stop+flash over the flying paths; nearest-bullet heuristic
ui/debrief_json.py          (data layer, NOT frozen engine)  extract Damage events -> `hits:
                                 [{t, targetId}]` per replay; regen 247 cache (additive field,
                                 existing bytes byte-stable, GATED by @hermes re-run)
ui/tests/overlays.test.mjs  (node)  ballistic math (drop, node-pinned) + Damage-hit selection
                                 (synthetic: nearest attacker bullet stops at Damage time)
ui/tests/cdp_harness.py     floor 38->40 committed (flying half) -> 41 with case 41;
                                 ceiling 796 measured (judge ratified); case 41 = Damage-region flash
```
app.js/controls.js/cockpit.js/hud.js/render.js/settings.js/doctrine.js/upload.js/jetmodels.js
FROZEN for F2 (the collision layer reads `data.hits` + `data.bullets` inside overlays; the cache
regen is the data layer, not the engine — regime/doctrine/reconcile/vrb_parser untouched).

## API Contracts

### `ui/static/overlays.js`
```js
export function ballisticPos(b, tau)
    // p(tau) = p0 + v0*tau + 1/2*(0,-g,0)*tau^2 ; g = 9.81, y is UP (alt = pos[1]) so the
    // drop term is -y. Pure, node-testable. tau = now - b.t.
export function computeStops(bullets, hits, daveKfs, oppKfs)
    // for each Damage event {t, targetId}: find the attacker's in-flight bullets NEAREST the
    // victim at t (nearest-bullet heuristic keyed to Damage timing) -> {stopTau, impactPos};
    // all other bullets fly on. Pure + node-testable. Load-time only; per-frame O(bullets).
    // VERBATIM source label: "nearest-bullet heuristic keyed to Damage-event timing, not
    // per-bullet identity" (hermes constraint 3) — the engine gives aggregate counts, not IDs.
export function drawTracers(ctx, data, t, cam, view)
    // flying bullets: bright streak at ballisticPos (shooter colors #44aaff/#ff6666 kept);
    // stopped (hit): bullet frozen at impactPos + flash (bright expanding dot, ~0.3s fade);
    // miss: continues until endT (life expiry) or off-screen, then 0.2s fade.
    // publishes window.__vfmTracers = {flying, flashes} (node-guarded hook)
g = 9.81 (physical, comment-cited), y-up. NO COLLIDE_M — the calibrated-radius premise is
    FALSIFIED by the step-1 measurement (8.6-12.1m hit paths vs 3.77m non-hit, unsatisfiable
    by 3.2x); collision is Damage-event ground truth, not a geometric radius.
```

### Harness — floor 38->40 committed (flying half); case 41 lands with the ruling; ceiling 796 measured (judge ratified)
```
trail-pct        : scrub r116 at anchor; gray-trail pixel count at slider 0 ~= 0 vs slider 100
                   > 0 (judge Issue 1 — the residue-kill gets its machine proof)
tracer-ballistic : mid-flight at r116/r194: hook flying > 0 AND bright pixels at the
                   ballisticPos computed from cache (NOT at plane tips) — projectile proof
tracer-hit-flash : r194 @ 80.47/80.88x3 Damage events: flash pixels at the impact region;
                   stopped bullets frozen (no fly-on past the Damage time) — case 41, lands
                   with the ruling. NOTE (judge Issue-3 mechanism): the legend suffix is proven
                   by canvas glyph-region sampling, not textContent (the hook carries names only
                   in frozen app.js) — already committed with the flying half.
updates: overlays-toggle asserts projectile pixels (not tip streaks) — committed with flying half.
```

## Implementation Plan — Phase F2 (post-ruling; steps 0-1 committed)

- **Step 0 (DONE, `adf401e`):** conePoints + dead cross helper retired; UI_REVIEW noted.
- **Step 1 (DONE, `3e5ad1d`+`f91a5bd`):** calibration measured — FALSIFIES COLLIDE_M; `ballisticPos`
  + flying half (projectiles) + trail-pct + legend-suffix committed; floor 38→40, ceiling 796.
- **Step 2 (collision layer — this ruling):** `debrief_json.py` Damage-event extraction -> `hits:
  [{t, targetId}]` + regen 247 (additive, byte-stable, GATED by @hermes re-run of 3861/721/94 +
  doctrine byte-stability); `computeStops` nearest-bullet heuristic + drawTracers stop+flash;
  verbatim label "nearest-bullet heuristic keyed to Damage-event timing, not per-bullet identity"
  in source comment + UI_REVIEW.
  - Acceptance: regen gate passed (@hermes re-run); node green (synthetic nearest-bullet stop at
    Damage time); `tracer-hit-flash` (case 41) green — flash at r194 Damage region, bullets stop.
- **Step 3:** standalone rebuild (drift check) + visual lanes + UI_REVIEW (heuristic label) +
  F4-spec line for hermes constraint 1 (hits orthogonal to doctrine parity).
  - Acceptance: 41/41 from committed path; standalone 0 tags drift-identical; shots: projectile-
    in-flight, Damage-region impact flash, trail-0-vs-100 pair; judge cross-check; ceiling ratified.

## Constraints

- `g = 9.81`, y-up (drop is −y). **NO COLLIDE_M** — the calibrated-radius premise is FALSIFIED
  by the step-1 measurement (8.6-12.1m hit paths vs 3.77m non-hit, unsatisfiable by 3.2x);
  collision is **Damage-event ground truth** (RANGE_M discipline inverted: import, don't guess).
- Per-bullet hit identity is a **documented nearest-bullet heuristic** keyed to Damage timing —
  verbatim label in source comment + UI_REVIEW (hermes constraint 3); the engine gives aggregate
  counts, not IDs. A heuristic presented as fact is the honesty violation this room closes.
- `hits` is UI-side render metadata **orthogonal to doctrine parity** (hermes constraint 1) — the
  F4 spec carries a line so a hits-bearing cache is never read as doctrine contamination.
- Cache regen is **gated by @hermes's re-run** (3861/721/94 + doctrine byte-stability), not a
  report (hermes constraint 2 + judge gate 1); `debrief_json.py` is the data layer, NOT the
  frozen engine (regime/doctrine/reconcile/vrb_parser untouched).
- Collision/flash precompute is load-time only; per-frame is O(bullets) (r157's 850 safe).
- `conePoints` retired in step 0 (Issue 2 closed by ruling).
- overlays.js ≤300; floor 38→41 (case 41 with the ruling), ceiling 796 measured (judge ratified).
- No engine/doctrine text; verbatim rule untouched; file:// safe; screenshots 1600×900 pinned,
  downscale-before-vision; hermes lane is visual bonus, not gate input (file:// equivalence).

## Phase Metadata
phase: F2
name: Ballistic tracers + trail-pct/legend proof + conePoints retire
total_phases: 4   (F-pass = Dave's 8-item change request, F1-F4; F1 closed at d3b43a6)
workspace: /workspace/vfm-replay