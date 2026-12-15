# Spec — Phase F3a: HUD nose-frame anchor (Dave's item 5 — supersedes E4 screen-lock)

## Overview

Dave's item 5, verbatim: "the hud should be fixed with the horizon so that when looking around
with the mouse it stays fixed with where the nose of the aircraft is pointing, this way its a
better frame of reference in that mode." This **supersedes the E4 screen-locked HUD contract**
(the judge recorded the supersession formally): E4 drew the HUD in fixed screen coords during
look-around; Dave wants the HUD **nose/attitude-frame referenced** — horizon, ladder, pipper,
tape all reflect the aircraft's attitude, so the HUD is a stable frame of reference locked to
where the nose points. F3 is split into **F3a (item 5) / F3b (item 6) / F3c (item 7)** because
items 5-7 span six distinct files (cockpit, hud, upload, app, overlays, render), which breaks
the two-real-files-per-phase discipline; each sub-phase is a coherent, independently-testable
feature. F3a lands the supersession clean and early.

## File Structure (2 real files + test infra)

```
ui/static/hud.js        (real)  drawHud renders in the ATTITUDE frame: horizon line tilts with
                               aircraft roll, pitch ladder shifts with pitch, pipper/funnel/tape
                               stay nose-referenced. Reads attitude from cockpit's quat.
ui/static/cockpit.js    (real)  exposes attitude (quat -> horizon tilt / pitch offset) to hud.js;
                               cockpit viewpoint geometry unchanged (self = the jet).
ui/tests/cdp_harness.py cockpit-lookaround REINTERPRETED (judge-recorded supersession) + new
                               attitude-tracking case; floor moves per judge ratification.
```
controls.js/app.js/overlays.js/render.js/settings.js/doctrine.js/upload.js/jetmodels.js FROZEN
for F3a. (Item 7's perspective re-centering — which also touches cockpit/overlays/render — is
F3c, NOT here; item 6's loading is F3b.)

## Contract (the supersession)

- **E4 (screen-locked, superseded):** HUD bbox pixel-invariant across a look-around drag; the
  scene moved under a screen-fixed HUD. Horizon stayed horizontal regardless of bank.
- **F3a (nose-frame, ruled):** the HUD is referenced to aircraft ATTITUDE. The horizon tilts with
  roll, the ladder tracks pitch, the pipper/funnel/tape stay nose-referenced. During mouse
  look-around (view direction changes, attitude does not), the HUD stays **nose-aligned** — a
  stable frame of reference — while the world rotates behind it.
- Per the judge's recorded supersession: `cockpit-lookaround` is reinterpreted to prove the NEW
  contract with the same rigor the old one proved screen-lock.

## Machine proof

- **attitude-tracking case:** at **r116@168.6** (Dave banks **89.3°**, hermes-measured) the HUD
  horizon/pitch-ladder must be ROTATED to track the bank (dominant horizon angle near-vertical,
  NOT horizontal); contrast a wings-level anchor where the horizon is horizontal. The contrast
  proves attitude-reference, not a static screen overlay. (Coder picks the exact pixel mechanism —
  horizon-line angle detection or banked-vs-level horizon comparison; judge gates the rigor.)
- **cockpit-lookaround (reinterpreted):** a drag changes scene pixels AND the HUD stays
  nose-aligned — assert the HUD's attitude-reference (horizon tilt) is invariant to the view
  drag while the scene changes. Nose-locked, not screen-locked.

## Implementation Plan — Phase F3a

- **Step 1:** hud.js attitude-frame render (horizon tilt from roll, ladder from pitch) +
  cockpit.js attitude exposure.
  - Acceptance: `node --check`; HUD renders; horizon visibly tracks bank at a banked moment
    (vs E4's horizontal-at-any-bank); cockpit.js/hud.js ≤300.
- **Step 2:** reinterpret `cockpit-lookaround` + add `attitude-tracking` case (r116@168.6,
  horizon tracks the 89.3° bank) + standalone rebuild (drift check) + visual lane + UI_REVIEW.
  - Acceptance: both cases green from the committed path; look-around proves nose-alignment
    (HUD attitude invariant to drag, scene changes); floor re-green (count per judge);
    standalone 0 tags drift-identical; shot: banked HUD (horizon tilted) + look-around pair;
    judge cross-check; ceiling ratified in commit message.

## Constraints

- **Supersedes E4 screen-lock** (judge-recorded). `cockpit-lookaround` must prove the NEW
  nose-frame contract machine-proofly, same rigor as the old screen-lock proof — not a vibe.
- Nose-frame = attitude-referenced: horizon/ladder/pipper/tape reflect aircraft pitch/roll/yaw.
  Look-around keeps the HUD nose-aligned (stable frame of reference), world rotates behind it.
- No new constants — attitude comes from the telemetry quat (the E4 `lerpKf`/`slerp` source).
- hud.js ≤300, cockpit.js ≤300; controls.js/app.js/overlays.js/render.js FROZEN.
- Item 7's perspective re-centering is **F3c**, not here; per-player doctrine re-centering defers
  to **F4** (engine port) — F3a is render/attitude only, no doctrine text.
- Judge's F2 Issue-1 carry (`__vfmTracers` parallel-path hook → real projection when F3 rebuilds
  camera exposure) rides **F3c**, not F3a (F3a doesn't touch the tracer/camera path).
- Screenshots 1600×900 pinned, downscale-before-vision; hermes lane is visual bonus, not gate
  input (file:// equivalence carries it, as E3-E5/F2).

## Phase Metadata
phase: F3a
name: HUD nose-frame anchor (item 5, supersedes E4 screen-lock)
total_phases: F-pass = F1, F2, F3a, F3b, F3c, F4 (F3 split a/b/c by file-count discipline;
            F1 closed d3b43a6, F2 closed edcd7db + hermes regen re-run)
workspace: /workspace/vfm-replay