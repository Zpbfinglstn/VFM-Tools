// Phase E1: upload-first launch flow. Standalone (file://) shows this screen —
// nothing preloaded (Dave's privacy requirement). Dev (http://) auto-loads the
// cache instead, so the 27-case harness is untouched; ?upload=1 forces this screen
// for the 3 E1 harness cases. Parses a user .vrb in-browser (vrbparse.js), gates
// on 1v1, maps to the in-memory cache shape, and suppresses the doctrine/lessons
// analysis on raw-.vrb uploads (engine-computed annotations aren't available) with
// a visible badge. A processed debrief (.json) imports at full fidelity.
import { state, render, replayHooks, camDefaults } from './app.js';
import { parseVrb, mergeVri, pickTracks, nearestAt, classifyAircraft, classifyProjectiles, inferShooter } from './vrbparse.js';
import { computeAndAttach } from './doctrine-engine.js';
import { getPerspective, setPerspective, isMulti, listPlayers } from './perspective.js';
import { SETTINGS } from './settings.js';

let screen = null, badge = null;

function el(tag, attrs, kids) {
  const e = document.createElement(tag);
  for (const k in attrs) { if (k === 'text') e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]); }
  for (const c of kids || []) e.appendChild(c);
  return e;
}

// v16.4.3 (Gemini §6): derive gun_kills from hit clusters — raw .vrb uploads never
// populated ledger.gun_kills, so segmentReplay analysed tumbling wrecks past the
// kill. Clusters = hits >4.0 s apart; lethal = gunfire within [t-3.0, t+0.1] AND a
// track cut/teleport within 15 s or end-of-track; capped at total player deaths.
function deriveGunKills(parsed, bullets, hits, ledger, ids) {   // v16.4.5: ids = {daveEid, daveLabel, oppEid, oppLabel}
  const hs = (hits || []).slice().sort((a, b) => a.t - b.t);
  const clusters = [];
  for (const h of hs) {
    const c = clusters[clusters.length - 1];
    // v16.4.4 §4: cluster span measured to the LAST hit — a >4 s tail after a long
    // burst used to split one kill into two clusters.
    if (c && h.t - c.lastT <= 4.0) { c.lastT = h.t; continue; }
    clusters.push({ t: h.t, lastT: h.t, targetId: h.targetId });
  }
  if (!clusters.length) return [];
  const fired = c => (bullets || []).some(b => b.t >= c.t - 3.0 && b.t <= c.t + 0.1);
  const tracks = parsed.tracks || [];
  const ends = tracks.map(tr => { const k = tr.kfs || []; return k.length ? k[k.length - 1][0] : 0; });
  const endT = ends.length ? Math.max(...ends) : 0;
  const cutSoon = t => {
    for (const tr of tracks) {
      const k = tr.kfs || [];
      for (let i = 1; i < k.length; i++) {
        if (k[i][0] <= t || k[i][0] > t + 15) continue;
        const dt = k[i][0] - k[i - 1][0];
        if (dt > 1.0) return true;
        const jump = Math.hypot(k[i][1] - k[i - 1][1], k[i][2] - k[i - 1][2], k[i][3] - k[i - 1][3]);
        const spd = Math.hypot(k[i - 1][4], k[i - 1][5], k[i - 1][6]) || 1;
        if (jump > 3.0 * spd * dt) return true;
      }
    }
    return false;
  };
  // v16.4.4 §4: victim-track end (not max(ends)) — a third party's longer track masked
  // the victim's own cut; slice(-deaths) keeps the FINAL lethal clusters.
  const endByEid = {};
  for (const tr of tracks) { const k = tr.kfs || []; if (k.length) endByEid[tr.eid] = k[k.length - 1][0]; }
  const lethal = clusters.filter(c => fired(c) && ((endByEid[c.targetId] != null ? endByEid[c.targetId] : endT) - c.lastT <= 15 || cutSoon(c.t)));
  const deaths = ((ledger && ledger.players) || []).reduce((a, p) => a + (p.deaths || 0), 0);
  const use = deaths > 0 ? lethal.slice(-deaths) : lethal;
  // v16.4.5: killer/victim so raw .vrb uploads get identical outcome detection.
  // v16.5: multi-aircraft — victim = any aircraft with that eid; killer = the
  // bullet shooter in the firing window (null when attribution is null/absent).
  if (ids && ids.eid2label) {
    return use.map(c => {
      const victim = ids.eid2label[c.targetId] != null ? ids.eid2label[c.targetId] : null;
      let killer = null;
      for (const b of (bullets || [])) {
        if (b.t < c.t - 3.0 || b.t > c.t + 0.1) continue;
        if (b.shooter != null && b.shooter !== victim) { killer = b.shooter; break; }
      }
      return { t: c.t, method: 'Gun', victim, killer };
    });
  }
  return use.map(c => ({ t: c.t, method: 'Gun',
    victim: c.targetId === ids.daveEid ? ids.daveLabel : (c.targetId === ids.oppEid ? ids.oppLabel : null),
    killer: c.targetId === ids.daveEid ? ids.oppLabel : (c.targetId === ids.oppEid ? ids.daveLabel : null) }));
}

