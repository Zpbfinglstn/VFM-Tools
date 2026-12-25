// Replay files in: the .vrb/.vri -> in-memory conversion, folder/file/drop handling and the
// start screen. Nothing is preloaded except the bundled demos and nothing leaves the page.
// Files go into the library (libview.js), which keeps handles only; a replay is parsed when
// it is opened, through app.js loadReplay() like every other source.
import { state, replayHooks } from './state.js';
import { loadReplay } from './app.js';
import { parseVrb, mergeVri, pickTracks, classifyAircraft, classifyProjectiles, inferShooter, shooterOf } from './vrbparse.js';
import { TH } from './game-numbers.js';
import { pairFiles } from './library.js';
import { addToLibrary, openFirst, findEntry, entryTitle, onLibraryChange, metaFromData } from './libview.js';
import { h, icon, iconBtn, toast, popover, setLayer } from './ui.js';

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
  // smallest closest-approach; each round goes to the jet whose nose it left (shooterOf)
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
    // in a duel one of the two fired it; in a lobby a round that fits nobody's nose stays unknown
    const w = shooterOf(e, multi ? aircraft : [dave, opp].filter(Boolean));
    const shooter = w && (!multi || w.off <= TH.SHOOTER_MAX_OFF_DEG) ? named(w.jet) : null;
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

// F3b (Dave item 6): pure folder/set parser — filter .vrb, pair .vri by BASENAME
// (missing -> mergeVri's labeled-track fallback, no gate data), per-replay 1v1 gate.
// entries = [{name, file}] where file has arrayBuffer()/text() (File, or a resolved
// FileSystemFileHandle). Pure: no DOM / app state at call time -> node-testable.
export async function parseReplaySet(entries) {
  const out = [];
  for (const e of pairFiles(entries.map(x => ({ name: x.name, path: x.path, file: x.file || x })))) {
    let data;
    try { data = await parseEntry(e); }
    catch { continue; } // unparseable .vrb -> skip (badge/fail handled by caller)
    out.push({ name: e.name, data, gated: data._oneVOne === false, playerCount: data._playerCount });
  }
  return out;
}

// Read and parse one library entry ({name, vrb, vri} files). Throws on a bad .vrb.
export async function parseEntry(e) {
  const parsed = parseVrb(await e.vrb.arrayBuffer());
  let vj = null;
  if (e.vri) { try { vj = JSON.parse(await e.vri.text()); } catch { vj = null; } }
  return toCacheShape(parsed, vj, e.name);
}

// ---- opening replays from files ------------------------------------------------------
// The library keeps File handles, not data: a replay is parsed when it is opened. The last
// few stay in memory so stepping back and forth is instant.
const RECENT = 4;
const recent = new Map(); // entry -> data
async function entryData(e) {
  let data = e.data || recent.get(e);
  if (!data) try { data = await parseEntry(e); } catch (err) { e.bad = err.message; throw err; }
  recent.delete(e);
  if (!e.data) recent.set(e, data);
  while (recent.size > RECENT) recent.delete(recent.keys().next().value);
  window.__vfmUpload = { kfD: data.keyframes.dave.length, kfO: data.keyframes.opponent.length,   // harness hook
    oneVOne: data._oneVOne, playerCount: data._playerCount };
  return data;
}

let screen = null, status = null, back = null;
function fail(msg) { toast(msg, true); if (status) { status.textContent = msg; status.className = 'is-err'; } }
function busy(msg) { if (status) { status.textContent = msg; status.className = ''; } }

const EXT = /\.(vrb|vri)$/i, JSON_EXT = /\.(json|csv|txt)$/i;
// files: [{name, path, file}] from any picker or a drop
async function addFiles(files) {
  const imports = files.filter(f => JSON_EXT.test(f.name)), pairs = pairFiles(files.filter(f => EXT.test(f.name)));
  if (!pairs.length && !imports.length) {
    fail(files.some(f => /\.vri$/i.test(f.name)) ? 'Those are only .vri score files. Add the .vrb files with the same names.' : 'No replay files (.vrb) found there.');
    return;
  }
  busy(`Reading ${pairs.length + imports.length} replay${pairs.length + imports.length === 1 ? '' : 's'}`);
  const t0 = performance.now();
  for (const f of pairs.length ? [] : imports) { // a processed debrief, exported by the toolchain
    try {
      const data = JSON.parse(await f.file.text());
      if (!data || !data.keyframes || !data.timeline || !data.timeline.header) throw new Error('not a processed debrief');
      pairs.push({ name: String(data.name || f.name.replace(JSON_EXT, '')), path: '', vrb: null, vri: null, data, meta: metaFromData(data) });
    } catch (e) { fail(`Import failed: ${e.message}`); return; }
  }
  const added = await addToLibrary(pairs);
  window.__vfmLibrary = { files: pairs.length, ms: Math.round(performance.now() - t0) };   // harness hook
  busy('');
  if (await openFirst(added)) hideStart();
}

function hideStart() { screen.hidden = true; setLayer('start', false); }
function showStart() { back.hidden = !state.data; screen.hidden = false; setLayer('start', true); screen.scrollTop = 0; }

