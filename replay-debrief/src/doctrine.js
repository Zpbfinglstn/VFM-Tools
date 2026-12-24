// Coach tab (live meter, findings for the current phase, live numbers) and the timeline
// artwork (phase bands, finding marks, gunfire). Every coaching string comes from the engine
// and coach.js; nothing is worded here. The app<->doctrine import cycle is safe: only
// functions cross it, and only from handlers.
import { state } from './state.js';
import { render } from './app.js';
import { GLOSSARY } from './help.js';
import { regimePlain, goalFor, cards, telemetryRows, transitionProse, closureAt, liveState, advantageMeter, outcomeAt, KT, FT } from './coach.js';
import { FINDINGS } from './findings.js';
import { getPerspective, rawSideLabels, labelFor, isMulti } from './perspective.js';
import { SETTINGS } from './settings.js';
import { ROUNDS_PER_EVENT } from './game-numbers.js';
import { h, clock, typing, layerOpen, mountSide, sideShows, toggleSide, setSideStatus, isSheet } from './ui.js';

// EXACT-match map of the regime labels; gray only on engine drift.
const REGIME_COLORS = {
  // v7 §2.3: OBFM/DBFM/oblique get distinct colors
  'OFFENSIVE PURSUIT': '#39c5cf', 'DEFENSIVE BREAK': '#da3633', 'OBLIQUE / TRANSITION': '#79c0ff',
  'DISENGAGE/TRANSIT': '#2a3140', 'GUN ENGAGEMENT': '#ff7b72', 'HEAD-ON': '#f85149',
  'TAIL CHASE': '#39c5cf', '2-CIRCLE (separate centres)': '#a371f7',
  '1-CIRCLE (shared centre)': '#d18616', '1-CIRCLE (inside)': '#f0883e',
  'VERTICAL/Oblique TURN': '#58a6ff', 'FLAT SCISSORS': '#e3b341', 'ROLLING SCISSORS': '#d29922', 'TRANSIT': '#3d4a5f',
  // v6 classifier labels (same hues as their v1 ancestors)
  '2-CIRCLE (rate)': '#a371f7', '1-CIRCLE (radius)': '#d18616', 'GUN TRACKING': '#ff7b72',
  'VERTICAL / ZOOM': '#58a6ff', 'MANEUVERING': '#3d4a5f',
};
const REGIME_GRAY = '#6e7681';
export function colorFor(label) { return REGIME_COLORS[label] || REGIME_GRAY; }
// timeline labels: the full name when it fits, else the short one, else nothing
const REGIME_SHORT = {
  'OFFENSIVE PURSUIT': 'Offence', 'DEFENSIVE BREAK': 'Defence', 'OBLIQUE / TRANSITION': 'Transition', 'DISENGAGE/TRANSIT': 'Transit',
  'HEAD-ON': 'Merge', '2-CIRCLE (rate)': 'Two-circle', '1-CIRCLE (radius)': 'One-circle', 'GUN TRACKING': 'Guns',
  'VERTICAL / ZOOM': 'Vertical', 'MANEUVERING': 'Manoeuvre', 'FLAT SCISSORS': 'Scissors', 'ROLLING SCISSORS': 'Rolling',
};
const POSTURE_COLORS = [['VICTORY', 'var(--good)'], ['ROUND WON', 'var(--good)'], ['DEFEAT', 'var(--bad)'], ['ROUND LOST', 'var(--bad)'],
  ['OFFENSE', 'var(--good)'], ['DEFENSE', 'var(--bad)'], ['MUTUAL', 'var(--warn)'], ['NEUTRAL', 'var(--text2)']];
const SEV_WORD = { error: 'Mistake', warning: 'Warning', note: 'Note', tip: 'Note', ok: 'Done well' };
const MARK_COLOR = { error: '#f85149', warning: '#e3b341', note: '#8b949e', tip: '#8b949e', ok: '#3fb950' };

let panel = null, mode = '', ui = {};