// parseVrb output -> the in-memory cache shape app.js renders. Raw-.vrb uploads
// carry NO timeline (doctrine/regime annotations are engine-computed), so segments
// are empty: scene + telemetry + visuals work, analysis shows nothing (suppressed).
function toCacheShape(parsed, vri, name) {
  // engine attribution (regime.py:126-166): dave = track labeled 'dave', opponent =
  // smallest closest-approach; bullets get nearest-muzzle shooters (E2 tracers color
  // by shooter on the raw-.vrb path too)
  const [dave, opp] = pickTracks(parsed.tracks);
  const named = tr => (tr ? (tr.meta ? String(tr.meta[1]) : String(tr.eid)) : null);
  const kf = tr => (tr ? tr.kfs : []);
  // v16.5: multi-aircraft classification — every labeled aircraft joins allTracks
  // (keys: engine pair + 'p<eid>'); non-aircraft tracks split into missiles
  // (>350 m/s) and flares (<=350 m/s) with launch-point shooter inference.
  const aircraft = classifyAircraft(parsed.tracks);
  const multi = aircraft.length > 2;
  const teamOf = {};
  for (const p of (vri && vri.players) || []) teamOf[String(p.name).toLowerCase()] = p.team;
  const times0 = [...kf(dave), ...kf(opp)].map(k => k[0]);
  const endT0 = times0.length ? Math.max(...times0) : 0;
  let allTracks = null, missiles = null, flares = null, keyframes = null;
  if (multi) {
    allTracks = aircraft.map(tr => ({
      key: tr === dave ? 'dave' : (tr === opp ? 'opponent' : 'p' + tr.eid),
      eid: tr.eid, label: named(tr) || ('p' + tr.eid),
      team: teamOf[String(named(tr) || '').toLowerCase()] != null
        ? teamOf[String(named(tr)).toLowerCase()] : null,
      kfs: tr.kfs }));
    // v16.5: pair keyframes FIRST — camDefaults/__vfmJets/legend read
    // keyframes.dave + keyframes.opponent (r157's regime opp is the stray
    // '15' track, not a labeled player); aircraft keys merge over the pair.
    keyframes = { dave: kf(dave), opponent: kf(opp) };
    for (const t of allTracks) keyframes[t.key] = t.kfs;
    const cls = classifyProjectiles(parsed.tracks);
    missiles = cls.missiles.map(m => {
      const s = inferShooter(m, aircraft);
      return Object.assign({}, m, {
        shooter: s ? s.label : null,
        shooterTeam: s && teamOf[String(s.label).toLowerCase()] != null
          ? teamOf[String(s.label).toLowerCase()] : null });
    });
    flares = cls.flares;
  }
  const times = allTracks
    ? allTracks.reduce((a, t) => a.concat(t.kfs.map(k => k[0])), [])
    : times0;
  const endT = times.length ? Math.max(...times) : endT0;
  const bullets = parsed.events.filter(e => e.tidx === 3).map(e => {
    const dist = (tr, i) => (i < 0 ? Infinity
      : Math.hypot(e.pos[0] - tr.kfs[i][1], e.pos[1] - tr.kfs[i][2],
                   e.pos[2] - tr.kfs[i][3]));
    let shooter = null;
    if (multi) {
      // v16.5: nearest AIRCRAFT within 100 m of the bullet at fire time, else null
      // (8-ship lobbies make nearest-muzzle guessing worse than honest silence).
      let best = null, bestD = Infinity;
      for (const tr of aircraft) {
        const d = dist(tr, nearestAt(tr.kfs, e.t));
        if (d < bestD) { bestD = d; best = tr; }
      }
      shooter = best && bestD <= 100 ? named(best) : null;
    } else {
      shooter = dave && opp
        ? (dist(dave, nearestAt(dave.kfs, e.t)) <= dist(opp, nearestAt(opp.kfs, e.t))
          ? named(dave) : named(opp))
        : null;
    }
    return { pos: e.pos, vel: e.vel, t: e.t, shooter, endT: e.endT };
  });
  const hits = parsed.events.filter(e => e.tidx === 5)
    .map(e => ({ t: e.t, targetId: e.targetId }));  // F2: Damage events (ruling e683b3a)
  const ledger = mergeVri(parsed, vri);
  const eid2label = {};
  for (const tr of parsed.tracks || []) eid2label[tr.eid] = named(tr);
  return {
    name, schema: 1,
    keyframes: keyframes || { dave: kf(dave), opponent: kf(opp) },
    eids: { dave: dave ? dave.eid : null, opponent: opp ? opp.eid : null },
    allTracks, missiles, flares,   // v16.5: null on 1v1 uploads (isMulti gates on them)
    timeline: {
      header: { end_t: endT, dave_label: named(dave) || 'SELF',
                opp_label: named(opp) || 'BANDIT' },
      segments: [], transitions: [],
    },
    ledger: { players: ledger.players, kills_ledger: ledger.players.map(p => ({
      player: p.name, kills: p.kills, deaths: p.deaths })), winner: ledger.winner,
      gun_kills: deriveGunKills(parsed, bullets, hits, ledger, multi
        ? { eid2label }   // v16.5: multi attribution (victim = any aircraft eid)
        : { daveEid: dave ? dave.eid : null, daveLabel: named(dave) || 'SELF', oppEid: opp ? opp.eid : null, oppLabel: named(opp) || 'BANDIT' }) },   // v16.4.3 §6 + v16.4.5 §3
    bullets,
    hits,
    _oneVOne: ledger.isOneVOne, _playerCount: ledger.playerCount,
  };
}

