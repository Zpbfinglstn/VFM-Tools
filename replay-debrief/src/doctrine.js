// Doctrine overlay (Phase 5): renders the phase-1 cache VERBATIM — segment
// regime/posture/stats/annotations and the last transition's cause+verdict —
// into a fixed right panel, plus regime color bands + annotation ticks on the
// scrub strip. Zero doctrine logic of its own (@hermes mandate: every string
// exactly as cached). ESM edge app<->doctrine is deliberate and safe: no
// eval-time cross-calls; `state` is used inside update/draw/handler calls.
// v12 §2.1: render re-centers #scene when the mobile split-screen Coach opens
import { state, render } from './app.js';
import { GLOSSARY } from './help.js';
import { regimePlain, goalFor, cards, telemetryRows, transitionProse, closureAt, liveState, advantageMeter, outcomeAt, KT, FT } from './coach.js';
import { getPerspective, sideLabels, rawSideLabels, isMulti } from './perspective.js';

const $ = id => document.getElementById(id);

// EXACT-match map of all 10 corpus regime labels (phase-6: prefix matching removed —
// '1-CIRCLE (inside)' must NOT bind to shared-centre orange); gray only on engine drift.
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
const POSTURE_COLORS = [['VICTORY', '#3fb950'], ['ROUND WON', '#3fb950'],
                        ['DEFEAT', '#f85149'], ['ROUND LOST', '#f85149'],
                        ['OFFENSE', '#3fb950'], ['DEFENSE', '#f85149'],
                        ['MUTUAL', '#d29922'], ['NEUTRAL', '#8b949e']];

let panel = null, docBtn = null, visible = true;

function postureColor(posture) {
  const up = String(posture || '').toUpperCase();
  for (const [key, color] of POSTURE_COLORS) if (up.startsWith(key)) return color;
  return REGIME_GRAY;
}

function el(tag, cls, text, color) {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined && text !== null) e.textContent = String(text); // verbatim
  if (color) e.style.color = color;
  return e;
}

const G981 = 9.81;
const esOf = (alt, spdMs) => alt + spdMs * spdMs / (2 * G981);
function coachCtx(seg, live) {
  const st = seg.stats || {};
  const ann = (seg.annotations || []).join(' ');
  const jetM = ann.match(/below your (.+?)'s sustained peak \(~(\d+)kt\)/);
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
    jet: jetM ? jetM[1] : null,
    peakKt: st.peak_ms != null ? Math.round(st.peak_ms / KT) : (jetM ? parseFloat(jetM[2]) : null),
    closureKt: cl == null ? null : cl / KT,
    turn: st.turn || 0, oturn: st.oturn || 0,
    live: live || null, // v8 §3.3: telemetryRows renders LIVE values when present
  };
}
function gridPanel(ctx) {
  const row = document.createElement('div');
  row.className = 'doc-stats';
  const tips = { 'Range': GLOSSARY.RNG, 'Turn Rate (You / Bandit)': GLOSSARY.TURN,
                 'Your Nose Off Bandit (ATA)': GLOSSARY.ATA, 'Bandit Aspect (AA)': GLOSSARY.AA,
                 // v8 §3.3 live grid labels carry the same glossary tooltips
                 'Distance': GLOSSARY.RNG, 'Turn Rate': GLOSSARY.TURN,
                 'Nose / Aspect': GLOSSARY.ATA };
  for (const [label, value, hint, parts] of telemetryRows(ctx)) {
    const line = document.createElement('div'); line.className = 'doc-gridrow';
    const l = document.createElement('span'); l.className = 'doc-gridlabel'; l.textContent = label;
    const v = document.createElement('span'); v.className = 'doc-gridvalue';
    if (Array.isArray(parts) && parts.length) {
      // v16.5.1: color-coded parts — self blue, bandit red, deltas green/red
      for (const [col, txt] of parts) {
        const sp = document.createElement('span');
        if (col) sp.style.color = col;
        sp.textContent = txt;
        v.appendChild(sp);
      }
    } else {
      v.textContent = value;
    }
    if (tips[label]) v.title = tips[label];   // glossary tooltips (CDP help-overlay hook)
    line.appendChild(l); line.appendChild(v);
    if (hint) { const h = document.createElement('span'); h.className = 'doc-gridhint'; h.textContent = hint; line.appendChild(h); }
    row.appendChild(line);
  }
  return row;
}