const asList = input => [...input.files].map(f => ({ name: f.name, path: f.webkitRelativePath || '', file: f }));

async function openFolder() {
  if (!window.showDirectoryPicker) { document.getElementById('vmbfolder').click(); return; }
  let dir;
  try { dir = await window.showDirectoryPicker(); } catch (e) {
    if (e && e.name === 'AbortError') return;   // a genuine cancel
    document.getElementById('vmbfolder').click();   // blocked here (some browsers on file://): plain folder input
    return;
  }
  const files = [];
  const walk = async (d, path, depth) => {
    for await (const e of d.values()) {
      if (e.kind === 'directory') { if (depth < 4) await walk(e, `${path}${e.name}/`, depth + 1); }
      else if (EXT.test(e.name)) files.push({ name: e.name, path: path + e.name, file: await e.getFile() });
    }
  };
  busy('Looking through the folder');
  try { await walk(dir, dir.name + '/', 0); } catch (e) { fail(`Could not read that folder: ${(e && e.message) || e}`); return; }
  await addFiles(files);
}

// Folder drops: walk webkit entries recursively (the only way to read dropped
// directories); plain files fall back to DataTransfer.files.
async function filesFromDrop(dt) {
  const out = [], plain = [...(dt.files || [])].map(f => ({ name: f.name, path: '', file: f }));
  const entries = [...(dt.items || [])].filter(it => it.kind === 'file' && typeof it.webkitGetAsEntry === 'function').map(it => it.webkitGetAsEntry()).filter(Boolean);
  const walk = async entry => {
    if (entry.isFile) { const f = await new Promise((res, rej) => entry.file(res, rej)); out.push({ name: f.name, path: entry.fullPath, file: f }); return; }
    const reader = entry.createReader();
    let batch;
    do {
      batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      for (const e of batch) await walk(e);
    } while (batch.length);
  };
  for (const e of entries) await walk(e);
  return out.length ? out : plain;
}

// ---- bundled demos -------------------------------------------------------------------
function demos() {
  const tag = document.getElementById('vfm-index');
  try { return tag ? JSON.parse(tag.textContent).replays || [] : []; } catch (e) { return []; }
}
// The replay picker: your replays first, then the demos. Escaping is by textContent.
function fillPicker(entries) {
  const sel = document.getElementById('replay'), group = (label, rows) => (rows.length ? h('optgroup', { label }, ...rows.map(([value, text]) => h('option', { value, text }))) : null);
  const mine = entries.map(e => [e.name, entryTitle(e)]), extra = demos().filter(d => !entries.some(e => e.name === d.name));
  sel.replaceChildren(...[group('Your replays', mine), group('Demos', extra.map(d => [d.name, d.name]))].filter(Boolean));
  if (state.replayName) sel.value = state.replayName;
  state.indexEntries = entries.map(e => ({ name: e.name, duration: e.meta && e.meta.duration })).concat(extra.map(d => ({ name: d.name, duration: d.duration })));
}
async function openDemo(name) { if (await loadReplay(name)) hideStart(); }

function demoCard(d) { // "02 · T-16 vs T-15 — Two-Circle Basics (0:44)"
  const m = /^\d+ \u00b7 (.+?) \u2014 (.+?)(?: \((\d+:\d+)\))?$/.exec(d.name) || [null, '', d.name, ''];
  return h('button', { type: 'button', class: 'demo', 'data-demo': d.name, onclick: () => openDemo(d.name) },
    h('span', { class: 'demo-top' }, h('span', { class: 'chip', text: m[1] }), h('span', { class: 'muted', text: m[3] || '' })),
    h('strong', { text: m[2] }), h('span', { class: 'demo-go' }, icon('play'), 'Watch'));
}

