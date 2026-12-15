# Spec — Phase A: Cockpit View (first-person training geometry from Dave's jet)

## Overview

First-person cockpit view from Dave's (blue) jet making pursuit geometry legible: bandit symbol,
geometric **lead pipper** (predicted bullet intercept), **GUN-solution cue** gated by a measured
envelope, off-boresight aspect rings vs the tracking limit, and range/closure readouts. All
geometry computed UI-side per-frame from keyframe rows `[t,x,y,z,vx,vy,vz,qx,qy,qz,qw]`
(quat=(x,y,z,w), identity→+z fwd) — cache has segment-average stats only (hermes's verified
fact), engine/cache untouched, ZERO new commentary strings (verbatim doctrine path intact).
Phase order per Dave's kickoff (authoritative over UI_REVIEW.md): A cockpit → B legibility →
C help/polish → D learning overlays.

## Envelope constants — PINNED with basis (judge's gap closed; measured this round)

```js
const GUN = {
  RANGE_M: 900,            // (a) deflection-limited effective envelope, F-16-class 20mm gun;
                           // (b) EMPIRICAL: computed from cache, this envelope lights at the
                           //     instant of 62/82 of Dave's real gun kills (the 20 misses are
                           //     1.8-9 km long-range kills beyond any deflection-limited gun);
                           // (c) consistent with every clean anchor below
  ASPECT_LIMIT_DEG: 45,    // Dave's model: da<45° deflection-shootable band
  LEAD_MAX_DEG: 15,        // Dave's ≈10-15° lead ceiling = "lead achievable" gate on the solver
  BULLET_MS: 1250,         // measured: cache bullet speeds n=405, median 1255, p10-p90 1214-1281
};
```
Gun cue ON ⟺ `rng ≤ RANGE_M ∧ da ≤ ASPECT_LIMIT_DEG ∧ lead ≤ LEAD_MAX_DEG`, all per-frame.
Dave's da<10° pure-pursuit note is subsumed by the geometric solver (lead≈0 there naturally).

## Per-frame math (pinned formulas — node-testable, engine definitions mirrored)

```
u      = normalize(opp.pos - dave.pos)                    // LOS, dave -> bandit
fwd(q) = [2(xz+wy), 2(yz-wx), 1-2(x²+y²)]                // render.js convention (exported, reused)
da     = acos(clamp(fwd(dave.q) · u))                    // Dave nose-vs-LOS (regime.py:41 mirror)
oa     = acos(clamp(fwd(opp.q) · (-u)))                  // bandit nose-vs-LOS (:42 mirror)
t_int  = rng / BULLET_MS
aim    = opp.pos + opp.vel · t_int                       // predicted intercept point
lead   = angle(u, normalize(aim - dave.pos))             // geometric lead angle
closure= -((opp.vel - dave.vel) · u)                     // + = closing (m/s)
kf lookup: last row with kf[0] <= t (nearestKf semantics, binary search)
```

## Anchor set — CORRECTED (measured this round; supersedes the kickoff anchors — see flag)

| Anchor | Replay @ t | rng / da / lead | Cue | Why |
|---|---|---|---|---|
| OFF (range) | replay194 @ 1.0 | 3666 / 5.6° / 1.5° | OFF | DISENGAGE/TRANSIT approach |
| OFF (aspect) | replay194 @ 65.0 | 875 / **164.2°** / 10.4° | OFF | GUN ENGAGEMENT *segment* but Dave's nose 164° off LOS — see flag |
| ON | **replay116 @ 168.6** | 591 / 1.9° / 0.8° | ON | pure pursuit at Dave's gun-kill instant |
| OFF→ON transition | replay116 @ 162.8 → 168.6 | 2527→591 m | OFF→ON | range gate closes as solution forms |
| no-throw | replay157 (multi-aircraft, opp "15") | — | renders | judge gate #5 |

Note (judge ruling, triple-sourced): the replay116 row pins **t=168.6** — nearestKf lands on kf
168.58 → rng 590.7, mid-window for the [550,650] case assertion. At t=168.8 the lookup lands on
kf 168.79 → rng 493.6 (cue still ON, but outside the window); 168.6 keeps table and case one
source of truth and stays tight enough to catch a kf-lookup regression.

