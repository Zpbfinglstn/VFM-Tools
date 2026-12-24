// Phase A synthetic-geometry tests (judge gate #1 — math before pixels).
// Keyframe row = [t,x,y,z,vx,vy,vz,qx,qy,qz,qw]; quat (x,y,z,w), identity -> +z fwd.
import test from 'node:test';
import assert from 'node:assert';
import { geometry, gunGate, GUN, bankDeg } from '../src/cockpit.js';
import { setPerspective, getPerspective } from '../src/perspective.js';
import { TH } from '../src/game-numbers.js';
import { corpusTest, loadCache } from './paths.mjs';

const IDENT = [0, 0, 0, 1];   // identity quat -> fwd [0,0,1]
const YAW180 = [0, 1, 0, 0];  // -> fwd [0,0,-1] (verified in the head-on case)

test('head-on: da~0, oa~0, lead small, gun off (range)', () => {
  // the envelope is the measured 5,000 ft (1,524 m): the gate-off case sits just past it
  const data = { keyframes: {
    dave: [[0, 0, 0, 0, 0, 0, 50, ...IDENT]],
    opponent: [[0, 0, 0, 1600, 0, 0, -50, ...YAW180]] } };
  const g = geometry(data, 0);
  assert.ok(Math.abs(g.da) < 1, `da=${g.da}`);
  assert.ok(Math.abs(g.oa) < 1, `oa=${g.oa}`);
  assert.ok(g.lead < 5, `lead=${g.lead}`);
  assert.ok(!g.gunOn, 'rng 1600 > 1524 must gate off');
});

test('beam-90: da~90±2', () => {
  const data = { keyframes: {
    dave: [[0, 0, 0, 0, 0, 0, 50, ...IDENT]],
    opponent: [[0, 1000, 0, 0, 0, 0, 0, ...IDENT]] } };
  const g = geometry(data, 0);
  assert.ok(Math.abs(g.da - 90) < 2, `da=${g.da}`);
});

test('pursuit-lead: lead>3 and aim strictly beyond bandit pos', () => {
  const data = { keyframes: {
    dave: [[0, 0, 0, 0, 0, 0, 300, ...IDENT]],
    opponent: [[0, 0, 0, 800, 300, 0, 0, ...IDENT]] } };
  const g = geometry(data, 0);
  assert.ok(g.lead > 3, `lead=${g.lead}`);
  assert.ok(g.aim[0] > g.opp.pos[0], 'aim must lead the crossing bandit');
  // analytic check (v11: 1030 m/s relative muzzle) — lead_x = 300 * (800/Vm)
  const leadA = Math.atan2(300 * 800 / GUN.BULLET_MS, 800) * 180 / Math.PI;
  assert.ok(Math.abs(g.lead - leadA) < 1.2, `lead=${g.lead} expect~${leadA.toFixed(1)}`);
});

test('envelope gates: boundary determinism at the limits', () => {
  assert.equal(GUN.RANGE_M, Math.round(TH.GUN_EFFECTIVE_FT * 0.3048), 'HUD gun range = the coaching gun range');
  assert.ok(gunGate(1523, 44, 17), 'inside all limits -> ON');
  assert.ok(!gunGate(1525, 44, 17), 'range +1 over -> OFF');
  assert.ok(!gunGate(1523, 46, 17), 'aspect over 45 -> OFF');
  assert.ok(!gunGate(1523, 44, 19), 'lead over 18 -> OFF');
  assert.ok(gunGate(GUN.RANGE_M, GUN.ASPECT_LIMIT_DEG, GUN.LEAD_MAX_DEG),
            'exact limits inclusive (<=) -> ON');
});

test('degraded inputs never throw', () => {
  const dave0 = [0, 0, 0, 0, 0, 0, 50, ...IDENT];
  let g = geometry({ keyframes: { dave: [dave0], opponent: [] } }, 0);
  assert.ok(!g.banditVisible && !g.gunOn && g.opp === null, 'empty opp track');
  g = geometry({ keyframes: { dave: [dave0], opponent: [dave0] } }, 0);
  assert.ok(!g.banditVisible && !g.gunOn, 'rng < 1 degenerate');
  g = geometry({ keyframes: { dave: [[5, ...dave0.slice(1)]],
                              opponent: [[5, 0, 0, 500, 0, 0, 0, ...IDENT]] } }, 0);
  assert.ok(g.banditVisible, 'single-kf rows, t before first kf -> first row');
  g = geometry(null, 0);
  assert.ok(!g.banditVisible && !g.gunOn, 'null data');
  g = geometry({}, 0);
  assert.ok(!g.banditVisible && !g.gunOn, 'empty keyframes');
});

