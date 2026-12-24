// Replay library window: the list (search, filter, sort) and Trends. The model is library.js
// and trends.js; this file is DOM only. Opening the list reads just the small .vri files;
// Trends parses replays one at a time and hands the page back between them.
import { state, replayHooks } from './state.js';
import { loadReplay } from './app.js';
import { prefs, onSetting, SETTINGS } from './settings.js';
import { NO_FILTER, mergeEntries, readMeta, resolveDates, pilotCounts, jetChoices, filterSort, resultFor, seatOf, isDuel,
  jetName, matchups, dateText, norm, verdictOf } from './library.js';
import { analyseDuel, aggregate } from './trends.js';
import { parseEntry } from './upload.js';
import { h, icon, iconBtn, clock, cue, toast, typing, setLayer, setSide, isSheet, isShort } from './ui.js';

const lib = { entries: [], pilot: '', query: Object.assign({}, NO_FILTER), shown: [], tab: 'replays' };
const changed = [];
export const onLibraryChange = cb => { changed.push(cb); };
export const findEntry = name => lib.entries.find(e => e.name === name) || null;

// "Hide callsigns" covers this window too.
const callsign = name => (!SETTINGS.anonymizeNames ? name : norm(name) === norm(lib.pilot) ? 'You' : 'Pilot');
const RESULT = { win: 'Won', loss: 'Lost', draw: 'Draw' };
const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

export function entryTitle(e) { // text for the toolbar picker
  const s = seatOf(e.meta, lib.pilot), r = resultFor(e.meta, lib.pilot);
  if (!e.meta || !s) return e.name;
  const what = isDuel(e.meta) ? `${jetName(s.me.vehicle)} vs ${jetName(s.foes[0].vehicle)}` : `${e.meta.players.length} pilots`;
  return `${e.name}, ${what}${r ? ', ' + RESULT[r].toLowerCase() : ''}`;
}

export function metaFromData(d) { // no .vri (or a processed import): what the tracks can tell
  const led = d.ledger || {}, list = Array.isArray(led.players) ? led.players : Object.entries(led.players || {}).map(([name, p]) => Object.assign({ name }, p));
  const hdr = d.timeline.header, m = readMeta({ players: list, duration: hdr.end_t });
  const v = verdictOf(led);   // v17: processed imports + uploads carry the game verdict in the ledger
  if (v) { m.winTeam = v.winTeam; m.draw = v.draw; }
  if (!list.length) {
    m.players = (d.allTracks ? d.allTracks.map(t => t.label) : [hdr.dave_label, hdr.opp_label]).filter(Boolean).map(name => ({ name: String(name), team: null, vehicle: null, kills: 0, deaths: 0 }));
    m.scored = false;
  }
  return m;
}

export async function addToLibrary(incoming) {
  for (let i = 0; i < incoming.length; i += 40) { // small text files: read in batches
    await Promise.all(incoming.slice(i, i + 40).map(async e => {
      if (e.meta || !e.vri) return;
      try { e.meta = readMeta(JSON.parse(await e.vri.text())); } catch (err) { e.meta = null; }
    }));
    await tick();
  }
  const { list, added } = mergeEntries(lib.entries, incoming);
  lib.entries = list;
  afterChange();
  fillMissing();
  return added;
}

// Replays without a .vri: parse them quietly to learn who flew and how long it was.
let filling = false;
async function fillMissing() {
  if (filling) return;
  filling = true;
  let n = 0;
  for (let e; (e = lib.entries.find(x => !x.meta && !x.bad)); n++) {
    try { e.meta = metaFromData(await parseEntry(e)); } catch (err) { e.bad = (err && err.message) || 'unreadable'; }
    if (n % 25 === 24) afterChange();
    await tick();
  }
  filling = false;
  if (n) afterChange();
}

function afterChange() {
  resolveDates(lib.entries);
  const counts = pilotCounts(lib.entries), saved = prefs.get('pilot', '');
  if (!counts.some(p => norm(p.name) === norm(lib.pilot))) lib.pilot = '';
  if (!lib.pilot && counts.length) lib.pilot = (counts.find(p => norm(p.name) === norm(saved)) || counts[0]).name;
  fillPilots(counts);
  refreshList();
  for (const cb of changed) cb(lib.entries);
  if (view.count) view.count.textContent = lib.entries.length ? String(lib.entries.length) : '';
  if (lib.tab === 'trends' && !view.root.hidden) startTrends();
}

