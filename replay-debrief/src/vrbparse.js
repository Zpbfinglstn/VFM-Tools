// Phase E1: in-browser .vrb parser — vendored zero-dep LZ4 block decompressor +
// a 1:1 JS port of vrb_parser.py (VTReplayConverter, LSantos2003, MIT-ish community
// RE of the Boundless Dynamics replay format). The LZ4 block decompressor below is
// an original, format-faithful implementation of the public-domain LZ4 block format
// (Yann Collet's specification); no external code or URLs. The parser port preserves
// the int32 PACKED-quaternion delta carry exactly (README §7 pitfall 1: dquat is
// int32 arithmetic on the packed value with wrap32 — NEVER 4 independent int8
// component deltas, which would corrupt cross-byte borrows). Pure module,
// node-importable; throws Error on bad version / LZ4 failure / truncation.

import { TH } from './game-numbers.js';

// ---- vendored LZ4 block decompressor (format-faithful, ~50 lines) ----
// Sequence layout: [token][lit-ext?][literals][offset u16le][match-ext?] then the
// match is copied byte-by-byte from output (overlap allowed, offset >= 1).
function lz4Uncompress(src) {
  const MINMATCH = 4;
  let cap = Math.max(1024, src.length * 256); // engine uses len*255 as the hint
  let out = new Uint8Array(cap);
  let op = 0, ip = 0;
  const n = src.length;
  const ensure = need => {
    if (need <= cap) return;
    let c = cap;
    while (c < need) c *= 2;
    const next = new Uint8Array(c);
    next.set(out.subarray(0, op));
    out = next; cap = c;
  };
  const readExt = () => { // sum of extension bytes (255s until a final <255)
    let v = 0, b;
    do { if (ip >= n) throw new Error('LZ4: truncated extension'); b = src[ip++]; v += b; } while (b === 255);
    return v;
  };
  while (ip < n) {
    const token = src[ip++];
    let litLen = token >> 4;
    if (litLen === 15) litLen = 15 + readExt();
    ensure(op + litLen);
    if (ip + litLen > n) throw new Error('LZ4: truncated literals');
    out.set(src.subarray(ip, ip + litLen), op); ip += litLen; op += litLen;
    if (ip >= n) break; // final sequence is literals-only => end of block
    if (ip + 2 > n) throw new Error('LZ4: truncated offset');
    const offset = src[ip] | (src[ip + 1] << 8); ip += 2;
    if (offset === 0 || offset > op) throw new Error('LZ4: invalid offset');
    let mLen = (token & 0x0f) + MINMATCH;
    if ((token & 0x0f) === 15) mLen = 15 + readExt() + MINMATCH;
    ensure(op + mLen);
    for (let k = 0; k < mLen; k++) out[op] = out[op - offset], op++;
  }
  return out.subarray(0, op);
}

// ---- little-endian binary reader (mirrors vrb_parser.Reader) ----
class Reader {
  constructor(dv) { this.dv = dv; this.p = 0; }
  i() { const v = this.dv.getInt32(this.p, true); this.p += 4; return v; }
  f() { const v = this.dv.getFloat32(this.p, true); this.p += 4; return v; }
  b() { const v = this.dv.getUint8(this.p); this.p += 1; return v; }
  s() {
    const len = this.i();
    const bytes = new Uint8Array(this.dv.buffer, this.dv.byteOffset + this.p, len);
    this.p += len;
    return new TextDecoder('utf-8').decode(bytes);
  }
  v3() { return [this.f(), this.f(), this.f()]; }
}

// packed int32 -> 4 signed int8 (LE) / 127 — the engine's i8 quat mode
function quatInt8(qi) {
  const q = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) {
    let byte = (qi >>> (8 * k)) & 0xff;
    if (byte > 127) byte -= 256;
    q[k] = byte / 127;
  }
  return q;
}

function normalize(q) {
  const nq = Math.hypot(q[0], q[1], q[2], q[3]) || 1.0;
  return [q[0] / nq, q[1] / nq, q[2] / nq, q[3] / nq];
}

// Engine track-attribution rules (regime.py:126-166) ported UI-side so the raw-.vrb
// upload path matches cache mode: dave = the track labeled 'dave' (case-insensitive);
// opponent = the non-Dave track with the smallest closest-approach (stride-4 over
// Dave's keyframes, nearest-at-t in the candidate) — NOT merely the first track,
// which is wrong with 6+ labeled tracks (hermes screen finding on replay157).
export function nearestAt(kfs, t) { // index of last kf with kf[0] <= t (binary search)
  if (!kfs.length) return -1;
  let lo = 0, hi = kfs.length - 1;
  if (t <= kfs[0][0]) return 0;
  if (t >= kfs[hi][0]) return hi;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (kfs[m][0] <= t) lo = m; else hi = m; }
  return lo;
}

// ---- v16.5 (Gemini spec): multi-aircraft classification -------------------
// Aircraft = labeled tracks (meta != null). Everything else with >= 2 keyframes
// is a projectile: max speed > 350 m/s -> missile; <= 350 -> flare (decelerating
// / falling decoy). The split is kinematic because the .vrb meta carries no
// ordnance type; etype is recorded verbatim for the record.

