# Lesson Portion — Final Validation Report

**Date:** 2026-12-14 · **Scope:** every 1v1 replay in `ui/cache` · **Method:** independent re-derivation of telemetry from raw keyframes + source-manual citation audit + manual walkthrough. Engine unchanged (validation only).

## Verdict

**The lesson portion is VALIDATED — substantially correct.** Every geometric number in every lesson is grounded in real telemetry (0 errors in 1,233 checks), all doctrine citations are sound, the per-player "2× per 1v1" requirement is confirmed, and the JS/Python engines agree. **One substantive issue found** (energy-comparison reference inconsistency, §F1) affecting ~10% of *energy* lessons at the margin; geometry, gun, scissors, and citation logic are clean.

---

## Scope

| | count |
|---|---|
| Cached replays | 247 |
| **1v1 replays (2 players) — audited** | **234** |
| Multiplayer — ignored per instruction | 13 (replay157=8p, 187=6p, 215=4p, 220=6p, 221=5p, …) |
| Segments | 4,368 |
| Lesson annotations | 3,238 (WARNING 1604, ERROR 515, OK 476, Rule-of-45s 390, Gun 232, Scissors 19, NOTE 2) |
| Transitions (verdicts) | 3,804 (694 with verdicts) |

---

## What was verified (evidence)

### 1. Per-player lessons — 2× per 1v1 — CONFIRMED
Each 1v1 yields **two** lesson sets: Dave's (the cache) and the opponent's (perspective re-run via `doctrine-engine.js buildTimeline(data,{self,bandit})`; `computeAndAttach` reads `getPerspective()`). Live demo on replay1: Dave view → *"energy disadvantage (Es −1354m)"*, *"Gun: high deflection (da=95°)"*; Opponent view → *"energy advantage (Es +1587m)"*, *"Rule of 45s…"*. The two differ (20 vs 19 annotations), each written from that player's frame with geometry recomputed. Test-suite corroboration: `annotation-parity-swapped` (JS bandit-as-self == live engine pair-swapped) passes.

### 2. Lesson-logic parity (JS ↔ Python) — CONFIRMED
`annotation-parity-247` (JS == cache across all 247) and `annotation-parity-live` (JS == live `regime.run()`+`debrief` on 7 edges) pass in the node suite (56/56). The standalone UI bakes the same engine, so what Dave sees == what was audited.

### 3. Cached telemetry stats — VALIDATED by independent re-derivation
Recomputed every segment's features from the **raw keyframes** (bypassing engine stats; `fwd(q)` + `da/oa/rng/spd/alt` per regime.py convention) and compared to the cached `stats`:

| stat | median dev | p95 | max |
|---|---|---|---|
| da (°) | 0.59 | 2.88 | 16.6 |
| oa (°) | 0.59 | 3.00 | 15.5 |
| spd (m/s) | 0.46 | 1.71 | 4.8 |
| rng (m) | 11.7 | 56.8 | 108 |
| alt (m) | 4.95 | 21.9 | 42.8 |

Residuals are interpolation/sampling noise at segment edges — **the stats are correct.**

### 4. Geometric lesson claims — 100% GROUNDED
Extracted the numeric claims from lesson text and checked against re-derived telemetry: **tail-presented (da/oa/rng) 688, Rule-of-45s (kt/ft/deg) 390, Gun (da) 155 — 1,233 checks, 0 mismatches.** Every angle, range, speed and altitude quoted in a lesson matches the flight data.

### 5. Doctrine citations — VERIFIED against source PDFs
- **AT-38B: all correct.** `ch3 Es`→CH3 Energy Maneuverability / Specific Energy §3-8 ✓; `p42`→Specific Power §3-9 ✓; `p51`→Rule of 45s §4-2 ✓; `p28`→pursuit curve ✓; `p68/p70`→defensive turn/reversal CH5 ✓; `ch5` ✓.
- **Shaw: defensible.** `[Shaw gunnery]` (deflection/gun content pp. 37/63/73/211/348-9), `[Shaw ch2]` (corner-speed/sustained-turn BFM pp. 68-141), `p144/p181` (energy/T-W advantage), `p161` (energy fight) — topic-level grounding is sound; phrasing is synthesis, not verbatim quotes (as intended).
- **Minor:** scissors cited `[AT-38B p75]`; the section map places scissors at p74 (off-by-one). Cosmetic.

