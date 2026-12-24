// Synthetic flight builder for detector tests: integrates a jet from speed + turn
// commands and emits keyframe rows [t,x,y,z,vx,vy,vz,qx,qy,qz,qw] (y = altitude, metres).
export const KT = 0.5144, FT = 3.28084;
const norm = v => { const m = Math.hypot(...v) || 1; return v.map(x => x / m); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const UP = [0, 1, 0];

// quaternion that turns +z (the nose axis) onto direction d
export function noseQuat(d) {
  const [x, y, z] = norm(d);
  if (z < -0.99999) return [0, 1, 0, 0];
  return (q => { const m = Math.hypot(...q); return q.map(c => c / m); })([-y, x, 0, 1 + z]);
}
function rotate(v, axis, rad) {   // Rodrigues
  const k = norm(axis), c = Math.cos(rad), s = Math.sin(rad), kv = cross(k, v), kd = dot(k, v);
  return v.map((x, i) => x * c + kv[i] * s + k[i] * kd * (1 - c));
}
// opts: p0 (m), dir, kt, T (s), turn(t) -> {axis, rate deg/s} | null, speed(t) -> kt
export function fly({ p0, dir, kt, T = 20, turn = () => null, speed = null, dt = 0.2 }) {
  let p = p0.slice(), v = norm(dir).map(x => x * kt * KT);
  const rows = [], sub = 10, h = dt / sub;
  for (let k = 0; k * dt <= T + 1e-9; k++) {
    const t = +(k * dt).toFixed(3);
    if (speed) v = norm(v).map(x => x * speed(t) * KT);
    rows.push([t, ...p, ...v, ...noseQuat(v)]);
    for (let j = 0; j < sub; j++) {
      const c = turn(t + j * h);
      if (c) v = rotate(v, c.axis, c.rate * Math.PI / 180 * h);
      p = p.map((x, i) => x + v[i] * h);
    }
  }
  return rows;
}
// point the nose of `rows` at the aim point (target motion + own motion + gravity drop)
export function aimAt(rows, target, from = 0, to = Infinity) {
  return rows.map((r, i) => {
    if (r[0] < from || r[0] > to) return r;
    const g = target[Math.min(i, target.length - 1)];
    const d0 = [g[1] - r[1], g[2] - r[2], g[3] - r[3]];
    let tof = Math.hypot(...d0) / 1030, d = d0;
    for (let k = 0; k < 4; k++) {
      d = [0, 1, 2].map(c => d0[c] + (g[4 + c] - r[4 + c]) * tof + (c === 1 ? 4.905 * tof * tof : 0));
      tof = Math.hypot(...d) / 1030;
    }
    return [...r.slice(0, 7), ...noseQuat(d)];
  });
}
const noseOf = q => [2 * (q[0] * q[2] + q[3] * q[1]), 2 * (q[1] * q[2] - q[3] * q[0]), 1 - 2 * (q[0] * q[0] + q[1] * q[1])];
// rounds leave the nose of `rows` at 1,030 m/s relative to the jet, every 0.05 s
export function shoot(rows, shooter, from, to) {
  const out = [];
  for (let t = from; t <= to + 1e-9; t += 0.05) {
    const r = rows.reduce((a, b) => (Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a));
    const n = noseOf(r.slice(7)), dt = t - r[0];
    out.push({ t: +t.toFixed(3), shooter, pos: [0, 1, 2].map(c => r[1 + c] + r[4 + c] * dt),
      vel: [0, 1, 2].map(c => r[4 + c] + n[c] * 1030) });
  }
  return out;
}
export const replay = (me, him, bullets = [], hits = [], veh = [1, 1], kills = []) => ({
  keyframes: { dave: me, opponent: him }, bullets, hits,
  tracks: { dave: { eid: 0, label: 'Me' }, opponent: { eid: 1, label: 'Him' } }, eids: {},
  ledger: { players: [{ name: 'Me', vehicle: veh[0] }, { name: 'Him', vehicle: veh[1] }], gun_kills: kills },
  timeline: { header: { dave_label: 'Me', opp_label: 'Him', end_t: me[me.length - 1][0] } },
});
export const ME = { self: 'dave', bandit: 'opponent' }, HIM = { self: 'opponent', bandit: 'dave' };
