# Spec — Phase C: Help + polish (help overlay, glossary tooltips, duration formatting, DOC explanation, band labels)

## Overview

Usability pass for non-technical users: a "?" help overlay documenting every control, a jargon
glossary (also serving as title tooltips on panel stats), rounded durations (`93.48095703125s`
→ `93.5s`), a DOC-button explanation, and regime labels on wide scrub bands. Judge fold-ins:
`legend-verbatim` + `duration-format` committed DOM/hook cases (Issues 1, and the one-line
assertion demand). Judge Issue 3 needs no action: Phase C does not restyle trails, so the
brightness-ramp case stays deferred (re-trigger only if D restyles trails).
**Architect rulings on judge Issue 2 (orbit157 faint self marker): legend suffices — NO
min-self-visibility rule.** The follow camera sits between Dave and a distant meta-less track;
a visibility bias adds camera-math regression risk against the 22-case floor for a case the
legend already labels. Revisit as a one-line autoDist bias only if Dave's review flags it.

## File Structure (2 real modules + 1 ruled micro-change + test infra)

```
ui/static/help.js        (~130, new)  overlay + glossary + [?] button + '?' keydown
                                      (own listener, SELECT/INPUT guard; imports NOTHING —
                                      no ESM cycle, unlike doctrine/app edges)
ui/static/doctrine.js    (~160, +~12) title tooltips on panel stats (glossary terms),
                                      DOC button title, band labels inside drawBands
ui/static/app.js         (+~8)        RULED MICRO-CHANGE: fmtDur() helper (dropdown :121 +
                                      HUD safety) + window.__vfmLegend publish from header
                                      labels (test scaffolding, phase-5 precedent)
ui/tests/cdp_harness.py  (+~35)       3 new cases -> 25 total; cap raised 385 -> ~425
```
controls.js / render.js / index.html / serve.py / cockpit.js untouched — cockpit readouts get
no tooltips (phase-locked); the glossary in the help overlay covers those terms.

## API Contracts

### `ui/static/help.js`
```js
export function initHelp()
    // injects: [?] toggle button (beside existing controls, aria-label 'help'),
    // '?'/'?'-key keydown toggle (preventDefault; skip SELECT/INPUT targets — same
    // discipline as controls.js/doctrine.js/app.js listeners),
    // overlay panel (DOM, fixed, centered, max 80vh, scrollable, dark translucent bg):
    //   CONTROLS section — every key + mouse action (Space play/pause; ←/→ step segment
    //   (smooth tween); ↑/↓ speed 0.25x-16x; [ / ] cycle replay; Home/End jump;
    //   C cockpit view; D or [DOC] doctrine panel; ? this help;
    //   mouse: drag orbit, wheel zoom, dblclick reset, scrub strip set time, dropdown select)
    //   GLOSSARY section — decided terms, technical UI-side definitions (NOT doctrine
    //   commentary — verbatim rule covers cached doctrine strings; these are new UI text):
    //     RNG range to bandit (m) | CLS closure rate, + = closing (m/s) |
    //     DA/OA aspect angle nose-vs-LOS, Dave/opponent (deg) | TURN/OTURN turn rate (deg/s) |
    //     PR pitch rate (deg/s) | LEAD required gun lead angle (deg) |
    //     REGIME classified flight-maneuver phase (Shaw BFM taxonomy label) |
    //     POSTURE ATA/AA tracking-solution state (OFFENSE/DEFENSE/MUTUAL/NEUTRAL) |
    //     GUN lit when bandit inside gun envelope (rng <= 900m, da <= 45deg, lead <= 15deg)
    // Default HIDDEN (unlike doctrine panel — help is opt-in, screen real estate is precious).
```

### `ui/static/doctrine.js` (+~12)
```js
// updatePanel stats row: each stat span gets title="<glossary definition>" (RNG/CLS/DA/OA/
//   TURN/PR terms per help.js glossary — single source: help.js exports GLOSSARY object,
//   doctrine.js imports it; help.js imports nothing so no cycle)
// DOC button (doctrine.js:133): title = "Toggle doctrine panel — verbatim annotations,
//   posture, and cited commentary for the current segment"
// drawBands (doctrine.js:73): band label = regime label drawn centered in band when band
//   width >= 80 CSS px, font 10px, white with dark halo, clipped to band; narrow bands
//   unlabeled (canvas has no hover-title; the panel + help cover those)
```