function showBadge(msg) {
  if (!badge) {
    badge = el('div', { id: 'vfm-multi-badge' });
    badge.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);' +
      'background:#d29922;color:#1a1206;padding:4px 12px;border-radius:6px;font-weight:600;' +
      'z-index:60;box-shadow:0 2px 8px rgba(0,0,0,.5)';
    document.body.appendChild(badge);
  }
  badge.textContent = msg;
  badge.style.display = 'block';
}

// Bug 2: a visible toast that works even when the upload screen is hidden (after the
// first load, fail()'s #vfm-upload-err lives on the hidden screen -> silent failures).
function showToast(msg, isErr) {
  let t = document.getElementById('vfm-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'vfm-toast';
    t.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);' +
      'padding:6px 14px;border-radius:6px;font-weight:600;z-index:70;' +
      'box-shadow:0 2px 8px rgba(0,0,0,.5);max-width:80vw;text-align:center';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.style.background = isErr ? '#d23b3b' : '#d29922';
  t.style.color = isErr ? '#fff' : '#1a1206';
  t.style.display = 'block';
  clearTimeout(t._t);
  t._t = setTimeout(() => { t.style.display = 'none'; }, isErr ? 6000 : 3000);
}

async function loadVrb(vrbFile, vriFile) {
  const buf = await vrbFile.arrayBuffer();
  let parsed;
  try { parsed = parseVrb(buf); }
  catch (err) { fail(`parse failed: ${err.message}`); return; }
  let vri = null;
  if (vriFile) { try { vri = JSON.parse(await vriFile.text()); } catch { vri = null; } }
  const data = toCacheShape(parsed, vri, vrbFile.name.replace(/\.vrb$/i, ''));
  // v16.2 §1: single-file .vrb joins the Custom Replays group (was: invisible in the
  // dropdown until a folder load repopulated it).
  registerReplay({ name: data.name, data, gated: data._oneVOne === false,
                   playerCount: data._playerCount });
  populateDropdown();
  ensureBadgeListener();
  adopt(data);
}

function adopt(data) {
  // v7: timelines carry schema < 3 (v6 caches, raw uploads) — recompute once on load;
  // recompute with the v6 classifier on load so demo replays never show stale segments.
  // computeAndAttach stamps schema: 2, so this runs at most once per replay.
  // v16.5: computeAndAttach itself no-ops on _oneVOne === false (multi-aircraft
  // lobbies carry no 1v1 doctrine) — segments stay [] and Coach/Lessons render
  // the lobby scoreboard + kill feed instead.
  // v16.5.1: reset perspective BEFORE the recompute — a stale 'p2' from a previous
  // lobby has no track here and used to throw inside trackFeatures (viewer froze).
  const validPlayers = listPlayers(data).map(p => p.id);
  if (validPlayers.length && !validPlayers.includes(getPerspective().self)) {
    setPerspective(validPlayers[0], validPlayers);
  }
  if (isMulti(data)) SETTINGS.cameraFocus = 'self';
  if (typeof syncCamFocusBtn === 'function') syncCamFocusBtn();
  if (data._oneVOne !== false && data.timeline && ((data.timeline.schema || 1) < 10 || !(data.timeline.segments || []).length)) // v16.4.4: schema-10 timelines recompute (gun-card gate + strict eid damage)
    computeAndAttach(data);
  state.data = data;
  state.replayName = data.name;
  // F3b: registerReplay owns the index list; ensure the current replay is present
  // (E1 single-file path never calls registerReplay, so append-if-missing here).
  if (!state.indexEntries.some(x => x.name === data.name))
    state.indexEntries.push({ name: data.name, duration: data.timeline.header.end_t });
  if (screen) screen.style.display = 'none';
  if (data._oneVOne === false) showBadge('MULTI-AIRCRAFT — analysis suppressed');
  else if (badge) badge.style.display = 'none';
  state.t = 0;
  if (replayHooks.onReplayLoaded) replayHooks.onReplayLoaded();
  if (typeof window !== 'undefined')  // E1 harness parity hook (parsed vs cache)
    window.__vfmUpload = { kfD: data.keyframes.dave.length,
                           kfO: data.keyframes.opponent.length,
                           oneVOne: data._oneVOne, playerCount: data._playerCount };
  camDefaults(); // frame the uploaded replay (yaw/pitch/zoom + ext-based dist)
  render();
  if (replayHooks.onReplayReady) replayHooks.onReplayReady(); // v16.2 §1: 'View as:' populates on direct upload
}