// v5 perf: the panel rebuilds ~40 DOM nodes — at 60fps that was DOM thrash. Key on
// (replay, segment, transition, data identity); unchanged keys refresh at 4Hz max
// (live telemetry grid keeps ticking, cheaply). Key change rebuilds immediately.
let lastPanelKey = '', lastPanelAt = 0;
// v9 §3.2: dwell/hysteresis — a status must persist >= 1.0 s before the banner
// switches, UNLESS a higher-urgency priority appears (immediate) or the user
// scrubbed > 1.5 s (immediate — they're exploring, not watching live).
let lastAdv = null; // { ctxKey, priority, status, t, pending, pendingSince, shown }
function dwellAdv(adv) {
  if (!adv) { lastAdv = null; return null; }
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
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


// ---- v16.5 (Gemini spec §5): lobby scoreboard + kill feed -------------------
// Multi-aircraft replays carry no 1v1 doctrine; the Coach panel and the Lessons
// overlay both render these instead. Kill-feed rows jump to killT - 3 s.
export function buildLobbyBoard(data, selfLabel) {
  const led = (data && data.ledger) || {};
  const players = led.players || {};
  const rows = Object.entries(players).map(([name, p]) => ({
    name, kills: (p && p.kills) || 0, deaths: (p && p.deaths) || 0,
    team: (p && p.team) || '—', vehicle: (p && p.vehicle) || '—' }));
  rows.sort((a, b) => b.kills - a.kills || a.name.localeCompare(b.name));
  const box = document.createElement('div');
  box.className = 'doc-lobby';
  box.appendChild(el('div', 'doc-lobby-h', `LOBBY SCOREBOARD — ${rows.length} pilots`));
  const tbl = document.createElement('table');
  tbl.className = 'doc-score';
  const hr = document.createElement('tr');
  for (const h of ['Pilot', 'Team', 'Jet', 'K', 'D']) {
    const th = document.createElement('th'); th.textContent = h; hr.appendChild(th);
  }
  tbl.appendChild(hr);
  const selfL = String(selfLabel || '').trim().toLowerCase();
  for (const r of rows) {
    const tr = document.createElement('tr');
    if (String(r.name).trim().toLowerCase() === selfL) tr.className = 'doc-score-self';
    for (const v of [r.name, r.team, r.vehicle, r.kills, r.deaths]) {
      const td = document.createElement('td'); td.textContent = String(v); tr.appendChild(td);
    }
    tbl.appendChild(tr);
  }
  box.appendChild(tbl);
  return box;
}

export function buildKillFeed(data, selfLabel, onJump) {
  const gks = (((data || {}).ledger || {}).gun_kills || []).slice().sort((a, b) => a.t - b.t);
  const box = document.createElement('div');
  box.className = 'doc-lobby';
  box.appendChild(el('div', 'doc-lobby-h', `KILL FEED — ${gks.length} (click: jump, −3s)`));
  const selfL = String(selfLabel || '').trim().toLowerCase();
  for (const gk of gks) {
    const row = document.createElement('div');
    row.className = 'doc-kill';
    const killer = String(gk.killer == null ? '?' : gk.killer);
    const victim = String(gk.victim == null ? '?' : gk.victim);
    const selfKill = killer.trim().toLowerCase() === selfL;
    const selfVictim = victim.trim().toLowerCase() === selfL;
    row.style.color = selfKill ? '#d4a72c' : (selfVictim ? '#f85149' : '#cfe0f5');
    row.textContent = `[${gk.t.toFixed(1)}s] ${killer} \u2192 ${victim}` +
      (gk.method ? ` (${gk.method})` : '');
    row.addEventListener('click', () => { if (onJump) onJump(gk.t); });
    box.appendChild(row);
  }
  if (!gks.length) box.appendChild(el('div', 'doc-card-none', 'No gun kills recorded.'));
  return box;
}

export function updatePanel() {
  if (!panel || !visible || !state.data) return;
  const outcome = outcomeAt(state.data, state.t);   // v16.4.5: post-kill outcome state
  {
    const segs0 = state.data.timeline.segments || [];
    const i0 = segIndexAt(segs0, state.t);   // v16.4.2: gap-safe throttle key
    const trs0 = (state.data.timeline.transitions || []).filter(tr => tr.t <= state.t);
    // v8 §1.2: perspective.self in the key — a View-as flip rebuilds the panel at once
    // (was: Coach/Lessons stuck on the previous pilot until the segment changed).
    const key = `${state.replayName}|${i0}|${trs0.length ? trs0[trs0.length - 1].t : -1}|${getPerspective().self}|${outcome ? (outcome.won ? 'W' : 'L') : ''}`;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (key === lastPanelKey && now - lastPanelAt < 200) return; // v8: ~5 Hz live telemetry
    lastPanelKey = key; lastPanelAt = now;
  }
  panel.textContent = '';
  // v16.5: multi-aircraft lobby — scoreboard + kill feed replace the 1v1 doctrine
  if (isMulti(state.data) || state.data._oneVOne === false) {
    const raw = rawSideLabels(state.data, state.t);
    const head = el('div', 'doc-head', 'MULTI-AIRCRAFT LOBBY \u2014 no 1v1 doctrine');
    const xBtn = document.createElement('button');
    xBtn.className = 'doc-x'; xBtn.textContent = '\u00d7';
    xBtn.setAttribute('aria-label', 'close coach panel');
    xBtn.addEventListener('click', togglePanel);
    head.appendChild(xBtn);
    panel.appendChild(head);
    panel.appendChild(buildLobbyBoard(state.data, raw.selfLabel));
    panel.appendChild(buildKillFeed(state.data, raw.selfLabel,
      t => { state.t = Math.max(0, t - 3); render(); }));
    return;
  }
  const segs = state.data.timeline.segments || [];
  if (!segs.length) { // E1: raw-.vrb upload carries no engine timeline — doctrine suppressed
    panel.appendChild(el('div', 'doc-head',
      'doctrine unavailable — this upload has no engine annotations; import a processed debrief (.json) for the full panel'));
    return;
  }
  const i = segIndexAt(segs, state.t);   // v16.4.2: nearest segment — never the final kill seg
  const seg = segs[i];
  const live = liveState(state.data, state.t, seg);   // v8 §3: playhead telemetry
  const ctx = coachCtx(seg, live);
  const head = el('div', 'doc-head',
    `segment ${i + 1}/${segs.length}  [${seg.start.toFixed(1)}-${seg.end.toFixed(1)}s]  ` +
    `${regimePlain(seg.regime)}${seg.plane && seg.plane !== 'Horizontal' ? ' \u00b7 ' + seg.plane : ''}` +
    (outcome ? ` \u00b7 ${outcome.isFinal ? 'FIGHT OVER' : 'ROUND OVER'}` : ''));
  const xBtn = document.createElement('button'); // v6 §1: explicit × (drawer can swallow toggles)
  xBtn.className = 'doc-x'; xBtn.textContent = '\u00d7';
  xBtn.setAttribute('aria-label', 'close coach panel');
  xBtn.addEventListener('click', togglePanel);
  head.appendChild(xBtn);
  // v12 §2.1: ▾/▴ compact toggle (mobile-only via CSS) — collapses Coach to the
  // ~76px live WHO'S WINNING? bar when you want maximum sky
  const colBtn = document.createElement('button');
  colBtn.className = 'doc-collapse';
  colBtn.textContent = '\u25be';
  colBtn.setAttribute('aria-label', 'collapse coach panel');
  colBtn.addEventListener('click', () => {
    panel.classList.toggle('doc-compact');
    colBtn.textContent = panel.classList.contains('doc-compact') ? '\u25b4' : '\u25be';
    requestAnimationFrame(() => render());
  });
  head.insertBefore(colBtn, xBtn);
  panel.appendChild(head);
  // v16.4 §1 (Gemini): LIVE posture from playhead angles — the segment average froze
  // NEUTRAL through 255's whole mid-shot press (t=21-28s) and 257's kill segment.
  // Falls back to the cached segment posture only when no live state exists.
  const outcomePosture = outcome
    ? (outcome.won ? (outcome.isFinal ? 'VICTORY \u2014 bandit down; fight over' : 'ROUND WON \u2014 bandit down; resetting')
       : (outcome.isFinal ? 'DEFEAT \u2014 aircraft lost; fight over' : 'ROUND LOST \u2014 aircraft lost; resetting'))
    : null;
  const livePosture = outcomePosture || (live
    ? (live.ataDeg < 40 && live.banditAtaDeg >= 45 ? 'OFFENSE \u2014 nose on bandit; press the attack'
      : live.banditAtaDeg < 40 && live.ataDeg >= 45 ? 'DEFENSE \u2014 he has the solution on you; break / jink out of his plane'
      : live.ataDeg < 40 && live.banditAtaDeg < 40 ? 'MUTUAL \u2014 both tracking; first valid solution wins'
      : 'NEUTRAL \u2014 neither tracking; work angles or energy')
    : (seg.posture || '(no posture)'));
  panel.appendChild(el('div', 'doc-posture', livePosture, postureColor(livePosture)));
  // v9 §3.2: priority-ladder advantage meter — dwell/hysteresis, ONE threshold
  // (±0.18) for text + bar color, center-out tug-of-war bar.
  // v16.4.5: priority-0 outcome bypasses the ladder — 0 < any priority, zero dwell lag.
  const advRaw = outcome
    ? (outcome.won
        ? { priority: 0, severity: 'ok', score: 1.0,
            status: outcome.isFinal ? (outcome.method === 'Crash' ? 'VICTORY — BANDIT CRASHED' : 'VICTORY — BANDIT SPLASHED') : 'ROUND WON — BANDIT SPLASHED',
            reason: `${outcome.method === 'Crash' ? 'Bandit impacted terrain' : 'Lethal gun kill'} at ${outcome.killT.toFixed(1)}s.` }
        : { priority: 0, severity: 'error', score: -1.0,
            status: outcome.isFinal ? (outcome.method === 'Crash' ? 'DEFEAT — HIT THE DECK' : 'DEFEAT — SHOT DOWN') : 'ROUND LOST — SHOT DOWN',
            reason: `${outcome.method === 'Crash' ? 'Terrain impact' : 'Shot down by bandit'} at ${outcome.killT.toFixed(1)}s.` })
    : advantageMeter(seg, live);
  const adv = dwellAdv(advRaw);
  if (adv) {
    const col = adv.score >= 0.18 ? '#3fb950' : adv.score <= -0.18 ? '#f85149' : '#d29922';
    const box = el('div', 'doc-adv');
    box.appendChild(el('div', 'doc-adv-h', 'WHO\u2019S WINNING? \u00b7 LIVE'));
    box.appendChild(el('div', 'doc-adv-status', adv.status, col));
    const bar = document.createElement('div'); bar.className = 'doc-adv-bar';
    const tick = document.createElement('div'); tick.className = 'doc-adv-tick';
    bar.appendChild(tick);
    const labL = document.createElement('div'); labL.className = 'doc-adv-lab';
    labL.style.left = '2px'; labL.textContent = 'BANDIT';
    const labR = document.createElement('div'); labR.className = 'doc-adv-lab';
    labR.style.right = '2px'; labR.textContent = 'YOU';
    bar.appendChild(labL); bar.appendChild(labR);
    const fill = document.createElement('div'); fill.className = 'doc-adv-fill';
    const wPct = Math.round(Math.abs(adv.score) * 50);
    fill.style.width = wPct + '%';
    fill.style.background = col; // bar color === text color, same threshold
    if (adv.score >= 0) fill.style.left = '50%';           // rightward from center
    else { fill.style.left = (50 - wPct) + '%'; }          // leftward from center
    bar.appendChild(fill); box.appendChild(bar);
    box.appendChild(el('div', 'doc-adv-why', adv.reason));
    panel.appendChild(box);
  }
  if ((seg.selfShots || 0) + (seg.oppShots || 0) > 0)   // v6 §2: gun bursts as badges
    panel.appendChild(el('div', 'doc-gunbadge',
      `\u{1F52b} you: ${seg.selfShots || 0} fired · ${seg.hitsLanded || 0} landed` +
      `  |  bandit: ${seg.oppShots || 0} fired · ${seg.hitsTaken || 0} on you`));
  const goal = goalFor(seg.regime, livePosture);   // v16.4: goal suffix tracks the LIVE posture banner
  panel.appendChild(el('div', 'doc-goal-h', goal.h));
  panel.appendChild(el('div', 'doc-goal-g', goal.g));
  const cs = cards(seg.annotations, ctx);          // top 2-3 non-redundant coaching cards
  if (cs.length) for (const c of cs) {
    const card = el('div', `doc-card sev-${c.sev}`);
    card.appendChild(el('div', 'doc-card-h', c.headline));
    card.appendChild(el('div', 'doc-card-why', c.why));
    card.appendChild(el('div', 'doc-card-try', c.try));
    card.appendChild(el('div', 'doc-card-ref', c.ref));
    panel.appendChild(card);
  } else panel.appendChild(el('div', 'doc-card-none', 'No active findings this segment.'));
  if (seg.stats) panel.appendChild(gridPanel(ctx));
  const trs = (state.data.timeline.transitions || []).filter(tr => tr.t <= state.t);
  const tr = trs.length ? trs[trs.length - 1] : null;
  if (tr) {
    panel.appendChild(el('div', 'doc-tr',
      `-> ${regimePlain(tr.from)} => ${regimePlain(tr.to)} @ ${tr.t.toFixed(1)}s`));
    // v7 §2.5: cause is a plain phrase or null (nothing meaningful shifted) — the
    // "marginal reclassification" deemph branch is gone; empty causes are omitted.
    if (tr.cause) panel.appendChild(el('div', 'doc-cause', transitionProse(tr.cause)));
    if (tr.verdict) panel.appendChild(el('div', 'doc-verdict', tr.verdict));
  }
}

export function drawBands(ctx, w, h, data) {
  const tl = data && data.timeline;
  if (!tl) return;
  const endT = tl.header.end_t || 1;
  // v16.5: multi-aircraft — neutral bar + kill ticks (red = any kill, gold =
  // SELF kill); the regime bands below have nothing to draw (segments stay []).
  if (isMulti(data) || data._oneVOne === false) {
    ctx.fillStyle = '#16203a';
    ctx.fillRect(0, 0, w, h);
    const selfL = String(rawSideLabels(data).selfLabel || '').trim().toLowerCase();
    for (const gk of ((data.ledger || {}).gun_kills || [])) {
      const x = (gk.t / endT) * w;
      ctx.fillStyle = String(gk.killer || '').trim().toLowerCase() === selfL
        ? '#d4a72c' : '#f85149';
      ctx.fillRect(Math.max(0, x - 1), 0, 2, h);
    }
    return;
  }
  for (const s of tl.segments || []) {
    ctx.fillStyle = colorFor(s.regime);
    const x0 = (s.start / endT) * w;
    const bw = Math.max(1, (s.end / endT) * w - x0);
    ctx.fillRect(x0, 0, bw, h);
    ctx.fillStyle = '#0b1020'; // E5 micro: 1px band-edge gap (separation; --bg token)
    ctx.fillRect(x0, 0, 1, h);
    ctx.fillRect(x0 + bw - 1, 0, 1, h);
    if (bw >= 80) { // phase C: regime label centered in band (>=80 CSS px), clipped
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, 0, bw, h);
      ctx.clip();
      ctx.font = '10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = 'rgba(6,10,20,0.9)';
      ctx.strokeText(s.regime, x0 + bw / 2, h / 2);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(s.regime, x0 + bw / 2, h / 2);
      ctx.restore();
    }
  }
  for (const s of tl.segments || []) {
    if (!(s.annotations || []).length) continue;
    const x = (s.start / endT) * w;
    ctx.fillStyle = sevColor(s); // severity-colored tick (was uniform white)
    ctx.beginPath(); // 3px triangle at segment start with annotations
    ctx.moveTo(x, 0); ctx.lineTo(x + 3, 0); ctx.lineTo(x, 6);
    ctx.closePath(); ctx.fill();
  }
  drawEventMarkers(ctx, w, h, tl, data);
}