function postureColor(posture) {
  const up = String(posture || '').toUpperCase();
  for (const [key, color] of POSTURE_COLORS) if (up.startsWith(key)) return color;
  return 'var(--text2)';
}
const isLobby = data => isMulti(data) || data._oneVOne === false;
const setText = (node, s) => { if (node.textContent !== s) node.textContent = s; };

const G981 = 9.81;
const esOf = (alt, spdMs) => alt + spdMs * spdMs / (2 * G981);
function coachCtx(seg, live) {
  const st = seg.stats || {};
  const per = getPerspective();
  const kf = (state.data && state.data.keyframes) || {};
  const cl = closureAt(kf[per.self], kf[per.bandit], state.t);
  // v6 §3.2: Es deltas computed from RAW segment stats (own + bandit), never scraped
  // from annotation text — the old regex missed the -80..+120 m no-warning gap ('-').
  const esFt = (st.opp_spd_ms != null && st.opp_alt != null)
    ? Math.round((esOf(st.alt, st.spd_ms) - esOf(st.opp_alt, st.opp_spd_ms)) * FT) : null;
  const esAltFt = (st.opp_alt != null) ? Math.round((st.alt - st.opp_alt) * FT) : null;
  const esSpdKt = (st.opp_spd_ms != null) ? Math.round((st.spd_ms - st.opp_spd_ms) / KT) : null;
  return {
    spdKt: st.spd_kt, rngFt: Math.round((st.rng || 0) * FT), altFt: Math.round((st.alt || 0) * FT),
    ata: Math.round(st.da || 0), aa: Math.round(180 - (st.oa || 0)),
    esFt, esAltFt, esSpdKt,
    peakKt: st.peak_ms != null ? Math.round(st.peak_ms / KT) : null,
    closureKt: cl == null ? null : cl / KT,
    turn: st.turn || 0, oturn: st.oturn || 0,
    live: live || null, // v8 §3.3: telemetryRows renders LIVE values when present
  };
}

const TIPS = { 'Range': GLOSSARY.RNG, 'Turn Rate (You / Bandit)': GLOSSARY.TURN, 'Your Nose Off Bandit (ATA)': GLOSSARY.ATA,
  'Bandit Aspect (AA)': GLOSSARY.AA, 'Distance': GLOSSARY.RNG, 'Turn Rate': GLOSSARY.TURN, 'Nose / Aspect': GLOSSARY.ATA };
// Rows stay in place and only their text changes, so tooltips and selections survive the 5 Hz refresh.
function fillStats(rows) {
  const old = ui.rows || [];
  if (old.length !== rows.length || rows.some((r, i) => old[i].label !== r[0])) {
    ui.rows = rows.map(([label]) => {
      const value = h('span', { class: 'doc-gridvalue', title: TIPS[label] }), hint = h('span', { class: 'doc-gridhint' });
      return { label, value, hint, node: h('div', { class: 'doc-gridrow' }, h('span', { class: 'doc-gridlabel', text: label }), value, hint) };
    });
    ui.stats.replaceChildren(...ui.rows.map(r => r.node));
  }
  rows.forEach(([, value, hint, parts], i) => {
    const r = ui.rows[i], list = Array.isArray(parts) && parts.length ? parts : [['', value]];   // parts: [[colour, text]]
    if (r.value.childElementCount !== list.length) r.value.replaceChildren(...list.map(() => h('span')));
    list.forEach(([col, txt], k) => { const s = r.value.children[k]; s.style.color = col || ''; setText(s, txt); });
    setText(r.hint, hint || '');
    r.hint.hidden = !hint;
  });
}