### 6. Manual walkthrough (replay1, 26 segments, 6 lesson types)
Verified each lesson against re-derived telemetry: gun deflection (da=95°), bandit-behind geometry (da/oa/rng), 2-circle rate-fight speed warnings, scissors energy-bleed, Rule-of-45s — **all correctly grounded and doctrinally sound.** Energy *conclusions* directionally correct (see F1 for magnitude caveat).

---

## Findings

### F1 (substantive) — energy comparison uses an inconsistent reference
`regime.py:230-232` sets the opponent's energy from a **point sample at the segment midpoint** (`oi = O.at(tm)`), while Dave's side uses the **segment average** (`es(avg('alt'), avg('spd'))`). So `es_delta = Es(Dave avg) − Es(Opp midpoint)` — not like-for-like.

**Impact:** 369/1,197 energy claims (31%) differ >15% from a both-average reference; **127/1,197 (10.6%) would flip** the disadvantage/advantage call, and 118/127 of those are marginal (within 200 m of the −80/+120 threshold). Geometry/gun/scissors lessons are unaffected (they use segment averages consistently).

**Example:** replay1 [0.0–3.2s] claims "energy advantage (Es +151m)" from the midpoint, but the segment-average EsΔ is +29 m — below the +120 threshold, so the lesson should not fire. replay103 [13.0s] flips DISADV→NEUTRAL (opp midpoint 3704 m/243 m/s vs avg 3615 m/239 m/s).

**Recommendation:** use the same reference for both aircraft — segment-average opponent energy (most representative) at `regime.py:230-232`. One-line change; requires cache regeneration (234 replays) + test re-run. *Not applied — validation-only pass; happy to implement on your go.*

### F2 (minor) — scissors citation off-by-one
`[AT-38B p75]` vs section-map p74. Cosmetic; fix alongside F1 if desired.

---

## Bottom line
The lesson engine's **geometry, gun solution, scissors, speed warnings, and citations are accurate and well-grounded**; the per-player 2× requirement holds; JS/cache/live engines agree. The single refinement worth making is the **energy-reference consistency (F1)** — it only nudges marginal energy calls and does not affect the bulk of the lessons.

*Reproduce: `/opt/data/cache/scratch/verify_lessons.py` (stats + claim audit); walkthrough + perspective demo inline in session.*

---

## Resolution (fixes applied 2026-12-14, on Dave's go-ahead)

**F1 — FIXED.** Opponent energy reference changed from midpoint point-sample to **segment average** over [ts,te], matching Dave's segment-average side:
- `regime.py` — `bisect_left/right(O.t, ts/te)` segment-average of `O.spd`/`O.pos[:,1]` into ctx (was `O.at(tm)` midpoint).
- `ui/static/doctrine-engine.js` — mirrored scan over `O.t` (bisect_left/right equivalent) so JS↔Python parity holds.

**F2 — FIXED.** Scissors citation `[AT-38B p75]` → `[AT-38B p74]` (section map p74) in `doctrine.py` (×3) + `doctrine-engine.js` (×2).

**Cache regenerated** — `ui/export.py --force`: 247 exported, 0 errors.

**Gates green** — node 56/56 (incl. annotation-parity-247 / -live / -swapped), pytest 34/34, CDP 49/49.

**Re-verified** (`verify_lessons.py`):
- es_delta claim mismatches: **369 → 3** (the 3 are same-side sampling noise — no conclusion change).
- Systematic midpoint flips: **127 → 16**; the 16 are borderline threshold-boundary cases (claim vs re-derived differ by 3–32 m straddling ±120/−80) from verifier keyframe-interp vs engine native-track sampling resolution — not bias.
- Energy claims: 1197 → 1120 (marginal lessons that should not fire no longer do — e.g. replay1 [0.0s] "advantage +151m" correctly suppressed at segment-avg +29m).

Net: energy lessons now use a consistent both-segment-average reference; geometry/gun/scissors were already correct and are unchanged.