// scrub event anchors (Gemini critique §2): damage ticks + gun-burst start ticks
function sevColor(s) {
  let m = 0;
  for (const a of s.annotations || [])
    m = Math.max(m, /^ERROR/i.test(a) ? 3 : /^WARNING/i.test(a) ? 2 : /^OK/i.test(a) ? 0 : 1);
  return m === 3 ? '#f85149' : m === 2 ? '#d29922' : m === 0 ? '#3fb950' : '#8b949e';
}
function drawEventMarkers(ctx, w, h, tl, data) {
  const endT = tl.header.end_t || 1;
  ctx.fillStyle = '#f85149'; // hits/damage: 2px full-height red ticks
  for (const hh of data.hits || []) {
    const x = (hh.t / endT) * w;
    ctx.fillRect(Math.max(0, x - 1), 0, 2, h);
  }
  const self = rawSideLabels(data).selfLabel || 'dave';   // v8 §1.2: RAW label — anonymized display labels never match b.shooter
  let last = null;
  for (const b of (data.bullets || []).slice().sort((p, q) => p.t - q.t)) {
    if (last && b.shooter === last.shooter && b.t - last.t <= 0.3) { last.t = b.t; continue; }
    last = { shooter: b.shooter, t: b.t }; // burst start: self blue / bandit orange
    const x = (b.t / endT) * w;
    ctx.fillStyle = b.shooter === self ? '#44aaff' : '#f0883e';
    ctx.fillRect(Math.max(0, x - 0.5), h * 0.55, 1, h * 0.45);
  }
}