export async function openFirst(added) { // one file goes straight to the viewer, more open the list
  if (!added.length) return false;
  const newest = filterSort(added, lib.pilot, NO_FILTER), first = newest.find(e => isDuel(e.meta)) || newest[0];
  const ok = await loadReplay(first.name, { pilot: lib.pilot });
  if (added.length > 1) { openLibrary('replays'); return true; }
  return ok;
}

async function open(entry, opts = {}) {
  if (entry.bad) { toast(`${entry.name} could not be read (${entry.bad})`, true); return; }
  if (await loadReplay(entry.name, Object.assign({ pilot: lib.pilot }, opts))) closeLibrary();
}

// ---- window ----------------------------------------------------------------------------
const view = {};
let lastFocus = null;

export function openLibrary(tab) {
  if (view.root.hidden) lastFocus = document.activeElement;
  view.root.hidden = false;
  setLayer('modal', true);
  window.dispatchEvent(new CustomEvent('vfm-panel-open', { detail: 'library' }));
  showTab(tab || lib.tab);
  view['tab_' + lib.tab].focus({ preventScroll: true });
}
function closeLibrary() {
  if (view.root.hidden) return;
  view.root.hidden = true;
  setLayer('modal', false);
  stopTrends();
  if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
}
function showTab(tab) {
  lib.tab = tab;
  for (const t of ['replays', 'trends']) { view[t].hidden = t !== tab; view['tab_' + t].classList.toggle('active', t === tab); view['tab_' + t].setAttribute('aria-selected', String(t === tab)); }
  if (tab === 'trends') startTrends(); else { stopTrends(); refreshList(); const cur = view.list.querySelector('[aria-current]'); if (cur) cur.scrollIntoView({ block: 'center' }); }
}

function fillPilots(counts) {
  view.pilot.replaceChildren(...counts.map((p, i) => h('option', { value: p.name, text: `${SETTINGS.anonymizeNames ? 'Pilot ' + (i + 1) : p.name} (${p.count})` })));
  view.pilot.value = lib.pilot;
  view.pilotBox.hidden = !counts.length;
}

export function initLibrary() {
  const tab = (key, text) => (view['tab_' + key] = h('button', { type: 'button', role: 'tab', text, onclick: () => showTab(key) }));
  view.pilot = h('select', { id: 'lib-pilot', 'aria-label': 'pilot', onchange: () => {
    lib.pilot = view.pilot.value; prefs.set('pilot', lib.pilot);
    lib.query = Object.assign({}, lib.query, { mine: '', theirs: '' });
    for (const cb of changed) cb(lib.entries);
    showTab(lib.tab);
  } });
  view.root = h('div', { id: 'library', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Replay library' }, h('div', { class: 'lib-box' },
    h('header', { class: 'lib-head' }, h('h2', { text: 'Replay library' }), h('div', { class: 'seg', role: 'tablist' }, tab('replays', 'Replays'), tab('trends', 'Trends')),
      view.pilotBox = h('label', { class: 'field lib-pilot' }, h('span', { text: 'Pilot' }), view.pilot), iconBtn('close', 'close library', closeLibrary, { cls: 'btn-quiet', id: 'lib-close' })),
    view.replays = buildReplays(), view.trends = h('div', { id: 'lib-trends', class: 'lib-scroll' })));
  view.root.hidden = true;
  view.root.addEventListener('pointerdown', ev => { if (ev.target === view.root) closeLibrary(); });
  view.root.addEventListener('keydown', trapKeys);
  document.body.appendChild(view.root);
  const btn = iconBtn('library', 'replay library', () => openLibrary(), { text: 'Library', id: 'vfm-librarybtn', title: 'Replay library and trends (R)' });
  btn.append(view.count = h('span', { class: 'count' }));
  document.getElementById('topbar').insertBefore(btn, document.getElementById('tb-more'));
  replayHooks.order = name => { // the filtered list when the open replay is in it; unreadable files are skipped
    const list = lib.shown.some(e => e.name === name) ? lib.shown : lib.entries.some(e => e.name === name) ? lib.entries : null;
    return list && list.filter(e => !e.bad).map(e => e.name);
  };
  onSetting(key => { if (key === 'anonymizeNames') { fillPilots(pilotCounts(lib.entries)); refreshList(); } });
  window.addEventListener('vfm-replay', () => { if (!view.root.hidden) refreshList(); });
  window.addEventListener('keydown', ev => {
    if (typing(ev) || (ev.key !== 'r' && ev.key !== 'R') || document.body.classList.contains('start')) return;
    ev.preventDefault();
    if (view.root.hidden) openLibrary(); else closeLibrary();
  });
  refreshList();
}