### `ui/static/app.js` (+~8, ruled micro-change)
```js
function fmtDur(s) { return (Math.round(s * 10) / 10).toFixed(1); }  // 93.48095... -> "93.5"
// dropdown option (app.js:121): `${ent.name} (${fmtDur(ent.duration)}s)`; HUD end_t uses
//   fmtDur too (defense in depth)
// after render(): window.__vfmLegend = [header.dave_label, header.opp_label] (node-guarded,
//   same pattern as __vfmCam/__vfmCockpit) — the legend-verbatim case asserts against this
// HONEST LIMITATION (recorded): the hook proves data->label fidelity, not canvas drawing;
//   canvas legend drawing was vision-proven in Phase B (real screen + judge pixel check).
```

### `ui/tests/cdp_harness.py` — 3 new cases (25 total; cap ~425)
```
legend-verbatim : replay194 -> __vfmLegend === ['Dave', 'CDRM13-DFC']; replay157 ->
                  ['Dave', '15'] (cache header strings exactly — no invented names)
duration-format : replay194 dropdown option text matches /^replay194 \(93\.5s\)$/ (judge's
                  one-line DOM assertion; also HUD end_t renders '93.5' not the raw float)
help-overlay    : '?' key -> overlay visible, textContent contains 'Space', 'cockpit',
                  'GUN', 'RNG' (glossary present); '?' again -> hidden; panel stat span
                  has non-empty title attribute (tooltip wiring)
```

## Implementation Plan — Phase C: Help + polish

- **Step 1:** help.js (overlay + glossary + toggle) + app.js boot wiring (+2 of the +8).
  - Acceptance: `node --check`; pytest 34/34; '?' opens/closes overlay on dev server;
    all controls documented (overlay text lists every key from the help contract).

- **Step 2:** doctrine.js tooltips + DOC title + band labels; app.js fmtDur + __vfmLegend.
  - Acceptance: node tests 14/14 (render.js untouched); harness 22-case floor re-run green;
    band labels visible on replay194 strip (9 segments/93s -> bands >= 80px); dropdown shows
    'replay194 (93.5s)'.

- **Step 3:** 3 new harness cases (25/25) + standalone rebuild (drift check) + visual lanes.
  - Acceptance: harness 25/25 exit 0 from committed path; standalone regen sha256 drift
    check per phase-A/B precedent; @hermes screen-lane captures: help overlay open (glossary
    legible) + replay194 strip with band labels (1600×900; downscale-before-vision) — or
    file:// CDP fallback; judge CDP cross-check; UI_REVIEW.md marked Phase C landed.

## Constraints

- Verbatim doctrine rule intact: help/glossary/tooltips are NEW UI-side technical text; no
  cached doctrine string is re-worded, and panel annotations/verdicts stay byte-identical.
- Engine/cache/serve.py/index.html/controls.js/render.js/cockpit.js untouched; cockpit
  anchors stay view-scoped green (22-case floor re-runs because doctrine.js changed).
- No new deps; help.js ≤300/fns ≤80, doctrine.js ≤300 after +12, app.js ≤300 after +8.
- file:// safe: no fetch, no modules in artifact (generator IIFE-wrap covers help.js —
  build_standalone.py module list +1 line is part of the ruled app.js micro-change scope
  precedent; if the generator needs the edit, it ships in this commit, noted).
- Harness cap ~425 (raised by exactly the 3-case addition; data-table style kept).
- Screenshots 1600×900 pinned + downscale-before-vision per Dave's rule.

## Phase Metadata
phase: C
name: Help + polish — overlay, glossary, formatting, band labels
total_phases: 4   (improvement pass A-D; Phase B closed at b485912)
workspace: /workspace/vfm-replay