function togglePanel() {
  visible = !visible;
  if (panel) panel.style.display = visible ? '' : 'none';
  if (docBtn) docBtn.classList.toggle('doc-active', visible); // NOT 'active' — the
  // v5: active-class lives on #topbar pills now; DOC keeps its own doc-active class
  if (visible) updatePanel();
  requestAnimationFrame(() => render()); // v12 §2.1: #scene resizes — re-center
}

function injectPanel() {
  const style = document.createElement('style');
  style.textContent = `#docpanel { position: fixed; top: 3rem; right: 0; width: min(27rem, 44vw);
      max-height: 85vh; overflow-y: auto; pointer-events: auto; z-index: 5;
      background: rgba(11,16,32,0.90); border-left: 1px solid #22334f;
      padding: 0.75rem 0.95rem; font-size: 0.86rem; line-height: 1.45;
      font-variant-numeric: tabular-nums; }
    #docpanel .doc-head { font-weight: 600; margin-bottom: 0.4rem; display: flex;
      justify-content: space-between; align-items: center; position: sticky; top: 0;
      background: rgba(11,16,32,0.98); z-index: 2; }
    #docpanel .doc-x { min-width: 40px; min-height: 40px; font-size: 1.15rem; line-height: 1;
      padding: 0; border: none; background: transparent; color: #8fa3bf; }
    #docpanel .doc-x:hover { color: #fff; }
    #docpanel .doc-collapse { display: none; min-width: 40px; min-height: 40px;
      font-size: 1rem; line-height: 1; padding: 0; border: none; background:
      transparent; color: #8fa3bf; }
    #docpanel .doc-collapse:hover { color: #fff; }
    #docpanel .doc-adv { border: 1px solid #22334f; border-radius: 0.4rem;
      padding: 0.4rem 0.5rem; margin: 0.45rem 0; background: rgba(22,32,58,0.6); }
    #docpanel .doc-adv-h { font-size: 0.66rem; letter-spacing: 0.08em; color: #8fa3bf; }
    #docpanel .doc-adv-status { font-weight: 700; font-size: 0.95rem; margin: 0.1rem 0; }
    #docpanel .doc-adv-tick { position: absolute; left: 50%; top: -2px; width: 1px;
      height: 10px; background: #8fa3bf; }
    #docpanel .doc-adv-lab { position: absolute; top: 9px; font-size: 0.55rem;
      letter-spacing: 0.06em; color: #6e7681; }
    #docpanel .doc-adv-bar { position: relative; height: 6px; background: #30466b; border-radius: 3px;
      overflow: hidden; margin: 0.25rem 0; }
    #docpanel .doc-adv-fill { height: 100%; border-radius: 3px; }
    #docpanel .doc-adv-why { font-size: 0.78rem; color: #cfe0f5; }
    #docpanel .doc-posture { font-weight: 700; margin-bottom: 0.4rem; }
    #docpanel .doc-stats { opacity: 0.85; margin-bottom: 0.4rem; }
    #docpanel .doc-annot { margin: 0.35rem 0; padding-left: 0.5rem; border-left: 2px solid #22334f; }
    #docpanel .doc-tr { margin-top: 0.5rem; opacity: 0.9; }
    #docpanel .doc-cause { margin: 0.2rem 0 0.2rem 0.5rem; }
    #docpanel .doc-verdict { margin: 0.2rem 0 0.2rem 0.5rem; font-style: italic; }
    #docpanel .deemph { color: #8b949e; font-style: italic; }
    #docpanel .doc-tag { margin: 0.2rem 0 0.2rem 0.5rem; color: #8b949e; font-size: 0.78rem; }
    #docpanel .doc-lobby-h { font-size: 0.66rem; letter-spacing: 0.08em; color: #8fa3bf;
      margin: 0.5rem 0 0.25rem; font-weight: 700; }
    #docpanel .doc-score { border-collapse: collapse; width: 100%; font-size: 0.78rem; }
    #docpanel .doc-score th { text-align: left; color: #6e7681; font-weight: 600;
      padding: 0.1rem 0.3rem; border-bottom: 1px solid #22334f; }
    #docpanel .doc-score td { padding: 0.14rem 0.3rem; border-bottom: 1px solid #16203a; }
    #docpanel .doc-score-self td { background: rgba(68,170,255,0.10); color: #fff; }
    #docpanel .doc-kill { padding: 0.12rem 0 0.12rem 0.4rem; border-left: 2px solid #22334f;
      cursor: pointer; font-size: 0.78rem; }
    #docpanel .doc-kill:hover { background: rgba(248,81,73,0.10); }
    #docpanel .doc-goal-h { margin: 0.2rem 0 0.1rem; color: #79c0ff; }
    #docpanel .doc-goal-g { margin: 0 0 0.5rem; opacity: 0.9; }
    #docpanel .doc-card { margin: 0.4rem 0; padding: 0.35rem 0.5rem; border-left: 3px solid #22334f; background: rgba(22,30,50,0.55); border-radius: 0 4px 4px 0; }
    #docpanel .doc-card.sev-error { border-left-color: #f85149; }
    #docpanel .doc-card.sev-warning { border-left-color: #d29922; }
    #docpanel .doc-card.sev-note, #docpanel .doc-card.sev-tip { border-left-color: #58a6ff; }
    #docpanel .doc-card.sev-ok { border-left-color: #3fb950; }
    #docpanel .doc-card-h { font-weight: 700; }
    #docpanel .doc-card-why { opacity: 0.92; margin: 0.15rem 0; }
    #docpanel .doc-card-try { margin: 0.15rem 0; }
    #docpanel .doc-card-ref { text-align: right; font-size: 0.72rem; color: #8b949e; font-style: italic; }
    #docpanel .doc-card-none { opacity: 0.6; margin: 0.35rem 0; }
    #docpanel .doc-gridrow { display: grid; grid-template-columns: 9.2rem 1fr; column-gap: 0.6rem;
      align-items: baseline; padding: 0.16rem 0; border-bottom: 1px solid rgba(34,51,79,0.35); }
    #docpanel .doc-gridlabel { opacity: 0.78; white-space: nowrap; }
    #docpanel .doc-gridvalue { font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
    #docpanel .doc-gridhint { grid-column: 2; opacity: 0.68; font-size: 0.74rem; line-height: 1.3; }
    #docpanel .doc-cause-deemph summary { cursor: pointer; opacity: 0.7; margin-left: 0.5rem; }
    #topbar button.doc-active { background: #1f6feb; color: #fff; } /* v5: #controls gone */
    /* phase-6 polish: wrap, focus-visible, min touch targets */
    #topbar { flex-wrap: wrap; }
    #hud { flex-wrap: wrap; }
    #topbar button { min-height: 2.5rem; min-width: 2.5rem; }
    *:focus-visible { outline: 2px solid #58a6ff; outline-offset: 1px; }
    /* narrow viewports: panel becomes a bottom sheet (Dave req. 4).
       50rem = 800px: the spec's own narrow-shot viewport; 48rem (768px) could
       never fire at 800px — reconciled, flagged at handoff */
    @media (max-width: 50rem) {
      /* v12 §2.1: true split-screen — #docpanel is an in-flow flex child of
         #app (between #scene and #transport), so opening Coach SHRINKS #scene
         into the top ~55% instead of floating over the jets */
      #docpanel { position: static; left: auto; right: auto; top: auto; bottom: auto;
        flex: 0 0 32dvh; height: 32dvh; max-height: 32dvh; width: 100%;
        box-sizing: border-box; border-left: none; border-top: 1px solid #22334f; }
      #docpanel.doc-compact { flex: 0 0 auto; height: auto; max-height: 112px;
        overflow: hidden; }
      #docpanel.doc-compact > :not(.doc-head):not(.doc-adv) { display: none; }
      #docpanel .doc-collapse { display: inline-flex; align-items: center;
        justify-content: center; }
    }`;
  document.head.appendChild(style);
  panel = document.createElement('div');
  panel.id = 'docpanel';
  // v12 §2.1: in-flow flex child of #app (before transport/scrub) so the mobile
  // split-screen works; desktop keeps position:fixed (flow position irrelevant)
  const appRoot = document.getElementById('app');
  const anchor = appRoot && (document.getElementById('transport') || document.getElementById('scrub'));
  if (anchor) appRoot.insertBefore(panel, anchor);
  else (appRoot || document.body).appendChild(panel);
  docBtn = document.createElement('button');
  docBtn.textContent = 'Coach';
  docBtn.setAttribute('aria-label', 'toggle doctrine panel');
  docBtn.title = 'Toggle doctrine panel — verbatim annotations, posture, and cited commentary for the current segment';
  docBtn.addEventListener('click', togglePanel);
  const vs = $('vfm-viewseg'); // v4: topbar order — emblem | replay | view | Coach | ...
  if (vs) vs.after(docBtn); else $('topbar').appendChild(docBtn);
}

export function initDoctrine() {
  injectPanel();
  // v5 phase 3: phones start collapsed (Coach pill opens it) — the 40vh sheet
  // used to bury the scene; desktop keeps the DEFAULT VISIBLE decision.
  const narrow = window.matchMedia && window.matchMedia('(max-width: 50rem)').matches;
  if (narrow) { visible = false; panel.style.display = 'none'; }
  else docBtn.classList.add('doc-active'); // panel DEFAULT VISIBLE (decided)
  window.addEventListener('keydown', ev => {
    const tag = ((ev.target && ev.target.tagName) || '').toUpperCase();
    if (tag === 'SELECT' || tag === 'INPUT') return; // same guard as controls.js
    if (ev.key === 'Escape') { if (visible) togglePanel(); return; } // v6 §1: × parity
    if (ev.key !== 'd' && ev.key !== 'D') return;
    ev.preventDefault();
    togglePanel();
  });
}