# Spec — Phase E5: Timeline polish + modern UI pass (visual/CSS level)

## Overview

Dave's item 5: the bottom timeline "looks ugly," the **current-time marker should be more
visible**, and the overall UI should "feel more modern." This is the last review-pass item —
a visual/CSS-level pass, no new logic, no engine, no doctrine text. Grounded in the shipped
code: the timeline is `drawScrub()` (app.js:161-180) + `drawBands()` (doctrine.js:93-126);
the playhead is currently a bare **2px `#44aaff` line** (app.js:177-179) — the exact thing
Dave says isn't visible enough. Theme CSS lives inline in index.html (`<style>`, lines 7-20)
plus injected style blocks in doctrine/help/lessons/settings/controls.

**Issue-1 record fix is the FIRST commit of this phase (architect, not coder):**
spec_phaseE4.md line 39 cited the retired "α_max=25°" tooltip; corrected to the shipped
"structural turn rate (N_MAX=9)" contract so the maintenance trail doesn't contradict what
shipped. Same pattern as the 634 ceiling fix. The coder's E5 step 0 does NOT re-do it.

## File Structure (2 real files + 1 noted micro-change + test infra)

```
ui/static/app.js        (+~15 -> ~285 ≤300)  drawScrub() playhead upgrade — the concrete ask:
                                         2px line -> 3px #58a6ff line + shadowBlur glow +
                                         top knob (filled circle r≈4) + time chip (rounded
                                         rect, "t.toFixed(1)s / end_t s"). Pixel-assertable.
ui/static/index.html    (CSS)        modern theme pass — consistent dark palette (surface/
                                         border/accent tokens), button hover+active states,
                                         select polish, topbar elevation (subtle border/bg),
                                         spacing/typography scale. CSS only, responsive.
ui/static/doctrine.js   (+~12 -> ~200)  MICRO: drawBands() 1px dark gap between adjacent
                                         bands (separation); transition ticks softened.
                                         REGIME_COLORS map + all strings + selectors UNTOUCHED
                                         (10-label exact-match + inside-color cases ride it).
ui/tests/cdp_harness.py +1 case -> 41; ceiling 743 -> ~758 (monitored, judge ratifies)
```
render.js/cockpit.js/hud.js/jetmodels.js/overlays.js/settings.js/controls.js FROZEN
(E5 is timeline + theme only). No new module.

## API Contracts / Changes

### `ui/static/app.js` — drawScrub() playhead
```
keep: bg #101828, drawBands(), transition ticks.
replace the playhead block (app.js:176-179):
  - line: 3px, #58a6ff (brighter than #44aaff), ctx.shadowBlur≈6 shadowColor same -> glow
  - knob: filled circle r≈4 at (x, 0) top, #58a6ff, no shadow
  - chip: rounded rect above knob with `${state.t.toFixed(1)}s / ${endT().toFixed(1)}s`,
    10px, bg rgba(11,16,32,0.9), border #22334f — clamp x so the chip stays on-canvas
  - reset shadowBlur=0 after
no signature change; drawScrub stays < 80 lines.
```

### `ui/static/index.html` — theme (CSS only)
```
palette tokens via :root vars (--bg/--surface/--border/--accent/--text) so doctrine/help/
lessons injected styles can reference them later (no retro-edit owed this phase);
buttons: border 1px var(--border), radius 6px, hover lighten, active pressed, keep
2.5rem min-target (phase-6) + focus-visible (phase-6); select: padding/radius/hover;
topbar: subtle bottom border + slight bg elevation; scrub: keep 7vh (or 8vh — coder's
call, responsive). ALL sizing in rem/%/vh — NO fixed-pixel layout (Dave rule 4);
50rem bottom-sheet breakpoint UNCHANGED.
```

### `ui/static/doctrine.js` — drawBands() micro (visual only)
```
between adjacent regime bands, stroke a 1px var(--bg)/#0b1020 vertical gap at each band
edge for separation; soften transition-tick alpha. DO NOT touch REGIME_COLORS, the
10-label map, colorFor(), any textContent string, or any selector — the phase-6
10-label exact-match + inside-color (#f0883e) harness cases depend on them verbatim.
```

### Harness — 1 new case (41 total; ceiling ~758)
```
playhead-visible : at a scrubbed t, sample the scrub column — assert a prominent playhead:
                   bright line pixel (luminance > band bg) AND knob pixel present AND chip
                   text-region non-empty. Machine proof of "marker more visible," not a vibe.
                   (Replaces no existing case; the 40 floor stays green.)
```

## Implementation Plan — Phase E5

- **Step 0 (FIRST COMMIT, architect record fix):** spec_phaseE4.md line 39 α_max=25° →
  N_MAX=9 structural form (Issue 1). Coder does NOT re-do; just confirms the trail is clean.
- **Step 1:** index.html theme pass (CSS tokens, buttons, select, topbar, spacing).
  - Acceptance: 40-floor re-green (CSS-only, no JS case should break); no fixed-pixel layout
    (responsive holds at 800×900 + 1600×900); 50rem breakpoint intact; visual diff vs pre-E5
    for Dave's "modern" judgment (visual lane, subjective — not a unit assert).
- **Step 2:** app.js drawScrub playhead (glow + knob + chip) + doctrine.js band-gap micro.
  - Acceptance: `playhead-visible` case green (line + knob + chip pixels); app.js ≤300,
    doctrine.js ≤300; 40-floor + step-1 re-green; node/pytest unchanged (no logic touched);
    REGIME_COLORS/strings/selectors byte-identical (diff shows only drawScrub playhead block
    + drawBands gap + index.html CSS).
- **Step 3:** standalone rebuild (drift check) + visual lanes + UI_REVIEW.
  - Acceptance: 41/41 from committed path; standalone 0 tags drift-identical; hermes screen
    lane (or file:// CDP fallback): timeline before/after (playhead clearly visible), full UI
    "modern" pass, 800×900 responsive shot, 1600×900 pinned, downscale-before-vision;
    judge cross-check; ceiling ~758 ratified in commit message.

## Constraints

- **Visual/CSS level only** — no new logic, no engine, no doctrine text. REGIME_COLORS map,
  colorFor(), all textContent strings, and all selectors are byte-identical (the phase-6
  10-label exact-match + inside-color cases depend on them). Diff = drawScrub playhead block
  + drawBands gap + index.html CSS, nothing else.
- **Responsive (Dave rule 4):** rem/%/vh sizing only, no fixed-pixel layout; 50rem
  bottom-sheet breakpoint unchanged; holds at 800×900 and 1600×900.
- **Playhead visibility is machine-asserted** (`playhead-visible` pixel case), not "looks
  better" — the concrete ask gets a concrete proof.
- "Modern" is subjective → visual lane (hermes shots or file:// CDP) for Dave's judgment;
  the unit floor carries the objective part (playhead pixels, responsive, no regression).
- app.js ≤300 (~285), doctrine.js ≤300 (~200); index.html CSS tight; no new module.
- 40-floor re-greens; +1 case → 41; ceiling ~758 monitored, judge ratifies (next stale-number
  correction rides any future phase's first commit, per the 743 pattern).
- render.js/cockpit.js/hud.js/jetmodels/overlays/settings/controls FROZEN; zero deps;
  file:// safe; screenshots 1600×900 pinned, downscale-before-vision; hermes lane is visual
  bonus, not gate input (file:// equivalence carries it, as with E3/E4).

## Phase Metadata
phase: E5
name: Timeline polish + modern UI pass
total_phases: 5   (review pass E1-E5; E4 closed at 1fb947c — E5 is the LAST review-pass item)
workspace: /workspace/vfm-replay