function fail(msg) {
  const err = screen && screen.querySelector('#vfm-upload-err');
  if (err) { err.textContent = msg; err.style.display = 'block'; }
  showToast(msg, true); // Bug 2: visible even after the upload screen is hidden
}

// F3b (Dave item 6): pure folder/set parser — filter .vrb, pair .vri by BASENAME
// (missing -> mergeVri's labeled-track fallback, no gate data), per-replay 1v1 gate
// + EXACT-match jetType (toCacheShape/pickTracks, f-15destroyer trap intact).
// entries = [{name, file}] where file has arrayBuffer()/text() (File, or a resolved
// FileSystemFileHandle). Pure: no DOM / app state at call time -> node-testable.
export async function parseReplaySet(entries) {
  const ents = entries.map(e => ({ name: e.name, file: e.file || e })); // File OR {name,file}
  const vrbs = ents.filter(e => /\.vrb$/i.test(e.name));
  const vri = new Map();
  for (const e of ents) {
    const m = /^([\s\S]*)\.vri$/i.exec(e.name);
    if (m) vri.set(m[1].toLowerCase(), e.file);
  }
  const out = [];
  for (const e of vrbs) {
    const base = e.name.replace(/\.vrb$/i, '');
    let parsed;
    try { parsed = parseVrb(await e.file.arrayBuffer()); }
    catch { continue; } // unparseable .vrb -> skip (badge/fail handled by caller)
    const vf = vri.get(base.toLowerCase()) || null;
    let vj = null;
    if (vf) { try { vj = JSON.parse(await vf.text()); } catch { vj = null; } }
    const data = toCacheShape(parsed, vj, base);
    out.push({ name: base, data, gated: data._oneVOne === false,
               playerCount: data._playerCount });
  }
  return out;
}

// ---- F3b (Dave item 6): in-viewer replay loading -----------------------------
// Registry of loaded replays. Each gets a runtime-injected `vfm-data-<name>` JSON
// tag so app.js's FROZEN loadReplay loads it via embeddedReplay() (no cache fetch,
// no async co-listener clobber — works file:// and http). The dropdown change ->
// load wiring is app.js's existing listener (fed by the tag); upload.js adds only
// the badge/hook listener. Folder picker (showDirectoryPicker) is primary + file://-
// capable; the multi-file input is the non-Chromium + headless-testable fallback.
const loaded = new Map(); // name -> {data, gated, playerCount}
let badgeListener = null;

function registerReplay(r) {
  loaded.set(r.name, r);
  let tag = document.getElementById('vfm-data-' + r.name);
  if (!tag) {
    tag = document.createElement('script');
    tag.type = 'application/json';
    tag.id = 'vfm-data-' + r.name;
    document.body.appendChild(tag);
  }
  tag.textContent = JSON.stringify(r.data);
  const ent = { name: r.name, duration: r.data.timeline.header.end_t };
  const i = state.indexEntries.findIndex(x => x.name === r.name);
  if (i >= 0) state.indexEntries[i] = ent; else state.indexEntries.push(ent);
}

// v16.1 §3.2: bundled demo names from the embedded index tag (empty in dev builds)
function bundledNames() {
  const tag = document.getElementById('vfm-index');
  if (!tag) return [];
  try { return (JSON.parse(tag.textContent).replays || []).map(r => r.name); }
  catch (e) { return []; }
}

// v16.1 §3.2: keep bundled entries in state.indexEntries (K/D readouts; the
// custom<->bundled switch never loses either group).
function syncBundledIndex() {
  const tag = document.getElementById('vfm-index');
  if (!tag) return;
  try {
    for (const r of JSON.parse(tag.textContent).replays || [])
      if (!state.indexEntries.some(x => x.name === r.name))
        state.indexEntries.push({ name: r.name, duration: r.duration });
  } catch (e) { /* malformed index -> skip */ }
}

