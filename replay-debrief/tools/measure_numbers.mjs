#!/usr/bin/env node
// Re-measures every number in src/game-numbers.js from the exported replays, with the app's own
// geometry and detectors (src/), and compares it with what the file states.
//
//   node tools/measure_numbers.mjs            print stated vs measured; exit 1 on a difference
//   node tools/measure_numbers.mjs --write    also put the measured values into game-numbers.js
//
// Reads cache/replays/*.json (tools/export.py); VFM_CACHE points at another cache folder.
//
// Duels: the coach's own rule, exactly two pilots in the score file. (corpus_stats.py also asks
// for playersPerTeam == 1, which leaves out duels flown in a bigger lobby setting.)
// A recording saved twice under different names counts once.
// Fight time: only what the app itself analyses, the phases buildTimeline() returns, so wreckage
// after a kill and respawn gaps never count.
// Intervals: 95%, bootstrap over whole duels with a fixed seed, so a run always repeats.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackFeatures } from '../src/regime.js';
import { tasToIas } from '../src/render.js';
import { buildTimeline, gunDamage } from '../src/doctrine-engine.js';
import { features, fixShooters, flewPast, inRear, onAim, runs } from '../src/tactics.js';
import { isDuel, norm, seatResult, verdictOf } from '../src/library.js';
import { CORPUS, EV, GUN_LOAD, ROUNDS_PER_EVENT, TH, TURN_BAND, TURN_RADIUS_FT, UNLOADED_GAIN } from '../src/game-numbers.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NUMBERS = join(ROOT, 'src', 'game-numbers.js'), README = join(ROOT, '..', 'README.md');
const CACHE = join(resolve(process.env.VFM_CACHE || join(ROOT, 'cache')), 'replays');
const TOL = { pct: 1, bound: 2, n: 0.02, turn: 0.3, band: 20, gain: 0.03, radius: 100 };
const FT = 3.28084, G = 9.81, SEED = 20261224, RESAMPLES = 2000;

