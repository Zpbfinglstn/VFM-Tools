# Spec — Phase E3: Jet silhouettes + cosmetic afterburner toggle

## Overview

Dave's item 3: replace the current arrow markers with **scale-representative jet silhouettes**
(F-15/F-16/F-18-derived planforms) showing true aspect and roll, identified from `.vri`
`players[].vehicle` (0=T15/1=T16/2=T18 — the README §4 jet-mapping; raw-.vrb `etype` is TEAM,
never jet), with an arrow/label fallback at long projected range. Plus the **afterburner
tail-glow as a COSMETIC toggle only** — @hermes confirmed the .vrb format carries no AB/
throttle field, so nothing data-driven can ship; the toggle is labeled as cosmetic in the
panel. Judge commissions folded as step 0: harness data-table refactor (case #34 forbidden
before it) + gunOn rim-sample case.

**Issue-1 adjudication (architect):** there is no re-typed 40/40 posture threshold in
overlays.js because E2 does not classify posture at all — cones are envelope geometry keyed
on cockpit's `gunGate`/`geometry` with GUN constants imported per hermes condition-1; the
words OFFENSE/DEFENSE exist only as cached verbatim panel strings. The E2 spec's "4 lines of
UI-side posture" described the design option; the shipped design obviates it. No drift test
is owed for constants that don't exist — GLOSSARY↔GUN already guards the ones that do.