test('E4 smoothness: lerpKf path is physically continuous between kfs', () => {
  // constant 300 m/s along +z, kfs every 0.2s — interpolated pose must track it
  const row = (t, z) => [t, 0, 0, z, 0, 0, 300, ...IDENT];
  const data = { keyframes: { dave: [row(0, 0), row(0.2, 60), row(0.4, 120)],
                              opponent: [row(0, 800), row(0.2, 860), row(0.4, 920)] } };
  const a = geometry(data, 0.10), b = geometry(data, 0.15);
  const dp = Math.hypot(b.dave.pos[0] - a.dave.pos[0], b.dave.pos[1] - a.dave.pos[1],
                        b.dave.pos[2] - a.dave.pos[2]);
  assert.ok(Math.abs(dp - 300 * 0.05) < 1, `dp=${dp} ~15m in 50ms`);
  assert.ok(dp <= 300 * 0.05 * 1.2, 'continuity bound 1.2x');
  const dot = a.dave.quat.reduce((s, v, i) => s + v * b.dave.quat[i], 0);
  assert.ok(Math.abs(dot) > 0.9999, `quat continuity dot=${dot}`);
  assert.ok(Math.abs(a.dave.pos[2] - 30) < 1e-6, `midpoint exact, no snap: ${a.dave.pos[2]}`);
  assert.ok(a.alphaDeg < 0.01, `alpha on-axis ~0: ${a.alphaDeg}`);
});

test('bankDeg: identity -> 0; roll about the nose axis -> the roll angle', () => {
  const DEG = 180 / Math.PI;
  // F3a attitude exposure (hermes formula): q = [0,0,sin(t/2),cos(t/2)] rolls the
  // body-up about +z (the nose) by t; bankDeg must return t (sign = hermes convention).
  assert.ok(Math.abs(bankDeg({ dave: { quat: IDENT } })) < 1e-9, 'identity -> 0');
  for (const deg of [45, 90, 180]) {
    const s = Math.sin(deg / 2 / DEG), c = Math.cos(deg / 2 / DEG);
    const b = bankDeg({ dave: { quat: [0, 0, s, c] } });
    assert.ok(Math.abs(Math.abs(b) - deg) < 1e-6, `roll ${deg} -> |bank| ${b}`);
  }
  assert.equal(bankDeg(null), 0);
  assert.equal(bankDeg({}), 0); // no dave track -> 0, no throw
});

