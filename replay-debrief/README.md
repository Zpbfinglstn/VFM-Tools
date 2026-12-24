# VFM Replay Debrief — Source & Toolchain

Development source, single-file bundler, test suite, design specs, and frozen Python reference engine for **VFM Replay Debrief** (published as [`../index.html`](../index.html)).

> `../circle-sim.html` (VFM Circle Simulator, Dave + Jambon) is a standalone file maintained separately and is not built from this directory.

## Prerequisites

- **Python 3.9+** (`pip install -r tools/requirements.txt` — only `lz4` is needed for the cache/engine pipeline)
- **Node.js 18+** (built-in `node --test` runner for JS unit tests; zero npm dependencies)
- **Optional (testing):** `pytest` for Python gates; `websockets` + `chromium` for `tests/cdp_harness.py`

## Directory Layout

| Directory | Contents |
| --- | --- |
| `src/` | 29 zero-dependency ES modules (listed below), the page with the only stylesheet (`index.html`), and UI artwork in `assets/` (`hero` and `emblem` are embedded). |
| `tools/` | `serve.py` (zero-dependency dev server), `build_standalone.py` (single-file HTML packer), `export.py` + `debrief_json.py` (`.vrb`/`.vri` → JSON cache pipeline), `requirements.txt`. All default paths resolve relative to this folder (`../src`, `../cache`, `../dist`). |
| `tests/` | Node unit tests (`*.test.mjs`), Python tests (`test_*.py`), `parity_oracle.py` (Python↔JS parity dumper), `cdp_harness.py` (browser E2E harness; starts its own headless Chromium, or drives a visible one with `--attach`), and `fixtures/sample_timeline.txt`. |
| `engine/` | Frozen Python reference engine (`vrb_parser.py`, `reconcile.py`, `regime.py`, `doctrine.py`, `review.py`, `vfm_replay_tool.py`), knowledge-base builder (`build_kb.py` → `doctrine_kb.json/.md`), analysis scripts (`crosscheck.py`, `perf.py`, `verify_lessons.py`), `sim_curves.json`, and `at38_sections.txt` (public-domain USAF excerpt). |
| `docs/` | Phased architecture & feature specs (`spec_phase1.md`–`spec_phase7.md`, `spec_phaseA.md`–`spec_phaseF4ii.md`), `LESSON_VALIDATION.md`, `UI_BUILD_PROMPT.md`, and `UI_IMPROVE_PROMPT.md`. |

## Architecture

```text
Raw .vrb / .vri replays (dropped in browser OR batch-exported locally)
   │
   ├─ Browser path (standalone & ?upload=1):
   │    src/upload.js (files in) -> library.js + libview.js (list from the .vri files)
   │      -> vrbparse.js (LZ4 + binary parser), when a replay is opened -> app.js loadReplay()
   │
   └─ Dev cache path (optional, for corpus work):
        engine/ (frozen Python) -> tools/debrief_json.py -> tools/export.py -> cache/replays/*.json
                                                                                  │
   ┌──────────────────────────────────────────────────────────────────────────────┘
   v
src/ (29 ES modules, served by tools/serve.py in dev)
   ├── Physics and analysis:   regime.js (12-regime 3D classifier), tactics.js (events), doctrine-engine.js (timeline,
   │                           at most two findings per phase), radar.js, game-numbers.js (every measured number)
   ├── Coaching copy:          findings.js (28 findings: text, drill, citation, evidence), coach.js (cards, live meter),
   │                           debrief.js (match debrief), trends.js (match debriefs added up across duels)
   ├── Scene and HUD:          render.js, jetmodels.js, cockpit.js, hud.js, overlays.js, energy.js
   ├── Panels and input:       doctrine.js (Coach tab, timeline), lessons.js, libview.js (library window), upload.js
   │                           (start screen), controls.js (keys, playback, toolbar), display.js, help.js
   └── Shell and state:        app.js, state.js, settings.js (options, remembered prefs), perspective.js, library.js
                               (list model), ui.js (icons, side panel, popovers), vrbparse.js
   │
   v  tools/build_standalone.py (inlines ES modules as IIFEs + data-URI assets + optional anonymized demos)
dist/vfm-debrief.html  ──>  published as ../index.html
```

## Quickstart (No Local Replay Cache Needed)

You can develop, test, and rebuild the standalone HTML immediately without exporting a replay cache:

```bash
# 1. Run JS unit tests (no replay files required)
node --test tests/*.test.mjs

# 2. Launch dev server and open in upload-first mode (drag & drop any .vrb/.vri)
python3 tools/serve.py --port 8765
# Open: [http://127.0.0.1:8765/?upload=1](http://127.0.0.1:8765/?upload=1)

# 3. Build a standalone single-file HTML (emits an upload-first build with 0 embedded demos when cache/ is absent)
python3 tools/build_standalone.py
# Output: dist/vfm-debrief.html
```

## Building with a Local Replay Cache (Optional)

If you have your own VFM `.vrb` / `.vri` replays and want dev auto-loading or embedded demo fights:

```bash
pip install -r tools/requirements.txt

# Export your replays into cache/replays/*.json + cache/index.json (resumable, validates against .vri)
python3 tools/export.py --replays /path/to/your/Replays --workers 8
# Optional flags: --only replay1,replay2  --limit 10  --force  --index-only

# Serve dev UI with auto-loaded cache
python3 tools/serve.py --port 8765
# Open: [http://127.0.0.1:8765/](http://127.0.0.1:8765/)

# Bundle every cached replay into one offline HTML (anonymizes names to Pilot 1 / Pilot 2 at build time)
python3 tools/build_standalone.py --all
```

