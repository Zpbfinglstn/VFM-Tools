// node --test suite for hud.js (E4 step 2): pull-cue math, funnel envelope,
// and the drift guards the 19x tan-form lesson demands. Closure copy: hud +
// cockpit + render + jetmodels + settings (import chain, node auto-detects ESM).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'hud-'));
for (const m of ['hud.js', 'cockpit.js', 'render.js', 'jetmodels.js', 'settings.js', 'perspective.js'])
  copyFileSync(join(HERE, '..', 'static', m), join(dir, m));
const { pullCue, funnelRadiusPx, N_MAX } = await import(join(dir, 'hud.js'));
const { GUN, FOV_V_DEG } = await import(join(dir, 'cockpit.js'));

test('pullCue v9: GUN inside the envelope (gunOn short-circuits)', () => {
  assert.equal(pullCue({ vel: [0, 0, 300], da: 1.27, rng: 581, closure: 100,
                         ovel: [0, 0, 300], delta: [0, 0, 581], gunOn: true }), 'GUN');
});

test('pullCue v9: LEAD on a live forward-arc capture solution', () => {
  // v=300 (T16 corner 236.2) -> nAvail capped 9; losRate 0 (parallel velocities);
  // omegaAvail 0.2926 rad/s; tCap 2.99s < 3.5; rngAt 880-200*2.99 = 283 -> LEAD
  assert.equal(pullCue({ vel: [0, 0, 300], ovel: [0, 0, 300], delta: [0, 0, 880],
                         da: 40, rng: 880, closure: 200 }), 'LEAD');
});

test('pullCue v9: defensive dead-six (da 170) is hidden, never PULL: YES', () => {
  assert.equal(pullCue({ vel: [0, 0, 300], ovel: [0, 0, -300], delta: [0, 0, 900],
                         da: 170, rng: 900, closure: -216 }), null);
});

test('pullCue v9: below the aerodynamic floor (nAvail < 1.5) is hidden', () => {
  // v=90 m/s (175 kt): 9*(90/236.2)^2 = 1.31 < 1.5 — the old constant-9G formula
  // lit YES here (the stall-speed bug); v9 hides it.
  assert.equal(pullCue({ vel: [0, 0, 90], ovel: [0, 0, 90], delta: [0, 0, 500],
                         da: 30, rng: 500, closure: 50 }), null);
});

test('pullCue v9: crossing LOS rate eats the margin (omegaNet <= 0.05)', () => {
  // ovel [0,300,0] vs delta [0,0,880]: |cross|/rng^2 = 0.341 > omegaAvail 0.293
  assert.equal(pullCue({ vel: [0, 0, 300], ovel: [0, 300, 0], delta: [0, 0, 880],
                         da: 40, rng: 880, closure: 200 }), null);
});

test('pullCue v9: nMax honored — 3g flips the same LEAD geometry to null', () => {
  const g = { vel: [0, 0, 300], ovel: [0, 0, 300], delta: [0, 0, 880],
              da: 40, rng: 880, closure: 200 };
  assert.equal(pullCue(g, { nMax: 9 }), 'LEAD');
  assert.equal(pullCue(g, { nMax: 3 }), null); // tCap 8.1s > 3.5
});

test('pullCue v9: degenerate inputs never throw (null, not NO)', () => {
  assert.equal(pullCue(null), null);
  assert.equal(pullCue({ vel: [0, 0, 0], da: 10, rng: 500, closure: 0 }), null);
  assert.equal(pullCue({ vel: [0, 0, 300], da: 10, rng: 0, closure: 0 }), null);
  assert.equal(pullCue({ da: 10, rng: 500 }), null);            // no vel key
  assert.equal(pullCue({ vel: [0, 0, 300], da: 10, rng: 500 }), null); // no closure
});

test('funnel radius rides the imported envelope (GUN + FOV, no re-typed 45)', () => {
  assert.equal(GUN.ASPECT_LIMIT_DEG, 45); // constant guard
  const r = funnelRadiusPx({ w: 1600, h: 900 });
  const f = 450 / Math.tan((FOV_V_DEG / 2) / (180 / Math.PI)); // v4: structural — rides FOV_V_DEG
  assert.ok(Math.abs(r - f * Math.tan(GUN.ASPECT_LIMIT_DEG / (180 / Math.PI))) < 1e-9);
});

test('N_MAX = 9 (public F-16C FBW limit — the one new E4 constant)', () => {
  assert.equal(N_MAX, 9);
});