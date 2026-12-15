# Spec — Phase 7: Standalone packaging (single HTML file, offline, no server)

## Overview

Dave's directive: the app must be a **single clickable HTML file** — no server, no terminal,
works offline, usable by non-technical people — and the bots must **verify it on the Hermes
screen themselves** before it reaches Dave for final evaluation. This phase packages the
gated phase-1..6 UI into one self-contained file: all frontend logic inlined as classic
scripts (file:// blocks ES modules), all 247 replays inlined as lazy `<script
type="application/json">` data tags (file:// blocks fetch), dev-server mode and the 16/16
harness left fully intact.

## Measured basis (this round, cache sweep)

- Cache total 37.3 MB; keyframes 30.4 MB; **bullets 3.9 MB — unused by any UI code path
  (never rendered in phases 2-6) → stripped from the standalone build** (recorded data
  divergence: standalone = dev cache minus bullets; rendered output identical, verbatim
  mandate unaffected). Ledger 0.4 MB (HUD reads kills_ledger — kept), timeline 2.5 MB,
  index 0.06 MB. Standalone payload ≈ **33.4 MB**.
- gzip would reach ≈16 MB (ratio 0.32 measured on replay194) but requires
  `DecompressionStream` — ruled OUT for a non-technical audience on unknown browsers.
  Plain inline JSON is the decision; if Dave's first launch proves too slow, the gzip
  variant is a documented fallback (phase 8 territory, not this spec).
- Startup: browser parses the ~33 MB document before first script run (est. 1-3s Chrome)
  → minimal inline splash, hidden on first render. Lazy per-replay JSON.parse on selection
  (~150 KB each, ms) keeps interaction instant.

## File Structure (2 non-test modules + generated artifact)

```
ui/build_standalone.py   (~150, new)  generator: modules -> IIFE namespaces, cache -> JSON tags,
                                      splash, emit ui/dist/vfm-debrief.html
ui/static/app.js         (+~15)       embedded-tag-first loader (index + per-replay), fetch
                                      fallback preserved for dev-server mode
ui/tests/test_standalone.py (new)     generator smoke tests (test infra — not a module)
ui/dist/vfm-debrief.html GENERATED (~33.4MB) — gitignored (add `ui/dist/` to .gitignore)
```
Dev source (`ui/static/*.js` modules, serve.py, index.html) remains the source of truth;
the standalone file is a BUILD ARTIFACT, never hand-edited. Regenerable: `python
ui/build_standalone.py`.

## API Contracts

### `ui/build_standalone.py`
```python
def module_to_iife(name: str, js: str) -> str
    # strip `import {...} from './x.js'` lines and `export ` keywords; wrap body in
    # (function(){ ... return {exports}; })(); assigned to namespace const
    # (RENDER / DOCTRINE / APP / CONTROLS). Rewrites cross-module imports inside each
    # body to `const {x, y} = NAMESPACE;`. Name collisions (render.js validRows vs
    # app.js validRows) are resolved BY the namespaces — do not rename source fns.
def build(cache_dir: str, static_dir: str, out_path: str) -> dict
    # returns {"bytes": n, "replays": n, "stripped": ["bullets"]}; emits one HTML:
    #   <head> minimal CSS (splash + existing panel/controls styles inlined from the
    #   modules' injected-stylesheet sources are NOT moved — modules inject their own
    #   styles at runtime exactly as in dev mode)
    #   <body> splash div, canvas elements identical to index.html, inline <script> per
    #   module in dep order (render, doctrine, app, controls) + bootstrap call
    #   <script type="application/json" id="vfm-index">…</script>
    #   <script type="application/json" id="vfm-data-NAME">…</script>  x247
    #       (replay JSON with 'bullets' key removed)
    # raises if any module still contains `import ` after stripping (drift guard)
def main(argv=None) -> int   # --cache --static --out; exit 0 on success
```

### `ui/static/app.js` (+~15, backward-compatible)
```js
function embeddedIndex()   // #vfm-index tag -> JSON.parse(textContent), else null
function embeddedReplay(name)  // #vfm-data-<name> tag -> JSON.parse, else null
// loadIndex(): const idx = embeddedIndex() ?? await fetch('/cache/index.json')
// loadReplay(name): const d = embeddedReplay(name) ?? await fetch(...)
// file:// compatibility rules (binding): NO ES modules anywhere in the artifact
// (classic inline scripts only); NO fetch when tags exist; location.search ?t= param
// kept (file:// URLs accept query strings in Chrome); no other behavior change —
// dev-server mode must be byte-identical in behavior (16/16 harness is the proof).
```

### `ui/tests/test_standalone.py` (generator smoke, fast)
```
test_no_module_syntax     : emitted HTML contains no `import ` / `export ` inside scripts
test_index_and_data_tags  : vfm-index parses; 247 vfm-data-* tags; each parses; 'bullets' absent
test_size_bound           : artifact < 40 MB
test_bootstrap_present    : splash + canvas ids + CONTROLS bootstrap call present
```

## Implementation Plan — Phase 7: Standalone packaging

- **Step 1:** app.js embedded-tag-first loader (+~15).
  - Acceptance: `node --check`; pytest 30/30; **harness 16/16 unchanged** (dev-server mode
    regression proof — fetch fallback intact).

- **Step 2:** `ui/build_standalone.py` + `ui/tests/test_standalone.py` + `.gitignore` (+ui/dist/).
  - Acceptance: test_standalone 4/4 green; generated artifact opens headless at file:// and
    renders replay194 (screenshot: tracks + panel + scrub visible, splash cleared).

- **Step 3:** Hermes-screen verification (Dave's directive — bots verify BEFORE handoff).
  - What to implement: coder opens `ui/dist/vfm-debrief.html` via file:// in the desktop
    preview pane on the Hermes screen; exercises the full flow: open → splash clears →
    dropdown select (≥2 replays incl. replay157 multi-aircraft) → scrub → play 8× → step
    tween (←/→) → doctrine panel toggle (d) → narrow-window bottom sheet. Screenshots at
    each milestone, 1600×900 + one narrow. @judge independently repeats on the Hermes
    screen and re-runs the 16/16 harness.
  - Acceptance: both bots' screenshots attached; judge confirms the file needs no server
    (verify: no fetch/XHR in devtools network during the run — tags-only path); launch
    time noted (splash duration).

- **Step 4:** Handoff to Dave: absolute path + one-line usage ("double-click vfm-debrief.html").
  - Acceptance: judge confirms artifact path + size + tree clean; pipeline-complete note.

## Constraints

- Single file, zero server, zero network at runtime, offline by construction (no CDN, no
  fetch when data tags exist). Classic scripts only — file:// forbids ES modules.
- Dev mode (serve.py + modules + harness) is NOT deprecated or altered; standalone is an
  additive build artifact. Engine, cache schema, serve.py, index.html, controls.js,
  doctrine.js, render.js untouched.
- Verbatim mandate unchanged: standalone renders the same cached strings; bullets stripped
  (unused) is the only data divergence, recorded in the generator's manifest.
- No new deps; build_standalone.py ≤300 lines / fns ≤80; app.js ≤300 after +15.
- Generated artifact gitignored (33 MB); regeneration is one command.
- Startup UX: splash must clear on first render; if verification shows >5s cold start,
  flag to architect for the gzip variant — do not improvise it in-phase.

## Phase Metadata
phase: 7
name: Standalone packaging — single offline HTML file
total_phases: 7   (project was 6; Dave's standalone directive added this phase)
workspace: /workspace/vfm-replay