// v9 §3.2: dwell/hysteresis — a status must persist >= 1.0 s before the banner
// switches, UNLESS a higher-urgency priority appears (immediate) or the user
// scrubbed > 1.5 s (immediate — they're exploring, not watching live).
let lastAdv = null; // { ctxKey, priority, status, t, pending, pendingSince, shown }
function dwellAdv(adv) {
  if (!adv) { lastAdv = null; return null; }
  const now = performance.now();
  // v16.4.3 (Gemini §1): key on replay+perspective — a View-as flip while paused
  // used to freeze the previous pilot's banner; refresh lastAdv.t on steady/pending
  // returns so continuous playback never trips the scrub reset (hysteresis drift).
  const ctxKey = `${state.replayName}|${getPerspective().self}`;
  if (!lastAdv || lastAdv.ctxKey !== ctxKey || Math.abs(state.t - lastAdv.t) > 1.5
      || adv.priority < lastAdv.priority) {
    lastAdv = { ctxKey, priority: adv.priority, status: adv.status, t: state.t,
                pending: null, pendingSince: 0, shown: adv };
    return adv;
  }
  if (adv.status === lastAdv.status) { lastAdv.pending = null; lastAdv.shown = adv; lastAdv.t = state.t; return adv; }
  if (lastAdv.pending !== adv.status) {
    lastAdv.pending = adv.status; lastAdv.pendingSince = now; lastAdv.t = state.t;
    return lastAdv.shown;
  }
  if (now - lastAdv.pendingSince >= 1000) {
    lastAdv = { ctxKey, priority: adv.priority, status: adv.status, t: state.t,
                pending: null, pendingSince: 0, shown: adv };
    return adv;
  }
  lastAdv.t = state.t;   // v16.4.4 §4: 2x-16x playback must not trip the 1.5 s scrub reset mid-dwell
  return lastAdv.shown;
}
// v16.4.2 (Gemini): nearest-segment lookup. Strict findIndex returned -1 in the
// ~0.2 s dead zones between segments (and before Seg 1); the old `i < 0 ->
// segs.length - 1` fallback then painted the FINAL kill segment onto the Coach
// panel at t=0.0 and at every gap (phantom "gun hits landed" at 60.5s on 232).
export function segIndexAt(segs, t) {
  if (!segs || !segs.length) return -1;
  const exact = segs.findIndex(s => t >= s.start && t <= s.end);
  if (exact >= 0) return exact;
  if (t < segs[0].start) return 0; // before Seg 1 -> Seg 1, NEVER final kill seg
  let best = 0, bestDist = Infinity;
  for (let k = 0; k < segs.length; k++) {
    const d = t < segs[k].start ? segs[k].start - t : t - segs[k].end;
    if (d < bestDist) { bestDist = d; best = k; }
  }
  return best;
}

// Names shown in lobby tables follow the "hide callsigns" option, like the scene labels.
function shownName(data, name) {
  if (!SETTINGS.anonymizeNames) return name;
  const tr = (data.allTracks || []).find(t => String(t.label).trim().toLowerCase() === String(name).trim().toLowerCase());
  return tr ? labelFor(data, tr.key) : 'Pilot';
}

// ---- v16.5 (Gemini spec §5): lobby scoreboard + kill feed -------------------
// Multi-aircraft replays carry no 1v1 doctrine; Coach and Lessons both render these.
export function buildLobbyBoard(data, selfLabel) {
  const players = ((data && data.ledger) || {}).players || {};
  const list = Array.isArray(players) ? players.map(p => [p.name, p]) : Object.entries(players);
  const jet = v => ({ 0: 'T-15', 1: 'T-16', 2: 'T-18' }[v] || (v == null ? '—' : String(v)));
  const rows = list.map(([name, p]) => ({ name, kills: (p && p.kills) || 0, deaths: (p && p.deaths) || 0,
    team: p && p.team != null ? ({ 0: 'Alpha', 1: 'Bravo' }[p.team] || String(p.team)) : '—', vehicle: jet(p && p.vehicle) }));
  rows.sort((a, b) => b.kills - a.kills || String(a.name).localeCompare(String(b.name)));
  const selfL = String(selfLabel || '').trim().toLowerCase();
  return h('section', { class: 'doc-lobby' }, h('h3', { text: `Scoreboard, ${rows.length} pilots` }),
    h('table', { class: 'doc-score' }, h('tr', null, ...['Pilot', 'Team', 'Jet', 'Kills', 'Deaths'].map(x => h('th', { text: x }))),
      ...rows.map(r => h('tr', { class: String(r.name).trim().toLowerCase() === selfL ? 'doc-score-self' : null },
        ...[shownName(data, r.name), r.team, r.vehicle, r.kills, r.deaths].map(v => h('td', { text: String(v) }))))));
}

