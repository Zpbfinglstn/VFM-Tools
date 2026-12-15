# Spec — Phase 1: Data Layer (JSON cache export over the 247-replay corpus)

## Phase list (total_phases: 6)

1. **Data layer** — resumable batch export of debrief data to a per-replay JSON cache + validation hooks (THIS SPEC)
2. **Replay viewer** — static server + 3D canvas track render + scrub (custom lightweight 3D projection renderer on HTML5 canvas, zero external JS deps)
3. **Playback** — speed control (slow→fast) + smooth keyframe interpolation (pos lerp, quat slerp) in a rAF loop
4. **Controls** — keyboard + mouse + step mode with smooth transitions between steps
5. **Doctrine overlay** — render cached timeline annotations (mistake/verdict/recommendation + cited passage) + ATA/AA posture per segment
6. **Polish** — responsive scaling (no fixed pixels), UX pass, screenshot-verified

Rationale for keeping the user's 6 slices: each is independently testable, and phases 2-6 consume
only the phase-1 cache (the UI **never** calls the engine — one `debrief()` ≈ 20s measured).
Phase 1 carries the resumability + format-drift validation the judge requires; phases 2/3/6 are
visual and require screenshot artifacts at review.

---

## Overview

The engine is frozen. `regime.debrief()` returns a **text string** (verified at regime.py:261-265),
not a structured dict — so route (a) is formalized here: a new `ui/` package outside the engine
imports `reconcile.reconcile()` (ledger dict), `regime.run()` (deterministic timeline text), and
`vrb_parser.parse()` (raw tracks/events), and assembles them into one idempotent, JSON-safe
per-replay cache file. A batch harness exports all 247 replays in parallel with skip-if-exists
resumability, atomic writes, and per-replay validation against `.vri` ground truth. Format drift in
the engine's text output raises `FormatDriftError` — it is never silently cached.

## File Structure

```
ui/
  export.py               # batch harness: CLI, workers, resume, index, validation   (~230 lines)
  debrief_json.py         # per-replay JSON builder: timeline text parse, ledger
                          #   sanitize, track/keyframe/bullet extraction             (~220 lines)
  tests/
    __init__.py
    fixtures/
      sample_timeline.txt # verbatim run() output for replay194 (checked in; engine is deterministic)
    test_debrief_json.py  # parser unit tests + 1 slow integration test on replay194 (~150 lines)
    test_export.py        # export_one/resume/validate/index tests                   (~130 lines)
  cache/                  # GENERATED — gitignored (add `ui/cache/` to .gitignore)
    index.json
    replays/replayN.json  # one per replay, atomic write
    errors.json           # only written when a replay fails
.gitignore                # add: ui/cache/
ui/requirements.txt       # lz4==4.4.5 (project .venv convention; .venv/ already gitignored)
```

Module boundary rule: 2 non-test files (`export.py`, `debrief_json.py`), `debrief_json.py` knows
nothing about the corpus/CLI; `export.py` knows nothing about parsing.

### Cache layout

