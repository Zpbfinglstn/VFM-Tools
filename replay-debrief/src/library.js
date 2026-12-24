// Replay library model: which files belong together, what the small .vri score file says about
// a match, and how the list is searched, filtered and sorted. Pure (no DOM, no app state), and
// it never touches the .vrb motion data: 260 replays list from about 130 kB of .vri text.
export const JET_NAMES = { 0: 'T-15', 1: 'T-16', 2: 'T-18' };
export const UNKNOWN_JET = 'Unknown jet';
export const jetName = v => JET_NAMES[v] || UNKNOWN_JET;
export const norm = s => String(s == null ? '' : s).trim().toLowerCase();

// files: [{name, path?, file}]. A .vri belongs to the .vrb with the same name in the same folder.
export function pairFiles(files) {
  const stem = f => (f.path || f.name).replace(/\.(vrb|vri)$/i, '').toLowerCase();
  const vri = new Map();
  for (const f of files) if (/\.vri$/i.test(f.name)) vri.set(stem(f), f.file);
  return files.filter(f => /\.vrb$/i.test(f.name)).map(f => ({
    name: f.name.replace(/\.vrb$/i, ''), path: f.path || '', vrb: f.file, vri: vri.get(stem(f)) || null, meta: null }));
}

// Merge new entries into the list. The same file loaded twice replaces the old entry; a
// different file with the same name gets " (2)", because the name is the key everywhere.
export function mergeEntries(list, incoming) {
  const same = (a, b) => (a.path && a.path === b.path)
    || !!(a.vrb && b.vrb && a.vrb.size === b.vrb.size && a.vrb.lastModified === b.vrb.lastModified && a.base === b.base);
  const out = list.slice(), added = [];
  const used = new Set(out.map(e => e.name));
  for (const e of incoming) {
    e.base = e.base || e.name;
    const i = out.findIndex(o => o.base === e.base && same(o, e));
    if (i >= 0) { e.name = out[i].name; if (!e.vri && out[i].vri) { e.vri = out[i].vri; e.meta = out[i].meta; } out[i] = e; added.push(e); continue; }
    for (let n = 2; used.has(e.name); n++) e.name = `${e.base} (${n})`;
    used.add(e.name); out.push(e); added.push(e);
  }
  return { list: out, added };
}

// ---- what the .vri says --------------------------------------------------------------
export function readMeta(vri) {
  const players = (Array.isArray(vri && vri.players) ? vri.players : []).filter(p => p && p.name != null).map(p => ({
    name: String(p.name), team: p.team != null ? p.team : null, vehicle: p.vehicle != null ? p.vehicle : null,
    kills: Number(p.kills) || 0, deaths: Number(p.deaths) || 0 }));
  let winTeam = null, draw = false;
  for (const e of Array.isArray(vri && vri.logEvents) ? vri.logEvents : []) { // the game's own verdict, last one counts
    const m = /^Match ended: (.+?)!?$/i.exec(String((e && e.message) || ''));
    if (!m) continue;
    winTeam = /^alpha wins/i.test(m[1]) ? 0 : /^bravo wins/i.test(m[1]) ? 1 : null;
    draw = /^draw/i.test(m[1]);
  }
  return { players, duration: Number.isFinite(vri && vri.duration) ? vri.duration : null,
    stamp: vri && vri.s_timeRecorded ? String(vri.s_timeRecorded) : '', date: null, winTeam, draw, scored: true };
}

// "2/22/2026 4:20:49 PM" is written in the recording PC's regional format, so day/month order
// is decided over the whole library: a first number above 12 settles it, then AM/PM.
const STAMP = /^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})[ ,T]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([ap])?/i;
export function resolveDates(entries) {
  const rows = entries.map(e => (e.meta && STAMP.exec(e.meta.stamp)) || null);
  let dayFirst = null;
  for (const m of rows) if (m && m[1].length < 3) { if (+m[1] > 12) dayFirst = true; else if (+m[2] > 12) dayFirst = false; }
  entries.forEach((e, i) => {
    const m = rows[i];
    if (!e.meta) return;
    if (!m) { e.meta.date = (e.vrb && e.vrb.lastModified) || null; return; }
    const yearFirst = m[1].length === 4, df = dayFirst == null ? !m[7] : dayFirst;
    const [y, mo, d] = yearFirst ? [+m[1], +m[2], +m[3]] : df ? [+m[3], +m[2], +m[1]] : [+m[3], +m[1], +m[2]];
    const hr = m[7] ? (+m[4] % 12) + (/p/i.test(m[7]) ? 12 : 0) : +m[4];
    const t = new Date(y < 100 ? 2000 + y : y, mo - 1, d, hr, +m[5], +(m[6] || 0)).getTime();
    e.meta.date = Number.isFinite(t) ? t : null;
  });
}

