// Phase E3: jet planforms + type resolution (Dave's item 3). LEAF module —
// imports NOTHING (render.js imports it). Planforms are top-view polygons in
// body axes (x-right, z-fwd, y=0), "modeled after" real jets — approximate dims
// for rendering only, NO aerodynamic claim (spec constraint). Jet ID source is
// .vri players[].vehicle ONLY (0=T15/1=T16/2=T18; README §4 jet mapping) —
// raw-.vrb etype is TEAM, never jet. Name match is EXACT (strip+lower equality —
// the r157 '15' vs 'f-15destroyer' substring trap, judge pre-gate), never guess
// from track count; missing/meta-less -> 'generic', never throws.
export const PLANFORMS = {
  // F-15 Eagle: L~19.4 m, span~13.0 m — large twin-tail interceptor
  T15: { len: 19.4, span: 13.0, pts: [
    [0, 0, 9.7], [1.1, 0, 4.0], [1.8, 0, 0.5], [6.5, 0, -2.8], [6.2, 0, -4.0],
    [2.0, 0, -3.4], [1.4, 0, -6.5], [3.4, 0, -8.8], [0.5, 0, -8.2], [0, 0, -9.7],
    [-0.5, 0, -8.2], [-3.4, 0, -8.8], [-1.4, 0, -6.5], [-2.0, 0, -3.4],
    [-6.2, 0, -4.0], [-6.5, 0, -2.8], [-1.8, 0, 0.5], [-1.1, 0, 4.0]] },
  // F-16 Falcon: L~15.0 m, span~9.9 m — single-engine delta + strakes
  T16: { len: 15.0, span: 9.9, pts: [
    [0, 0, 7.5], [0.9, 0, 3.0], [1.5, 0, 0.3], [4.95, 0, -2.6], [4.6, 0, -3.6],
    [1.7, 0, -3.0], [1.1, 0, -5.6], [2.8, 0, -7.2], [0.4, 0, -6.6], [0, 0, -7.5],
    [-0.4, 0, -6.6], [-2.8, 0, -7.2], [-1.1, 0, -5.6], [-1.7, 0, -3.0],
    [-4.6, 0, -3.6], [-4.95, 0, -2.6], [-1.5, 0, 0.3], [-0.9, 0, 3.0]] },
  // F/A-18 Hornet: L~18.3 m, span~11.4 m — twin-tail, leading-edge extensions
  T18: { len: 18.3, span: 11.4, pts: [
    [0, 0, 9.15], [1.0, 0, 4.2], [2.2, 0, 1.0], [5.7, 0, -2.2], [5.4, 0, -3.4],
    [2.2, 0, -3.0], [1.6, 0, -6.0], [3.6, 0, -8.4], [0.5, 0, -7.8], [0, 0, -9.15],
    [-0.5, 0, -7.8], [-3.6, 0, -8.4], [-1.6, 0, -6.0], [-2.2, 0, -3.0],
    [-5.4, 0, -3.4], [-5.7, 0, -2.2], [-2.2, 0, 1.0], [-1.0, 0, 4.2]] },
  // generic: symmetric delta placeholder when vehicle unknown/missing
  generic: { len: 11.4, span: 8.0, pts: [
    [0, 0, 6.0], [0.8, 0, 2.0], [4.0, 0, -2.0], [3.6, 0, -3.2],
    [1.0, 0, -2.8], [0.4, 0, -5.4], [-0.4, 0, -5.4], [-1.0, 0, -2.8],
    [-3.6, 0, -3.2], [-4.0, 0, -2.0], [-0.8, 0, 2.0]] },
};

// Scale adjudication (architect 91c3328, option b): uniform inflation so the
// silhouette replaces the phase-B icon it replaces at comparable projected size.
// INK_SCALE = MARKER_M / T16_SPAN = 50 / 9.9 — render.js MARKER_M (50 m icon)
// normalized to the T16 span. RELATIVE span ratios preserved (T15 > T18 > T16
// at base); NO metric-scale claim in UI text/docs (spec constraint). If MARKER_M
// ever changes, update this constant — jetmodels.test.mjs guards the ratio.
export const INK_SCALE = 50 / 9.9;

const VEH = { 0: 'T15', 1: 'T16', 2: 'T18' };