function trapKeys(ev) {
  if (ev.key === 'Escape') { ev.stopPropagation(); closeLibrary(); return; }
  const rows = [...view.list.querySelectorAll('.lib-row')], i = rows.indexOf(document.activeElement);
  if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && (i >= 0 || document.activeElement === view.search)) {
    ev.preventDefault();
    const to = ev.key === 'ArrowDown' ? rows[i + 1] : rows[i - 1] || view.search;
    if (to) to.focus();
  }
  if (ev.key !== 'Tab') return;
  const all = [...view.root.querySelectorAll('button, select, input, summary')].filter(e => e.offsetParent), first = all[0], last = all[all.length - 1];
  if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
  else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
}

// ---- replay list -----------------------------------------------------------------------
const CHUNK = 80; // rows added per scroll step; the rest wait until they are needed
let drawn = 0;

function buildReplays() {
  const set = patch => { Object.assign(lib.query, patch); refreshList(); };
  const pick = (key, label) => (view['f_' + key] = h('select', { id: 'lib-' + key, onchange: ev => set({ [key]: ev.target.value }) }), h('label', { class: 'field' }, h('span', { text: label }), view['f_' + key]));
  view.search = h('input', { type: 'search', id: 'lib-search', placeholder: 'Search callsign, jet or date', 'aria-label': 'search replays', autocomplete: 'off', oninput: ev => set({ text: ev.target.value }) });
  view.sort = h('select', { id: 'lib-sort', onchange: ev => { const [sort, dir] = ev.target.value.split(' '); set({ sort, dir: Number(dir) }); } },
    ...[['date -1', 'Newest first'], ['date 1', 'Oldest first'], ['duration -1', 'Longest first'], ['duration 1', 'Shortest first'], ['result -1', 'Wins first'], ['result 1', 'Losses first'], ['name 1', 'File name']].map(([value, text]) => h('option', { value, text })));
  const fields = h('div', { class: 'lib-fields' }, pick('result', 'Result'), pick('mine', 'Your jet'), pick('theirs', 'Opponent jet'), pick('type', 'Type'), h('label', { class: 'field' }, h('span', { text: 'Sort' }), view.sort));
  view.filterBtn = h('button', { type: 'button', class: 'btn', id: 'lib-filterbtn', 'aria-expanded': 'false', onclick: () => {
    const on = fields.classList.toggle('open'); view.filterBtn.setAttribute('aria-expanded', String(on)); } }, icon('sliders'), h('span', { text: 'Filters' }));
  view.clear = h('button', { type: 'button', class: 'btn btn-quiet', text: 'Clear filters', onclick: () => {
    lib.query = Object.assign({}, NO_FILTER, { sort: lib.query.sort, dir: lib.query.dir }); view.search.value = ''; refreshList(); } });
  view.list = h('div', { id: 'lib-list', class: 'lib-scroll', onscroll: () => { if (view.list.scrollTop + view.list.clientHeight > view.list.scrollHeight - 600) drawMore(); } });
  return h('div', { class: 'lib-page' }, h('div', { class: 'lib-tools' }, h('div', { class: 'lib-searchrow' }, h('span', { class: 'searchbox' }, icon('search'), view.search), view.filterBtn), fields),
    h('div', { class: 'lib-sum' }, view.sum = h('span', { role: 'status' }), view.clear), view.list);
}

function options(sel, list, value) {
  const want = list.map(o => o.join('|')).join(';');
  if (sel.dataset.sig !== want) { sel.replaceChildren(...list.map(([v, text]) => h('option', { value: v, text }))); sel.dataset.sig = want; }
  sel.value = value;
}