corpusTest('v13 funnel: predictive rails always drawn, cues lock-gated, +/o/- collinear', () => {
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  // replay201: predictive funnel on EVERY frame (no startup exemption — the
  // steady-turn arc is analytic), cues only inside the lock cone
  const d201 = loadCache('replay201');
  for (let t = 0; t < 41; t += 0.25) {
    const g = geometry(d201, t);
    if (!g.dave) continue;
    assert.ok(g.funnel.length >= 20, `t=${t}: predictive funnel missing (${g.funnel.length})`);
    if (g.eegsCues) assert.ok(g.radarLock, 'cues without lock');
  }
  // replay192 @ 18.4s: Gemini's video anchor — LOCK acquired, cues + collinearity
  const d192 = loadCache('replay192');
  const g = geometry(d192, 18.4);
  assert.ok(g.radarLock, `expected LOCK at 18.4s (rng=${g.rng?.toFixed(0)} da=${g.da?.toFixed(1)})`);
  assert.ok(g.eegsCues, 'eegsCues on lock');
  const ec = g.eegsCues;
  const v1 = sub(ec.plus, ec.cur), v2 = sub(ec.minus, ec.cur);
  const n1 = Math.hypot(...v1) || 1, n2 = Math.hypot(...v2) || 1;
  const sinA = Math.hypot(...cross(v1, v2)) / (n1 * n2);
  assert.ok(sinA < 1e-9, `+/- collinearity |sin|=${sinA}`);
  // v15: axisRef is the funnel-DOWN direction (wing hanger), not a marker —
  // pin the target-referenced property instead: the funnel centerline bends
  // toward o (last rail within 0.04 rad truncation of the cur ray at 18.4s).
  const dpos18 = g.dave.pos;
  const lastC = g.funnel[g.funnel.length - 1].c;
  const vLast = sub(lastC, dpos18), vCur = sub(ec.cur, dpos18);
  const nl = Math.hypot(...vLast) || 1, nc = Math.hypot(...vCur) || 1;
  const bend = Math.asin(Math.min(1, Math.hypot(...cross(vLast, vCur)) / (nl * nc)));
  assert.ok(bend < 0.12, `funnel must bend toward o (bend=${bend.toFixed(3)} rad)`);
  // locked funnel truncates to 0.85s TOF (~20 rails at 24 samples over tau 0.10..0.85)
  assert.ok(g.funnel.length >= 18, `locked funnel truncated? ${g.funnel.length}`);
  // v14 ACM VERT/BORE anchors (Gemini's scrub frames are Pilot-2-view: flip).
  // 40.4s: target 25° off the nose at 2,475 ft, 1 s after sitting in the scan. The app
  // used to drop the lock here and regain it 3 s later; the game's HUD holds LOCK with
  // the target off the glass (v1.2.9 video, 35-40 s), so it must hold throughout 37-47 s.
  // 55s: after a pass with him behind the wing line: unlocked, no cues, bandit drawn.
  const self0 = getPerspective().self;
  setPerspective(self0 === 'opponent' ? 'dave' : 'opponent');
  try {
    for (let t = 37; t <= 47; t += 0.1) assert.ok(geometry(d192, t).radarLock, `lock dropped at ${t.toFixed(1)}s`);
    assert.ok(!geometry(d192, 40.4).eegsCues, 'no gun chute at a target 25° off the nose');
    const g55 = geometry(d192, 55);
    assert.ok(!g55.radarLock, `55s must be VERT-unlocked (da=${g55.da.toFixed(0)})`);
    assert.ok(!g55.eegsCues && g55.banditVisible, 'no cues when unlocked');
    assert.ok(geometry(d192, 45.4).radarLock, 'LOCK snap at 45.4s (az 4.4° in strip)');
    assert.ok(geometry(d192, 70.2).radarLock, 'edge-hold keeps LOCK at 70.2s');
    // v15: target-referenced locked chute — o rides dead-center inside the rails
    // when tc <= tauMax, and sits just past the flat cap when tc > 0.90.
    // (Gemini's table: 21.3 tc=0.12 in / 36.9 tc=0.96 past / 123.9 tc=0.82 in /
    // 129.5 tc=0.54 in.)
    const oRel = (t) => {
      const g = geometry(d192, t);
      const last = g.funnel[g.funnel.length - 1].c;
      const endD = Math.hypot(last[0] - g.dave.pos[0], last[1] - g.dave.pos[1], last[2] - g.dave.pos[2]);
      const rMag = Math.hypot(g.eegsCues.cur[0] - g.dave.pos[0], g.eegsCues.cur[1] - g.dave.pos[1], g.eegsCues.cur[2] - g.dave.pos[2]);
      return { g, endD, rMag };
    };
    for (const [t, inside] of [[21.3, true], [123.9, true], [129.5, true], [36.9, false]]) {
      const { g, endD, rMag } = oRel(t);
      assert.ok(g.radarLock && g.eegsCues, `${t}s locked with cues`);
      assert.ok(g.funnel.length >= 20, `${t}s funnel rails ${g.funnel.length}`);
      if (inside) assert.ok(endD >= rMag * 0.98, `${t}s o must ride INSIDE the rails (endD=${endD.toFixed(0)} rMag=${rMag.toFixed(0)})`);
      else assert.ok(endD < rMag * 0.98, `${t}s o must sit PAST the cap (endD=${endD.toFixed(0)} rMag=${rMag.toFixed(0)})`);
    }
  } finally { setPerspective(self0); }
});

test('v16.1 ACM widening: BORE 17.5° locks mid-DA tracking; edge-hold cone 22°', () => {
  const DEG = 180 / Math.PI;
  const dave = [[0, 0, 0, 0, 0, 0, 120, ...IDENT]]; // static, fwd +z
  // (a) da=12° @ 1,800 m: outside v15 BORE (6.5°) and outside the VERT strip
  //     (az 12° > 5.5°) — inside v16.1 BORE (17.5°) -> direct acquisition.
  const opp12 = [[0, 1800 * Math.sin(12 / DEG), 0, 1800 * Math.cos(12 / DEG), 0, 0, 0, ...IDENT]];
  const gA = geometry({ keyframes: { dave, opponent: opp12 } }, 0);
  assert.ok(Math.abs(gA.da - 12) < 0.5, `da=${gA.da}`);
  assert.ok(gA.radarLock, 'da 12° must lock under v16.1 BORE 17.5° (v15: 6.5° would not)');
  // (b) current da=20° (outside BORE + VERT) but locked ~1 s ago at da=10°:
  //     the 22° edge-hold cone keeps LOCK (v15's 18° cone would drop it).
  const opp = [[0, 1800 * Math.sin(10 / DEG), 0, 1800 * Math.cos(10 / DEG), 0, 0, 0, ...IDENT],
               [1, 2000 * Math.sin(20 / DEG), 0, 2000 * Math.cos(20 / DEG), 0, 0, 0, ...IDENT]];
  const gB = geometry({ keyframes: { dave, opponent: opp } }, 1);
  assert.ok(gB.da > 17.5 && gB.da <= 22, `cur da=${gB.da.toFixed(1)} must sit in the hold cone`);
  assert.ok(gB.radarLock, 'edge-hold must keep LOCK at da 20° (cone 22°)');
});