export function rotQ(q, v) { // v16.3: exported for render.js 3D faces // v' = v + 2w(q×v) + 2(q×(q×v)) — same formula as overlays.js
  const a = [q[1] * v[2] - q[2] * v[1], q[2] * v[0] - q[0] * v[2], q[0] * v[1] - q[1] * v[0]];
  const b = [q[1] * a[2] - q[2] * a[1], q[2] * a[0] - q[0] * a[2], q[0] * a[1] - q[1] * a[0]];
  return [v[0] + 2 * (q[3] * a[0] + b[0]), v[1] + 2 * (q[3] * a[1] + b[1]),
          v[2] + 2 * (q[3] * a[2] + b[2])];
}

export function jetType(data) {
  // {dave, opp} jet IDs: ledger.players (dict = cache shape, list = .vri-bridge
  // shape) matched EXACTLY against header labels -> vehicle -> T15/T16/T18.
  const led = data && data.ledger && data.ledger.players;
  const hl = (data && data.timeline && data.timeline.header) || {};
  const players = Array.isArray(led) ? led
    : (led && typeof led === 'object') ? Object.values(led) : [];
  const resolve = label => {
    const want = String(label == null ? '' : label).trim().toLowerCase();
    if (!want) return 'generic';
    const p = players.find(x => x && String(x.name == null ? '' : x.name)
      .trim().toLowerCase() === want);
    return (p && VEH[p.vehicle]) || 'generic';
  };
  // v5: keys match PERSPECTIVE track keys ('dave'/'opponent') — render.js looks up
  // jt[sl.bandit] with sl.bandit='opponent'; the old 'opp' key silently missed.
  // v16.5.1: resolve EVERY allTracks key — stray aircraft ('15' in r157) previously
  // fell through to the pair jets and rendered with the wrong planform.
  const out = { dave: resolve(hl.dave_label), opponent: resolve(hl.opp_label) };
  for (const tr of (data && data.allTracks) || []) {
    if (tr && tr.key) out[tr.key] = resolve(tr.label);
  }
  return out;
}

export function cockpitMesh(model) {
  // v4 (Gemini pass 3): 3D wireframe for cockpit view. The flat planform alone
  // collapses to a 1px sliver at co-altitude; the dorsal spine + vertical tails
  // give it volume so bank/aspect read at any attitude. Body axes: x-right,
  // y-up, z-forward. Rendering only — approximate dims, NO aerodynamic claim.
  const pf = PLANFORMS[model] || PLANFORMS.generic;
  const L = pf.len;
  const outline = pf.pts.map(p => [p[0], p[1], p[2]]);
  outline.push(outline[0].slice()); // close the polygon
  const spine = [[0, 0.05, L * 0.45], [0, 0.7, L * 0.12], [0, 0.95, -L * 0.12],
                 [0, 0.35, -L * 0.42]]; // dorsal fuselage + canopy ridge
  const meshes = [outline, spine];
  // v16.3 §6: tails upgraded from single lines to closed swept-fin polygons
  // ([rootFwd, tipFwd, tipAft, rootAft, rootFwd]) + ventral keel — side-on bandits
  // read in cockpit view too.
  if (model === 'T15') { // upright twin tails
    meshes.push([[1.6, 0.2, -L * 0.15], [1.6, 1.9, -L * 0.38], [1.6, 1.9, -L * 0.48], [1.6, 0.2, -L * 0.28], [1.6, 0.2, -L * 0.15]],
                [[-1.6, 0.2, -L * 0.15], [-1.6, 1.9, -L * 0.38], [-1.6, 1.9, -L * 0.48], [-1.6, 0.2, -L * 0.28], [-1.6, 0.2, -L * 0.15]]);
  } else if (model === 'T18') { // canted twin tails
    meshes.push([[1.0, 0.2, -L * 0.2], [2.3, 1.6, -L * 0.44], [2.0, 1.6, -L * 0.54], [0.8, 0.2, -L * 0.28], [1.0, 0.2, -L * 0.2]],
                [[-1.0, 0.2, -L * 0.2], [-2.3, 1.6, -L * 0.44], [-2.0, 1.6, -L * 0.54], [-0.8, 0.2, -L * 0.28], [-1.0, 0.2, -L * 0.2]]);
  } else { // T16 + generic: single vertical tail — closed swept fin
    meshes.push([[0, 0.3, -L * 0.18], [0, 1.7, -L * 0.42], [0, 1.7, -L * 0.55], [0, 0.3, -L * 0.30], [0, 0.3, -L * 0.18]]);
  }
  // ventral keel
  meshes.push([[0, -0.3, L * 0.15], [0, -1.0, -L * 0.25], [0, -0.3, -L * 0.45], [0, -0.3, L * 0.15]]);
  return meshes;
}

