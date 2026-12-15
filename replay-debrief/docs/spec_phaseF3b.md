# Spec — Phase F3b: In-viewer replay loading (Dave's item 6)

## Overview

Dave's item 6, verbatim: "there should be a button or drop down menu to be able to select new
replays from within the viewer itself. The initial view should ask for a folder that contains the
replays." Two parts: (1) the **initial view asks for a FOLDER** of replays — primary
`showDirectoryPicker` (File System Access API, works from `file://`, zero installs), fallback
multi-file input for non-Chromium. This **supersedes E1's directory-picker rejection** ("Chromium-
only, fragile under file://") by direct user instruction — Dave wants folder-based loading. (2) An
in-viewer **"Load replays…"** topbar control + the **dropdown** to switch loaded replays without a
reload. Folder contents parse in-page (.vrb required, .vri paired by basename for player count /
1v1 gate), the dropdown populates live, per-replay 1v1 gate (E1 semantics: 1v1 → analysis,
multi-aircraft → render-only + badge).

## File Structure (1 real file + test infra)

```
ui/static/upload.js      (real, ~150 -> ~250)  initial screen: folder picker (showDirectoryPicker
                           wrapper) + multi-file fallback; in-viewer "Load replays…" topbar control
                           (injected, doctrine.js pattern); parseReplaySet(entries) pure fn (.vrb/
                           .vri basename pairing, per-replay 1v1 gate); dropdown populate +
                           in-viewer switch -> load; per-replay suppression badge.
ui/tests/upload.test.mjs (node, new)  parseReplaySet: .vrb/.vri pairing, multi-aircraft gate,
                           missing-.vri fallback (render-only), exact-match jetType intact
ui/tests/cdp_harness.py  +cases: load-replays control present, dropdown-populates (fallback file
                           path via CDP setFileInputFiles, E1 pattern), in-viewer-switch (hooks
                           update, no reload), multi-ac-gate
```
app.js/controls.js/render.js/overlays.js/cockpit.js/hud.js/settings.js/doctrine.js/jetmodels.js
**FROZEN** for F3b — upload.js owns the whole loading UX (picker, control, populate, load, gate).
app.js is **288/300** (judge Issue 2, F3c's binding constraint) — F3b does NOT touch it. Dropdown
change→load wiring lives in upload.js's own registry/listener for upload-mode (file:// standalone
has no cache mode, so app.js's cache handler is not active); any micro outside upload.js is
flagged + ruled (default: none).

## API Contracts

### `ui/static/upload.js`
```js
export function parseReplaySet(entries)
    // entries = [{name, file handle}] from showDirectoryPicker OR multi-file input.
    // filter .vrb; pair .vri by BASENAME (optional — missing -> render-only, no gate data);
    // per replay: parse (vrbparse), player count from .vri (1v1 gate), jetType (EXACT match,
    // f-15destroyer trap intact). -> [{name, data, gated:bool, playerCount}]. Pure, node-test.
export function initUpload()
    // initial screen: folder picker (primary) + file fallback; inject "Load replays…" topbar
    // control; populate <select id="replay">; wire in-viewer switch -> load. showDirectoryPicker
    // is gesture-gated (user click) + native dialog -> NOT headless-provable; the fallback
    // file-input path + parseReplaySet carry the machine proof.
```

### Harness — new cases (floor moves per judge ratification)
```
load-replays-control : topbar "Load replays…" control present; click opens picker/fallback
dropdown-populates   : after fallback file load (CDP setFileInputFiles, E1 pattern), the dropdown
                       lists the loaded replay names
in-viewer-switch     : set dropdown to another replay + dispatch change -> THAT replay loads
                       (__vfmLegend / replay-name hook updates); no page reload
multi-ac-gate        : load a multi-aircraft replay -> render-only + badge (E1 gate semantics)
```
Folder picker (`showDirectoryPicker`) is gesture-gated + native-dialog → **visual lane**, not a
headless machine proof; the fallback file-input path + pure `parseReplaySet` carry the machine proof.

## Implementation Plan — Phase F3b

- **Step 1:** `parseReplaySet` pure fn + upload.test.mjs (pairing, gate, missing-.vri).
  - Acceptance: node green (synthetic entries pair .vrb/.vri by basename, multi-aircraft gated,
    missing-.vri → render-only); `node --check`.
- **Step 2:** initial folder picker + file fallback + "Load replays…" control + dropdown populate
  + in-viewer switch wiring (upload.js only).
  - Acceptance: initial view asks for folder (primary) with fallback; control injects to topbar;
    dropdown populates after load; switch loads in-viewer (hooks update, no reload); upload.js ≤300.
- **Step 3:** harness cases + standalone rebuild (drift check) + visual lanes + UI_REVIEW.
  - Acceptance: new cases green from committed path (fallback path machine-proves populate/switch/
    gate); standalone 0 tags drift-identical; shots: initial folder ask, populated dropdown,
    in-viewer switch, multi-aircraft badge; judge cross-check; ceiling ratified in commit message.

## Constraints

- **Supersedes E1's directory-picker rejection** by Dave's direct instruction (folder-based loading
  is now the ask); `showDirectoryPicker` primary (file://-capable, zero installs), multi-file input
  fallback.
- app.js/controls.js **FROZEN** (288/300 = F3c binding constraint, judge Issue 2) — upload.js owns
  the loading UX; any micro outside upload.js flagged + ruled (default: none).
- Folder picker (`showDirectoryPicker`) is gesture-gated + native-dialog → visual lane; fallback
  file-input path + pure `parseReplaySet` carry the machine proof (CDP `setFileInputFiles`, E1 pattern).
- 1v1 gate semantics unchanged from E1 (1v1 → analysis, multi-aircraft → render-only + badge);
  jetType EXACT match (f-15destroyer trap) unchanged.
- upload.js ≤300 (~250 projected); no new constants; .vri pairing by basename.
- No engine/doctrine text; verbatim rule untouched; file:// safe; screenshots 1600×900 pinned.
- Item 7 (perspective) is **F3c** — this dropdown lists REPLAYS, not perspectives; per-player
  doctrine analysis defers to **F4**.

## Phase Metadata
phase: F3b
name: In-viewer replay loading (item 6)
total_phases: F-pass = F1, F2, F3a, F3b, F3c, F4 (F3a closed 6788add + aee6f19; F2 closed edcd7db)
workspace: /workspace/vfm-replay