**Scale adjudication (architect, fix: after coder's flag — option (b), inflated scale).**
Real dims + 8px gate + frozen follow camera are mutually exclusive at engagement range:
autoDist at the r116 anchor is 2004m → a real-dims T16 (9.9m span) projects to 4.4px < 8px →
arrow fallback at the exact moment Dave wants to see the jet. Ruling: silhouettes render at
**inflated scale** — one constant `INK_SCALE = MARKER_M / T16_SPAN = 50 / 9.9 ≈ 5.05`,
applied uniformly to all planforms. "Scale-representative" is honored in the sense that
matters for readability: **relative span ratios preserved** (T15 65.6m > T18 57.6m > T16
50m at base), true attitude/roll from the quat, and consistency with the product's existing
visual language (phase-B markers are already 50m icons — the silhouette replaces the icon
it replaces, ~22px at anchor default zoom, comfortably above the gate). The 8px gate stays
unchanged as the extreme-range fallback (r187 wide shots still arrows). Option (a) rejected:
4px silhouettes are blobs, not models. Option (c) rejected: arrows at the anchor fail Dave's
ask at the most important moment.

## File Structure (1 real module + render.js upgrade + 1 micro-change + test infra)

```
ui/static/jetmodels.js       (~95)     leaf: PLANFORMS {T15,T16,T18,generic} top-view
                                         polygons in body axes (x-right, z-fwd, ~10-14 pts
                                         each, dims commented to real F-15/16/18 approx:
                                         L~19.4/15.0/18.3m, span~13.0/9.9/11.4m),
                                         INK_SCALE = 50/9.9 (uniform inflation, scale
                                         adjudication above), jetType(data) pure fn
                                         (label->player->vehicle->jet, EXACT strip+lower
                                         match per judge's substring-trap tripwire;
                                         missing/meta-less -> 'generic'; never throws)
ui/static/render.js          (+~45 -> ~258)  marker(): silhouette = planform rotated by the
                                         marker's quat (roll/pitch/yaw true), scaled by
                                         INK_SCALE (inflated, relative ratios preserved),
                                         vertices via project(); projected size < 8px
                                         -> arrow+label fallback (wide-trajectory replays);
                                         AB tail glow when SETTINGS.abGlow (import settings.js
                                         — leaf, keeps render node-importable); team colors
                                         unchanged (#44aaff/#ff6666 fill+rim)
ui/static/settings.js        (+1)     MICRO: abGlow row, label "Afterburner glow (cosmetic —
                                      not data-driven)", default OFF
ui/tests/jetmodels.test.mjs  (new)    planform sanity (point counts, z-extent ~ length),
                                      quat rotation preserves norms, jetType: synthetic cache
                                      ledger (vehicle 1 -> T16), .vri-bridge shape, missing
                                      -> generic, meta-less label -> generic
ui/tests/cdp_harness.py      step-0 refactor + rim-sample + 2 cases -> ~36; post-refactor
                                      data-table ceiling set by the refactor commit (judge ratifies)
```
controls.js/cockpit.js(doctrine side)/upload.js/index.html untouched; app.js untouched
(jetType lives in render.js's marker path — data shape is already there).

## API Contracts

### `ui/static/jetmodels.js`
```js
export const PLANFORMS   // {T15,T16,T18,generic}: {pts:[[x,y,z],...], len, span} body axes
export function jetType(data)
    // data.ledger.players matched against data.timeline.header.{dave_label,opp_label}
    // (EXACT strip+lower equality — judge's substring-trap tripwire: r157's "15" is a
    // substring of "f-15destroyer"; contains/fuzzy would resolve T18 instead of generic)
    // -> vehicle 0/1/2 -> 'T15'/'T16'/'T18'; no match / no ledger / vehicle null ->
    // 'generic'. Pure, node-test.
export function silhouette(model, quat, pos)  // -> rotated + INK_SCALE-scaled [[x,y,z],...]
    // world pts; single uniform inflation per scale adjudication — no per-call scale param
```

### `ui/static/render.js` marker() upgrade
```
silhouette path: jetType(data) per side -> planform -> silhouette() -> project each vertex ->
  fill team color (alpha 0.85) + rim stroke; nose = +z body axis (quat identity -> +z world,
  phase-A convention). Fallback when projected bbox < 8px: existing arrow+label (legibility
  at range — r187 wide-trajectory case). AB glow: radial gradient at tail (-z end), amber,
  only when SETTINGS.abGlow — BOTH jets, cosmetic, no data claim anywhere.
publishes window.__vfmJets = {dave: jetType, opp: jetType} per draw (node-guarded hook)
```

### Harness — step 0 + 2 new cases (~36 total)
```
step-0 (FIRST COMMIT, judge commission): data-table refactor of cdp_harness.py -> re-green
  the 33 floor -> equivalence proof (same case names + assertions, table-driven); then
  gunRim-sample case: rim-pixel sample at r116@168.6 gunOn-true vs forced-false — hot-alpha
  highlight rendered, not just flagged (@hermes's coverage note, its right slot)
jet-hook      : r194 cache -> __vfmJets == {dave:'T16', opp:'T16'}; r157 -> opp 'generic'
                (meta-less "15", no .vri name match) — no throw
ab-glow       : toggle abGlow -> tail-region pixel diff non-zero; off -> zero diff baseline
```

## Implementation Plan — Phase E3

- **Step 0 (first commit, judge commissions):** harness data-table refactor → 33-floor
  re-green → equivalence proof; then gunRim-sample case. NO case #34+ before this lands.
- **Step 1:** jetmodels.js + jetmodels.test.mjs.
  - Acceptance: node tests green (planform z-extent ≈ length, rotation preserves quat norms,
    jetType all four paths); `node --check`.
- **Step 2:** render.js silhouette + AB glow + settings row.
  - Acceptance: 33-floor re-green (render.js changed — standing rule); r116@168.6 renders
    silhouettes at **default zoom** (~22px, above the 8px gate — the scale adjudication's
    whole point; T16 on blue / T15 on red per hermes's pre-computed .vri IDs), orientation
    reflects true quat attitude; r187 wide shot falls back to arrows (<8px); ab-glow pixel
    diff; node tests green incl. silhouette extent ≈ INK_SCALE × span; pytest 34/34.
- **Step 3:** 2 harness cases + standalone rebuild (drift check) + visual lanes + UI_REVIEW.
  - Acceptance: ~35-36/total green from committed path; hermes screen lane: close-range
    silhouette shot (roll visible) + AB-glow shot + r187 fallback shot, 1600×900,
    downscale-before-vision, or file:// CDP fallback; judge cross-check.

## Constraints

- AB glow is COSMETIC ONLY — no data-driven claim in UI text, glossary, or docs (hermes's
  format fact: no AB/throttle field in .vrb). Toggle labeled as such in the panel.
- Jet identification: `.vri` players[].vehicle ONLY (etype=TEAM trap, README §4); missing
  → generic silhouette, never throw, never guess from track count.
- Silhouette dims are "modeled after" real jets — approximate, source comment in jetmodels.js;
  no aerodynamic claim. Rendering scale is INFLATED (INK_SCALE) per the scale adjudication —
  relative span ratios preserved, absolute metric size deliberately not to scale; do not
  claim metric scale in UI text or docs.
- render.js ≤300 after +45 (~258); jetmodels.js ≤300; settings micro +1 line.
- 33-floor re-runs (render.js changed); step-0 refactor precedes any new case; post-refactor
  ceiling ratified by judge in the refactor commit message.
- Zero deps; file:// safe; verbatim doctrine rule untouched (E3 adds zero text except the
  cosmetic-toggle label); screenshots 1600×900 pinned.

## Phase Metadata
phase: E3
name: Jet silhouettes + cosmetic AB toggle
total_phases: 5   (review pass E1-E5; E2 closed at 90211ac)
workspace: /workspace/vfm-replay