export function jet3DFaces(model) {
  // v16.3 §6 (Gemini): 3D body-axis polygons {part, pts} in REAL meters — render.js
  // scales by INK_SCALE for orbit; cockpitMesh stays real-scale. Approximate ink
  // geometry, NO aerodynamic claim. part: wing | fuselage | canopy | tail.
  const pf = PLANFORMS[model] || PLANFORMS.generic;
  const L = pf.len;
  const faces = [{ part: 'wing', pts: pf.pts.map(p => p.slice()) }];
  // fuselage: extruded box — dorsal y=+0.9 / ventral y=-0.7, half-width 0.85 m
  const zN = L * 0.40, zF = -L * 0.45;
  faces.push({ part: 'fuselage', pts: [[0.85, 0.9, zN], [0.85, 0.9, zF], [0.85, -0.7, zF], [0.85, -0.7, zN]] });
  faces.push({ part: 'fuselage', pts: [[-0.85, 0.9, zF], [-0.85, 0.9, zN], [-0.85, -0.7, zN], [-0.85, -0.7, zF]] });
  faces.push({ part: 'fuselage', pts: [[-0.85, 0.9, zN], [0.85, 0.9, zN], [0.85, 0.9, zF], [-0.85, 0.9, zF]] });
  faces.push({ part: 'fuselage', pts: [[-0.85, -0.7, zF], [0.85, -0.7, zF], [0.85, -0.7, zN], [-0.85, -0.7, zN]] });
  // canopy: raised forward-dorsal bubble — y +0.9..+1.65, z +0.32L..-0.05L
  const czN = L * 0.32, czF = -L * 0.05, cy1 = 1.65, cMid = czF + (czN - czF) * 0.35;
  faces.push({ part: 'canopy', pts: [[-0.55, 0.9, czN], [0.55, 0.9, czN], [0.55, cy1, cMid], [-0.55, cy1, cMid]] });
  faces.push({ part: 'canopy', pts: [[-0.55, cy1, cMid], [0.55, cy1, cMid], [0.55, cy1, czF], [-0.55, cy1, czF]] });
  // vertical tails — prominent swept fins (Gemini dims, real meters)
  if (model === 'T15') { // twin upright, x=±1.6, z -3.0..-8.6, y 0.3..4.0
    for (const s of [1, -1]) faces.push({ part: 'tail', pts: [
      [s * 1.6, 0.3, -3.0], [s * 1.6, 0.3, -5.6], [s * 1.6, 4.0, -8.6], [s * 1.6, 4.0, -6.2]] });
  } else if (model === 'T18') { // twin outward-canted: root ±1.2/y0.3 -> tip ±2.5/y3.8, z -2.8..-8.2
    for (const s of [1, -1]) faces.push({ part: 'tail', pts: [
      [s * 1.2, 0.3, -2.8], [s * 1.2, 0.3, -5.4], [s * 2.5, 3.8, -8.2], [s * 2.5, 3.8, -5.8]] });
  } else if (model === 'T16') { // single tall fin x=0, z -1.6..-7.4, y 0.4..4.2
    faces.push({ part: 'tail', pts: [[0, 0.4, -1.6], [0, 0.4, -4.2], [0, 4.2, -7.4], [0, 4.2, -5.2]] });
  } else { // generic: proportional single fin (L/15 of T16 dims)
    const k = L / 15;
    faces.push({ part: 'tail', pts: [[0, 0.4 * k, -1.6 * k], [0, 0.4 * k, -4.2 * k],
                                     [0, 4.2 * k, -7.4 * k], [0, 4.2 * k, -5.2 * k]] });
  }
  return faces;
}

export function silhouette(model, quat, pos) {
  // planform pts scaled by INK_SCALE (uniform, no per-call param), rotated by
  // attitude quat, translated to pos -> world pts
  const pf = PLANFORMS[model] || PLANFORMS.generic;
  return pf.pts.map(p => {
    const v = rotQ(quat, [p[0] * INK_SCALE, p[1] * INK_SCALE, p[2] * INK_SCALE]);
    return [pos[0] + v[0], pos[1] + v[1], pos[2] + v[2]];
  });
}