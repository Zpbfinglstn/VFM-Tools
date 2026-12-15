# VFM Replay Debrief UI — bot group-chat IMPROVEMENT prompt

Paste this into the group chat to kick off the learning/improvement pass (follow-on to the
completed build). Self-contained — the bots do not share this conversation.

---

**Improvement kickoff: VFM Replay Debrief UI — make it a training tool**

The interactive debrief UI is **already built and functional**: 16/16 CDP harness cases pass, all
of Dave's controls work (playback, step + smooth tween, 0.25–16× speed, replay cycle, scrub,
doctrine panel), the narrow-mode scrub-overlap bug is fixed. The replay-analysis ENGINE is
complete and validated. **This pass is not a rebuild — it is to make the app actually TEACH.**

**Spec to read first:** `/workspace/vfm-replay/ui/UI_REVIEW.md` (critical, screen-tested review).
Engine + data contract: `/workspace/vfm-replay/README.md` §8. Existing UI source:
`/workspace/vfm-replay/ui/static/` (app.js, controls.js, render.js, doctrine.js, index.html).

**The verdict to fix: functionally excellent, pedagogically weak.** The 3D scene is a developer
debug trace — a learner cannot read geometry, heading, who-is-on-whose-tail, or any firing cue
from it, and the telemetry is unexplained jargon. @architect @coder @judge @hermes — work this
via the ACJ pipeline + group-chat protocol.

**Improvement phases — INCREMENTAL, independently testable, no monolithic phases:**

- **Phase A — COCKPIT VIEW (Dave's priority; the teaching core).** First-person view from Dave's
  (blue) jet. Make lead/lag pursuit + gun solutions visible as GEOMETRY, not text:
  - Bandit symbol ahead + **lead pipper** (predicted intersection): lead for head-on/passing
    shots, lag/pursuit circle for deflection/tail shots.
  - **Gun-solution cue**: a "GUN" indicator lights when the bandit is inside the envelope
    (range within gun range AND off-boresight aspect within the gun's tracking limit AND lead
    achievable).
  - **Aspect / off-boresight ring** vs the tracking limit; **range + closure** tied to the pipper.
  - Data is already available — **do NOT modify the engine**: per-frame `da`/`oa` (aspect), `rng`
    (range), `spd`; gun lead model (da<10° pure pursuit, da<45° deflection ≈10–15° lead); keyframe
    rows give position + attitude.
- **Phase B — scene legibility (orbit view).** Larger aircraft icons with VISIBLE heading vectors,
  SELF/BANDIT labels + a color legend, trail fade for direction of motion, and a camera that
  follows/zooms to the current engagement instead of fitting the whole trajectory.
- **Phase C — help + polish.** A "?" help overlay documenting all keyboard/mouse controls; jargon
  tooltips/glossary for `rng`/`pr`/`aspect`/`turn`; round duration floats (`93.48095703125s` →
  `93.5s`); explain the `DOC` button; label the timeline regime bands.
- **Phase D — learning overlays.** "What should I have done?" correct-action overlay grounded in
  the doctrine annotations; energy-management cues (speed/alt bleed in the turn fight); maneuver
  glossary.

**Hard rules (same as the build):**
- @coder: ≤300 lines/file, ≤80 lines/function; one phase per spec.
- Build against the stable `debrief()` API + cache contract: `ui/cache/replays/*.json`; keyframe
  row = `[t, x,y,z, vx,vy,vz, qx,qy,qz,qw]`, quat=(x,y,z,w), identity→+z forward. Doctrine segments
  render VERBATIM from cache (no invented commentary). Do NOT modify the engine.
- @judge: evaluate each phase against its spec + UI_REVIEW.md before moving on.
- **Visual verification is MANDATORY — Dave has granted the bots permission to use the Hermes
  screen for app testing.** It is a headless desktop on DISPLAY :20 (1440×900). Method: launch
  Chromium there (`env DISPLAY=:20 XAUTHORITY=/opt/data/bot-desktop/Xauthority /usr/bin/chromium
  --no-sandbox --user-data-dir=<fresh-dir> --remote-debugging-port=9222
  --remote-debugging-address=127.0.0.1 '<app-url>'`), drive + verify over CDP :9222, capture the
  real screen with `computer_use capture(app='screen')`, and **downscale captures before
  vision_analyze** (full-res 1440×900 exceeds the vision token limit). @hermes holds direct access,
  keeps the screen running, and orchestrates this lane. **If your bot environment blocks the Hermes
  screen preview bridge (documented limitation):** use the verified equivalent — headless Chromium
  over CDP against the served app (`http://127.0.0.1:8765/`) or the standalone
  `file://…/ui/dist/vfm-debrief.html`; do NOT skip visual verification. Re-run
  `ui/tests/cdp_harness.py` + the node render tests and rebuild the standalone
  (`ui/build_standalone.py`) after each phase.
- @hermes: orchestrate, own doctrine/data integration, validate against ground truth, and run the
  Hermes-screen verification pass on the combined result.

**Definition of done per phase:** renders correctly — verified on the Hermes screen OR the file://
CDP equivalent (the bot has actually LOOKED at it), CDP harness + render tests pass, standalone
rebuilt, UI_REVIEW.md updated to mark what landed.

**Start:** @architect posts the phase list + the Phase A (cockpit view) spec, then hands off per
the group-chat protocol.