function populateDropdown() {
  const sel = document.getElementById('replay');
  if (!sel) return;
  syncBundledIndex();
  const cur = sel.value;
  sel.innerHTML = '';
  // v16.1 §3.2: two optgroups — custom uploads AND bundled demos stay selectable
  // (was: custom-only, wiping the bundled list on first upload — Gemini finding).
  const custom = [...loaded.keys()];
  const bundled = bundledNames().filter(n => !loaded.has(n));
  const group = (label, names) => {
    if (!names.length) return;
    const g = document.createElement('optgroup');
    g.label = label;
    for (const name of names) {
      const o = document.createElement('option');
      o.value = name; o.textContent = name;
      g.appendChild(o);
    }
    sel.appendChild(g);
  };
  group('Custom Replays', custom);
  group('Bundled Demos', bundled);
  const all = [...custom, ...bundled];
  sel.value = all.includes(cur) ? cur : (all[0] || '');
}

function ensureBadgeListener() {
  const sel = document.getElementById('replay');
  if (!sel || badgeListener) return;
  badgeListener = () => {
    const r = loaded.get(sel.value);
    if (!r) return;
    if (r.gated) showBadge('MULTI-AIRCRAFT — analysis suppressed');
    else if (badge) badge.style.display = 'none';
    if (typeof window !== 'undefined')
      window.__vfmUpload = { kfD: r.data.keyframes.dave.length,
                             kfO: r.data.keyframes.opponent.length,
                             oneVOne: !r.gated, playerCount: r.data._playerCount };
  };
  sel.addEventListener('change', badgeListener);
}

async function loadSet(entries) {
  let set;
  try { set = await parseReplaySet(entries); }
  catch (e) { fail(`load failed: ${e.message}`); return; }
  if (!set.length) { fail('no parseable .vrb in selection'); return; }
  for (const r of set) registerReplay(r);
  populateDropdown();
  ensureBadgeListener();
  adopt((set.find(r => !r.gated) || set[0]).data); // first non-gated, else first
}

function fallbackToFiles() {
  // v16.1 §3.1: prefer the webkitdirectory folder input — whole-folder selection
  // stays available mid-replay and on file:// where showDirectoryPicker is absent
  // or throws SecurityError. Plain multi-file input only as last resort.
  const fi = document.getElementById('vmbfolder');
  if (fi) { fi.click(); return; }
  const mi = document.getElementById('vmbfile');
  if (mi) mi.click();
  else showToast('file picker unavailable — use the upload screen inputs', true);
}

async function openFolder() {
  if (typeof window !== 'undefined' && window.showDirectoryPicker) {
    let dir;
    try {
      dir = await window.showDirectoryPicker();
    } catch (e) {
      // Bug 2: only a genuine cancel is a no-op; a real failure must be visible and
      // fall back to the file input (was: every error silently swallowed as "cancel").
      if (e && e.name === 'AbortError') return;
      showToast(`folder picker failed: ${(e && e.message) || e} — using file picker`, true);
      fallbackToFiles();
      return;
    }
    try {
      const entries = [];
      for await (const h of dir.values())
        if (/\.(vrb|vri)$/i.test(h.name)) {
          const f = await h.getFile();
          entries.push({ name: f.name, file: f });
        }
      if (entries.length) await loadSet(entries);
      else showToast('no .vrb/.vri files in that folder', true);
    } catch (e) {
      showToast(`folder read failed: ${(e && e.message) || e}`, true);
    }
  } else {
    fallbackToFiles();
  }
}