To embed a specific subset of demos instead of `--all`, update `BUNDLED_REPLAYS` and `BUNDLE_TITLES` at the top of `tools/build_standalone.py`.

## Running Tests

| Suite | Command | Requirements |
| --- | --- | --- |
| JS unit tests | `node --test tests/*.test.mjs` | Node 18+ (runs out of the box) |
| Python tests | `pytest tests/ -q` | `lz4`, `pytest`; cache-pinned tests require a populated `cache/` (see Privacy note for `tests/real_names.txt`) |
| Browser E2E | `python3 tests/cdp_harness.py --port 8765` (own headless Chromium) or `--attach --cdp-port 9333` (a browser you started with `--remote-debugging-port=9333`) | Running `serve.py`, `websockets`, `chromium`, plus corpus replay fixtures (`replay1`, `replay116`, `replay157`, `replay192`, `replay194`) |

## Making Changes & Extending the App

- **Adding or tuning a coaching finding:** Add one entry to `FINDINGS` in `src/findings.js` (severity, topic, impact, headline, what / why / fix, `cite`, `ev`, `drill`) and emit its id with the numbers it needs from `src/tactics.js` (moments) or `turnFindings()` in `src/doctrine-engine.js` (whole phases). Cards, ranking, the match debrief and trends pick it up from there. Thresholds and replay evidence belong in `src/game-numbers.js`; a number never carries a manual page unless the manual prints that number, and findings without replay evidence are tagged "doctrine only". If a finding teaches the same lesson as another, add it to `HABIT` in `src/debrief.js`. `engine/` is a frozen reference and does not need the change.
- **Adding a Display option:** Add the default to `SETTINGS` in `src/settings.js` and its label to `GROUPS` in `src/display.js`; toggles repaint a paused scene through the `vfm-settings-trail` event and are remembered.
- **Adding a new ES module in `src/`:** Add it to `ORDER` in `tools/build_standalone.py` (dependencies before dependents, `app.js` always last), and to the copy lists of the tests that import it from a temp folder. Only functions may be imported from a module that comes later in `ORDER`; shared values live in a leaf such as `state.js`. The build stops with a message if either rule is broken.
- **Styling:** All CSS is in `src/index.html`; the build copies that block and the `#app` markup, so dev and standalone cannot drift. Text from replay files goes in through `textContent` (`h()` in `src/ui.js`), never as markup.
- **Boot block:** Keep the `// E1 boot` comment block at the bottom of `src/app.js` intact—the bundler strips it via `TRAIL_BOOT` and fails loudly if the marker drifts.
- **Schema versions:**
  - **Cache JSON (`schema: 1` in `tools/debrief_json.py`):** Only bump if raw telemetry/ledger fields change, then re-run `tools/export.py --force`.
  - **Computed timeline (`TIMELINE_SCHEMA`, now 12, in `src/doctrine-engine.js`):** Bump it whenever `regime.js`, `tactics.js`, `findings.js` or `doctrine-engine.js` changes what is computed so older cached timelines automatically recompute on load.

## Re-measuring the Numbers After Adding Replays

Every statistic the coach quotes is in `src/game-numbers.js` and comes out of one script, which uses the app's own geometry and detectors:

```sh
./.venv/bin/python tools/export.py          # new replays -> cache/
node tools/measure_numbers.mjs              # stated vs measured; exit 1 if anything differs
node tools/measure_numbers.mjs --write      # put the measured values into src/game-numbers.js
```

- After `--write`, run it again. The last block checks what the advice says in words ("about twice", "no clear effect"); if a line there says `DIFF`, change the sentence in `src/findings.js`, `coach.js` or `debrief.js`, or drop the claim. The counts and speed ranges in `../README.md` are edited by hand.
- A duel is a replay with exactly two pilots, the rule that switches coaching on; a recording saved twice under different names counts once. `corpus_stats.py` also asks for `playersPerTeam == 1`, counts copies and matches hits to bursts differently, so its counts and rates differ a little; the coaching does not use them.
- The figures are links, not proof of cause. The thresholds were chosen on the same replays, and one pilot flies in all of them.

## Privacy & Excluded Files

- **`cache/` and raw `.vrb`/`.vri` replays are excluded** from this repo because they contain real player callsigns. The four demos embedded in `../index.html` are recursively scrubbed to `Pilot 1`, `Pilot 2` and so on at build time by `_anonymize()` in `tools/build_standalone.py`.
- `tests/test_standalone.py`'s anonymization check reads callsigns from a local, uncommitted `tests/real_names.txt` file (one name per line).
- Reference manuals (Shaw / AT-38B PDFs) are excluded for copyright; rule citations reference verified chapter/page numbers only (`engine/at38_sections.txt` contains a short public-domain USAF excerpt).
## Development

Replays and the source manuals are not committed. Put your `.vrb`/`.vri` files in `Replays/` at the repo root (or set `VFM_REPLAYS`). All commands run from `replay-debrief/`:

```sh
python3 -m venv .venv && ./.venv/bin/pip install -r tools/requirements.txt
./.venv/bin/python tools/export.py              # Replays/ -> cache/
node --test tests/*.mjs                         # JS tests (corpus tests skip without replays)
./.venv/bin/python -m pytest tests -q
python3 tools/serve.py                          # dev server on src/
python3 tools/build_standalone.py --out ../index.html   # rebuild the published page
```