`ui/cache/index.json`:
```json
{"schema": 1, "generated": "<iso8601>", "count": 247, "replays": [
  {"name": "replay194", "duration": 132, "mapIdx": 3, "winner": "Bravo",
   "dave": {"kills": 0, "deaths": 2, "vehicle": 1},
   "counts_balanced": true, "flags": "1 death(s) with no damage cluster (crash/gap)"}
]}
```
(index entries read from `.vri` only — cheap; `flags` from the ledger's unlogged/mismatch fields.)

`ui/cache/replays/replayN.json` (schema 1):
```json
{
  "schema": 1, "name": "replay194",
  "ledger": {"players": {...}, "winner": "...", "mapIdx": 3, "duration": 132.0,
             "gun_kills": [...], "confirmed": [...], "clusters": [...],
             "deaths_ledger": [...], "kills_ledger": [...], "nonlethal": [...],
             "total_deaths": 2, "total_kills": 2, "counts_balanced": true},
  "timeline": {
    "header": {"dave_label": "Dave", "opp_label": "CDRM13-DFC",
               "dave_kfs": 396, "opp_kfs": 396, "end_t": 131.0},
    "segments": [{"start": 12.3, "end": 45.6, "regime": "2-CIRCLE (separate centres)",
                  "stats": {"spd_ms": 380, "spd_kt": 739, "alt": 3050, "rng": 900,
                            "da": 25, "oa": 10, "turn": 8.2, "oturn": -7.9, "pr": 1.1, "roll": 12},
                  "annotations": [">> ...cited passage..."], "posture": "DEFENSE — ..."}],
    "transitions": [{"t": 45.6, "from": "2-CIRCLE (separate centres)", "to": "TRANSIT",
                     "cause": "range opened 800m; ...", "verdict": "..."}]
  },
  "tracks": {"dave": {"eid": 0, "label": "Dave", "n_kfs": 396},
             "opponent": {"eid": 1, "label": "CDRM13-DFC", "n_kfs": 396}},
  "keyframes": {"dave": [[t, x, y, z, vx, vy, vz, qx, qy, qz, qw], ...],
                "opponent": [[...], ...]},
  "bullets": [{"t": 80.5, "pos": [x, y, z], "vel": [x, y, z], "shooter": "CDRM13-DFC"}]
}
```
Rounding (size control; measured 37 MB corpus total — judge Issue 4 correction): t→2dp, pos/vel→1dp, quat→3dp.
Ledger = `reconcile.reconcile()` dict with tuples→lists and non-JSON types coerced
(`clusters[].times` are floats; `confirmed[].cluster` nested dict stays).

## API Contracts

### `ui/debrief_json.py`

```python
class FormatDriftError(Exception): ...
    """Raised when run() text contains a non-empty line no parse rule consumes.
    Never cache silently — fail the export for that replay."""

def parse_timeline(text: str) -> dict:
    """Parse regime.run() output -> {"header", "segments", "transitions"}.
    Raises FormatDriftError (with the offending line + line no) on unmatched
    non-empty lines; raises ValueError if the header ('=== REGIME REVIEW:') or
    the '--- REGIME TIMELINE' marker is missing, or text starts with 'ERROR:'."""

def sanitize_ledger(rep: dict) -> dict:
    """reconcile.reconcile() dict -> JSON-safe copy (tuples->lists, drop 'vrb'
    path, keep every other key verbatim). Raises TypeError on non-serializable
    leftovers (fail loud, don't silently drop)."""

def extract_tracks(res: dict, dave_label: str, opp_label: str) -> dict:
    """parse() result -> {"tracks", "keyframes", "bullets"} with rounded arrays.
    Bullet 'shooter' = nearest-muzzle heuristic (same rule as regime.py:166):
    compare dist(bullet.pos, dave.pos@t) vs dist(bullet.pos, opp.pos@t).
    Raises KeyError if a label has no matching track meta."""

def build(vrb_path: str) -> dict:
    """Full schema-1 per-replay dict. Calls reconcile(), regime.run(), parse()
    once each. Raises FormatDriftError / ValueError / KeyError."""
```

Timeline text parse rules (exact, from regime.py:171-257 — fixture-verified):
- line 0 `=== REGIME REVIEW: <name> ===`; line 1 `<D> vs <O> | <n>/<n> kfs | t=<int>s`
- `--- REGIME TIMELINE (flight changes annotated) ---`
- segment: `^  \[\s*([\d.]+)-\s*([\d.]+)s \| ...` — capture start, end; regime = rest of line
- stats: `^      spd=(\d+)m/s\((\d+)kt\) alt=(\d+)m rng=(\d+)m aspect=(-?\d+)/(-?\d+) turn=([+-][\d.]+) oturn=([+-][\d.]+) pr=([+-][\d.]+) roll=([+-]\d+)`
- annotation: `^      >> (.*)$`
- posture: `^      posture: (.*)$`
- transition: `^  -> TRANSITION (.+) => (.+) @ ([\d.]+)s: (.*)$`; an immediately following
  `^      (?!>>|posture:)` line is its `verdict`
- blank lines skipped; anything else unmatched → `FormatDriftError`
(State machine: segments/stats/annotations/posture attach to the current segment;
transition + optional verdict append to `transitions`.)

### `ui/export.py`

```python
def validate_ledger(rep: dict, vri: dict) -> list[str]:
    """Ground-truth check, returns list of violations (empty = pass):
    total_deaths == sum(p.deaths for p in vri.players), same for kills,
    counts_balanced == (total_deaths == total_kills),
    len(confirmed) == len(gun_kills)."""

def export_one(vrb_path: str, cache_dir: str, force: bool = False) -> str:
    """-> "ok" | "skipped" | "error:<msg>". Skips when
    cache_dir/replays/<name>.json exists with schema==1 and not force.
    Writes via tmp file + os.replace (atomic — a killed worker never leaves a
    partial cache entry). Runs validate_ledger BEFORE writing; violations are
    an error, not cached. FormatDriftError propagates as error:<msg>."""

def build_index(cache_dir: str, replays_dir: str) -> dict:
    """Scan all .vrb in replays_dir + .vri metadata + cache presence -> index
    dict (schema 1). Idempotent; runs last and via --index-only."""

def main(argv=None) -> int:
    """CLI: --replays DIR --cache DIR --workers N --force --only a,b,c
    --index-only --limit N. Parallel: ProcessPoolExecutor(max_workers=min(N,
    os.cpu_count())), default N=8 (32-core box measured; ~20s/replay -> ~10
    min corpus). Per-replay failures isolated: appended to cache/errors.json
    {name: msg}, export continues. Exit 0 iff every replay exported+validated
    (or skipped) and no errors."""
```

## Implementation Plan — Phase 1: Data Layer

- **Step 1:** Scaffolding + venv convention
  - Files to create/modify: `.gitignore` (add `ui/cache/`), `ui/requirements.txt` (`lz4==4.4.5`), `ui/tests/__init__.py`
  - What to implement: create project `.venv` (`python3 -m venv .venv && .venv/bin/pip install -r ui/requirements.txt`); dirs `ui/`, `ui/tests/fixtures/`.
  - Acceptance: `.venv/bin/python -c "import lz4"` works; `git status` shows only intended new files.

- **Step 2:** `ui/debrief_json.py` — timeline parser + builders
  - Files to create: `ui/debrief_json.py`, `ui/tests/fixtures/sample_timeline.txt` (generate once from live `regime.run('/workspace/Replays/replay194.vrb')`, check in verbatim)
  - What to implement: `FormatDriftError`, `parse_timeline`, `sanitize_ledger`, `extract_tracks`, `build` per contracts above.
  - Acceptance: `parse_timeline(fixture)` yields 1 header + segments with every line consumed; a mutated fixture line (e.g. insert `      junk`) raises `FormatDriftError`; `build(replay194.vrb)` returns schema-1 dict with `ledger.total_deaths == 2`, `counts_balanced True`, confirmed kill CDRM13-DFC→Dave @ ≈80.8s.

- **Step 3:** `ui/export.py` — validation, atomic export, index, CLI
  - Files to create: `ui/export.py`
  - What to implement: `validate_ledger`, `export_one` (skip-if-exists + schema check + atomic replace), `build_index`, `main` with ProcessPoolExecutor, errors.json, exit codes.
  - Acceptance: `export_one` on replay194 twice → `"ok"` then `"skipped"`; tampered rep (kills changed) → `validate_ledger` returns ≥1 violation and nothing is written; `--index-only` produces index.json listing 247 replays with replay194 `dave: {kills:0, deaths:2, vehicle:1}` and replay89/90/91 `vehicle:2`.

- **Step 4:** Tests green
  - Files to create: `ui/tests/test_debrief_json.py`, `ui/tests/test_export.py`
  - What to implement: parser unit tests on fixture (all line types, drift detection, ERROR: header), schema tests on `build()` for replay194 (marked `@pytest.mark.slow`, ~25s), export lifecycle tests (ok/skip/force/validate/index), `--limit 3` smoke.
  - Acceptance: `.venv/bin/python -m pytest ui/tests -q` passes in < 90s.

- **Step 5:** Full-corpus export + ground-truth acceptance
  - Files to create: none (generates `ui/cache/`, gitignored)
  - What to implement: run `ui/export.py --workers 8` to completion (resumable if interrupted — rerun skips existing); then `--index-only`.
  - Acceptance: exit 0; `cache/errors.json` absent or `{}`; index `count == 247`; spot checks vs @hermes baseline: replay54 `counts_balanced: false` (MISMATCH), replay148: `.vri` has NO kill log message — the data-gap kill is unlogged, so `confirmed == []` and the gap lives in `kills_ledger` (killer unlogged=1) + `deaths_ledger` (victim unlogged=1) [corrected post-judge Issue 3; pending @hermes baseline confirmation], replay194 numbers as in Step 2. Hermes re-validates against `.vri` across the corpus.

## Constraints

- **Dependencies:** python3 stdlib + `lz4==4.4.5` only. No new packages. Engine modules (`reconcile`, `regime`, `vrb_parser`, `review`, `doctrine`) are imported read-only and never modified.
- **Error handling:** `FormatDriftError` fails the replay loudly (never cached); per-replay errors isolated to `errors.json` and never abort the batch; atomic writes (`tmp` + `os.replace`) make the cache crash-safe; validation runs before write, not after.
- **Resumability (judge requirement):** skip-if-exists keyed on `<name>.json` + `schema==1`; a batch killed at replay 180 resumes at 181 with zero rework; `--force` for intentional re-export.
- **Testing strategy:** fixture-driven parser tests (fast, no engine); one slow integration test on replay194; export lifecycle tests (ok/skip/force/validate/index); corpus acceptance = harness exit 0 + hermes's baseline edge cases. UI phases 2-6 read cache only — no test in this phase may invoke the engine except via `build()`/`export_one()` on ≤2 replays.
- **Label note:** Dave's `.vri` name is `"Dave"`; harness passes `dave_name='dave'` (regime.run lowercases labels, regime.py:130). `"CDRM13"` is his in-game handle; replay194's opponent is `"CDRM13-DFC"` — no special-casing.

## Phase Metadata
phase: 1
name: Data layer — JSON cache export
total_phases: 6
workspace: /workspace/vfm-replay