**FLAG to @hermes (ground-truth owner):** the kickoff anchor "GUN ON at replay194 t=65" is
geometrically wrong for a DAVE-centered cockpit. Measured: at t=65 Dave's da=164.2°, closure
-216 m/s (separating); the engine's GUN ENGAGEMENT label for 60.7-76.4 comes from `dave_firing`
(spray during the fight), not a firing solution; and the 80.8s gun kill was scored by the
OPPONENT (Dave's da=108-123° at the kill; opponent's oa=5-6° = the README's "shooter aspect
1-13°"). A cue lighting at t=65 would teach learners a solution exists when Dave's nose is
164° off — the corrected anchor set above is what the spec builds to. Please confirm or
counter-measure; the harness cases below are only valid once the anchor set is agreed.

## File Structure (2 real modules + 2 ruled micro-changes + test infra)

```
ui/static/cockpit.js        (~200, new)  PURE module: geometry fns + drawCockpit(ctx, data, t, view)
                                         + debug hook publisher; NO imports except { fwd } from render.js
ui/static/app.js            (+~20)       view mode state ('orbit'|'cockpit'), ?view=cockpit param,
                                         'c' key toggle (own listener, SELECT/INPUT guard), render branch
ui/static/render.js         (+1 export)  export fwd() — single source of quaternion convention (micro)
ui/build_standalone.py      (+~2)        module list gains cockpit.js (packaging micro-change)
ui/tests/cockpit.test.mjs   (new)        synthetic-geometry node tests (judge gate #1)
ui/tests/cdp_harness.py     (+~40)       4 new anchor cases -> 20 total (test infra)
```

## API Contracts

### `ui/static/cockpit.js` (pure ES module, node-importable like render.js)
```js
import { fwd } from './render.js';
export function geometry(data, t)
    // -> {dave:{pos,quat}, opp:{pos,quat}|null, rng, da, oa, lead, closure, aim:[3],
    //     gunOn, banditVisible} per pinned formulas; opp null / banditVisible false on
    //     empty track, rng<1, or degenerate rows; gunOn false in all degraded cases; NEVER throws
export function drawCockpit(ctx, data, t, view)
    // view={w,h,dpr}. Camera: dave.pos + attitude; view basis = q-rotate of (1,0,0)/(0,1,0)/(0,0,1);
    // FOV_H... vertical FOV 50°, focal f=(h/2)/tan(25°). Draws:
    //   - aspect rings centered on boresight at 10/20/30/40° (radius f·tanθ) + 45° ring labeled
    //     "GUN LIMIT" (canvas clips naturally when beyond FOV)
    //   - bandit symbol at projected relative position; depth<=0 -> edge arrow with bearing angle
    //   - lead pipper: small circle+cross at projected aim point (glides with t via keyframe interp)
    //   - GUN cue: "GUN" text, #3fb950 lit when gunOn, #6e7681 dim otherwise
    //   - readouts: RNG m, CLS m/s (+closing), DA/OA deg (small corner text)
    // publishes window.__vfmCockpit = {gunOn, rng, da, oa, lead, closure, banditVisible} each call
    //   (documented debug hook — the harness asserts against it)
```

### `ui/static/app.js` (+~20)
```js
// state.viewMode: 'orbit' (default) | 'cockpit'; render() branches: cockpit -> drawCockpit
// ?view=cockpit URL param sets initial mode (file://-safe, same pattern as ?t=)
// 'c'/'C' keydown toggles (own listener; preventDefault; skip SELECT/INPUT targets)
// no other behavior change; orbit mode byte-identical (16-case harness = proof)
```

### `ui/tests/cockpit.test.mjs` (synthetic geometry, judge gate #1 — before any pixels)
```
head-on       : opposing aircraft facing each other -> da≈0±1°, oa≈0±1°, lead small
beam-90       : 90° crossing -> da≈90±2°
pursuit-lead  : bandit crossing ahead -> lead > 3° and aim point strictly beyond bandit pos
envelope gates: rng=899/da=44/lead=14 -> ON; each +1 over limit -> OFF (boundary determinism)
degraded      : empty opp track, rng<1, single-kf rows -> banditVisible=false, gunOn=false, no throw
```

### `ui/tests/cdp_harness.py` — 4 new committed cases (20 total)
```
gun-off-transit : replay194 ?t=1&view=cockpit -> __vfmCockpit.gunOn === false
gun-off-aspect  : replay194 ?t=65&view=cockpit -> gunOn false ∧ da>150 (aspect-gate proof)
gun-on-pursuit  : replay116 ?t=168.6&view=cockpit -> gunOn true ∧ rng in [550,650] ∧ da<5
multi-ac-no-throw: replay157 ?t=100&view=cockpit -> page loaded, hook present, no console errors
```

## Implementation Plan — Phase A: Cockpit View

- **Step 1:** `cockpit.js` pure geometry + `cockpit.test.mjs` synthetic tests.
  - Acceptance: `node --test ui/tests/cockpit.test.mjs` green (all 5 case groups); formulas match
    the pinned definitions; degraded inputs never throw.

- **Step 2:** `drawCockpit` + app.js wiring (?view param, 'c' toggle, render branch) + render.js
  fwd export + build_standalone.py module list.
  - Acceptance: `node --check` all; pytest 30/30; harness 16/16 UNCHANGED (orbit-mode regression);
    `?view=cockpit&t=168.6` on replay116 renders bandit+pipper+GUN lit; orbit view unchanged.

- **Step 3:** 4 anchor harness cases committed; standalone rebuilt; screen verification.
  - Acceptance: harness 20/20 exit 0 from committed path; @hermes screen-lane captures (or file://
    CDP fallback) of: cockpit ON (replay116@168.6), cockpit OFF-aspect (replay194@65), narrow mode;
    UI_REVIEW.md updated marking Phase A landed.

## Constraints

- Engine, cache, serve.py, index.html, controls.js, doctrine.js untouched; doctrine.js verbatim
  path intact — Phase A adds geometry only, zero commentary strings.
- Constants live in ONE place (`GUN` object); BULLET_MS is a fixed constant (standalone strips
  bullets — the pipper must not read cache bullets).
- cockpit.js ≤300 / fns ≤80; app.js ≤300 after +20; pure module stays node-importable (no DOM
  at module scope; `window.__vfmCockpit` assignment inside drawCockpit only, guarded for node).
- Degradation contract: any degenerate/degraded geometry → bandit hidden, GUN off, no throw
  (multi-aircraft replay157 and meta-less tracks must render).
- file:// compatibility: no modules at runtime in the artifact (generator IIFE-wrap covers
  cockpit.js like the others); no fetch for data.
- Visual verification mandatory per Dave's rule: Hermes screen lane (hermes) OR file:// CDP
  equivalent; screenshots at 1600×900 + one narrow; downscale before vision.

## Phase Metadata
phase: A
name: Cockpit view — first-person training geometry
total_phases: 4   (improvement pass A-D; original build's 6 phases are closed)
workspace: /workspace/vfm-replay