export function buildKillFeed(data, selfLabel, onJump) {
  const gks = (((data || {}).ledger || {}).gun_kills || []).slice().sort((a, b) => a.t - b.t);
  const selfL = String(selfLabel || '').trim().toLowerCase(), is = n => String(n == null ? '' : n).trim().toLowerCase() === selfL;
  const who = n => (n == null ? 'Unknown' : shownName(data, String(n)));
  return h('section', { class: 'doc-lobby' }, h('h3', { text: `Kills, ${gks.length}` }),
    ...gks.map(gk => h('button', { type: 'button', class: 'doc-kill' + (is(gk.killer) ? ' mine' : is(gk.victim) ? ' lost' : ''),
      title: 'Jump to 3 seconds before', onclick: () => { if (onJump) onJump(gk.t); } },
      h('span', { class: 'when', text: clock(gk.t) }), h('span', { text: `${who(gk.killer)} shot down ${who(gk.victim)}${gk.method ? ` (${gk.method})` : ''}` }))),
    gks.length ? null : h('p', { class: 'muted', text: 'No gun kills recorded.' }));
}

// One finding, the same in Coach and Lessons: what happened, why, next time, source.
export function findingCard(c, { t = null, onJump, drill, note } = {}) {
  const line = (cls, label, text) => (text ? h('p', { class: cls }, label ? h('b', { text: label + ' ' }) : null, text) : null);
  return h('article', { class: `doc-card sev-${c.sev}` },
    h('div', { class: 'card-top' }, h('span', { class: 'tag', text: note || SEV_WORD[c.sev] || 'Note' }),
      t != null && onJump ? h('button', { type: 'button', class: 'jump', title: 'Watch from 3 seconds before', onclick: ev => { ev.stopPropagation(); onJump(t); }, text: 'Watch ' + clock(t) }) : null),
    h('h4', { class: 'doc-card-h', text: c.headline }),
    line('doc-card-why', '', c.what || c.why),
    line('doc-card-reason', 'Why it matters', c.reason),
    line('doc-card-try', 'Next time', c.try),
    line('doc-card-try', 'Drill', drill),
    line('doc-card-ref', 'Source', c.ref));
}
export const jumpTo = t => { // 3 s of pre-roll: watch the set-up, not just the moment
  const to = Math.max(0, t - 3);
  if (window.__vfmJump) window.__vfmJump(to); else { state.t = to; render(); }
};

// ---- Coach tab -----------------------------------------------------------------------
function skeleton(next) { // rebuilt only when the kind of replay changes
  if (mode === next) return;
  mode = next; ui = {}; lastKey = '';
  if (next !== 'duel') return;
  const bar = h('div', { class: 'doc-adv-bar' }, ui.fill = h('div', { class: 'doc-adv-fill' }), h('div', { class: 'doc-adv-tick' }));
  panel.replaceChildren(
    ui.head = h('header', { class: 'doc-head' }, ui.phaseNo = h('span', { class: 'eyebrow' }), ui.phase = h('h3')),
    h('section', { class: 'doc-adv' }, h('div', { class: 'eyebrow', text: 'Who\u2019s winning? Live' }),
      ui.status = h('div', { class: 'doc-adv-status' }), bar,
      h('div', { class: 'doc-adv-lab' }, h('span', { text: 'Bandit' }), h('span', { text: 'You' })),
      ui.why = h('div', { class: 'doc-adv-why' })),
    ui.posture = h('div', { class: 'doc-posture' }),
    ui.cards = h('div', { class: 'doc-cards' }),
    h('section', null, ui.goalH = h('h3', { class: 'doc-goal-h' }), ui.goal = h('p', { class: 'doc-goal-g' }), ui.guns = h('p', { class: 'doc-gunbadge' })),
    h('section', null, h('h3', { text: 'Live numbers' }), ui.stats = h('div', { class: 'doc-stats' })),
    ui.tr = h('section', { class: 'doc-tr' }));
}

