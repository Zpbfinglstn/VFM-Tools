import { SETTINGS } from './settings.js';

// F3c: perspective selection (Dave item 7 — "choose from which perspective the
// player is and bandit is… switched mid replay"). Pure state module: which
// keyframe track is SELF (blue, cockpit viewpoint, SELF marker) vs BANDIT (red).
// Render modules (render/overlays/cockpit) read getPerspective()/sideLabels() and
// re-center; app.js stays FROZEN — the size-budget answer (no app.js split, the
// 300 ceiling preserved). Node-testable: no DOM, no app import (no ESM cycle).
const KEYS = ['dave', 'opponent']; // renderable keyframe tracks (the toCacheShape pair)

let pers = { self: 'dave', bandit: 'opponent' }; // default = engine pair (dave = SELF)

// v16.5 (Gemini spec): MULTI-AIRCRAFT mode — data.allTracks carries every aircraft
// (keys 'dave'/'opponent' for the engine pair + 'p<eid>' for the rest). The View-as
// selector lists all of them; BANDIT is not a fixed pair member but the NEAREST
// HOSTILE at the playhead (resolveBandit). 1v1 replays are untouched: isMulti is
// false and every branch below short-circuits to the legacy pair behavior.
export function isMulti(data) {
  return !!(data && data.allTracks && data.allTracks.length > 2);
}

export function trackByKey(data, k) {
  const at = data && data.allTracks;
  if (!at) return null;
  for (const t of at) if (t.key === k) return t;
  return null;
}

// v16.5.1: allTracks rows are metadata ({key,eid,label,team,n_kfs}) — build_standalone
// stores motion in data.keyframes[tr.key]; the upload path carries tr.kfs. trackKfs
// reads BOTH shapes, so resolveBandit/drawContacts stop seeing undefined kfs (the
// v16.5 null-bandit bug: cached lobbies resolved no bandit at all).
export function trackKfs(data, tr) {
  if (!tr) return [];
  if (Array.isArray(tr.kfs) && tr.kfs.length) return tr.kfs;
  const kf = data && data.keyframes;
  return (kf && Array.isArray(kf[tr.key])) ? kf[tr.key] : [];
}

// v16.5.1: hide dead/despawned players in multi-aircraft lobbies so corpses don't
// stay frozen on the map or get selected as active bandits. False when t is outside
// the track's keyframe window, inside a >3.0 s respawn gap, or >2.0 s after a lethal
// gun-ledger kill with no respawn segment after it.
export function isTrackActive(data, tr, kfs, t) {
  const rows = kfs || trackKfs(data, tr);
  if (!rows || !rows.length) return false;
  const t0 = rows[0][0], t1 = rows[rows.length - 1][0];
  if (t < t0 - 0.1 || t > t1 + 0.5) return false;
  // Respawn gap check (> 3.0 s gap between bracketing keyframes = dead waiting to respawn)
  let lo = 0, hi = rows.length - 1;
  if (t > t0 && t < t1) {
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (rows[m][0] <= t) lo = m; else hi = m; }
    if (rows[lo + 1][0] - rows[lo][0] > 3.0 && t > rows[lo][0] + 0.5) return false;
  }
  // Lethal kill check: if victim died at kt and has no respawn segment after kt
  const lbl = String((tr && tr.label) || '').trim().toLowerCase();
  if (lbl && data && data.ledger && Array.isArray(data.ledger.gun_kills)) {
    for (const gk of data.ledger.gun_kills) {
      if (String(gk.victim || '').trim().toLowerCase() === lbl && t > gk.t + 2.0) {
        // Check if track has a respawn gap after gk.t
        let respawned = false;
        for (let i = 1; i < rows.length; i++) {
          if (rows[i][0] > gk.t && rows[i][0] - rows[i - 1][0] > 3.0 && t >= rows[i][0]) {
            respawned = true; break;
          }
        }
        if (!respawned) return false;
      }
    }
  }
  return true;
}

