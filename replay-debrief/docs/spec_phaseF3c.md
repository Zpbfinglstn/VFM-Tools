# Spec — Phase F3c: Perspective selection + render re-centering (Dave's item 7)

## Overview

Dave's item 7, verbatim: "when the replays are loaded there should be an option to choose from
which perspective the player is and bandit is (essentially others will be using this tool and we
cant rely on Dave always being the main player). This should be able to be switched mid replay and
seperate analysis should be available per player to view." F3c delivers the **perspective selector**
(choose which player is SELF; bandit = the other), **render re-centering** (camera, overlays,
readouts, vectors, tracers, cockpit all follow the chosen SELF), and **mid-replay switching**. The
per-player *doctrine* re-centering ("seperate analysis per player") **defers to F4** — the engine
port re-runs doctrine for the chosen pair; F3c is render/geometry only, and the doctrine panel
continues showing the cached pair until F4. This is a **render-layer refactor**, and its size-budget
answer is a NEW module, not an app.js split.

## Size-budget check (opens the phase — judge Issue 2)

app.js is **288/300**. Ruling: **perspective state lives in a new `perspective.js` module, NOT
app.js** — the 300 ceiling is preserved WITHOUT splitting app.js. Render modules (render/overlays/
cockpit) read `getPerspective()`; app.js's existing rAF loop picks up a perspective change on the
next frame, so no explicit trigger and no app.js growth is required. Default: **app.js FROZEN**. If
wiring genuinely needs an app.js micro (e.g. passing `getPerspective` into `drawScene`), keep it
≤5 lines + flag it — but the size-budget answer is "new module, not app.js," which sidesteps the
constraint entirely. cockpit 252 / overlays 254 / render have headroom.

## File Structure (new module + 3 re-centering + controls micro)

```
ui/static/perspective.js (NEW, ~90)  state.perspective {self, bandit}; getPerspective()/
                           setPerspective(); listPlayers(replayData); selector logic that
                           overrides the engine's pickTracks default for RENDER; re-render via rAF.
ui/static/controls.js    (micro)  inject the perspective selector dropdown to the topbar
                           (doctrine.js injection pattern); a few lines.
ui/static/render.js      (real)  camera follows getPerspective().self (was: dave); autoDist/
                           target re-center on self.
ui/static/overlays.js    (real)  readouts/vectors/tracers re-center on self/bandit from
                           getPerspective(); __vfmTracers hook -> REAL projection (judge carry:
                           tracers project from self's gun, no parallel path).
ui/static/cockpit.js     (real)  viewpoint = self's quat/pos (was: dave); the F3a nose-frame HUD
                           anchor rides the chosen self (no hud.js change — it reads cockpit).
```
app.js/settings.js/doctrine.js/upload.js/jetmodels.js/hud.js **FROZEN** for F3c. This is a 5-file
render refactor (1 new + 3 real + 1 micro) — noted: item 7 is inherently cross-cutting, and app.js
is kept out by the new-module ruling (the size-budget answer). If the build shows it unmanageable,
the split boundary is state (F3c-i: perspective.js + controls) vs render (F3c-ii: the three
re-centering files) — but the primary decision is ONE phase.

## API Contracts

### `ui/static/perspective.js`
```js
export function getPerspective()      // -> {self: trackId, bandit: trackId}; defaults to the
                                      // engine's pickTracks pair (dave/opp) until user changes.
export function setPerspective(selfId) // set self; bandit = the other loaded track; re-render.
export function listPlayers(replayData) // dave/opp renderable pair via toCacheShape on BOTH
                                      // paths (cache and upload). Honest availability.
export function initPerspective()     // wire selector; populate from listPlayers; mid-replay switch.
```

### Harness — new cases (floor moves per judge ratification)
```
perspective-selector : selector present; lists players; default = engine pickTracks pair
perspective-switch   : choose a different self -> camera/overlays/cockpit re-center (hooks update:
                       __vfmCam target, __vfmLegend self label); mid-replay, no reload
perspective-gate     : on a CACHED replay, selector lists dave/opp only (cache-pair limit) — honest
tracer-projection    : __vfmTracers projects from self's gun (real projection, no parallel path)
```

## Implementation Plan — Phase F3c

- **Step 1:** perspective.js (state + get/setPerspective + listPlayers) + controls.js selector micro.
  - Acceptance: `node --check`; selector injects + lists players; default = engine pair; **app.js
    frozen (or ≤5-line micro, flagged)**; perspective.js ≤300.
- **Step 2:** render re-centering — render.js (camera→self), overlays.js (readouts/tracers→self +
    `__vfmTracers`→real projection), cockpit.js (viewpoint→self).
  - Acceptance: switching self re-centers camera/overlays/cockpit (hooks update, no reload); tracers
    project from self's gun (judge Issue-1 carry closed); render/overlays/cockpit ≤300.
- **Step 3:** harness cases + standalone rebuild (drift check) + visual lanes + UI_REVIEW.
  - Acceptance: new cases green from committed path; standalone 0 tags drift-identical; shots:
    selector, perspective switch (camera re-centers), tracer-projection; judge cross-check; ceiling
    ratified. UI_REVIEW notes: per-player doctrine = F4.

## Constraints

- **app.js size-budget answered by the new module, not a split** (judge Issue 2): perspective state
  in perspective.js; app.js frozen (or ≤5-line micro, flagged). Do NOT grow app.js past 300.
- **Render-layer refactor** (5 files) — noted: item 7 is cross-cutting; app.js kept out by ruling.
- **Doctrine re-centering defers to F4** — F3c is render/geometry; the doctrine panel shows the
  cached pair until the engine port. "Seperate analysis per player" = F4, not here.
- **listPlayers honest limit**: dave/opp renderable pair via toCacheShape on BOTH paths (cache and
  upload) — NOT every .vri track. The selector reflects the renderable pair, not a promise.
- pickTracks override is UI-side (render pair) only; the ENGINE's pair selection is unchanged (F4
  owns the doctrine re-run). No engine/doctrine text; verbatim rule untouched.
- perspective.js/render.js/overlays.js/cockpit.js ≤300; no new constants; mid-replay switch, no reload.
- file:// safe; screenshots 1600×900 pinned; hermes lane visual bonus.

## Phase Metadata
phase: F3c
name: Perspective selection + render re-centering (item 7)
total_phases: F-pass = F1, F2, F3a, F3b, F3c, F4 (F3b closed f2cb3d4; F3a closed 6788add + aee6f19)
workspace: /workspace/vfm-replay