// ---- one pilot's view of a match ------------------------------------------------------
export const isDuel = meta => !!meta && meta.players.length === 2;
export function seatOf(meta, pilot) { // { me, foes } or null when that pilot was not there
  const me = meta && meta.players.find(p => norm(p.name) === norm(pilot));
  if (!me) return null;
  const others = meta.players.filter(p => p !== me);
  const foes = isDuel(meta) || me.team == null ? others : others.filter(p => p.team !== me.team);
  return { me, foes };
}
// ---- the game's verdict: ONE rule for every consumer (library, trends, lessons, coach) ----
// verdictOf reads the verdict from a readMeta meta ({winTeam, draw}) or from a ledger
// ({winner: 'Alpha'|'Bravo'|'Draw', draw}) — the cache JSON (tools/debrief_json.py records
// draws) and the browser upload (src/vrbparse.js mergeVri) both carry it; null when the
// data has no verdict. seatResult applies it: a verdict win/loss decides, a draw stays a
// draw, and the kill/crash tally is only the fallback when no verdict exists.
export function verdictOf(src) {
  if (!src) return null;
  if (src.winTeam != null) return { winTeam: src.winTeam, draw: false };
  if (src.draw) return { winTeam: null, draw: true };
  const w = String(src.winner == null ? '' : src.winner).trim().toLowerCase();
  if (/^alpha/.test(w)) return { winTeam: 0, draw: false };
  if (/^bravo/.test(w)) return { winTeam: 1, draw: false };
  if (/^draw/.test(w)) return { winTeam: null, draw: true };
  return null;
}
export function seatResult(v, self, foe, duel) { // 'win' | 'loss' | 'draw' | null for one seat
  if (v) {
    if (v.draw) return 'draw';
    if (v.winTeam != null && self && self.team != null) return v.winTeam === self.team ? 'win' : 'loss';
  }
  if (duel && self && foe) { // no verdict in the log: fall back on the score
    const sk = self.kills | 0, fk = foe.kills | 0, sd = self.deaths | 0, fd = foe.deaths | 0;
    if (sk !== fk) return sk > fk ? 'win' : 'loss';
    if (sd !== fd) return sd < fd ? 'win' : 'loss';
  }
  return null;
}
export function resultFor(meta, pilot) { // 'win' | 'loss' | 'draw' | null (not recorded)
  const s = seatOf(meta, pilot);
  if (!s || !meta.scored) return null;
  return seatResult(verdictOf(meta), s.me, s.foes[0], isDuel(meta));
}
export function pilotCounts(entries) { // [{name, count}], most frequent first
  const by = new Map();
  for (const e of entries) for (const k of new Set(((e.meta && e.meta.players) || []).map(p => norm(p.name)).filter(Boolean))) {
    const o = by.get(k) || { name: e.meta.players.find(p => norm(p.name) === k).name, count: 0 };
    o.count++; by.set(k, o);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
const uniq = a => [...new Set(a)].sort();
export function jetChoices(entries, pilot) {
  const mine = [], theirs = [];
  for (const e of entries) { const s = seatOf(e.meta, pilot); if (s) { mine.push(jetName(s.me.vehicle)); theirs.push(...s.foes.map(f => jetName(f.vehicle))); } }
  return { mine: uniq(mine), theirs: uniq(theirs) };
}

// ---- list ------------------------------------------------------------------------------
export const NO_FILTER = { text: '', result: '', mine: '', theirs: '', type: '', sort: 'date', dir: -1 };
const RANK = { win: 3, draw: 2, loss: 1 };
const natural = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
export function dateText(ms, withTime = true) {
  if (!ms) return '';
  return new Date(ms).toLocaleString(undefined, Object.assign({ year: 'numeric', month: 'short', day: 'numeric' }, withTime ? { hour: '2-digit', minute: '2-digit' } : {}));
}
export function filterSort(entries, pilot, q) {
  const words = norm(q.text).split(/\s+/).filter(Boolean);
  const rows = entries.filter(e => {
    const s = seatOf(e.meta, pilot), res = resultFor(e.meta, pilot);
    if (q.type && (q.type === 'duel') !== isDuel(e.meta)) return false;
    if (q.result && res !== q.result) return false;
    if (q.mine && !(s && jetName(s.me.vehicle) === q.mine)) return false;
    if (q.theirs && !(s && s.foes.some(f => jetName(f.vehicle) === q.theirs))) return false;
    if (!words.length) return true;
    const hay = norm([e.name, dateText(e.meta && e.meta.date), res, ...((e.meta && e.meta.players) || []).flatMap(p => [p.name, jetName(p.vehicle)])].join(' '));
    return words.every(w => hay.includes(w));
  });
  const key = { date: e => (e.meta && e.meta.date) || null, duration: e => (e.meta && e.meta.duration) || null,
    result: e => RANK[resultFor(e.meta, pilot)] || null }[q.sort];
  return rows.sort((a, b) => {
    if (!key) return natural(a, b) * q.dir;
    const x = key(a), y = key(b);
    if (x == null || y == null) return (x == null) - (y == null) || natural(a, b);   // unknown always last
    return (x - y) * q.dir || natural(b, a);
  });
}

// Wins and losses by jet matchup, 1v1 only.
export function matchups(entries, pilot) {
  const by = new Map();
  for (const e of entries) {
    if (!isDuel(e.meta)) continue;
    const s = seatOf(e.meta, pilot);
    if (!s) continue;
    const mine = jetName(s.me.vehicle), theirs = jetName(s.foes[0].vehicle), k = mine + '|' + theirs;
    const o = by.get(k) || { mine, theirs, n: 0, win: 0, loss: 0, draw: 0, open: 0 };
    o.n++; o[resultFor(e.meta, pilot) || 'open']++; by.set(k, o);
  }
  return [...by.values()].sort((a, b) => b.n - a.n || a.mine.localeCompare(b.mine));
}