export function maxKfSpeed(kfs) {
  let m = 0;
  for (const k of kfs) m = Math.max(m, Math.hypot(k[4], k[5], k[6]));
  return m;
}

export function classifyAircraft(tracks) {
  return tracks.filter(tr => tr.meta != null && tr.kfs && tr.kfs.length >= 2);
}

export function classifyProjectiles(tracks) {
  // -> { missiles: [{eid, kfs, tStart, tEnd, maxSpd, etype}],
  //    flares:   [{eid, kfs, tStart, tEnd, maxSpd, etype}] }
  // v16.5.1: missiles accelerate after rail separation (maxSpd > 430 m/s or holding
  // speed); flares decelerate rapidly under drag (even if launched supersonic).
  const missiles = [], flares = [];
  for (const tr of tracks) {
    if (tr.meta != null || !tr.kfs || tr.kfs.length < 2) continue;
    const k0 = tr.kfs[0], kN = tr.kfs[tr.kfs.length - 1];
    const startSpd = Math.hypot(k0[4], k0[5], k0[6]);
    const endSpd = Math.hypot(kN[4], kN[5], kN[6]);
    const maxSpd = maxKfSpeed(tr.kfs);
    const rec = { eid: tr.eid, kfs: tr.kfs,
                  tStart: k0[0], tEnd: kN[0],
                  maxSpd, etype: tr.etype != null ? tr.etype : null };
    // v16.5.2 §B: a rapidly DECELERATING supersonic track is a flare even above
    // 430 m/s — missiles only hold speed (endSpd >= startSpd - 30); flares bleed it.
    const accelerated = maxSpd > startSpd + 40;
    const isMissile = (maxSpd > 430 && endSpd >= startSpd - 30)
      || (maxSpd > 350 && (accelerated || endSpd >= startSpd - 10));
    (isMissile ? missiles : flares).push(rec);
  }
  return { missiles, flares };
}

function nearestKfAt(kfs, t) {
  let best = kfs[0];
  for (const k of kfs) if (Math.abs(k[0] - t) < Math.abs(best[0] - t)) best = k;
  return best;
}