const OUTCOME = o => (o.draw // v17: the game's log recorded a draw — draw wording only, no win/loss
  ? { priority: 0, score: 0, status: o.isFinal ? 'DRAW — MATCH ENDED ALL SQUARE' : 'ROUND DRAWN',
      reason: `The match log records a draw at ${clock(o.killT)}.`,
      posture: o.isFinal ? 'DRAW — no winner; fight over' : 'DRAW — all square; resetting' }
  : o.won // v16.4.5: priority-0 outcome bypasses the ladder — zero dwell lag
  ? { priority: 0, score: 1, status: o.isFinal ? (o.method === 'Crash' ? 'VICTORY — BANDIT CRASHED' : 'VICTORY — BANDIT SPLASHED') : 'ROUND WON — BANDIT SPLASHED',
      reason: `${o.method === 'Crash' ? 'Bandit hit the ground' : 'Gun kill'} at ${clock(o.killT)}.`,
      posture: o.isFinal ? 'VICTORY \u2014 bandit down; fight over' : 'ROUND WON \u2014 bandit down; resetting' }
  : { priority: 0, score: -1, status: o.isFinal ? (o.method === 'Crash' ? 'DEFEAT — HIT THE DECK' : 'DEFEAT — SHOT DOWN') : 'ROUND LOST — SHOT DOWN',
      reason: `${o.method === 'Crash' ? 'You hit the ground' : 'Shot down by the bandit'} at ${clock(o.killT)}.`,
      posture: o.isFinal ? 'DEFEAT \u2014 aircraft lost; fight over' : 'ROUND LOST \u2014 aircraft lost; resetting' });
// v16.4 §1 (Gemini): LIVE posture from playhead angles — the segment average froze NEUTRAL
// through whole attacks. Falls back to the cached posture only when no live state exists.
const livePosture = (live, seg) => (!live ? seg.posture || '(no posture)'
  : live.ataDeg < 40 && live.banditAtaDeg >= 45 ? 'OFFENSE \u2014 nose on bandit; press the attack'
  : live.banditAtaDeg < 40 && live.ataDeg >= 45 ? 'DEFENSE \u2014 he has the solution on you; break / jink out of his plane'
  : live.ataDeg < 40 && live.banditAtaDeg < 40 ? 'MUTUAL \u2014 both tracking; first valid solution wins'
  : 'NEUTRAL \u2014 neither tracking; work angles or energy');

function showMeter(adv) {
  const col = adv.score >= 0.18 ? 'var(--good)' : adv.score <= -0.18 ? 'var(--bad)' : 'var(--warn)';   // one threshold for text and bar
  const w = Math.round(Math.abs(adv.score) * 50);
  setText(ui.status, adv.status); ui.status.style.color = col;
  ui.fill.style.width = w + '%'; ui.fill.style.background = col;
  ui.fill.style.left = (adv.score >= 0 ? 50 : 50 - w) + '%';   // rightward = you, leftward = bandit
  setText(ui.why, adv.reason);
  setSideStatus(adv.status, col);
}

// Per-phase content; refreshed when the phase, seat, outcome or passed transition changes.
function showPhase(segs, i, outcome, tr) {
  const seg = segs[i], t = id => { const f = (seg.findings || []).find(x => x.id === id); return f ? f.t : null; };
  ui.head.dataset.i = i + 1; ui.head.dataset.start = seg.start;
  setText(ui.phaseNo, `Phase ${i + 1} of ${segs.length}, ${clock(seg.start)} to ${clock(seg.end)}` + (outcome ? (outcome.isFinal ? '. FIGHT OVER' : '. ROUND OVER') : ''));
  setText(ui.phase, `${regimePlain(seg.regime)}${seg.plane && seg.plane !== 'Horizontal' ? ', ' + String(seg.plane).toLowerCase() : ''}`);
  const cs = cards(seg.annotations);               // at most two findings per segment
  ui.cards.replaceChildren(...(cs.length ? cs.map(c => findingCard(c, { t: t(c.id), onJump: jumpTo }))
    : [h('p', { class: 'muted', text: 'No active findings this segment.' })]));
  const shots = (seg.selfShots || 0) + (seg.oppShots || 0) > 0;
  setText(ui.guns, shots ? `Guns in this phase. You: ${(seg.selfShots || 0) * ROUNDS_PER_EVENT} fired, ${seg.hitsLanded || 0} landed. Bandit: ${(seg.oppShots || 0) * ROUNDS_PER_EVENT} fired, ${seg.hitsTaken || 0} hit you.` : '');
  ui.guns.hidden = !shots;
  ui.tr.replaceChildren(...(tr ? [h('h3', { text: 'Last change' }), h('p', { text: `${regimePlain(tr.from)} to ${regimePlain(tr.to)} at ${clock(tr.t)}` }),
    tr.cause ? h('p', { class: 'doc-cause', text: transitionProse(tr.cause) }) : null, tr.verdict ? h('p', { class: 'doc-verdict', text: tr.verdict }) : null].filter(Boolean) : []));
}

