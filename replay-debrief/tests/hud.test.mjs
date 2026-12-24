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
for (const m of ['hud.js', 'cockpit.js', 'render.js', 'radar.js', 'game-numbers.js', 'jetmodels.js', 'settings.js', 'perspective.js'])
  copyFileSync(join(HERE, '..', 'src', m), join(dir, m));
const { pullCue, funnelRadiusPx, N_MAX, hudLayout, lockCircle, drawHud } = await import(join(dir, 'hud.js'));
const { GUN, FOV_V_DEG, geometry, drawCockpit } = await import(join(dir, 'cockpit.js'));
const { GUN_LOAD, ROUNDS_PER_EVENT } = await import(join(dir, 'game-numbers.js'));

test('gun load: 500-round load, TWO rounds per recorded bullet event', () => {
  // measured from the owner's in-game video (v1.2.9 HUD cam): the counter falls at
  // 100 rounds/s while replays record 50 bullet events/s — see the evidence comment
  // in game-numbers.js. The old 250 (one round per event) halved the HUD counter.
  assert.equal(GUN_LOAD, 500);
  assert.equal(ROUNDS_PER_EVENT, 2);
});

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

const IDENT = [0, 0, 0, 1];
const pairAt = (x, y, z, q = IDENT) => ({ keyframes: { dave: [[0, 0, 3000, 0, 0, 0, 250, ...IDENT], [1, 0, 3000, 250, 0, 0, 250, ...IDENT]],
  opponent: [[0, x, 3000 + y, z, 0, 0, 250, ...q], [1, x, 3000 + y, z + 250, 0, 0, 250, ...q]] } });
const VIEW = { w: 1000, h: 700, fov: 50 };
function recorder() {   // canvas stand-in that keeps the text drawn and where
  const texts = [], rects = [], stack = []; let o = [0, 0];
  const ctx = new Proxy({ texts, rects, measureText: t => ({ width: t.length * 6 }), fillText(t, x, y) { texts.push({ t, x: x + o[0], y: y + o[1], font: this.font }); },
    save() { stack.push(o); }, restore() { o = stack.pop(); }, translate(x, y) { o = [o[0] + x, o[1] + y]; },
    strokeRect(...r) { rects.push(r); }, createLinearGradient: () => ({ addColorStop() {} }) },
  { get: (c, k) => (k in c ? c[k] : typeof k === 'string' ? () => {} : undefined), set: (c, k, v) => { c[k] = v; return true; } });
  return ctx;
}

test('lock circle: range clock (12,000 ft a turn), aspect caret, pinned with a cross off screen', () => {
  const L = hudLayout(VIEW), FT = 3.28084;
  let c = lockCircle(geometry(pairAt(0, 0, 3000 / FT), 0), VIEW, null, L);
  assert.ok(Math.abs(c.rangeDeg - 90) < 0.5, `3,000 ft = 3 o'clock, got ${c.rangeDeg}`);
  assert.ok(Math.abs(c.aspectDeg) < 1 && !c.off, 'tail-on target: caret at 12');
  c = lockCircle(geometry(pairAt(0, 0, 900, [0, 1, 0, 0]), 0), VIEW, null, L);
  assert.ok(Math.abs(Math.abs(c.aspectDeg) - 180) < 1, 'head-on target: caret at 6');
  c = lockCircle(geometry(pairAt(0, 0, 900, [0, Math.SQRT1_2, 0, Math.SQRT1_2]), 0), VIEW, null, L);
  assert.ok(Math.abs(c.aspectDeg - 90) < 1, 'flying to the right: caret at 3');
  c = lockCircle(geometry(pairAt(0, 1000, 900), 0), VIEW, null, L);   // 48 deg up: in the scan, off the view
  assert.ok(c.off && c.y >= c.r && c.y < 60 && Math.abs(c.x - 500) < 1, `pinned at the top, got ${c.x},${c.y}`);
  assert.equal(lockCircle(geometry(pairAt(0, 0, -900), 0), VIEW, null, L), null, 'no lock, no circle');
});

test('HUD text matches the game: mode word, rounds, no range number; fits a 400 px phone', () => {
  for (const view of [{ w: 400, h: 690, fov: 50 }, { w: 1440, h: 760, fov: 50 }]) {
    const ctx = recorder(), d = pairAt(0, 0, 900), L = hudLayout(view);
    drawHud(ctx, { g: geometry(d, 0), view, vo: null, rounds: 212 });
    const all = ctx.texts.map(o => o.t);
    for (const want of ['LOCK', 'GUN', '212', 'M', '\u03b1', '9843']) assert.ok(all.includes(want), `${want} missing from ${all}`);
    assert.ok(!all.some(t => /ft|RNG|CLS/i.test(t)), 'the game HUD shows no range');
    for (const o of ctx.texts) {
      const px = +o.font.match(/([\d.]+)px/)[1];
      assert.ok(px >= 10, `${o.t} at ${px}px`);
      if (Math.abs(o.x - view.w / 2) > 0.2 * L.S) assert.ok(o.x > 4 && o.x < view.w - 4, `${o.t} at x=${o.x}`);
    }
    const c2 = recorder(); drawHud(c2, { g: geometry(pairAt(0, 0, -900), 0), view, vo: null });
    assert.ok(c2.texts.some(o => o.t === 'VERT') && !c2.texts.some(o => o.t === 'LOCK'));
  }
});

test('cockpit draws no box or bracket round the bandit, and range only in the corner strip', () => {
  for (const data of [pairAt(0, 0, 900), pairAt(400, 0, 700)]) {   // locked, unlocked but in view
    const ctx = recorder();
    drawCockpit(ctx, data, 0, VIEW, null);
    assert.equal(ctx.rects.length, 0, 'no strokeRect');
    const range = ctx.texts.filter(o => / ft/.test(o.t));
    assert.equal(range.length, 1);
    assert.ok(range[0].x < 40 && range[0].y > VIEW.h * 0.85, 'range sits bottom-left');
  }
});