// ---- start screen --------------------------------------------------------------------
export function initUpload(startHidden) {
  // hidden inputs keep their ids (the test harness targets them). No strict accept attributes:
  // phone pickers grey out unknown extensions, so names are checked here instead.
  const input = (id, more) => { const i = h('input', Object.assign({ type: 'file', id, hidden: true, 'aria-hidden': 'true', tabindex: '-1' }, more)); return i; };
  const multiIn = input('vmbfile', { multiple: true }), folderIn = input('vmbfolder', { multiple: true, webkitdirectory: true, directory: true });
  const vrbIn = input('vrbfile'), vriIn = input('vrifile'), jsonIn = input('jsonfile');
  const wire = (inp, get) => inp.addEventListener('change', () => { if (inp.files.length) addFiles(get()).catch(e => fail(`Loading failed: ${e.message}`)).then(() => { inp.value = ''; }); });
  wire(multiIn, () => asList(multiIn)); wire(folderIn, () => asList(folderIn)); wire(jsonIn, () => asList(jsonIn));
  wire(vrbIn, () => asList(vrbIn).concat(vriIn.files[0] ? [{ name: vrbIn.files[0].name.replace(/\.vrb$/i, '.vri'), path: '', file: vriIn.files[0] }] : []));

  const asset = (window.ASSETS && window.ASSETS.hero) || '/static/assets/hero.jpg', list = demos();
  const hero = h('img', { class: 'hero', src: asset, alt: '', onerror: () => hero.remove() });
  const big = (cls, ic, text, fn, id) => h('button', { type: 'button', class: 'btn btn-big ' + cls, id, onclick: fn }, icon(ic), h('span', { text }));
  const drop = h('section', { id: 'vfm-dropzone' }, h('h2', { text: 'Your replays' }),
    h('p', { text: 'Load a whole folder to get a searchable library and trends across your fights, or pick single files.' }),
    h('div', { class: 'load-row' }, big('btn-primary', 'folder', 'Open replay folder', openFolder), big('', 'file', 'Choose files', () => multiIn.click())),
    h('p', { class: 'drop-hint', text: 'You can also drop files or a folder anywhere on this page.' }),
    status = h('p', { id: 'vfm-upload-err', role: 'status' }),
    h('details', { open: window.innerWidth > 960 }, h('summary', { text: 'Which files do I need, and how do I get them off a Quest?' }),
      h('p', { text: 'VFM saves each recorded fight as two files with the same name. The .vrb file holds the flying. The .vri file holds the pilots, jets, score and date.' }),
      h('p', { text: 'Load both. With only the .vrb you can still watch and get coaching, but jets, results and dates are missing.' }),
      h('p', null, h('strong', { text: 'From a Meta Quest 3' })),
      h('ol', null, ...[
        'Connect the headset to your PC with a USB cable.',
        'Put the headset on and select Allow when it asks for access to data. No prompt? Check the headset\u2019s notifications.',
        'On the PC, open File Explorer, then Quest 3 \u2192 Internal shared storage \u2192 Android. Find the VFM folder (usually inside data), then open Replays.',
        'Copy the Replays folder to your PC.',
        'Click Open replay folder here and choose your copy.',
      ].map(text => h('li', { text }))),
      h('p', { text: 'Playing on PC? Search your computer for files ending in .vrb, then open the folder they are in. The VFM Discord can help if nothing turns up.' })),
    h('details', null, h('summary', { text: 'Import a processed debrief (.json)' }),
      h('p', { text: 'Only for files made with this project\u2019s export tool.' }), h('button', { type: 'button', class: 'btn', text: 'Import .json', onclick: () => jsonIn.click() })));
  screen = h('div', { id: 'vfm-upload' }, h('div', { class: 'start-page' }, hero,
    h('header', { class: 'start-head' }, h('h1', { text: 'Dave\u2019s VFM Replay Debrief' }),
      h('p', { text: 'Watch your Virtual Fighter Maneuvers fights again in 3D or from the cockpit, and see what to fix next. Everything runs in this page: your replays are never uploaded.' }),
      back = h('div', { class: 'load-row' }, h('button', { type: 'button', class: 'btn', text: 'Back to the replay', onclick: hideStart }))),
    h('div', { class: 'start-cols' + (list.length ? '' : ' one') }, drop,
      list.length ? h('section', null, h('h2', { text: 'Try a demo' }), h('p', { text: 'Four recorded fights.'.replace('Four', ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'][list.length] || String(list.length)) }),
        h('div', { class: 'demos' }, ...list.map(demoCard))) : null)));
  document.body.append(screen, multiIn, folderIn, vrbIn, vriIn, jsonIn);
  // drops work everywhere, also while a replay is open
  let depth = 0;
  const hot = on => document.body.classList.toggle('dropping', on);
  window.addEventListener('dragenter', ev => { if ([...((ev.dataTransfer || {}).types || [])].includes('Files')) { depth++; hot(true); } });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) hot(false); });
  window.addEventListener('dragover', ev => ev.preventDefault());
  window.addEventListener('drop', ev => {
    ev.preventDefault(); depth = 0; hot(false);
    filesFromDrop(ev.dataTransfer).then(addFiles).catch(e => fail(`Drop failed: ${e.message}`));
  });

  window.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !screen.hidden && state.data) hideStart(); });
  replayHooks.home = showStart;
  replayHooks.provide = async name => { const e = findEntry(name); return e ? entryData(e) : null; };
  onLibraryChange(fillPicker);
  if (list.length) fillPicker([]);
  if (startHidden) screen.hidden = true; else showStart();

  // toolbar "Load": the same actions without leaving the replay
  const menu = h('div', { id: 'vfm-load-menu', class: 'pop', role: 'menu' });
  let btn = null;
  const pop = popover(menu, () => btn, 'loadmenu');
  const item = (ic, text, fn) => h('button', { type: 'button', role: 'menuitem', class: 'btn btn-quiet', onclick: () => { pop.close(); fn(); } }, icon(ic), h('span', { text }));
  menu.append(item('folder', 'Open replay folder', openFolder), item('file', 'Choose files', () => multiIn.click()), item('play', 'Demos and start screen', showStart));
  document.body.appendChild(menu);
  btn = iconBtn('folder', 'load replays', pop.toggle, { text: 'Load', id: 'vfm-loadreplays', title: 'Load replay files or a folder' });
  document.getElementById('tb-more').appendChild(btn);
}