// ------------------------------------------------------------------ statistics
const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const quantile = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(p * (s.length - 1))]; };
function random(seed) {                          // mulberry32
  let a = seed;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// stat(rows) on the data and its 95% range when whole duels are drawn with replacement
function bootstrap(rows, stat, resamples = RESAMPLES) {
  const by = new Map();
  for (const r of rows) by.set(r.duel, (by.get(r.duel) || []).concat(r));
  const groups = [...by.values()], rnd = random(SEED), out = [];
  for (let b = 0; b < resamples; b++) {
    const draw = [];
    for (let i = 0; i < groups.length; i++) for (const r of groups[Math.floor(rnd() * groups.length)]) draw.push(r);
    const v = stat(draw);
    if (Number.isFinite(v)) out.push(v);
  }
  return { value: stat(rows), lo: quantile(out, 0.025), hi: quantile(out, 0.975), duels: groups.length };
}
const share = rows => (rows.length ? 100 * mean(rows.map(r => +r.y)) : NaN);
function rate(rows) {
  const b = bootstrap(rows, share);
  return { pct: Math.round(b.value), lo: Math.round(b.lo), hi: Math.round(b.hi), n: rows.length, duels: b.duels };
}
// how much more often a than b, in points
const gap = (a, b) => bootstrap([...a.map(r => ({ ...r, a: 1 })), ...b], rs => share(rs.filter(r => r.a)) - share(rs.filter(r => !r.a)));
// One pilot flies in every duel. For "the jet with X does Y" the plain share can therefore be
// that pilot's habit; the mean of the two seats' shares cannot.
const bySeat = rows => bootstrap(rows, rs => (share(rs.filter(r => r.seat === 'dave')) + share(rs.filter(r => r.seat !== 'dave'))) / 2);

// ------------------------------------------------------------------ corpus
const nearest = (F, t, slack) => { let best = null; for (const x of F) if (x && (!best || Math.abs(x.t - t) < Math.abs(best.t - t))) best = x; return best && Math.abs(best.t - t) <= slack ? best : null; };
function readDuels() {
  const out = [], seen = new Set();
  let copies = 0;
  for (const f of readdirSync(CACHE).filter(x => x.endsWith('.json')).sort()) {
    const data = JSON.parse(readFileSync(join(CACHE, f), 'utf8')), players = Object.values(data.ledger.players || {});
    const print = createHash('sha1').update(JSON.stringify([data.keyframes, data.bullets, data.hits])).digest('hex');
    if (seen.has(print)) { copies++; continue; }  // the same recording saved under two names
    seen.add(print);
    if (!isDuel({ players }) || !(data.keyframes.dave || []).length || !(data.keyframes.opponent || []).length) continue;
    const T = { dave: trackFeatures(data.keyframes.dave), opponent: trackFeatures(data.keyframes.opponent) };
    const label = { dave: data.tracks.dave.label, opponent: data.tracks.opponent.label };
    const player = k => players.find(p => norm(p.name) === norm(label[k]));
    const bullets = fixShooters(data.bullets, T.dave, T.opponent, label.dave, label.opponent);
    const seats = [['dave', 'opponent'], ['opponent', 'dave']].map(([self, bandit]) => {
      const D = T[self], O = T[bandit], tl = buildTimeline(data, { self, bandit });
      const side = { self: { eid: data.tracks[self].eid, label: label[self], track: D }, bandit: { eid: data.tracks[bandit].eid, label: label[bandit], track: O } };
      const inFight = t => tl.segments.some(s => t >= s.start - 0.5 && t <= s.end + 0.5);
      const own = k => bullets.filter(b => b.shooter === label[k]).sort((a, b) => a.t - b.t);
      const gun = gunDamage(data, bullets, side);
      return { seat: self, D, O, events: tl.events, inFight, shots: own(self), veh: (player(self) || {}).vehicle,
        S: features(D, O).map(x => (x && inFight(x.t) ? x : null)), B: features(O, D), hitsOn: gun.self.sort((a, b) => a - b), hitsBy: gun.bandit.sort((a, b) => a - b),
        won: { win: true, loss: false }[seatResult(verdictOf(data.ledger), player(self), player(bandit), true)] ?? null };
    });
    out.push({ duel: data.name, seats, bullets, T, label });
  }
  return { replays: seen.size, copies, duels: out };
}

// ------------------------------------------------------------------ evidence (EV)
function evidence(duels) {
  const R = {}, put = (key, row) => (R[key] ||= []).push(row);
  for (const { duel, seats } of duels) {
    const count = {};
    for (const s of seats) {
      const row = y => ({ duel, seat: s.seat, y }), { S, B, events } = s;
      const nextHit = (key, t) => {              // who lands the next gun hit; nobody = not counted
        const mine = s.hitsBy.find(h => h > t) ?? Infinity, his = s.hitsOn.find(h => h > t) ?? Infinity;
        if (mine !== his) put(key, row(mine < his));
      };
      // every burst I fired
      for (const e of events) if (/^gun_(?!held)/.test(e.id)) {
        const { rngFt, secs } = e.d, r = row(e.d.hits > 0);
        put('bursts', r);
        put(rngFt < 2000 ? 'rangeClose' : rngFt <= TH.GUN_EFFECTIVE_FT ? 'rangeMid' : 'rangeFar', r);
        if (rngFt > TH.GUN_EFFECTIVE_FT) continue;
        put('inRange', r);
        if (secs < 0.25) put('burstSnap', r); else if (secs >= 1) put('burstLong', r);
        const him = nearest(B, e.t, 0.5);
        if (him && him.da < TH.NOSE_ON_DEG) put('headOn', r);
      }
      // nose on the aim point long enough, and fired: a hit from then to 2.5 s after
      for (const w of runs(S, onAim, TH.HELD_FIRE_S)) {
        const a = w[0].t, z = w[w.length - 1].t;
        if (s.shots.some(b => b.t >= a - 0.5 && b.t <= z + 0.5)) put('shotTaken', row(s.hitsBy.some(t => t >= a && t <= z + 2.5)));
      }
      // every aimed burst at me from in range while I was not pointing at him
      for (const e of events) {
        if (e.d.plane == null || e.d.noseOn || e.d.aim > TH.TRACKED_AIM_DEG || e.d.rngFt > TH.GUN_EFFECTIVE_FT) continue;
        const r = row(e.d.hits > 0);
        put(e.d.plane < TH.JINK_DEG ? 'noJink' : 'jink', r);
        put(e.d.kt < TH.SLOW_KT ? 'slow' : 'notSlow', r);
        const w = S.filter(x => x && x.t >= e.d.t0 + TH.JINK_FROM_S && x.t <= e.d.t0 + TH.JINK_TO_S);
        if (e.d.plane < TH.JINK_DEG && w.length && mean(w.map(x => x.gLoad)) >= 6) put('hardPull', r);
      }
      // reversals with him in my rear quarter, each counted once however many bursts followed
      const hitSoon = t => s.hitsOn.some(h => h > t && h <= t + 9);
      const rev = [...new Set(events.flatMap(e => (e.id === 'reversal_early' ? [e.t] : e.id === 'hit_after_reversal' ? [e.t - e.d.after] : [])).map(t => t.toFixed(2)))].map(Number);
      count[s.seat] = rev.length;
      for (const t of rev) put('reversed', row(hitSoon(t)));
      let last = -99;                            // the same position without a reversal, every 5 s
      for (const x of S) {
        if (!x || x.t - last < 5 || x.da < 90 || x.oa > TH.REAR_DEG || x.rngFt > TH.GUN_EFFECTIVE_FT || x.turn < 6 || rev.some(t => Math.abs(t - x.t) < 10)) continue;
        last = x.t; put('keptTurning', row(hitSoon(x.t)));
      }
      last = -99;                                // me in his rear quarter, every 6 s
      for (const x of S) {
        if (!x || x.t - last < TH.OVERSHOOT_S || !inRear(x)) continue;
        last = x.t;
        const past = S.some(y => y && y.t > x.t && y.t <= x.t + TH.OVERSHOOT_S && flewPast(y));
        put(x.ias - x.oias > TH.OVERTAKE_KT ? 'overtake' : 'noOvertake', row(past));
      }
      // positions held for 5 s (or measured 4 s after a pass): the next hit AFTER that
      for (const e of events) {
        if (e.id === 'angles_held') nextHit('anglesHeld', e.t + 5);
        if (e.id === 'energy_up') nextHit('energy', e.t + 5);
        if (e.id === 'merge_won') nextHit('mergeAngles', e.t + 4);
        if (/^merge_/.test(e.id) && e.d.lead >= TH.LEAD_TURN_DPS) put('leadTurn', row(e.id === 'merge_won'));
      }
      last = -99;                                // the same for energy gaps the coach stays quiet about
      const small = x => { const d = (x.es - x.oes) * FT; return Math.abs(x.adv) < TH.MERGE_ANGLES && d >= 1000 && d < TH.ENERGY_FT; };
      for (const w of runs(S, small, 5)) if (w[0].t - last > 25) { last = w[0].t; nextHit('energySmall', last + 5); }
    }
    const [a, b] = seats;
    if (a.won != null && count.dave !== count.opponent) {
      const more = count.dave > count.opponent ? a : b;
      put('moreReversalsWon', { duel, seat: more.seat, y: more.won });
    }
    circles(duel, a.S, put);
  }
  return R;
}
// Who gains angles over the next 5 s in a circling fight with level angles, sampled every 5 s.
function circles(duel, S, put) {
  const last = {};
  for (const x of S) {
    if (!x || !(x.turn > 8 && x.oturn > 8) || Math.abs(x.adv) >= 40 || x.turnAlign == null) continue;
    const one = x.turnAlign < -0.35 && x.rngFt < 8000, two = x.turnAlign > 0.35 && x.rngFt < 10000;
    if (!one && !two) continue;
    const e = nearest(S, x.t + 5, 0.5);
    if (!e) continue;
    const gained = e.adv > x.adv, faster = x.ias - x.oias, rateGap = x.turn - x.oturn;
    const add = (key, daveHasIt) => {
      if (x.t - (last[key] ?? -99) < 5) return;
      last[key] = x.t; put(key, { duel, seat: daveHasIt ? 'dave' : 'opponent', y: daveHasIt === gained });
    };
    if (Math.abs(faster) > TH.SPEED_GAP_KT) { if (one) add('oneCircle', faster < 0); else add('twoCircle', faster > 0); }
    if (two && Math.abs(rateGap) >= TH.RATE_GAP_DPS) add('rate', rateGap > 0);
  }
}

// ------------------------------------------------------------------ flight envelope
const WITHIN = 1.5;                              // deg/s from the best that still counts as "best turn"
function envelope(duels) {
  const turns = { 0: [], 1: [], 2: [] }, hard = { 0: [], 1: [], 2: [] }, unloaded = { 0: [], 1: [], 2: [] };
  for (const { duel, seats } of duels) for (const { D, inFight, veh } of seats) {
    if (!turns[veh]) continue;
    const es = i => D.pos[i][1] + D.spd[i] ** 2 / (2 * G), ias = i => tasToIas(D.spd[i], D.pos[i][1]).iasKt;
    const span = (i, secs) => {                  // samples from i covering `secs`, all usable
      let j = i; while (j < D.n && D.t[j] - D.t[i] < secs) j++;
      if (j >= D.n || D.t[j] - D.t[i] > secs + 0.5 || !inFight(D.t[i]) || !inFight(D.t[j])) return null;
      const ix = []; for (let k = i; k <= j; k++) { if (!D.valid[k]) return null; ix.push(k); }
      return { ix, fps: (es(j) - es(i)) * FT / (D.t[j] - D.t[i]) };
    };
    for (let i = 0; i < D.n; i += 2) {
      const w = span(i, 3);
      if (w) {
        const avg = f => mean(w.ix.map(f)), kt = avg(ias), turn = avg(k => D.turn[k]);
        // sustained = energy constant to 25 m over the 3 s, as in corpus_stats.py
        if (Math.abs(w.fps) * 3 / FT < 25) turns[veh].push({ duel, kt, turn });
        if (kt >= 440 && kt < 480 && avg(k => D.gLoad[k]) >= 4) hard[veh].push({ duel, r: avg(k => D.spd[k]) / (turn * Math.PI / 180) * FT });
      }
      const u = span(i, 1.5);
      if (u && ias(i) >= 400 && ias(i) < 500 && u.ix.every(k => D.gLoad[k] <= 2.5)) unloaded[veh].push({ duel, fps: u.fps });
    }
  }
  const out = { band: {}, gain: {}, radius: {} };
  for (const v of [0, 1, 2]) {
    const curve = [];                            // 90th percentile in a 40 kt window, every 20 kt
    for (let c = 200; c <= 640; c += 20) {
      const z = turns[v].filter(x => Math.abs(x.kt - c) <= 20);
      if (z.length >= 40 && new Set(z.map(x => x.duel)).size >= 10) curve.push({ c, p90: quantile(z.map(x => x.turn), 0.9), n: z.length });
    }
    // best = the highest three neighbouring points averaged, so one noisy point cannot set it;
    // the band runs outwards from there until the curve falls away or the data end
    const three = i => mean(curve.slice(i - 1, i + 2).map(x => x.p90));
    let at = 1;
    for (let i = 1; i < curve.length - 1; i++) if (three(i) > three(at)) at = i;
    const best = three(at), ok = x => x && x.p90 >= best - WITHIN;
    let lo = at, hi = at;
    while (ok(curve[lo - 1])) lo--;
    while (ok(curve[hi + 1])) hi++;
    out.band[v] = { band: [curve[lo].c, curve[hi].c], best: Math.round(best * 10) / 10, n: turns[v].length, curve };
    out.gain[v] = { ...bootstrap(unloaded[v], rs => quantile(rs.map(r => r.fps), 0.75), 500), n: unloaded[v].length };
    out.radius[v] = quantile(hard[v].map(x => x.r), 0.5);
  }
  return out;
}

// ------------------------------------------------------------------ gun recording facts
function gunFacts(duels) {
  const rates = [];
  let nearestWrong = 0, events = 0, fullLoads = 0, overLoads = 0;
  for (const { bullets, T, label, seats } of duels) {
    events += bullets.length;
    for (const b of bullets) {                   // the old "nearest jet fired it" rule
      const d = k => { const X = T[k]; let i = 0; while (i < X.n - 2 && X.t[i + 1] <= b.t) i++; const f = Math.max(0, Math.min(1, (b.t - X.t[i]) / (X.t[i + 1] - X.t[i] || 1))); return Math.hypot(...[0, 1, 2].map(c => X.pos[i][c] + f * (X.pos[i + 1][c] - X.pos[i][c]) - b.pos[c])); };
      if (b.shooter !== (d('dave') <= d('opponent') ? label.dave : label.opponent)) nearestWrong++;
    }
    for (const { D, shots } of seats) {
      let run = [];
      for (const b of [...shots, null]) {
        if (b && (!run.length || b.t - run[run.length - 1].t <= 0.1)) { run.push(b); continue; }
        const secs = run.length ? run[run.length - 1].t - run[0].t : 0;
        if (secs >= 0.5) rates.push((run.length - 1) / secs);
        run = b ? [b] : [];
      }
      const cuts = [-Infinity, ...D.t.filter((t, i) => i && t - D.t[i - 1] > 3), Infinity];   // app.js roundsLeft
      for (let i = 1; i < cuts.length; i++) {
        const fired = shots.filter(b => b.t >= cuts[i - 1] && b.t < cuts[i]).length * ROUNDS_PER_EVENT;
        if (fired === GUN_LOAD) fullLoads++; else if (fired > GUN_LOAD) overLoads++;
      }
    }
  }
  return { events, nearestWrong, fullLoads, overLoads, eventsPerSecond: Math.round(quantile(rates, 0.5)), sustained: rates.length };
}

// ------------------------------------------------------------------ report
if (!existsSync(CACHE)) { console.error(`no exported replays in ${CACHE}: run tools/export.py first (or set VFM_CACHE)`); process.exit(2); }
const { replays, copies, duels } = readDuels();
if (!duels.length) { console.error(`no duels in ${CACHE}`); process.exit(2); }
const rows = evidence(duels), env = envelope(duels), gun = gunFacts(duels);
let bad = 0;
const line = (ok, name, stated, measured, extra = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'DIFF'} ${name.padEnd(18)} ${String(stated).padEnd(26)} ${String(measured).padEnd(26)} ${extra}`.trimEnd()); };
const near = (a, b, tol) => a != null && Math.abs(a - b) <= tol;

console.log(`Tolerance: percentage ${TOL.pct} point, interval ends ${TOL.bound} points, n and counts ${100 * TOL.n}%, turn rate ${TOL.turn} deg/s, speed band ${TOL.band} kt, energy gain ${100 * TOL.gain}%, radius ${TOL.radius} ft\n`);
console.log(`     ${'value'.padEnd(18)} ${'stated'.padEnd(26)} ${'measured'.padEnd(26)}`);
const corpus = { replays, copies, duels: duels.length, pilotReplays: 2 * duels.length, bursts: rows.bursts.length, events: gun.events, nearestWrong: gun.nearestWrong, fullLoads: gun.fullLoads, overLoads: gun.overLoads, eventsPerSecond: gun.eventsPerSecond };
for (const k of Object.keys(corpus)) line(near(CORPUS[k], corpus[k], corpus[k] * TOL.n), k, CORPUS[k], corpus[k]);

const PAIRED = ['moreReversalsWon', 'anglesHeld', 'mergeAngles', 'energy', 'energySmall', 'leadTurn', 'oneCircle', 'twoCircle', 'rate'];
const measured = {}, balanced = {}, show = e => (e ? `${e.pct}% [${e.lo}-${e.hi}] n=${e.n}` : '-');
for (const k of new Set([...Object.keys(EV), ...Object.keys(rows)])) {
  if (k === 'bursts') continue;
  if (!rows[k]) { line(false, k, show(EV[k]), 'not measured'); continue; }
  const m = measured[k] = rate(rows[k]), s = EV[k];
  if (PAIRED.includes(k)) balanced[k] = bySeat(rows[k]);
  const b = balanced[k], note = `${m.duels} duels` + (b ? `; both seats weighted equally ${b.value.toFixed(0)}% [${b.lo.toFixed(0)}-${b.hi.toFixed(0)}]` : '');
  line(!!s && near(s.pct, m.pct, TOL.pct) && near(s.lo, m.lo, TOL.bound) && near(s.hi, m.hi, TOL.bound) && near(s.n, m.n, m.n * TOL.n), k, show(s), show(m), note);
}
for (const v of [0, 1, 2]) {
  const s = TURN_BAND[v], m = env.band[v], text = x => `${x.band.join('-')} kt, ${x.best} deg/s n=${x.n}`;
  line(near(s.band[0], m.band[0], TOL.band) && near(s.band[1], m.band[1], TOL.band) && near(s.best, m.best, TOL.turn) && near(s.n, m.n, m.n * TOL.n), `turn ${s.name}`, text(s), text(m),
    m.curve.map(x => `${x.c}:${x.p90.toFixed(1)}`).join(' '));
}
for (const v of [0, 1, 2]) {
  const m = env.gain[v];
  line(near(UNLOADED_GAIN[v], m.value, m.value * TOL.gain), `unloaded ${TURN_BAND[v].name}`, `${UNLOADED_GAIN[v]} ft/s`, `${m.value.toFixed(0)} [${m.lo.toFixed(0)}-${m.hi.toFixed(0)}] n=${m.n}`, `${m.duels} duels`);
}
const radius = mean(Object.values(env.radius));
line(near(TURN_RADIUS_FT, radius, TOL.radius), 'turn radius', `${TURN_RADIUS_FT} ft`, `${radius.toFixed(0)} ft`, Object.values(env.radius).map(r => r.toFixed(0)).join(' / ') + ' ft per jet');
const said = existsSync(README) && /measured over (\d+) recorded duels and ([\d,]+) gun bursts/.exec(readFileSync(README, 'utf8'));
if (said) line(+said[1] === corpus.duels && +said[2].replace(',', '') === corpus.bursts, '../README.md', `${said[1]} / ${said[2]}`, `${corpus.duels} / ${corpus.bursts}`);

// What the sentences say in words rather than in figures.
console.log('\nClaims made in words');
const claim = (ok, text, detail) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'DIFF'} ${text}: ${detail}`); };
const pts = d => `${d.value > 0 ? '+' : ''}${d.value.toFixed(0)} points [${d.lo.toFixed(0)}, ${d.hi.toFixed(0)}]`;
const higher = (text, a, b) => { const d = gap(rows[a], rows[b]); claim(d.lo > 0, text, pts(d)); };
const times = (a, b) => share(rows[a]) / share(rows[b]);
higher('hit rate is higher under 2,000 ft than from 2,000-5,000 ft', 'rangeClose', 'rangeMid');
higher('hit rate drops beyond 5,000 ft', 'inRange', 'rangeFar');
claim(times('rangeFar', 'inRange') < 0.6, 'beyond 5,000 ft it is about half', `${times('rangeFar', 'inRange').toFixed(2)} x`);
higher('longer bursts hit more often', 'burstLong', 'burstSnap');
higher('changing plane goes with fewer hits', 'noJink', 'jink');
higher('a pull of 6 G or more in the same plane is hit more often than a plane change', 'hardPull', 'jink');
higher('slow jets are hit more often', 'slow', 'notSlow');
claim(times('slow', 'notSlow') > 1.7 && times('slow', 'notSlow') < 2.4, 'below 350 kt it is about twice', `${times('slow', 'notSlow').toFixed(2)} x`);
higher('reversing early goes with more hits', 'reversed', 'keptTurning');
higher('50 kt of excess speed leads to more overshoots', 'overtake', 'noOvertake');
for (const [k, sign, text] of [['moreReversalsWon', -1, 'more early reversals goes with losing'], ['anglesHeld', 1, 'angles lead to the next hit'], ['mergeAngles', 1, 'merge angles lead to the next hit'],
  ['energy', 1, 'a 4,000 ft energy lead goes with the next hit'], ['leadTurn', 1, 'turning first wins the merge angles'], ['oneCircle', 1, 'one-circle favours the slower jet'], ['twoCircle', 1, 'two-circle favours the faster jet'], ['rate', 1, 'two-circle favours the higher turn rate']]) {
  const b = balanced[k];
  claim(sign > 0 ? b.lo > 50 : b.hi < 50, `${text}, whoever sits in which seat`, `${b.value.toFixed(0)}% [${b.lo.toFixed(0)}-${b.hi.toFixed(0)}]`);
}
claim(balanced.energySmall.lo <= 50 && balanced.energySmall.hi >= 50, 'energy gaps of 1,000-4,000 ft show no clear effect', `${balanced.energySmall.value.toFixed(0)}% [${balanced.energySmall.lo.toFixed(0)}-${balanced.energySmall.hi.toFixed(0)}]`);
claim(env.gain[0].lo > env.gain[1].hi && env.gain[1].lo > env.gain[2].hi, 'unloaded, the T-15 gains energy fastest, then the T-16, then the T-18', 'intervals do not overlap');
claim(ROUNDS_PER_EVENT === 2 && near(gun.eventsPerSecond, 50, 3), 'one recorded event is two rounds (the video counter falls 100 a second)', `${gun.eventsPerSecond} events a second over ${gun.sustained} bursts`);