function refreshList() {
  const q = lib.query, jets = jetChoices(lib.entries, lib.pilot);
  options(view.f_result, [['', 'Any'], ['win', 'Won'], ['loss', 'Lost'], ['draw', 'Draw']], q.result);
  options(view.f_mine, [['', 'Any'], ...jets.mine.map(j => [j, j])], q.mine);
  options(view.f_theirs, [['', 'Any'], ...jets.theirs.map(j => [j, j])], q.theirs);
  options(view.f_type, [['', 'Any'], ['duel', '1v1'], ['multi', 'Multi-aircraft']], q.type);
  view.sort.value = `${q.sort} ${q.dir}`;
  lib.shown = filterSort(lib.entries, lib.pilot, q);
  const active = ['result', 'mine', 'theirs', 'type'].filter(k => q[k]).length, tally = { win: 0, loss: 0, draw: 0 };
  for (const e of lib.shown) { const r = resultFor(e.meta, lib.pilot); if (r) tally[r]++; }
  view.filterBtn.classList.toggle('active', active > 0);
  view.filterBtn.lastChild.textContent = active ? `Filters (${active})` : 'Filters';
  view.clear.hidden = !(active || q.text);
  const words = [[tally.win, 'won'], [tally.loss, 'lost'], [tally.draw, 'drawn']].filter(([n]) => n).map(([n, w]) => `${n} ${w}`).join(', ');
  view.sum.textContent = lib.entries.length ? `${lib.shown.length === lib.entries.length ? '' : lib.shown.length + ' of '}${lib.entries.length} replays${words ? '. ' + words : ''}` : '';
  drawn = 0;
  view.list.replaceChildren();
  if (!lib.entries.length) view.list.append(emptyNote());
  else if (!lib.shown.length) view.list.append(h('p', { class: 'muted lib-empty', text: 'No replay matches. Try fewer words or clear the filters.' }));
  else { view.list.append(h('div', { class: 'lib-cols', 'aria-hidden': 'true' }, ...['Result', 'Jets', 'Opponent', 'Replay', 'Recorded', 'Length'].map(text => h('span', { text })))); drawMore(); }
}
function emptyNote() {
  return h('div', { class: 'lib-empty' }, h('p', { text: 'No replays loaded yet. Open your replay folder to browse, filter and compare your fights here.' }),
    h('button', { type: 'button', class: 'btn btn-primary', text: 'Go to the start screen', onclick: () => { closeLibrary(); if (replayHooks.home) replayHooks.home(); } }));
}
function drawMore() {
  const next = lib.shown.slice(drawn, drawn + CHUNK);
  if (!next.length) return;
  view.list.append(...next.map(row));
  drawn += next.length;
}
function row(e) {
  const m = e.meta, s = seatOf(m, lib.pilot), r = resultFor(m, lib.pilot), duel = isDuel(m);
  const who = !m ? (e.bad ? 'Unreadable file' : 'Reading') : !s ? m.players.map(p => callsign(p.name)).join(', ')
    : duel ? callsign(s.foes[0].name) : `${m.players.length} pilots, multi-aircraft`;
  const jets = s ? (duel ? `${jetName(s.me.vehicle)} vs ${jetName(s.foes[0].vehicle)}` : jetName(s.me.vehicle)) : '';
  return h('button', { type: 'button', class: 'lib-row', 'data-name': e.name, 'aria-current': e.name === state.replayName ? 'true' : null, onclick: () => open(e) },
    h('span', { class: 'res ' + (r || 'none'), text: r ? RESULT[r] : m && !s ? 'Not flown' : 'No result' }),
    h('span', { class: 'jets', text: jets || '\u00a0' }), h('span', { class: 'who', text: who }),
    h('span', { class: 'file', text: e.name }), h('span', { class: 'date', text: dateText(m && m.date) }), h('span', { class: 'len', text: m && m.duration ? clock(m.duration) : '' }));
}

// ---- trends ----------------------------------------------------------------------------
const results = new Map(); // `${entry id}|${pilot}` -> analysis; survives closing the window
let job = 0, serial = 0, scope = '';
const idOf = e => (e.uid = e.uid || ++serial);
const keyOf = (e, pilot) => idOf(e) + '|' + norm(pilot);
function stopTrends() { job++; }

