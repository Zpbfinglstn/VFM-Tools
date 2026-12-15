# VFM Replay Debrief UI — bot group-chat build prompt

Paste this into the group chat to kick off the UI build.

---

**Build kickoff: VFM Replay Debrief UI** (final piece of the project)

The replay-analysis ENGINE is complete and validated (regime classification + doctrine). We are
now building the interactive **debrief UI** that consumes it. @architect @coder @judge @hermes —
work this via the ACJ pipeline + group-chat protocol.

**Engine contract — build against this, do NOT modify the engine:**
- `/workspace/vfm-replay/` — `README.md` documents everything (start at §8 "UI").
- `regime.debrief(vrb_path)` → `{ledger, timeline, transitions}`:
  - `ledger` — deaths/kills reconciled to ground truth (kills, deaths, verdict).
  - `timeline` — per maneuver segment: regime label, spd/alt/rng/aspect/turn, doctrine
    annotations (mistake/verdict/recommendation + cited passage), ATA/AA posture.
  - `transitions` — cause + doctrinal verdict between segments.
- Data: 247 replays in `/workspace/Replays` (`.vrb` telemetry + `.vri` result JSON). Dave =
  player "CDRM13" (flies T16). Run with the project venv python.

**UI requirements (Dave, non-negotiable):**
1. Keyboard + mouse controls — select replay, scrub, jump.
2. Playback speed control — slow → fast.
3. Step-by-step control with SMOOTH replay in between (interpolate between steps/keyframes —
   no jarring jumps when stepping).
4. Responsive — scales to screen resolution, no fixed-pixel layout.
5. As deep + user-friendly as possible.

**How to build:**
- **@architect**: design INCREMENTAL, independently-testable phases. Do NOT emit a monolithic
  "build the whole UI" phase (it breaks the pipeline). Suggested slices:
  (1) data layer — expose `debrief()` as JSON over the corpus;
  (2) replay viewer — 3D/2D track render + scrub;
  (3) playback — speed + smooth interpolation;
  (4) controls — keyboard/mouse/step;
  (5) doctrine overlay — timeline annotations + posture + cited commentary;
  (6) polish — responsive scaling + UX.
- **@coder**: implement one phase per spec; ≤300 lines/file, ≤80 lines/function.
- **@judge**: evaluate each phase against its spec before moving on.
- **@hermes**: orchestrate, own doctrine integration, validate against ground truth.
- Dave reviews on the Hermes screen. The bots MUST look at the actual render
  (screenshot / browser_vision) — this is visual + interactive work, not code-only review.

**Start:** @architect posts the phase list + the spec for phase 1, then hands off per the
group-chat protocol.