# Spec — Phase E1: Upload flow + in-browser .vrb parsing + 1v1 gate

## Overview

Launch no longer preloads anything: the app opens on an **upload screen** (no embedded corpus,
no hardcoded directory — Dave's privacy requirement, and it shrinks the standalone artifact
from ~33 MB to a few hundred KB). End users upload `.vrb` (+ optional `.vri`), parsed
**in-browser** by a vendored zero-dep LZ4 block decompressor + a JS port of `vrb_parser.py`
(incl. the int32 packed-quaternion delta fix — README §7 pitfall 1). A **1v1 gate** reads
entity count + `.vri` players: >2 players → render + telemetry still work, doctrine/lessons/
gun-envelope cue suppressed with a "MULTI-AIRCRAFT — analysis suppressed" badge (Dave's
fallback, per his item 1). Dev-server mode auto-loads from cache when data tags exist, so
the 27-case harness stays green untouched.

## Format decision (architect ruling on hermes's fork — Dave has veto)

End users have `.vrb` (+`.vri`), NOT engine cache JSON. Therefore:
- **`.vrb` upload = render + telemetry + visuals + cockpit-HUD experience** (items 2-5 all
  work — they are geometry/telemetry, not doctrine).
- **Doctrine/lessons require engine-processed data**: available via a secondary "Import
  processed debrief (.json)" option (cache JSON — Dave's own path) and suppressed on raw
  .vrb uploads. The full JS engine port (hermes's 247-replay diff project) is NOT specced
  this pass; if Dave wants doctrine for arbitrary .vrb files, it becomes a future phase he
  explicitly commissions. Tradeoff stated plainly to Dave in the handoff message.
- Vendored LZ4: public-domain block decompressor inlined into vrbparse.js (hermes's
  "inlining is vendoring" — ruled acceptable; zero external deps/URLs in the artifact).

## File Structure (2 real modules + ruled micro-changes + test infra)

```
ui/static/vrbparse.js        (~260, new)  vendored LZ4 block decompressor (~80) + parser port
                                          (~150, incl. int32 quat carry fix) + .vri merge;
                                          pure, node-importable; exports parseVrb(arrayBuffer)
ui/static/upload.js          (~150, new) upload screen DOM injection, file inputs, 1v1 gate,
                                          suppression badge, cache-JSON import path; leaf
ui/static/app.js             (+~15)      MICRO-CHANGE: boot = dataTagsPresent ? autoLoad : uploadScreen;
                                          parsed-.vrb -> same in-memory schema shape as cache
ui/build_standalone.py       (+~5)       MICRO-CHANGE: module list + standalone emits NO data tags
ui/tests/test_vrbparse.mjs   (new)       parser tests vs cache ground truth (node, fs)
ui/tests/cdp_harness.py      (+~25)      upload-flow cases; cap raised ~455 -> ~480
```
index.html/controls.js/render.js/doctrine.js/cockpit.js/lessons.js/help.js untouched.

## API Contracts

### `ui/static/vrbparse.js`
```js
export function parseVrb(arrayBuffer)
    // LZ4 block decompress (whole file, one block — vrb format) -> header -> motion tracks
    // -> events, ported 1:1 from vrb_parser.py (version check, entityType, meta label,
    // kf0 absolute / kf[i] delta with flags bits, QUAT: carry packed int32, add dquat
    // with wrap32, decode /127 — NEVER per-component). Custom tracks: stop at section
    // (engine parity — motion+events sufficient). 100% byte consumption assert.
    // -> {ver, tracks:[{eid,etype,meta,kfs:[[t,x,y,z,vx,vy,vz,qx,qy,qz,qw],...]]},
    //     events:[{tidx,t,pos,vel,...}], bytesConsumed, byteTotal}
    // Throws Error with message on bad version/LZ4 failure (upload UI shows it, no crash)
export function mergeVri(parsed, vriJson)
    // .vri players -> ledger-shape {players, kills/deaths per player, vehicle, winner};
    // entity count = motionTrackCount with meta labels; returns 1v1 flag + player count
```

### `ui/static/upload.js`
```js
export function initUpload()
    // injects launch screen when no data tags: title, two inputs —
    //   [Upload replay] accept=".vrb,.vri" multiple (vrb required, vri optional)
    //   [Import processed debrief (.json)] cache-schema file -> full analysis (dev/power path)
    // no preload, no directory picker this phase (File System Access API ruled out:
    // Chromium-only, fragile on file://; noted as future)
    // on .vrb(+.vri): parseVrb -> gate: players>2 -> badge "MULTI-AIRCRAFT — analysis
    //   suppressed" + doctrine/lessons/gun-cue hidden (render/telemetry/cockpit-HUD stay);
    //   players==2 -> full in-memory cache-shape data -> app proceeds (E2-E5 features work)
    // on cache JSON: schema-1 check -> proceed as today
    // errors (bad LZ4/version/no .vrb): visible message, return to upload screen
```

### `ui/tests/test_vrbparse.mjs` (node, fs — ground truth = phase-1 cache)
```
replay194 parity : parseVrb(fs vrb) kf counts == cache (396/426), first+last kf positions
                   within 1e-2, bullet count == cache bullets count (139), bytes 100%
quat integrity   : all quats |q|≈1 ±1e-3 (the int32-carry fix proof — per-component
                   decode would corrupt exactly this)
replay157 gate   : 8 tracks with meta -> mergeVri player count 8 -> 1v1 flag false
bad input        : truncated buffer / garbage -> Error thrown, no silent garbage
```

### `ui/tests/cdp_harness.py` — upload cases (dev mode auto-load keeps 27/27 green)
```
upload-screen    : standalone file:// artifact -> upload screen present, NO preloaded replay
upload-parse     : CDP DOM.setFileInputFiles replay194.vrb+.vri -> renders; __vfmCam/legend
                   hooks match cache-mode values for same t (parser parity at the UI level)
multi-ac-gate    : replay157.vrb -> badge present, doctrine panel hidden, lessons hidden,
                   render alive (no exceptions)
```

## Implementation Plan — Phase E1

- **Step 1:** vrbparse.js + test_vrbparse.mjs (LZ4 vendored, parser ported, quat fix).
  - Acceptance: node tests 4/4 groups green — replay194 parity vs cache, quat norms, 157
    gate count, bad-input throw. This is the phase's risk core; pixels come after parity.

- **Step 2:** upload.js + app.js boot micro-change + generator no-data-tags standalone.
  - Acceptance: artifact < 1 MB, opens on upload screen; .vrb+.vri upload renders replay194
    with hooks matching cache mode; cache-JSON import still gives full analysis; dev mode
    auto-load unchanged (27/27 harness re-green).

- **Step 3:** 3 upload harness cases (30 total, cap ~480) + visual lanes + UI_REVIEW.md.
  - Acceptance: harness 30/30 exit 0; standalone regen drift check; hermes screen lane
    (upload screen + parsed replay194 render + 157 badge, 1600×900) or file:// CDP fallback;
    judge CDP cross-check; handoff note to Dave re: doctrine-on-.vrb tradeoff.

## Constraints

- Zero external deps/URLs in artifact; LZ4 vendored inline (public domain, source noted in
  file header comment). Engine untouched; cache untouched (dev-mode regression path).
- Parser parity is the acceptance core: node tests compare against phase-1 cache ground
  truth, not against the parser's own output. Quat fix per README §7.1 — carry packed int32.
- Upload-only standalone: NO embedded replay data (privacy + size); doctrine/lessons on
  raw .vrb = suppressed (format decision above), full via cache-JSON import.
- 1v1 gate: players>2 suppresses doctrine/lessons/gun-envelope cue; render/telemetry/
  cockpit-HUD (E4) stay — Dave's "accept but don't offer the analysis portion".
- No directory picker this phase (ruled out: Chromium-only, file:// fragility) — file inputs
  only; noted as future enhancement if Dave's users need it.
- vrbparse.js ≤300/fns ≤80; upload.js ≤300; micro-changes noted; file:// safe (File API,
  no fetch for uploads).

## Phase Metadata
phase: E1
name: Upload flow + in-browser .vrb parsing + 1v1 gate
total_phases: 5   (review pass E1-E5; E1 = Dave's item 1)
workspace: /workspace/vfm-replay