if (process.argv.includes('--write')) {
  let src = readFileSync(NUMBERS, 'utf8');
  const sub = (re, to) => { if (!re.test(src)) throw new Error(`--write: no match for ${re}`); src = src.replace(re, to); };
  for (const [k, v] of Object.entries(corpus)) sub(new RegExp(`(\\b${k}: )\\d+`), `$1${v}`);
  for (const k of Object.keys(EV)) if (measured[k]) { const m = measured[k]; sub(new RegExp(`(\\b${k}: )\\{[^}]*\\}`), `$1{ pct: ${m.pct}, lo: ${m.lo}, hi: ${m.hi}, n: ${m.n} }`); }
  for (const v of [0, 1, 2]) { const m = env.band[v]; sub(new RegExp(`(name: '${TURN_BAND[v].name}', )band: [^}]*\\}`), `$1band: [${m.band.join(', ')}], best: ${m.best}, n: ${m.n} }`); }
  sub(/(UNLOADED_GAIN = )\{[^}]*\}/, `$1{ ${[0, 1, 2].map(v => `${v}: ${Math.round(env.gain[v].value / 10) * 10}`).join(', ')} }`);
  sub(/(TURN_RADIUS_FT = )\d+/, `$1${Math.round(radius / 100) * 100}`);
  writeFileSync(NUMBERS, src);
  console.log('\nwrote src/game-numbers.js: run again to check, and re-read the sentences in src/findings.js');
}
console.log(bad ? `\n${bad} difference(s)` : '\nEverything stated matches the replays.');
process.exit(bad ? 1 : 0);