function injectLoadControl(multiIn) {
  const bar = document.getElementById('topbar');
  if (!bar || document.getElementById('vfm-loadreplays')) return;
  const btn = el('button', { text: 'Load replays…', id: 'vfm-loadreplays' });
  btn.style.cssText = 'background:var(--surface,#1a2035);color:#cfe0f5;border:1px solid ' +
    'var(--border,#2a3050);border-radius:6px;padding:2px 10px;font:inherit;cursor:pointer';
  // v16.1 §3.2: dropdown menu replaces the single openFolder click — bundled
  // demos stay reachable mid-replay (Gemini: custom uploads wiped the list).
  let menu = null, keyH = null, ptrH = null;
  const closeMenu = () => {
    if (!menu) return;
    menu.remove(); menu = null;
    if (keyH) { document.removeEventListener('keydown', keyH, true); keyH = null; }
    if (ptrH) { document.removeEventListener('pointerdown', ptrH, true); ptrH = null; }
  };
  const item = (text, fn) => {
    const b = el('button', { text });
    b.style.cssText = 'display:block;width:100%;text-align:left;background:transparent;' +
      'color:#cfe0f5;border:0;border-radius:5px;padding:7px 12px;font:inherit;' +
      'cursor:pointer;white-space:nowrap';
    b.addEventListener('mouseenter', () => { b.style.background = '#1f2b47'; });
    b.addEventListener('mouseleave', () => { b.style.background = 'transparent'; });
    b.addEventListener('click', () => { closeMenu(); fn(); });
    return b;
  };
  btn.addEventListener('click', () => {
    if (menu) { closeMenu(); return; }
    menu = el('div', { id: 'vfm-load-menu' });
    menu.style.cssText = 'position:fixed;z-index:60;background:#131a2e;border:1px solid ' +
      '#2a3050;border-radius:8px;box-shadow:0 12px 32px rgba(0,0,0,.5);padding:4px;min-width:230px';
    const r = btn.getBoundingClientRect();
    menu.style.top = (r.bottom + 4) + 'px';
    menu.style.left = Math.min(r.left, Math.max(4, window.innerWidth - 260)) + 'px';
    menu.append(
      item('Open Replay Folder…', openFolder),
      item('Select Replay Files (.vrb / .vri / .json)…', () => multiIn.click()));
    if (document.getElementById('vfm-index'))
      menu.append(item('▶ Watch Bundled Demos', async () => {
        if (screen) screen.style.display = 'none';
        syncBundledIndex();
        const customEnts = state.indexEntries.filter(x => loaded.has(x.name));
        if (window.APP && window.APP.loadIndex) await window.APP.loadIndex();
        for (const ce of customEnts) // loadIndex resets indexEntries to bundled-only
          if (!state.indexEntries.some(x => x.name === ce.name)) state.indexEntries.push(ce);
        populateDropdown(); // re-add the Custom group when uploads exist
      }));
    document.body.appendChild(menu);
    // mutually exclusive with help/lessons/settings panels (they close on any
    // vfm-panel-open whose detail isn't theirs)
    window.dispatchEvent(new CustomEvent('vfm-panel-open', { detail: 'loadmenu' }));
    keyH = ev => { if (ev.key === 'Escape') closeMenu(); };
    ptrH = ev => { if (menu && !menu.contains(ev.target) && ev.target !== btn) closeMenu(); };
    document.addEventListener('keydown', keyH, true);
    document.addEventListener('pointerdown', ptrH, true);
  });
  bar.appendChild(btn);
}

// ---- v4 (Gemini pass 3): glassmorphic landing card + HTML5 drag-and-drop --------
// Asset resolution: standalone build injects window.ASSETS = {hero, emblem,
// dropzone} as data URIs; dev server serves /static/assets/*. The relative
// fallback never fires in the artifact (ASSETS always present there).
const ASSET = (typeof window !== 'undefined' && window.ASSETS) || {};
const assetUrl = name => ASSET[name] || `/static/assets/${name}.jpg`;

// Folder drops: walk webkit entries recursively (entries API is the only way to
// read dropped directories); plain files fall back to DataTransfer.files.
async function filesFromDataTransfer(dt) {
  const out = [];
  const entries = [...((dt && dt.items) || [])]
    .filter(it => it.kind === 'file' && typeof it.webkitGetAsEntry === 'function')
    .map(it => it.webkitGetAsEntry()).filter(Boolean);
  async function walk(entry) {
    if (entry.isFile) {
      const f = await new Promise((res, rej) => entry.file(res, rej));
      out.push({ name: f.name, file: f });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      let batch;
      do {
        batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        for (const ent of batch) await walk(ent);
      } while (batch.length);
    }
  }
  for (const e of entries) await walk(e);
  if (!out.length && dt && dt.files) for (const f of dt.files) out.push({ name: f.name, file: f });
  return out;
}

async function handleDrop(dt) {
  const ents = (await filesFromDataTransfer(dt)).filter(e => /\.(vrb|vri|json)$/i.test(e.name));
  if (!ents.length) { fail('no .vrb/.vri/.json files in that drop'); return; }
  const vrbs = ents.filter(e => /\.vrb$/i.test(e.name));
  const jsons = ents.filter(e => /\.json$/i.test(e.name));
  if (vrbs.length === 1 && jsons.length === 0) {
    const base = vrbs[0].name.replace(/\.vrb$/i, '');
    const vri = ents.find(e => e.name.toLowerCase() === base.toLowerCase() + '.vri');
    await loadVrb(vrbs[0].file, vri ? vri.file : null);
    return;
  }
  const setEnts = ents.filter(e => /\.(vrb|vri)$/i.test(e.name));
  if (setEnts.length) { await loadSet(setEnts); return; }
  if (jsons.length) {  // json-only drop: adopt the last one
    try { adopt(JSON.parse(await jsons[jsons.length - 1].file.text())); }
    catch (e) { fail(`import failed: ${e.message}`); }
  }
}

