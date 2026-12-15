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
| `src/` | 18 zero-dependency ES modules (`app.js`, `render.js`, `cockpit.js`, `hud.js`, `overlays.js`, `energy.js`, `controls.js`, `help.js`, `lessons.js`, `coach.js`, `doctrine.js`, `doctrine-engine.js`, `regime.js`, `perspective.js`, `settings.js`, `upload.js`, `vrbparse.js`, `jetmodels.js`), dev shell (`index.html`), and embedded UI artwork in `assets/` (`hero`, `emblem`, `dropzone`). |
| `tools/` | `serve.py` (zero-dependency dev server), `build_standalone.py` (single-file HTML packer), `export.py` + `debrief_json.py` (`.vrb`/`.vri` → JSON cache pipeline), `requirements.txt`. All default paths resolve relative to this folder (`../src`, `../cache`, `../dist`). |
| `tests/` | Node unit tests (`*.test.mjs`), Python tests (`test_*.py`), `parity_oracle.py` (Python↔JS parity dumper), `cdp_harness.py` (50-case headless Chromium E2E harness), and `fixtures/sample_timeline.txt`. |
| `engine/` | Frozen Python reference engine (`vrb_parser.py`, `reconcile.py`, `regime.py`, `doctrine.py`, `review.py`, `vfm_replay_tool.py`), knowledge-base builder (`build_kb.py` → `doctrine_kb.json/.md`), analysis scripts (`crosscheck.py`, `perf.py`, `verify_lessons.py`), `sim_curves.json`, and `at38_sections.txt` (public-domain USAF excerpt). |
| `docs/` | Phased architecture & feature specs (`spec_phase1.md`–`spec_phase7.md`, `spec_phaseA.md`–`spec_phaseF4ii.md`), `LESSON_VALIDATION.md`, `UI_BUILD_PROMPT.md`, and `UI_IMPROVE_PROMPT.md`. |

## Architecture

```text
Raw .vrb / .vri replays (dropped in browser OR batch-exported locally)
   │
   ├─ Browser path (standalone & ?upload=1):
   │    src/vrbparse.js (LZ4 + binary parser) -> src/upload.js
   │
   └─ Dev cache path (optional, for corpus work):
        engine/ (frozen Python) -> tools/debrief_json.py -> tools/export.py -> cache/replays/*.json
                                                                                  │
   ┌──────────────────────────────────────────────────────────────────────────────┘
   v
src/ (18 ES modules, served by tools/serve.py in dev)
   ├── Core physics & analysis: regime.js (12-regime 3D classifier), doctrine-engine.js (46 BFM rules + timeline)
   ├── Coaching & UI copy:      coach.js (plain-English cards, live telemetry, advantage meter)
   ├── Views & overlays:        render.js, jetmodels.js, cockpit.js, hud.js, overlays.js, energy.js
   └── Shell & state:           app.js, controls.js, doctrine.js (Coach panel/scrubber), lessons.js,
                                perspective.js, settings.js, help.js, upload.js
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
| Headless E2E (50 cases) | `python3 tests/cdp_harness.py --port 8765` | Running `serve.py`, `websockets`, `chromium`, plus corpus replay fixtures (`replay1`, `replay116`, `replay157`, `replay192`, `replay194`) |

## Making Changes & Extending the App

- **Adding or tuning a BFM coaching rule:** Edit the rule logic in `src/doctrine-engine.js`, then wire its regex, impact score, and plain-English card in `src/coach.js` (`FINDING_RULES`, `IMPACT`, `CARDS`). You do **not** need to edit `engine/` unless you also want Python CLI parity.
- **Adding a Visuals toggle:** Add the default flag and checkbox label in `src/settings.js` (`SETTINGS`, `FIELDS`); toggles automatically trigger a paused repaint via the `vfm-settings-trail` event.
- **Adding a new ES module in `src/`:** Register it in both `MODULES` and `ORDER` in `tools/build_standalone.py` (dependencies before dependents, `app.js` always last). Keep the `// E1 boot` comment block at the bottom of `src/app.js` intact—the bundler strips it via `TRAIL_BOOT` and fails loudly if the marker drifts.
- **Schema versions:**
  - **Cache JSON (`schema: 1` in `tools/debrief_json.py`):** Only bump if raw telemetry/ledger fields change, then re-run `tools/export.py --force`.
  - **Computed timeline (`schema: 10` in `src/doctrine-engine.js`, `src/upload.js`, `src/app.js`):** Bump whenever `regime.js` or `doctrine-engine.js` changes so older cached timelines automatically recompute on load.

## Privacy & Excluded Files

- **`cache/` and raw `.vrb`/`.vri` replays are excluded** from this repo because they contain real player callsigns. The three demos embedded in `../index.html` are recursively scrubbed to `Pilot 1` / `Pilot 2` at build time by `_anonymize()` in `tools/build_standalone.py`.
- `tests/test_standalone.py`'s anonymization check reads callsigns from a local, uncommitted `tests/real_names.txt` file (one name per line).
- Reference manuals (Shaw / AT-38B PDFs) are excluded for copyright; rule citations reference verified chapter/page numbers only (`engine/at38_sections.txt` contains a short public-domain USAF excerpt).