# Spec — Phase 6: Polish (responsive scaling + UX pass + marginal-deemph display rule + harness hygiene)

## Overview

Final phase. Three workstreams: (1) @hermes's flagged **marginal-reclassification display rule**
— presentation-only fix for the 94 corpus transitions where a threshold-chatter cause rides with
an evaluative verdict; (2) **responsive scaling + UX pass** — narrow-viewport panel behavior,
global polish, HUD speed readout, loading state (Dave's requirement 4, machine-provable);
(3) judge's phase-5 **Issues 1-3 folded** into the committed harness. Verbatim mandate intact
throughout: display rules change presentation, never text.

## Measured facts (architect one-liners over the cache, this round — severity wording is grounded, not guessed)

- **94/3861 transitions (2.4%)** carry marginal-cause ∧ non-null verdict: 73 `SUSPECT —`,
  21 `transitioned into a gun solution…`. Named example for the harness: **replay1 @ t=61.4s**
  (ROLLING SCISSORS → 2-CIRCLE, SUSPECT verdict). Population is real, not theoretical.
- **10 distinct regime labels** corpus-wide. Phase-5 palette bug found: `1-CIRCLE (inside)`
  (8×, replay157/188) was missing and the spec's *prefix-match* rule would mis-bind it to the
  shared-centre orange. Fix: **exact-match map of all 10 labels, no prefix matching**; gray
  `#6e7681` fallback only on engine drift. Real corpus targets: inside → replay157 (end_t 288),
  shared centre → replay103 (end_t 91).

## Display rule (hermes flag — DECIDED, severity from measurement)

In `updatePanel()`'s transition block: if `cause` matches `/marginal reclassification/i` AND
`verdict` is non-null → verdict text rendered **verbatim** but de-emphasized (color `#8b949e`,
italic, class `deemph`), followed by a fixed tag line:
`⚠ near-threshold regime boundary — verdict conditional, not a confirmed error`.
One uniform treatment for all 94 (no per-type tiering — 73 SUSPECT + 21 gun-solution read the
same to Dave; hermes may tier later on request). Cause line renders normally (it is the honest
line). Null-verdict marginal transitions: no tag needed (nothing evaluative to condition).

## File Structure (2 modules + test infra; controls.js/render.js/index.html/serve.py untouched)

```
ui/static/doctrine.js   (~175, +40)  exact colorFor (10-label map + inside #f0883e), marginal
                                     deemph rule + tag, bottom-sheet media query (<=48rem:
                                     panel -> full-width 40vh sheet), global polish styles
                                     (#controls flex-wrap, HUD wrap, focus-visible outline
                                     2px #58a6ff, button min 2.5rem)
ui/static/app.js        (~175, +13)  HUD shows "@{speed}x" while playing; loading state
                                     ("loading {name}…" during fetch, cleared on first render)
ui/tests/cdp_harness.py (~350, cap 360)  hygiene + 4 new cases (Issue 4: no structural refactor)
```
controls.js already sets aria-label on every injected button (controls.js:120) — a11y baseline
met without touching it; title-tooltip addition ruled OUT (cosmetic, keeps the 2-module cap).

## API Contracts

### `ui/static/doctrine.js`
```js
export function colorFor(label)   // EXACT match against all 10 corpus labels (palette unchanged
                                  // except: '1-CIRCLE (inside)' #f0883e added); unknown -> '#6e7681'.
                                  // Prefix matching REMOVED (phase-5 bug). Exported for harness.
// updatePanel() transition block: deemph rule per spec above (class 'deemph' on verdict span,
// tag line appended). Panel/scroll behavior unchanged otherwise.
// Injected stylesheet gains: @media (max-width: 48rem) { #panel -> bottom sheet: left/right 0,
// top auto, bottom 0, width 100%, height 40vh, border-top } + global polish rules above.
```

### `ui/static/app.js` (+~13)
```js
// updateHud(): while controls playback active, append "@{speed}x" after t readout
//   (speed exposed via app.js state? NO — controls.js owns it; app.js reads it through the
//   existing hook pattern: controls.js sets state.speedDisplay on change; app.js renders it.
//   Decided: state.speedDisplay (string, '' when paused) — controls.js writes, app.js reads.)
// loadReplay(): HUD shows `loading {name}…` before fetch resolves; cleared by render().
```

### `ui/tests/cdp_harness.py` — hygiene + new cases (16 total, ≥13 gate met)
```
panel-verbatim   PARAMETERIZED over t=45 (null-verdict branch) AND t=65 (non-null branch:
                 verdict string asserted verbatim — judge Issue 1, was ad-hoc only)
speed-up-down    .active query SCOPED to the presets container (judge Issue 2 — collision-proof)
marginal-deemph  replay1 @ ?t=61.4: cause verbatim + verdict verbatim with class 'deemph' +
                 tag line text present (display rule machine-proven)
inside-color     replay157: band pixel at the '1-CIRCLE (inside)' segment midpoint == #f0883e
                 exact (DPR-safe canvas sampling; judge Issue 3 via REAL corpus label)
fallback-color   Runtime.evaluate: dynamic import('/static/doctrine.js').colorFor('BOGUS X')
                 === '#6e7681' (gray fallback, drift path)
hud-speed        folded into space-toggle: while playing, HUD text matches /@\d/ (no new case)
```

## Implementation Plan — Phase 6: Polish

- **Step 1:** doctrine.js — exact 10-label colorFor (+inside), marginal deemph + tag.
  - Acceptance: `node --check`; 30/30 pytest; 6/6 node; replay1@61.4 panel shows tag + deemphed
    verdict; replay157 band color == #f0883e (pixel check).

- **Step 2:** responsive + UX — bottom-sheet media query, global polish styles, HUD @speed,
  loading state (app.js + state.speedDisplay hook).
  - Acceptance: 800×900 viewport → panel is a bottom sheet, scene + controls usable, no
    fixed-px layout break; HUD shows @1x→@8x through preset clicks; replay switch flashes
    `loading …` then clears; focus-visible outline on tabbed buttons.

- **Step 3:** harness hygiene + new cases per contract.
  - Acceptance: 16/16 PASS exit 0 from committed path; ≤360 lines; judge drop-in re-run.

- **Step 4:** Visual gate (judge) — screenshots: 1600×900 panel on replay1@61.4 with deemphed
  verdict + tag legible; **800×900 narrow shot** proving responsiveness (judge requirement).
  - Acceptance: diff scope = doctrine.js, app.js, cdp_harness.py only.

## Constraints

- Verbatim mandate: deemph/tag change presentation only — annotation/posture/cause/verdict text
  byte-identical to cache; no re-wording anywhere in this phase.
- Exact-match palette: all 10 labels mapped; prefix matching removed; unknown → gray, never throw.
- No new deps; no engine/cache/serve.py/index.html/controls.js/render.js changes.
- No new input elements this phase → phase-4 Issue-3 INPUT-guard honesty unaffected (guard stays).
- doctrine.js ≤300 / app.js ≤300 / fns ≤80; harness ≤360 (Issue-4 ceiling, no refactor).
- Screenshots: 1600×900 pinned + one 800×900 narrow; DPR-safe sampling standing rule.

## Phase Metadata
phase: 6
name: Polish — responsive + UX + marginal-deemph display rule
total_phases: 6
workspace: /workspace/vfm-replay