function nearestKfPos(kfs, t) { // [x,y,z] at the keyframe nearest t (binary search)
  if (!kfs || !kfs.length) return null;
  let lo = 0, hi = kfs.length - 1;
  if (t <= kfs[0][0]) return [kfs[0][1], kfs[0][2], kfs[0][3]];
  if (t >= kfs[hi][0]) return [kfs[hi][1], kfs[hi][2], kfs[hi][3]];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (kfs[m][0] <= t) lo = m; else hi = m; }
  return [kfs[lo][1], kfs[lo][2], kfs[lo][3]];
}

export function resolveBandit(data, t) {
  // The BANDIT track key: 1v1 -> the fixed pair partner; multi -> the nearest
  // LIVING HOSTILE aircraft at t (teams from allTracks; same-team = friendly, skipped).
  // v16.5.1: keyframes via trackKfs (allTracks rows carry no .kfs in the cache shape —
  // the old tr.kfs reads skipped EVERY track and returned null, so sideLabels/cockpit
  // lost the bandit entirely). v16.5.2 §A ladder: hostile+active only; the
  // any+active pass runs ONLY when the lobby has no hostile team at all; when a
  // hostile team exists but every hostile is dead -> null (never a friendly).
  if (!isMulti(data)) return pers.bandit;
  const selfTr = trackByKey(data, pers.self);
  const selfKfs = trackKfs(data, selfTr);
  const selfPos = selfKfs.length ? nearestKfPos(selfKfs, t) : null;
  let best = null, bestD = Infinity;
  const consider = (tr, hostileOnly, activeOnly) => {
    if (tr.key === pers.self) return;
    const kfs = trackKfs(data, tr);
    if (!kfs.length) return;
    if (activeOnly && !isTrackActive(data, tr, kfs, t)) return;
    if (hostileOnly && !(selfTr && selfTr.team != null && tr.team != null
        && String(tr.team) !== String(selfTr.team))) return;
    const p = nearestKfPos(kfs, t);
    if (!p) return;
    const d = selfPos ? Math.hypot(p[0] - selfPos[0], p[1] - selfPos[1], p[2] - selfPos[2])
                      : (tr.eid || 0);
    if (d < bestD) { bestD = d; best = tr; }
  };
  // v16.5.2 §A: never paint a FRIENDLY as BANDIT — hostiles all dead -> null
  // (cockpit renders ownship-only; callers null-check g.banditKey / sl.bandit).
  const hasHostileTeam = !!(selfTr && selfTr.team != null && data.allTracks.some(
    tr => tr.key !== pers.self && tr.team != null && String(tr.team) !== String(selfTr.team)
  ));
  for (const tr of data.allTracks) consider(tr, true, true);
  if (!best && !hasHostileTeam) {
    for (const tr of data.allTracks) consider(tr, false, true);
  }
  return best ? best.key : (hasHostileTeam ? null : pers.bandit);
}

// F4-ii micro: onChange subscription (Condition 2). doctrine-engine.js subscribes
// ONE-DIRECTIONALLY to rebuild doctrine for the chosen pair; perspective stays pure
// (no doctrine-engine import -> no ESM cycle). Callback fires inside setPerspective so
// the rebuild lands before the caller's render().
// v8 §1.1: LISTENER ARRAY — a single callback slot let LESSONS.initLessons() overwrite
// DOCTRINE_ENGINE's rebuild subscription, so View-as flips never recomputed Coach/Lessons.
// Registration order is preserved: doctrine-engine registers first (module load), so the
// timeline rebuild lands before LESSONS' overlay rebuild.
const listeners = [];
export function onPerspectiveChange(cb) { listeners.push(cb); }

export function labelFor(data, k) {
  // v16.5.3: null key = no bandit (multi lobby, all hostiles dead) — empty
  // string; the old fall-through printed the stale opp_label ('6' ghost badge).
  if (k == null) return '';
  // v5 phase 3: display-only anonymization for user uploads (bundled replays
  // are pre-sanitized at build time); internal track keys never change.
  // v16.5: multi-aircraft — Pilot N by allTracks order (dave first).
  if (SETTINGS.anonymizeNames) {
    if (isMulti(data)) {
      const i = data.allTracks.findIndex(t => t.key === k);
      return 'Pilot ' + (i >= 0 ? i + 1 : (k === 'dave' ? 1 : 2));
    }
    return k === 'dave' ? 'Pilot 1' : 'Pilot 2';
  }
  // v16.5.1: in multi-aircraft lobbies, resolve every key ('dave', 'p0', 'p2', ...)
  // from data.allTracks so the selector never falls through to '15' / 'opponent'
  // (header.opp_label was the stray track in r157 — every pilot displayed as it).
  if (isMulti(data)) {
    const at = trackByKey(data, k);
    if (at && at.label) return at.label;
  }
  // display label for a track key: cache carries tracks.{k}.label; the raw-.vrb
  // upload path carries header labels (upload.js toCacheShape). Honest fallback: the key.
  const hl = ((data && data.timeline) || {}).header || {};
  const tr = (data && data.tracks) || {};
  if (k === 'dave') return (tr.dave && tr.dave.label) || hl.dave_label || 'dave';
  return (tr.opponent && tr.opponent.label) || hl.opp_label || 'opponent';
}