let lastKey = '', lastAt = 0;
export function updatePanel() {
  if (!panel || !state.data || !(sideShows('coach') || isSheet())) return;
  const data = state.data, segs = data.timeline.segments || [], self = getPerspective().self;
  if (isLobby(data)) {
    const key = `${state.replayName}|${self}|${SETTINGS.anonymizeNames}`;
    if (mode === 'lobby' && lastKey === key) return;
    skeleton('lobby'); lastKey = key;
    const raw = rawSideLabels(data, state.t);
    setSideStatus('Multi-aircraft replay', '');
    panel.replaceChildren(h('header', { class: 'doc-head' }, h('span', { class: 'eyebrow', text: 'Multi-aircraft replay' }),
      h('h3', { text: 'Scoreboard and kills' })), h('p', { class: 'muted', text: '1v1 coaching is off here. Playback, cockpit view and the kill list all work.' }),
      buildLobbyBoard(data, raw.selfLabel), buildKillFeed(data, raw.selfLabel, jumpTo));
    return;
  }
  if (!segs.length) { // E1: no engine timeline (for example a very short recording)
    skeleton('none');
    setSideStatus('No analysis', '');
    panel.replaceChildren(h('p', { class: 'muted', text: 'This replay is too short or has no track for one of the jets, so there is nothing to coach.' }));
    return;
  }
  const fresh = mode !== 'duel';
  skeleton('duel');
  const i = segIndexAt(segs, state.t);   // v16.4.2: nearest segment — never the final kill seg
  const outcome = outcomeAt(data, state.t);   // v16.4.5: post-kill outcome state
  const tr = (data.timeline.transitions || []).filter(x => x.t <= state.t).pop();
  // v8 §1.2: perspective.self in the key — a View-as flip rebuilds the panel at once
  const key = `${state.replayName}|${i}|${tr ? tr.t : -1}|${self}|${outcome ? (outcome.draw ? 'D' : outcome.won ? 'W' : 'L') : ''}`;
  const now = performance.now(), changed = fresh || key !== lastKey;
  if (!changed && now - lastAt < 200) return; // v8: ~5 Hz live telemetry
  if (changed) { showPhase(segs, i, outcome, tr); lastKey = key; }
  lastAt = now;
  const seg = segs[i], live = liveState(data, state.t, seg);   // v8 §3: playhead telemetry
  const end = outcome && OUTCOME(outcome);
  const adv = dwellAdv(end || advantageMeter(seg, live));
  if (adv) showMeter(adv);
  const posture = end ? end.posture : livePosture(live, seg);
  setText(ui.posture, posture); ui.posture.style.color = postureColor(posture);
  const goal = goalFor(seg.regime, posture);   // v16.4: goal suffix tracks the LIVE posture banner
  setText(ui.goalH, goal.h); setText(ui.goal, goal.g);
  if (seg.stats) fillStats(telemetryRows(coachCtx(seg, live)));
}