async function startTrends() {
  const my = ++job, pilot = lib.pilot;
  const all = lib.entries.filter(e => seatOf(e.meta, pilot)), duels = all.filter(e => isDuel(e.meta));
  if (scope && !matchups(all, pilot).some(m => `${m.mine}|${m.theirs}` === scope)) scope = '';
  const todo = duels.filter(e => !results.has(keyOf(e, pilot)));
  const stats = window.__vfmTrends = { total: duels.length, done: duels.length - todo.length, ms: 0, longest: 0, finished: !todo.length };   // harness hook
  drawTrends(all, duels, stats);
  if (!todo.length) return;
  const t0 = performance.now();
  let painted = t0;
  for (const e of todo) {
    let a = performance.now(), res = null;
    const lap = () => { const now = performance.now(); stats.longest = Math.max(stats.longest, Math.round(now - a)); };
    try {
      const data = e.data ? Object.assign({}, e.data) : await parseEntry(e);
      lap(); await tick(); a = performance.now();   // two shorter blocks instead of one long one
      res = analyseDuel(data, pilot);
      lap();
    } catch (err) { res = null; }
    if (my !== job) return;
    results.set(keyOf(e, pilot), res || { skipped: true, fix: [], good: [] });
    stats.done++; stats.ms = Math.round(performance.now() - t0);
    if (performance.now() - painted > 700) { drawTrends(all, duels, stats); painted = performance.now(); } else drawProgress(stats);
    await tick();
    if (my !== job) return;
  }
  stats.finished = true;
  drawTrends(all, duels, stats);
}

function drawProgress(s) {
  const p = view.progress;
  if (!p || !p.isConnected) return;
  p.firstChild.textContent = `Analysing duel ${Math.min(s.done + 1, s.total)} of ${s.total}`;
  p.lastChild.firstChild.style.width = (s.total ? s.done / s.total * 100 : 100) + '%';
}
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