export function getPerspective() { return { self: pers.self, bandit: pers.bandit }; }

export function setPerspective(selfKey, allowed) {
  // Flip which track is SELF. Rejects anything outside the allowed ids (the
  // selector's listPlayers entries), so the viewpoint can never point at a track
  // with no keyframes. v16.5: multi-aircraft lists every aircraft; bandit resolves
  // dynamically (resolveBandit) instead of being pinned to a pair partner.
  const ok = (allowed && allowed.length) ? allowed : KEYS;
  if (ok.indexOf(selfKey) < 0) return false;
  const multi = ok.some(k => KEYS.indexOf(k) < 0);
  pers = { self: selfKey, bandit: multi ? null : (selfKey === 'dave' ? 'opponent' : 'dave') };
  if (typeof window !== 'undefined') window.__vfmPerspective = { self: pers.self, bandit: pers.bandit };
  for (const cb of listeners) cb(pers);
  return true;
}

export function listPlayers(data) {
  // Honest availability (spec F3c): the selector lists the tracks that actually
  // RENDER. v16.5: multi-aircraft replays list EVERY aircraft (allTracks);
  // 1v1 keeps the dave/opponent pair.
  if (isMulti(data))
    return data.allTracks.map(t => ({ id: t.key, name: labelFor(data, t.key), team: t.team }));
  return KEYS.map(k => ({ id: k, name: labelFor(data, k) }));
}

export function sideLabels(data, t) {
  // {self, bandit, selfLabel, banditLabel} — track keys + resolved display labels for
  // the current perspective. The single source render/overlays use to re-center colors
  // and SELF/BANDIT roles, so no module re-derives the label mapping.
  // v16.5: multi-aircraft — bandit = nearest hostile at t (resolveBandit).
  const bk = isMulti(data) ? resolveBandit(data, t == null ? 0 : t) : pers.bandit;
  const selfTr = isMulti(data) ? trackByKey(data, pers.self) : null;
  const banditTr = isMulti(data) ? trackByKey(data, bk) : null;
  return { self: pers.self, bandit: bk,
           selfLabel: labelFor(data, pers.self), banditLabel: labelFor(data, bk),
           selfTeam: selfTr ? selfTr.team : null,
           banditTeam: banditTr ? banditTr.team : null };
}

export function rawSideLabels(data, t) {
  // v8 §1.2: REAL track/header labels (anonymization NOT applied) — for matching data
  // fields keyed by shooter name (OVERLAYS tracers, DOCTRINE event markers) when
  // SETTINGS.anonymizeNames is ON and display labels would never match.
  // v16.5: multi-aircraft — allTracks labels (bandit = nearest hostile at t).
  const hl = ((data && data.timeline) || {}).header || {};
  const tr = (data && data.tracks) || {};
  if (isMulti(data)) {
    const bk = resolveBandit(data, t == null ? 0 : t);
    const raw = k => { const a = trackByKey(data, k); return a ? a.label : k; };
    return { self: pers.self, bandit: bk,
             selfLabel: raw(pers.self), banditLabel: raw(bk) };
  }
  const raw = k => (k === 'dave'
    ? (tr.dave && tr.dave.label) || hl.dave_label || 'dave'
    : (tr.opponent && tr.opponent.label) || hl.opp_label || 'opponent');
  return { self: pers.self, bandit: pers.bandit,
           selfLabel: raw(pers.self), banditLabel: raw(pers.bandit) };
}