# Spec — Phase 2: Replay Viewer (static server + 3D canvas track render + scrub)

## Overview

First visual phase. A zero-dependency static server exposes the phase-1 cache, and a vanilla-JS
frontend renders both aircraft tracks in a lightweight custom 3D projection on an HTML5 canvas,
with a scrub bar. No frameworks, no CDN, no build step — ES modules served over HTTP. All data
comes from `ui/cache/` (phase-1 contract, verified live); the engine is never touched.

## Data contract (verified live against `ui/cache/replays/replay194.json`, commit f1143f8)

- `timeline.header`: `{dave_label, opp_label, dave_kfs, opp_kfs, end_t}` — `end_t` is the scrub range max.
- `tracks`: `{"dave": {eid, label, n_kfs}, "opponent": {...}}` — opponent label may be `str(eid)`
  (meta-less multi-aircraft fallback, e.g. replay157 opp label `"15"`); renderer must not assume a name.
- `keyframes.dave` / `keyframes.opponent`: arrays of 11-number rows `[t, x, y, z, vx, vy, vz, qx, qy, qz, qw]`.
  **y is up** (alt ≈ pos[1]); **quat = (x, y, z, w)**, identity `(0,0,0,1)` → forward = +z
  (regime.py:38 `fwd()` convention). Marker orientation must slerp, not euler-guess.
- `timeline.segments[].{start,end,regime,posture}` + `transitions[].t` — used for the cursor's
  regime readout and transition ticks (doctrine annotations/citations stay in phase 5).
- `bullets[].{t,pos,vel,shooter}` — not drawn in phase 2 (tracers land with phase-3 playback).
- `index.json`: `replays[].{name,duration,winner,dave:{kills,deaths,vehicle},counts_balanced,flags,cached}`.

## File Structure

```
ui/serve.py             # traversal-safe static server                      (~60 lines)
ui/static/index.html    # shell + minimal responsive CSS (inline)           (~70 lines)
ui/static/render.js     # pure 3D projection + scene drawing module         (~140 lines)
ui/static/app.js        # state, fetch, scrub/orbit wiring, HUD             (~110 lines)
ui/tests/test_serve.py  # server smoke tests                                (~60 lines)
```
Total ≈ 380 LOC (< 400 phase cap). Module boundary: server (1 module) + frontend (1 module,
split shell/state/render); `render.js` has zero DOM-state knowledge (pure fns + one `drawScene`),
`app.js` owns state and never projects coordinates itself.

## API Contracts

### `ui/serve.py`
```python
def main(argv=None) -> int:
    """--host (default 127.0.0.1), --port (default 8765). Maps:
    GET /            -> ui/static/index.html
    GET /static/<f>  -> ui/static/<f>
    GET /cache/<f>   -> ui/cache/<f>
    Everything else  -> 404. Path-traversal safe: resolved path must stay
    under its mapped root (os.path.realpath + commonpath check) — /cache/../regime.py is 404.
    mimetypes for Content-Type; request log to stderr; exit 0 on Ctrl-C."""
```

### `ui/static/render.js` (ES module, no globals beyond exports)
```js
export function project(p, cam, w, h)   // p=[x,y,z] world meters, y-up -> {x,y,depth} screen px;
                                        // cam={yaw,pitch,dist,target:[x,y,z]}; perspective, focal=f(w,h)
export function nearestKf(kfs, t)       // -> index of last kf with kf[0] <= t (binary search)
export function lerpKf(kfs, t)          // -> {pos:[3], vel:[3], quat:[4]} — pos/vel lerp, quat slerp
                                        // (used by phase-3 playback; cursor uses nearestKf now)
export function drawScene(ctx, data, t, cam, view)
    // data = replay JSON, t = current time, view={dpr,w,h}
    // draws: ground grid at y=0; both full tracks faint gray polylines; traveled portion
    // (kf t <= current) bright (dave #44aaff, opp #ff6666); oriented markers at time t from
    // quat->forward (scale ~30 m); HUD text handled by app.js, not here.
```