// ---- timeline ------------------------------------------------------------------------
// Everything the "next finding" button can stop at, in time order. Lobbies have no findings,
// so their gun kills take that role.
export function findingMarks(data) {
  if (!data || !data.timeline) return [];
  if (isLobby(data)) {
    const raw = rawSideLabels(data).selfLabel;
    return (((data.ledger || {}).gun_kills) || []).map(k => ({ t: k.t, sev: k.victim === raw ? 'error' : k.killer === raw ? 'ok' : 'note',
      head: `${k.killer == null ? 'Unknown' : shownName(data, k.killer)} shot down ${k.victim == null ? 'unknown' : shownName(data, k.victim)}` })).sort((a, b) => a.t - b.t);
  }
  return (data.timeline.segments || []).flatMap(s => (s.findings || []).filter(f => FINDINGS[f.id])
    .map(f => ({ t: f.t, sev: FINDINGS[f.id].sev, head: FINDINGS[f.id].head }))).sort((a, b) => a.t - b.t);
}
export function phaseNameAt(data, t) {
  const segs = ((data || {}).timeline || {}).segments || [], i = segIndexAt(segs, t);
  return i < 0 ? '' : regimePlain(segs[i].regime);
}

const bandHeight = height => Math.round(height * 0.5);   // phases above, marks below
const inkOn = hex => { // black or white, whichever reads better on the band colour
  const c = [1, 3, 5].map(k => { const v = parseInt(hex.slice(k, k + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.18 ? '#0b0f17' : '#ffffff';
};

export function drawBands(ctx, w, height, data) {
  const tl = data && data.timeline;
  if (!tl) return;
  const endT = tl.header.end_t || 1, bh = bandHeight(height), X = t => t / endT * w;
  ctx.fillStyle = '#0f1520'; ctx.fillRect(0, 0, w, height);
  if (isLobby(data)) { ctx.fillStyle = '#253044'; ctx.fillRect(0, 0, w, bh); }
  ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const s of isLobby(data) ? [] : tl.segments || []) {
    const x = X(s.start), bw = Math.max(1, X(s.end) - x), fill = colorFor(s.regime);
    ctx.fillStyle = fill;
    ctx.fillRect(x + 0.5, 0, Math.max(1, bw - 1), bh);
    const label = [regimePlain(s.regime), REGIME_SHORT[s.regime]].find(l => l && ctx.measureText(l).width < bw - 12);
    if (label) { ctx.fillStyle = inkOn(fill); ctx.fillText(label, x + bw / 2, bh / 2 + 0.5); }
  }
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  drawMarks(ctx, data, X, bh, height);
}

function drawMarks(ctx, data, X, bh, height) {
  const lane = height - bh, self = rawSideLabels(data).selfLabel || 'dave';   // v8 §1.2: RAW label — display labels never match b.shooter
  let last = null; // gunfire: one tick per burst along the bottom
  for (const b of (data.bullets || []).slice().sort((p, q) => p.t - q.t)) {
    if (last && b.shooter === last.shooter && b.t - last.t <= 0.3) { last.t = b.t; continue; }
    last = { shooter: b.shooter, t: b.t };
    ctx.fillStyle = b.shooter === self ? '#44aaff' : '#f0883e';
    ctx.fillRect(X(b.t) - 0.75, height - lane * 0.32, 1.5, lane * 0.32);
  }
  ctx.fillStyle = '#f85149'; // hits
  for (const hit of data.hits || []) ctx.fillRect(Math.max(0, X(hit.t) - 1), height - lane * 0.5, 2, lane * 0.5);
  const r = Math.min(5, lane * 0.18);
  for (const m of findingMarks(data)) {
    ctx.beginPath(); ctx.arc(Math.max(r + 1, X(m.t)), bh + r + 2.5, r, 0, 2 * Math.PI);
    ctx.fillStyle = MARK_COLOR[m.sev]; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = '#0f1520'; ctx.stroke();
  }
}

export function initDoctrine() {
  panel = h('div', { id: 'docpanel', role: 'region', 'aria-label': 'Coach' });
  mountSide('coach', panel);
  window.addEventListener('vfm-side', () => { lastKey = ''; updatePanel(); });
  window.addEventListener('vfm-settings-trail', () => { lastKey = ''; });
  window.addEventListener('keydown', ev => {
    if (typing(ev) || layerOpen() || (ev.key !== 'd' && ev.key !== 'D')) return;
    ev.preventDefault();
    toggleSide('coach');
  });
}
