import { SETTINGS } from './settings.js';

// F3c: perspective selection (Dave item 7 — "choose from which perspective the
// player is and bandit is… switched mid replay"). Pure state module: which
// keyframe track is SELF (blue, cockpit viewpoint, SELF marker) vs BANDIT (red).
// Render modules (render/overlays/cockpit) read getPerspective()/sideLabels() and
// re-center; app.js stays FROZEN — the size-budget answer (no app.js split, the
// 300 ceiling preserved). Node-testable: no DOM, no app import (no ESM cycle).
const KEYS = ['dave', 'opponent']; // renderable keyframe tracks (the toCacheShape pair)

let pers = { self: 'dave', bandit: 'opponent' }; // default = engine pair (dave = SELF)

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

function labelFor(data, k) {
  // v5 phase 3: display-only anonymization for user uploads (bundled replays
  // are pre-sanitized at build time); internal track keys never change.
  if (SETTINGS.anonymizeNames) return k === 'dave' ? 'Pilot 1' : 'Pilot 2';
  // display label for a track key: cache carries tracks.{k}.label; the raw-.vrb
  // upload path carries header labels (upload.js toCacheShape). Honest fallback: the key.
  const hl = ((data && data.timeline) || {}).header || {};
  const tr = (data && data.tracks) || {};
  if (k === 'dave') return (tr.dave && tr.dave.label) || hl.dave_label || 'dave';
  return (tr.opponent && tr.opponent.label) || hl.opp_label || 'opponent';
}

export function getPerspective() { return { self: pers.self, bandit: pers.bandit }; }

export function setPerspective(selfKey) {
  // Flip which track is SELF. Rejects anything but the two renderable keys, so the
  // selector can never point the viewpoint at a track with no keyframes.
  if (KEYS.indexOf(selfKey) < 0) return false;
  pers = { self: selfKey, bandit: selfKey === 'dave' ? 'opponent' : 'dave' };
  if (typeof window !== 'undefined') window.__vfmPerspective = { self: pers.self, bandit: pers.bandit };
  for (const cb of listeners) cb(pers);
  return true;
}

export function listPlayers(data) {
  // Honest availability (spec F3c): the selector lists the tracks that actually
  // RENDER — the keyframe pair the cache (and toCacheShape, for uploads) carries.
  // Both paths list the same dave/opponent pair; this reflects available data, not
  // a promise of every .vri track (per-player expansion beyond the pair is F4).
  return KEYS.map(k => ({ id: k, name: labelFor(data, k) }));
}

export function sideLabels(data) {
  // {self, bandit, selfLabel, banditLabel} — track keys + resolved display labels for
  // the current perspective. The single source render/overlays use to re-center colors
  // and SELF/BANDIT roles, so no module re-derives the label mapping.
  return { self: pers.self, bandit: pers.bandit,
           selfLabel: labelFor(data, pers.self), banditLabel: labelFor(data, pers.bandit) };
}

export function rawSideLabels(data) {
  // v8 §1.2: REAL track/header labels (anonymization NOT applied) — for matching data
  // fields keyed by shooter name (OVERLAYS tracers, DOCTRINE event markers) when
  // SETTINGS.anonymizeNames is ON and display labels would never match.
  const hl = ((data && data.timeline) || {}).header || {};
  const tr = (data && data.tracks) || {};
  const raw = k => (k === 'dave'
    ? (tr.dave && tr.dave.label) || hl.dave_label || 'dave'
    : (tr.opponent && tr.opponent.label) || hl.opp_label || 'opponent');
  return { self: pers.self, bandit: pers.bandit,
           selfLabel: raw(pers.self), banditLabel: raw(pers.bandit) };
}