### `ui/static/app.js`
```js
// state: {replayName, data, t, cam:{yaw,pitch,dist,target}, selectedFromIndex}
// loadIndex() -> populate <select> (index order); default selection: replay194 if present else first.
// loadReplay(name) -> fetch /cache/replays/<name>.json; cam.target = track midpoint at t=0;
//   cam.dist = fit to max track extent * 2.5; cam.yaw=-0.6, pitch=0.5 (decided defaults).
// render() -> resize canvas to window (devicePixelRatio-aware), drawScene, update HUD + scrub bar.
// HUD: t/end_t, regime label of segment containing t, both labels + K/D (from index entry), winner.
// Scrub strip: bottom canvas bar (full width, ~56px): transition ticks + cursor; mousedown/drag/click
//   sets t = frac * end_t (clamped), triggers render.
// Main canvas: left-drag = orbit (yaw/pitch), wheel = zoom (dist *= 0.9^±1, clamped [200, 20000] m),
//   dblclick = reset cam. Redraw on every state change (rAF loop arrives in phase 3).
```

## Implementation Plan — Phase 2: Replay Viewer

- **Step 1:** `ui/serve.py` + `ui/tests/test_serve.py`
  - What to implement: mapped handler + traversal guard per contract.
  - Acceptance: `pytest ui/tests/test_serve.py` green — server on ephemeral port returns 200 for `/`,
    `/cache/index.json`, `/cache/replays/replay194.json` (JSON-parsable bodies); `/cache/../regime.py` → 404.

- **Step 2:** `ui/static/render.js`
  - What to implement: `project`, `nearestKf`, `lerpKf`, `drawScene` per contract.
  - Acceptance: pure functions (no DOM access outside `drawScene`'s ctx arg); marker forward vector at
    identity quat points +z; slerp of `(0,0,0,1)`→`(0,1,0,0)` yields 90°-rotated forward (sanity in browser console).

- **Step 3:** `ui/static/app.js` + `ui/static/index.html`
  - What to implement: state/fetch/select/scrub/orbit/HUD per contract; full-viewport canvas + 56px
    strip layout via flexbox + resize listener (responsive from day one; phase 6 polishes).
  - Acceptance: `python ui/serve.py` → http://127.0.0.1:8765 renders replay194: two distinct 3D track
    polylines + oriented markers; scrub drag moves cursor and markers; orbit/zoom/dblclick work; HUD
    shows correct regime label at t; dropdown lists 247 replays and switching re-renders.
    **Screenshot artifact of the render is mandatory (judge gate).**

- **Step 4:** Fold-in fix (judge Issue 2, recommended not required): clamp `--limit` in `ui/export.py`
  (`max(0, n)`) + unmatched-`--only` names printed before exit, with the three small CLI tests.
  Commit separately with `fix:` prefix if done.
  - Acceptance: `--limit -2` behaves as "everything"; `--only typo` exit 1 naming the typo.

## Constraints

- Dependencies: python stdlib + lz4 only; JS has **zero** external deps (no CDN/vendor). ES modules
  via `<script type="module">` (requires the server, not file://).
- Engine untouched; phase 2 reads `ui/cache/` only — no engine import anywhere in `ui/` frontend or server.
- Error handling: fetch failure → visible error message in HUD (never a blank canvas); malformed cache
  row (len ≠ 11) → skip that row, console.warn once; server 404s everything outside the three mappings.
- Testing: python-side `test_serve.py` (smoke + traversal); JS verified visually via screenshot
  artifact + judge browser check — no JS test runner introduced (kept out to stay under the phase cap).
- Sizes: canvas must honor `devicePixelRatio` (crisp on HiDPI); all layout in %, vw/vh, flexbox — no fixed pixels.
- Multi-aircraft replays: cache carries dave + nearest opponent only (engine's own choice); renderer draws exactly two tracks — do not add track-agnostic loops in this phase.

## Amendments (post-implementation, approved by architect — phase-2 record)

1. `?t=` URL param (initial time, clamped to `[0, end_t]`) — KEPT; ratified as contract
   (reproduces judge mid-flight screenshots; app.js:45-46).
2. Scrub strip height `7vh` instead of "~56px" — APPROVED; responsive constraint wins over the
   estimate (the estimate was never a fixed-pixel requirement).
3. `lerpKf` exported but unused in phase 2 — APPROVED as contract-mandated; consumed by
   phase 3 (marker interpolation), so not dead code past this phase.

## Phase Metadata
phase: 2
name: Replay viewer — server + 3D canvas render + scrub
total_phases: 6
workspace: /workspace/vfm-replay