export function initUpload() {
  if (screen) { screen.style.display = 'flex'; return; }
  screen = el('div', { id: 'vfm-upload' });
  screen.style.cssText = 'position:fixed;inset:0;background:#0b1020;color:#cfe0f5;' +
    'display:flex;align-items:center;justify-content:center;z-index:50;' +
    'font:15px/1.5 system-ui,sans-serif;overflow:auto;' +
    'background-image:radial-gradient(1200px 600px at 50% 30%, rgba(40,80,160,0.18), transparent 70%)';
  // hidden inputs keep their ids (harness DOM.setFileInputFiles targets them)
  // v5 phase 3: NO strict accept attrs — iOS/Android file pickers gray out
  // unknown extensions; validation happens in JS (EXT_RE) instead.
  const multiIn = el('input', { type: 'file', id: 'vmbfile', multiple: '' });
  const vrbIn = el('input', { type: 'file', id: 'vrbfile' });
  const vriIn = el('input', { type: 'file', id: 'vrifile' });
  const jsonIn = el('input', { type: 'file', id: 'jsonfile' });
  // v16.1 §3.1: whole-folder fallback input — webkitdirectory works on file://
  // where showDirectoryPicker throws SecurityError (#vmbfile can't pick folders).
  const folderIn = el('input', { type: 'file', id: 'vmbfolder', multiple: '' });
  folderIn.setAttribute('webkitdirectory', '');
  folderIn.setAttribute('directory', '');
  const EXT_VRB = /\.vrb$/i, EXT_VRI = /\.vri$/i, EXT_JSON = /\.(json|csv|txt)$/i;
  for (const inp of [multiIn, vrbIn, vriIn, jsonIn, folderIn]) inp.style.display = 'none';
  const err = el('div', { id: 'vfm-upload-err' });
  err.style.cssText = 'color:#ff6666;display:none;max-width:52ch;margin:10px auto 0';

  const card = el('div');
  card.style.cssText = 'width:min(880px,94vw);background:rgba(13,21,38,0.92);' +
    'border:1px solid rgba(120,165,255,0.18);border-radius:14px;' +
    'box-shadow:0 24px 64px rgba(0,0,0,0.6);overflow:hidden;text-align:center;' +
    'backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)';
  // hero banner with bottom gradient fade into the card body
  const heroWrap = el('div');
  heroWrap.style.cssText = 'position:relative';
  const hero = el('img', { src: assetUrl('hero'), alt: '' });
  hero.style.cssText = 'width:100%;display:block;object-fit:cover;object-position:center;max-height:300px';
  hero.onerror = () => { hero.remove(); heroWrap.style.background =
    'radial-gradient(400px 160px at 50% 40%, rgba(68,170,255,0.25), transparent 70%)'; };
  const fade = el('div');
  fade.style.cssText = 'position:absolute;inset:0;pointer-events:none;' +
    'background:linear-gradient(to bottom, transparent 40%, #0d1526 100%)';
  heroWrap.append(hero, fade);

  const body = el('div');
  body.style.cssText = 'padding:6px 26px 26px;margin-top:-28px;position:relative';
  const title = el('div', { text: "Dave's VFM Replay Debrief" });
  title.style.cssText = 'font-size:22px;font-weight:700;letter-spacing:.02em';
  const idxTag = document.getElementById('vfm-index'); // v4: standalone demo bundle
  const sub = el('div', { text: idxTag
    ? 'Tactical flight replay analysis — demo replays bundled, or drop in your own.'
    : 'Tactical flight replay analysis — nothing is preloaded.' });
  sub.style.cssText = 'opacity:.75;max-width:52ch;margin:4px auto 16px';

  // dropzone: dashed radar-reticle border, faint cropped graphic behind (vignette-masked)
  const dz = el('div', { id: 'vfm-dropzone' });
  dz.style.cssText = 'position:relative;border:2px dashed rgba(120,165,255,0.35);' +
    'border-radius:12px;padding:26px 20px;transition:border-color .15s, box-shadow .15s';
  const dzBg = el('img', { src: assetUrl('dropzone'), alt: '' });
  dzBg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;' +
    'object-position:center;opacity:0.16;pointer-events:none;' +
    '-webkit-mask-image:radial-gradient(closest-side, #000 55%, transparent 100%);' +
    'mask-image:radial-gradient(closest-side, #000 55%, transparent 100%)';
  dzBg.onerror = () => dzBg.remove();
  const btnRow = el('div');
  btnRow.style.cssText = 'display:flex;gap:10px;justify-content:center;flex-wrap:wrap;position:relative';
  const primary = (text, fn, id) => {
    const b = el('button', { text, id: id || '' });
    b.style.cssText = 'background:#1f6feb;color:#fff;border:1px solid #2f7ff5;' +
      'border-radius:8px;padding:9px 18px;font:inherit;font-weight:600;cursor:pointer;min-height:0';
    b.addEventListener('click', fn);
    return b;
  };
  const secondary = (text, fn) => {
    const b = el('button', { text });
    b.style.cssText = 'background:transparent;color:#cfe0f5;border:1px solid rgba(120,165,255,0.4);' +
      'border-radius:8px;padding:9px 18px;font:inherit;cursor:pointer;min-height:0';
    b.addEventListener('click', fn);
    return b;
  };
  btnRow.append(
    primary('Open Replay Folder', openFolder),
    secondary('Select Replay Files (.vrb / .vri)', () => multiIn.click()));
  const hint = el('div', { text: '…or drop a .vrb / .vri / .json file, or a whole replay folder, here' });
  hint.style.cssText = 'opacity:.78;font-size:13px;margin-top:12px;position:relative';
  dz.append(dzBg, btnRow, hint);
  dz.addEventListener('dragover', ev => { ev.preventDefault();
    dz.style.borderColor = '#44aaff'; dz.style.boxShadow = '0 0 24px rgba(68,170,255,0.25)'; });
  dz.addEventListener('dragleave', () => { dz.style.borderColor = 'rgba(120,165,255,0.35)';
    dz.style.boxShadow = 'none'; });
  dz.addEventListener('drop', ev => { ev.preventDefault();
    dz.style.borderColor = 'rgba(120,165,255,0.35)'; dz.style.boxShadow = 'none';
    handleDrop(ev.dataTransfer).catch(e => fail(`drop failed: ${e.message}`)); });

  // collapsed single-file / processed-JSON import
  const det = el('details');
  det.style.cssText = 'margin-top:14px;opacity:.9';
  const sum = el('summary', { text: 'Single-file / processed JSON import' });
  sum.style.cssText = 'cursor:pointer;font-size:13px;opacity:.8';
  const detRow = el('div');
  detRow.style.cssText = 'display:flex;gap:8px;justify-content:center;margin-top:10px;flex-wrap:wrap';
  detRow.append(
    secondary('Import .vrb (+ .vri)', () => vrbIn.click()),
    secondary('Import processed .json', () => jsonIn.click()));
  det.append(sum, detRow);

  // v4 bundle: when the artifact embeds demo replays (vfm-index tag), offer a
  // one-click entry into the viewer — no upload needed. Dev builds have no tag.
  const demoWrap = el('div');
  if (idxTag) {
    try {
      const idx = JSON.parse(idxTag.textContent);
      demoWrap.style.cssText = 'margin-top:14px;position:relative';
      const demoBtn = primary('▶ Watch bundled demo replays', async () => {
        screen.style.display = 'none';
        if (window.APP && window.APP.loadIndex) await window.APP.loadIndex();
      }, 'vfm-demo-btn');
      demoBtn.style.background = '#233553';
      demoBtn.style.borderColor = 'rgba(120,165,255,0.3)';
      const demoHint = el('div', { text: (idx.replays || []).map(r => r.name).join(' · ') +
        ' — switch anytime from the replay menu' });
      demoHint.style.cssText = 'opacity:.6;font-size:12px;margin-top:6px';
      demoWrap.append(demoBtn, demoHint);
    } catch (e) { /* malformed index -> no demo section */ }
  }

  body.append(title, sub, dz, demoWrap, det, err);
  card.append(heroWrap, body);
  screen.append(card, multiIn, vrbIn, vriIn, jsonIn, folderIn);

  multiIn.addEventListener('change', () => {
    if (!multiIn.files.length) return;
    const fs = [...multiIn.files];
    const setFs = fs.filter(f => EXT_VRB.test(f.name) || EXT_VRI.test(f.name));
    if (setFs.length) { loadSet(setFs); return; }
    // v16.1 §3.2: the load-menu item advertises .json too — adopt the last json
    const jsonFs = fs.filter(f => EXT_JSON.test(f.name));
    if (jsonFs.length) {
      const f = jsonFs[jsonFs.length - 1];
      f.text().then(t => adopt(JSON.parse(t))).catch(e => fail(`import failed: ${e.message}`));
    }
  });
  // v16.1 §3.1: folder-input change — same set semantics as the multi-file input
  folderIn.addEventListener('change', () => {
    if (!folderIn.files.length) return;
    loadSet([...folderIn.files].filter(f => EXT_VRB.test(f.name) || EXT_VRI.test(f.name)));
  });
  vrbIn.addEventListener('change', () => {
    const f = vrbIn.files[0];
    if (!f) return;
    if (!EXT_VRB.test(f.name)) { fail('expected a .vrb file'); return; }
    const v = vriIn.files[0];
    if (v && !EXT_VRI.test(v.name)) { fail('expected a .vri file'); return; }
    loadVrb(f, v || null);
  });
  jsonIn.addEventListener('change', async () => {
    const f = jsonIn.files[0];
    if (!f) return;
    if (!EXT_JSON.test(f.name)) { fail('expected a .json/.csv/.txt import'); return; }
    try {
      const jd = JSON.parse(await f.text());
      // v16.2 §1: processed-JSON import also registers in the Custom group
      if (jd && jd.name) {
        registerReplay({ name: jd.name, data: jd, gated: jd._oneVOne === false,
                         playerCount: jd._playerCount });
        populateDropdown();
        ensureBadgeListener();
      }
      adopt(jd);
    }
    catch (e2) { fail(`import failed: ${e2.message}`); }
  });
  document.body.appendChild(screen);
  injectLoadControl(multiIn);
}