// Who fired a round. The .vrb does not say, and the jet NEAREST the round is often the
// target in a close pass, so the muzzle direction decides: a round leaves along its
// shooter's nose (within 5 deg for 99% of the corpus). Of the jets whose nose fits within
// TH.SHOOTER_FIT_DEG of the best fit, the nearest one fired. tools/shooter.py is the same
// rule for the exported cache; keep them identical.
// round: {pos, vel, t}. jets: tracks with .kfs rows. Returns {jet, off} or null.
export function shooterOf(round, jets) {
  let best = Infinity;
  const c = [];
  for (const jet of jets) {
    const k = jet.kfs;
    if (!k || !k.length) continue;
    const i = nearestAt(k, round.t), j = Math.min(i + 1, k.length - 1), a = k[i], b = k[j];
    const f = b[0] > a[0] ? Math.min(1, Math.max(0, (round.t - a[0]) / (b[0] - a[0]))) : 0;
    const at = n => a[n] + f * (b[n] - a[n]);
    const m = [round.vel[0] - at(4), round.vel[1] - at(5), round.vel[2] - at(6)];
    const [x, y, z, w] = (f <= 0.5 ? a : b).slice(7, 11);
    const nose = [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
    const dot = (m[0] * nose[0] + m[1] * nose[1] + m[2] * nose[2]) / (Math.hypot(m[0], m[1], m[2]) || 1);
    const off = Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
    c.push({ jet, off, d: Math.hypot(round.pos[0] - at(1), round.pos[1] - at(2), round.pos[2] - at(3)) });
    best = Math.min(best, off);
  }
  let win = null;
  for (const o of c) if (o.off <= best + TH.SHOOTER_FIT_DEG && (!win || o.d < win.d)) win = o;
  return win && { jet: win.jet, off: win.off };
}

export function inferShooter(missile, aircraftTracks, maxDist) {
  // v16.5 addendum §1: shooter / shooterTeam = nearest AIRCRAFT at launch
  // (kfs[0][0]) within maxDist (default 500 m); null when no aircraft was near.
  const lim = maxDist != null ? maxDist : 500;
  let best = null, bestD = Infinity;
  for (const tr of aircraftTracks) {
    if (!tr.kfs || !tr.kfs.length) continue;
    const k = nearestKfAt(tr.kfs, missile.tStart);
    const d = Math.hypot(k[1] - missile.kfs[0][1], k[2] - missile.kfs[0][2],
                         k[3] - missile.kfs[0][3]);
    if (d < bestD) { bestD = d; best = tr; }
  }
  if (!best || bestD > lim) return null;
  return { label: best.meta ? String(best.meta[1]) : String(best.eid),
           eid: best.eid, dist: bestD };
}

export function pickTracks(tracks) {
  const name = t => (t.meta ? String(t.meta[1]) : String(t.eid));
  const dave = tracks.find(t => name(t).toLowerCase() === 'dave') || tracks[0] || null;
  if (!dave) return [null, null];
  let opp = null, best = Infinity;
  for (const o of tracks) {
    if (o === dave) continue;
    for (let i = 0; i < dave.kfs.length; i += 4) {
      const j = nearestAt(o.kfs, dave.kfs[i][0]);
      if (j < 0) continue;
      const d = Math.hypot(dave.kfs[i][1] - o.kfs[j][1], dave.kfs[i][2] - o.kfs[j][2],
                           dave.kfs[i][3] - o.kfs[j][3]);
      if (d < best) { best = d; opp = o; }
    }
  }
  return [dave, opp];
}

export function parseVrb(arrayBuffer) {
  let data;
  try {
    data = lz4Uncompress(new Uint8Array(arrayBuffer));
  } catch (e) {
    throw new Error(`LZ4 decompress failed: ${e.message}`);
  }
  const r = new Reader(new DataView(data.buffer, data.byteOffset, data.length));
  const total = data.length;
  const ver = r.i();
  if (ver !== 1) throw new Error(`unexpected .vrb version ${ver} (expected 1)`);
  const ntrk = r.i();
  const tracks = [];
  for (let ti = 0; ti < ntrk; ti++) {
    const eid = r.i(), etype = r.i();
    let meta = null;
    if (r.b() > 0) meta = [r.i(), r.s()];
    const nkf = r.i();
    const kfs = [];
    let prev = null; // [t, pos, vel, q, packedInt32]
    for (let i = 0; i < nkf; i++) {
      let t = r.f();
      let pos, vel, q, packed;
      if (prev === null) {
        pos = r.v3(); vel = r.v3(); packed = r.i();
        q = quatInt8(packed);
      } else {
        t += prev[0];
        const fl = r.b();
        const dpos = (fl & 1) ? r.v3() : [0, 0, 0];
        const dvel = (fl & 2) ? r.v3() : [0, 0, 0];
        pos = [prev[1][0] + dpos[0], prev[1][1] + dpos[1], prev[1][2] + dpos[2]];
        vel = [prev[2][0] + dvel[0], prev[2][1] + dvel[1], prev[2][2] + dvel[2]];
        if (fl & 4) {
          // int32 arithmetic on the PACKED quaternion (cross-byte borrows), NOT
          // per-component int8 — README §7.1. (prev + num) | 0 == wrap32.
          packed = (prev[4] + r.i()) | 0;
          q = quatInt8(packed);
        } else { packed = prev[4]; q = prev[3]; }
      }
      q = normalize(q);
      kfs.push([t, pos[0], pos[1], pos[2], vel[0], vel[1], vel[2], q[0], q[1], q[2], q[3]]);
      prev = [t, pos, vel, q, packed];
    }
    tracks.push({ eid, etype, meta, kfs });
  }
  const nct = r.i();
  if (nct > 0) { // engine parity: custom-track keyframe layout unknown -> stop here
    return { ver, tracks, events: [], bytesConsumed: r.p, byteTotal: total };
  }
  const events = [];
  const ne = r.i();
  for (let i = 0; i < ne; i++) {
    const tidx = r.b();
    const t = r.f();
    const etype = tidx !== 0 ? r.b() : -1;
    const ev = { tidx, t, etype };
    if (tidx === 2) { ev.pos = r.v3(); ev.qi = r.i(); }
    else if (tidx === 3) {
      ev.pos = r.v3(); ev.vel = r.v3(); ev.bid = r.i();
      ev.endPos = r.v3(); ev.endVel = r.v3(); ev.endT = r.f();
    } else if (tidx === 4) { ev.bid = r.i(); }
    else if (tidx === 5) { ev.targetId = r.i(); }
    events.push(ev);
  }
  return { ver, tracks, events, bytesConsumed: r.p, byteTotal: total };
}

// .vri players -> ledger-shape + the 1v1 gate inputs. Entity count falls back to
// meta-labeled motion tracks when .vri is absent (raw .vrb-only uploads).
export function mergeVri(parsed, vriJson) {
  const players = ((vriJson && vriJson.players) || []).map(p => ({
    name: p.name, kills: p.kills || 0, deaths: p.deaths || 0,
    team: p.team, vehicle: p.vehicle,
  }));
  const labeled = parsed.tracks.filter(t => t.meta).length;
  const playerCount = Math.max(players.length, labeled);
  // v17 (review item 1): the game's own verdict travels with the upload — the LAST
  // 'Match ended:' log line decides ('Alpha'/'Bravo'/'Draw', the same rule as
  // library.js verdictOf). The old kill-count guess returned a player name, which no
  // consumer could use and which lost draws.
  let winner = null;
  for (const e of (vriJson && vriJson.logEvents) || []) {
    const m = /^Match ended:\s*(.+?)\s*!?$/i.exec(String((e && e.message) || ''));
    if (!m) continue;
    winner = /^alpha wins/i.test(m[1]) ? 'Alpha' : /^bravo wins/i.test(m[1]) ? 'Bravo'
      : /^draw/i.test(m[1]) ? 'Draw' : null;
  }
  return { players, playerCount, isOneVOne: playerCount === 2, winner };
}