function drawTrends(all, duels, stats) {
  const box = view.trends, top = box.scrollTop, pilot = lib.pilot;
  if (box.querySelector(':active')) return;   // do not swap a button out from under a click
  if (!duels.length) { box.replaceChildren(lib.entries.length ? h('p', { class: 'muted lib-empty', text: `No 1v1 duels with ${callsign(pilot)} in the loaded replays. Trends need at least one.` }) : emptyNote()); return; }
  const table = matchups(all, pilot), inScope = e => { const s = seatOf(e.meta, pilot); return !scope || `${jetName(s.me.vehicle)}|${jetName(s.foes[0].vehicle)}` === scope; };
  const rows = duels.filter(inScope).map(entry => ({ entry, res: results.get(keyOf(entry, pilot)) })).filter(r => r.res && !r.res.skipped);
  const skipped = duels.filter(e => (results.get(keyOf(e, pilot)) || {}).skipped).length, agg = aggregate(rows), multi = all.length - duels.length;
  view.progress = stats.finished ? null : h('div', { class: 'progress', role: 'status' }, h('span'), h('div', { class: 'bar' }, h('i')));
  const left = [multi ? `${plural(multi, 'multi-aircraft replay')} left out` : '', skipped ? `${plural(skipped, 'duel')} could not be analysed` : ''].filter(Boolean).join(', ');
  box.replaceChildren(...[
    h('p', { class: 'trend-lead' }, h('b', { text: `${callsign(pilot)}: ${plural(duels.length, '1v1 duel')}` }), left ? `. ${left[0].toUpperCase()}${left.slice(1)}.` : '.'),
    view.progress, matchupTable(table),
    h('p', { class: 'trend-lead', id: 'trend-sample' }, `Below: ${plural(agg.n, 'analysed duel')}${scope ? `, ${scope.replace('|', ' against ')} only` : ', all matchups'}.${agg.n && agg.n < 10 ? ' That is a small sample; read it as examples, not a pattern.' : ''} `,
      scope ? h('button', { type: 'button', class: 'btn', text: 'Show all matchups', onclick: () => { scope = ''; drawTrends(all, duels, stats); } }) : null),
    h('div', { class: 'trend-cols' }, trendList('Fix most often', agg.fix, agg.n, 'bad'), trendList('Done well most often', agg.good, agg.n, 'good')),
    h('p', { class: 'muted', text: 'How this is counted: each duel gets the normal match debrief (Lessons tab), which names at most three things to fix and two done well. The numbers here are how many duels each one came up in. Wins and losses come from the score file.' }),
  ].filter(Boolean));
  drawProgress(stats);
  box.scrollTop = top;

  function matchupTable(list) {
    const pct = m => (m.win + m.loss >= 5 ? Math.round(m.win / (m.win + m.loss) * 100) + '%' : 'too few');
    const line = (m, cls) => {
      const bar = h('span', { class: 'wl' }, ...['win', 'loss'].map(k => { const i = h('i', { class: k }); i.style.flexGrow = m[k]; return i; }));
      const other = m.draw + m.open, k = `${m.mine}|${m.theirs}`;
      return h('tr', { class: [cls, scope === k ? 'on' : '', m.win + m.loss < 5 ? 'few' : ''].join(' ').trim() },
        h('td', null, cls ? h('b', { text: 'All' }) : h('button', { type: 'button', class: 'btn btn-quiet', title: 'Show only this matchup below', onclick: () => { scope = scope === k ? '' : k; drawTrends(all, duels, stats); }, text: `${m.mine} vs ${m.theirs}` })),
        h('td', { text: String(m.n) }), h('td', { text: String(m.win) }), h('td', { text: String(m.loss) }), h('td', { text: other ? String(other) : '' }), h('td', { class: 'pct', text: pct(m) }), h('td', { class: 'barcell' }, bar));
    };
    const sum = list.reduce((a, m) => { for (const k of ['n', 'win', 'loss', 'draw', 'open']) a[k] += m[k]; return a; }, { n: 0, win: 0, loss: 0, draw: 0, open: 0, mine: '', theirs: '' });
    return h('section', null, h('h3', { text: 'Results by matchup (your jet first)' }), h('table', { class: 'matchups' },
      h('tr', null, ...[['Matchup'], ['Duels'], ['Won'], ['Lost'], ['Other', 'Draws and duels without a recorded result'], ['Win rate', 'Wins out of wins and losses; shown from 5 duels'], ['', '', 'barcell']].map(([text, title, cls]) => h('th', { text, title, class: cls }))),
      ...list.map(m => line(m, '')), list.length > 1 ? line(sum, 'sum') : null));
  }
}

function trendList(title, items, n, cls) {
  const box = h('section', { class: 'trend ' + cls }, h('h3', { text: title }));
  if (!items.length) { box.append(h('p', { class: 'muted', text: n ? 'Nothing came up.' : 'Waiting for the first results.' })); return box; }
  const shown = items.slice(0, 6);
  for (const x of shown) {
    const bar = h('i'); bar.style.width = x.duels / n * 100 + '%';
    const go = (ex, first) => h('button', { type: 'button', class: 'btn' + (first ? '' : ' btn-quiet'), title: `${ex.head} in ${ex.entry.name}`,
      onclick: () => showExample(ex, cls) }, first ? icon('play') : null, h('span', { text: `${ex.entry.name} at ${clock(ex.t)}` }));
    box.append(h('article', { class: 'trend-item' }, h('h4', { text: x.head }),
      h('p', { text: `In ${x.duels} of ${plural(n, 'duel')} (${Math.round(x.duels / n * 100)}%)` + (x.times > x.duels ? `, ${x.times} times in all` : '') + (x.variants > 1 ? '. Includes close variants of the same habit' : '') + '.' }),
      h('div', { class: 'bar' }, bar), h('div', { class: 'examples' }, go(x.examples[0], true), ...x.examples.slice(1, 3).map(ex => go(ex, false)))));
  }
  return box;
}
async function showExample(ex, cls) {
  await open(ex.entry, { t: Math.max(0, ex.t - 3) });
  if (state.replayName !== ex.entry.name) return;
  cue(ex.head, `${ex.entry.name}, at ${clock(ex.t)}. Press R for the trends again`, cls === 'good' ? 'ok' : 'error');
  if (!isSheet() && !isShort()) setSide(true, 'coach');
}
