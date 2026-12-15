// Phase D: lessons overlay — cached doctrine annotations (engine facts) as a reviewable
// learning surface. v3 (Dave 2026-12-14): KEY MOMENTS rank by combat impact with plain-English
// headlines via COACH; annotation bodies stay engine strings (facts); energy cues are COMPUTED telemetry
// (explicitly labeled, never styled as doctrine); the maneuver glossary is
// technical text mirroring regime.py classify() thresholds (regime.py:59-96),
// never invented advice. The app<->lessons ESM edge is deliberate and safe
// (no eval-time cross-calls; state/render used inside handlers only) — the same
// pattern doctrine.js/controls.js already established.
import { state, render } from './app.js';
import { lerpKf } from './render.js';
import { sideLabels, rawSideLabels, onPerspectiveChange, isMulti } from './perspective.js';
// v16.5: lobby board reuse (eval-safe: handlers only; doctrine.js precedes lessons.js in ORDER)
import { buildLobbyBoard, buildKillFeed } from './doctrine.js';
import { parseFinding, IMPACT, cardFor, cards, closureAt, KT, FT, regimePlain, outcomeAt } from './coach.js';

const $ = id => document.getElementById(id);

// technical definitions mirroring the v7 regime.js classify() ladder thresholds
export const MANEUVER_GLOSSARY = {
  'HEAD-ON': 'converging: both noses on the LOS (< 35 deg), opposite headings (HCA > 120 deg), closing > 50 m/s',
  'OFFENSIVE PURSUIT': 'you own his rear quarter: range < 1800 m, your da < 45 deg, his AA < 60 deg — beats the neutral 1C/2C labels',
  'DEFENSIVE BREAK': 'bandit owns your rear quarter: range < 1800 m, his oa < 45 deg, your da > 120 deg',
  '1-CIRCLE (radius)': 'opposite rotational senses (nose-to-nose) — radius fight; tightest (slowest) radius wins',
  '2-CIRCLE (rate)': 'same rotational sense, neutral geometry — rate fight; sustained corner speed wins',
  'ROLLING SCISSORS': 'close range, both turning > 6 deg/s, genuine OPPOSITE roll reversals within 4 s, oblique plane',
  'FLAT SCISSORS': 'as rolling scissors, manoeuvre plane horizontal',
  'OBLIQUE / TRANSITION': 'both turning > 8 deg/s in orthogonal planes (turn alignment |·| <= 0.35) — fight geometry shifting',
  'GUN TRACKING': 'sustained firing >= 3 s inside the 4,000 ft (1,220 m) gun envelope',
  'VERTICAL / ZOOM': 'steep vertical flight (> 40 deg pitch, > 10 deg/s) without matched circling',
  'MANEUVERING': 'solo turn — no contest geometry yet',
  'DISENGAGE/TRANSIT': 'range > 3200 m, or both jets below 4 deg/s beyond 1200 m — repositioning',
};

const ENERGY = { bleed: '#d29922', gain: '#3fb950', flat: '#8b949e' };
let overlay = null, btn = null, shown = false;

function selfKfs() { // perspective-aware: the View-as switch must move the energy cue too
  const sl = state.data ? sideLabels(state.data) : { self: 'dave' };
  const kf = state.data && state.data.keyframes && state.data.keyframes[sl.self];
  return Array.isArray(kf) ? kf : [];
}
function banditKfs() {
  const sl = state.data ? sideLabels(state.data) : { bandit: 'opponent' };
  const kf = state.data && state.data.keyframes && state.data.keyframes[sl.bandit];
  return Array.isArray(kf) ? kf : [];
}

// Δspd/Δalt over the segment's last 5s (whole segment if < 5s); world is y-up m
function energyCue(seg) {
  const kfs = selfKfs();
  if (!kfs.length) return null;
  const t0 = Math.max(seg.start, seg.end - 5);
  const a = lerpKf(kfs, t0), b = lerpKf(kfs, seg.end);
  const spd = v => Math.hypot(v[0], v[1], v[2]);
  return { seg: seg.start, dSpd: spd(b.vel) - spd(a.vel), dAlt: b.pos[1] - a.pos[1] };
}

function verdictFor(seg) {
  const tr = (state.data.timeline.transitions || [])
    .find(t => t.to === seg.regime && Math.abs(t.t - seg.start) <= 1.0);
  return tr && tr.verdict ? tr.verdict : null; // null omitted (phase-5 rule)
}

function jump(seg) {
  const t0 = Math.max(0, seg.start - 3); // -3s pre-roll: watch the setup, not just the error
  if (typeof window !== 'undefined' && window.__vfmJump) window.__vfmJump(t0);
  else { state.t = t0; render(); } // degraded fallback, no throw
}

// severity rank for coloring ONLY — annotation strings stay verbatim
function sevOf(a) {
  const s = String(a);
  return /^ERROR/i.test(s) ? 3 : /^WARNING/i.test(s) ? 2 : /^OK/i.test(s) ? 0 : 1;
}

const COLLAPSE_IDS = { energy_disadv: 1, twocircle_slow: 1, rate_losing: 1, twocircle_fast: 1 }; // v8 §4.3 dedup; v16 §5.2: +rate_losing/twocircle_fast keep long multi-segment 2C flights scannable
const FT_M = 1 / FT; // meters per foot
function buildRow(seg, prevSeg) {
  const row = document.createElement('div');
  row.className = 'lesson-row';
  const head = document.createElement('div');
  head.className = 'lesson-head';
  head.textContent = `[${seg.start.toFixed(1)}-${seg.end.toFixed(1)}s] ` +
    `${regimePlain(seg.regime)}${seg.plane && seg.plane !== 'Horizontal' ? ' \u00b7 ' + seg.plane : ''}` +
    (seg.posture ? ` | ${seg.posture.split(' — ')[0]}` : '');
  row.appendChild(head);
  // v7 §3: the SAME plain-English COACH cards as the Coach panel — headline + why +
  // try. Zero raw engine strings (m, m/s, [Shaw ch2] tags) anywhere in the UI.
  // v8 §4.3: an ongoing energy/rate warning that has NOT worsened by >1,500 ft Es
  // collapses to a 1-line muted continuation instead of repeating the full card.
  const prevIds = new Set((prevSeg && prevSeg.annotations || []).map(a => parseFinding(a).id));
  const worsened = seg.esDelta != null && prevSeg && prevSeg.esDelta != null
    && seg.esDelta <= prevSeg.esDelta - 1500 * FT_M;
  const cs = [];
  const collapsedHeads = [];
  for (const c of cards(seg.annotations, lessonCtx(seg))) {
    if (COLLAPSE_IDS[c.id] && prevIds.has(c.id) && !worsened) { collapsedHeads.push(c.headline); continue; }
    cs.push(c);
  }
  if (collapsedHeads.length) {
    const mu = document.createElement('div');
    mu.className = 'lesson-muted';
    // v16.4.3 (Gemini §5): name the ACTUAL collapsed cards — a twocircle_fast
    // collapse with +3,000 ft Es used to read "Still energy-down".
    mu.textContent = `\u21b3 Still: ${collapsedHeads.join(' · ')} (from ${prevSeg.start.toFixed(1)}s)`;
    row.appendChild(mu);
  }
  for (const c of cs) {
    const card = document.createElement('div');
    card.className = 'lesson-card sev-' + c.sev;
    const h = document.createElement('div'); h.className = 'lesson-card-h'; h.textContent = c.headline;
    const w = document.createElement('div'); w.className = 'lesson-card-why'; w.textContent = c.why;
    const t = document.createElement('div'); t.className = 'lesson-card-try'; t.textContent = 'Try: ' + c.try;
    card.append(h, w, t);
    row.appendChild(card);
  }
  const v = verdictFor(seg);
  if (v) {
    const vd = document.createElement('div');
    vd.className = 'lesson-verdict';
    vd.textContent = 'verdict: ' + v;
    row.appendChild(vd);
  }
  const e = energyCue(seg);
  if (e) {
    const en = document.createElement('div');
    en.className = 'lesson-energy';
    en.style.color = ENERGY[e.dSpd < -1 ? 'bleed' : e.dSpd > 1 ? 'gain' : 'flat'];
    en.textContent = `ENERGY (computed from telemetry): Δspd ${e.dSpd >= 0 ? '+' : ''}` +
      `${(e.dSpd / KT).toFixed(0)} kt | Δalt ${e.dAlt >= 0 ? '+' : ''}${(e.dAlt * FT).toFixed(0)} ft`;
    row.appendChild(en);
  }
  row.addEventListener('click', () => { jump(seg); if (narrow()) close(); });
  row.dataset.collapsed = collapsedHeads.length ? '1' : '0';
  return row;
}

const esOf = (alt, spd) => alt + spd * spd / (2 * 9.81);   // specific energy, mirrors doctrine-engine
function lessonCtx(seg) {
  const st = seg.stats || {};
  const ann = (seg.annotations || []).join(' ');
  const jetM = ann.match(/below your (.+?)'s sustained peak \(~(\d+)kt\)/);
  // v7 §3.2: Es deltas from RAW segment stats (own + bandit), never scraped from
  // annotation text (the old regex missed the -80..+120 m no-warning gap).
  const esFt = (st.opp_spd_ms != null && st.opp_alt != null)
    ? Math.round((esOf(st.alt, st.spd_ms) - esOf(st.opp_alt, st.opp_spd_ms)) * FT) : null;
  const cl = closureAt(selfKfs(), banditKfs(), (seg.start + seg.end) / 2);
  return { spdKt: st.spd_kt, rngFt: Math.round((st.rng || 0) * FT), altFt: Math.round((st.alt || 0) * FT),
           ata: Math.round(st.da || 0), aa: Math.round(180 - (st.oa || 0)),
           esFt, esAltFt: st.opp_alt != null ? Math.round((st.alt - st.opp_alt) * FT) : null,
           esSpdKt: st.opp_spd_ms != null ? Math.round((st.spd_ms - st.opp_spd_ms) / KT) : null,
           jet: jetM ? jetM[1] : null,
           peakKt: st.peak_ms != null ? Math.round(st.peak_ms / KT) : (jetM ? parseFloat(jetM[2]) : null),
           closureKt: cl == null ? null : cl / KT,
           turn: st.turn || 0, oturn: st.oturn || 0 };
}

function buildOverlay() {
  overlay.textContent = '';
  const head = document.createElement('div'); // v6 §1: sticky header + explicit ×
  head.className = 'panel-head';
  const hs = document.createElement('span');
  hs.textContent = 'LESSONS — coaching cards + impact-ranked key moments';
  const x = document.createElement('button');
  x.className = 'panel-x'; x.textContent = '\u00d7';
  x.setAttribute('aria-label', 'close lessons overlay');
  x.addEventListener('click', close);
  head.append(hs, x);
  overlay.appendChild(head);
  const allSegs = ((state.data && state.data.timeline.segments) || []);
  const segs = allSegs.filter(s => (s.annotations || []).length);
  // v8 §4.3: Match Debrief summary — flight card for the SELECTED pilot.
  appendSummary(allSegs);
  // v16.5: multi-aircraft lobby — scoreboard + kill feed replace the segment cards
  if (isMulti(state.data) || (state.data && state.data._oneVOne === false)) {
    const raw = rawSideLabels(state.data, state.t);
    overlay.appendChild(buildLobbyBoard(state.data, raw.selfLabel));
    overlay.appendChild(buildKillFeed(state.data, raw.selfLabel,
      t => { const t0 = Math.max(0, t - 3);
        if (window.__vfmJump) window.__vfmJump(t0); else { state.t = t0; render(); }
        if (narrow()) close(); }));
    if (typeof window !== 'undefined')
      window.__vfmLessons = { rows: 0, keys: 0, energies: [], collapsed: 0,
                              summary: window.__vfmLessonSummary || null, multi: true };
    return;
  }
  // KEY MOMENTS: top-3 by COMBAT IMPACT (v3 §3): hit > missed kill > energy/rate error > warning > note
  const impact = s => Math.max(0, ...(s.annotations || []).map(a => IMPACT[parseFinding(a).id] || 0));
  const keys = segs.filter(s => impact(s) > 0)
    .sort((a, b) => impact(b) - impact(a) || a.start - b.start).slice(0, 3);
  if (keys.length) {
    const kh = document.createElement('div');
    kh.className = 'lesson-keys-h';
    kh.textContent = `KEY MOMENTS — top ${keys.length} by combat impact (click: jump, −3s pre-roll)`;
    overlay.appendChild(kh);
    for (const s of keys) {
      const kr = document.createElement('div');
      kr.className = 'lesson-key';
      const top = (s.annotations || []).map(a => cardFor(a, lessonCtx(s))).filter(Boolean)
        .sort((x, y) => IMPACT[y.id] - IMPACT[x.id])[0];
      kr.textContent = `[${s.start.toFixed(1)}s] ${top ? top.headline : s.regime}` +
        (s.posture ? ` — ${s.posture.split(' — ')[0]}` : '');
      kr.addEventListener('click', () => { jump(s); if (narrow()) close(); });
      overlay.appendChild(kr);
    }
  }
  let collapsedRows = 0;
  for (const s of segs) {
    const idx = allSegs.indexOf(s);
    const row = buildRow(s, idx > 0 ? allSegs[idx - 1] : null);
    if (row.dataset.collapsed === '1' && !row.querySelector('.lesson-card')) { collapsedRows++; continue; } // only-continuation: hidden
    overlay.appendChild(row);
  }
  const det = document.createElement('details');
  det.className = 'lesson-glossary';
  const sm = document.createElement('summary');
  sm.textContent = 'Maneuver glossary (technical)';
  det.appendChild(sm);
  const dl = document.createElement('dl');
  for (const [k, v] of Object.entries(MANEUVER_GLOSSARY)) {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    dl.appendChild(dt); dl.appendChild(dd);
  }
  det.appendChild(dl);
  overlay.appendChild(det);
  if (typeof window !== 'undefined') // node-guarded debug hook
    window.__vfmLessons = { rows: segs.length, keys: keys.length, energies: segs.map(energyCue).filter(Boolean),
                            collapsed: collapsedRows, summary: window.__vfmLessonSummary || null };
}

// v8 §4.3: compact flight-card summary for the currently selected View-as pilot —
// phase split, rate averages, gunnery, top recurring habits with jump links.
function appendSummary(allSegs) {
  if (!allSegs.length) return;
  const dur = s => Math.max(0, s.end - s.start);
  const total = allSegs.reduce((a, s) => a + dur(s), 0) || 1;
  const byRegime = {};
  for (const s of allSegs) byRegime[s.regime] = (byRegime[s.regime] || 0) + dur(s);
  const top3 = Object.entries(byRegime).sort((a, b) => b[1] - a[1]).slice(0, 3);
  // 2-circle rate averages + corner-band time
  const c2 = allSegs.filter(s => /2-CIRCLE/.test(s.regime || ''));
  const t2 = c2.reduce((a, s) => a + dur(s), 0);
  let turnW = 0, oturnW = 0, cornerW = 0;
  for (const s of c2) {
    const st = s.stats || {};
    turnW += (st.turn || 0) * dur(s); oturnW += (st.oturn || 0) * dur(s);
    const pk = st.peak_ms != null ? st.peak_ms / KT : null;
    if (pk != null && st.spd_kt != null && st.spd_kt >= pk * 0.85) cornerW += dur(s);
  }
  // gunnery
  const gun = allSegs.reduce((a, s) => ({ fired: a.fired + (s.selfShots || 0), landed: a.landed + (s.hitsLanded || 0), taken: a.taken + (s.hitsTaken || 0) }), { fired: 0, landed: 0, taken: 0 });
  // top recurring habits (max 3, deduped by finding id, first-onset jump link)
  // v16 §5.2: OK cards are strengths, not habits — counted separately so the top-3
  // list stays strictly actionable mistakes to fix.
  const habits = {};
  let okCount = 0;
  for (const s of allSegs) for (const a of s.annotations || []) {
    const f = parseFinding(a);
    const id = f.id;
    if (id === 'generic') continue;
    if (f.sev === 'ok') { okCount++; continue; }
    const h = habits[id] || (habits[id] = { count: 0, firstT: s.start, headline: null });
    h.count++;
    if (h.headline == null) { const c = cardFor(a, lessonCtx(s)); h.headline = c ? c.headline : id; }
    if (s.start < h.firstT) h.firstT = s.start;
  }
  const topHabits = Object.entries(habits).sort((a, b) => b[1].count - a[1].count).slice(0, 3);
  const box = document.createElement('div');
  box.className = 'lesson-summary';
  const h = document.createElement('div');
  h.className = 'lesson-summary-h';
  h.textContent = 'FLIGHT CARD — this replay, your perspective';
  box.appendChild(h);
  const line = txt => { const d = document.createElement('div'); d.className = 'lesson-summary-l'; d.textContent = txt; box.appendChild(d); return d; };
  // v16.4.5: match outcome line — flips with View as:.
  // v16.4.6: probe past the final segment end — segmentReplay stops ~0.1 s BEFORE
  // the kill timestamp, so the last segment end can precede the kill.
  const hdrEnd = ((state.data && state.data.timeline && state.data.timeline.header) || {}).end_t || 0;
  const out = state.data && allSegs.length
    ? outcomeAt(state.data, Math.max(hdrEnd, allSegs[allSegs.length - 1].end + 1)) : null;
  if (out) {
    const pl = (state.data.ledger && state.data.ledger.players) || {};
    const arr = Array.isArray(pl) ? pl : Object.values(pl);
    const selfName = String((rawSideLabels(state.data) || {}).selfLabel || '').trim().toLowerCase();
    const p = arr.find(x => String(x.name || '').trim().toLowerCase() === selfName) || {};
    const d = line(`Outcome: ${out.won ? 'Victory' : 'Defeat'} (${p.kills || 0}K / ${p.deaths || 0}D)`);
    d.style.color = out.won ? '#3fb950' : '#f85149';
  }
  line('Phase split: ' + top3.map(([r, d]) => `${regimePlain(r)} ${Math.round(d / total * 100)}%`).join(' \u00b7 '));
  if (t2 > 0)
    line(`2-circle rate: you ${(turnW / t2).toFixed(1)} vs bandit ${(oturnW / t2).toFixed(1)} \u00b0/s \u00b7 ${Math.round(cornerW / t2 * 100)}% of the time near corner speed`);
  line(`Gunnery: ${gun.fired} fired \u00b7 ${gun.landed} landed \u00b7 ${gun.taken} hits taken`);
  if (okCount) line(`Strengths: ${okCount} positive finding${okCount === 1 ? '' : 's'} — winning plays, hits landed, spoiled attacks`);
  if (topHabits.length) {
    const hh = document.createElement('div');
    hh.className = 'lesson-summary-h'; hh.textContent = 'Top recurring habits (click: jump to first onset)';
    box.appendChild(hh);
    for (const [id, hb] of topHabits) {
      const d = document.createElement('div');
      d.className = 'lesson-habit';
      d.textContent = `${hb.headline} (${hb.count}\u00d7, started at ${hb.firstT.toFixed(1)}s)`;
      d.addEventListener('click', ev => { ev.stopPropagation(); jump({ start: hb.firstT }); if (narrow()) close(); });
      box.appendChild(d);
    }
  }
  overlay.appendChild(box);
  if (typeof window !== 'undefined')
    window.__vfmLessonSummary = { phases: top3.map(([r, d]) => [r, Math.round(d / total * 100)]),
      rate: t2 > 0 ? [+(turnW / t2).toFixed(1), +(oturnW / t2).toFixed(1)] : null,
      cornerPct: t2 > 0 ? Math.round(cornerW / t2 * 100) : null, gun,
      habits: topHabits.map(([id, hb]) => [id, hb.count, +hb.firstT.toFixed(1)]),
      ok: okCount };
}

function close() {
  if (!shown) return;
  shown = false;
  if (overlay) overlay.style.display = 'none';
  if (btn) btn.classList.remove('lessons-active');
}
function toggle() {
  shown = !shown;
  if (overlay) overlay.style.display = shown ? '' : 'none';
  if (btn) btn.classList.toggle('lessons-active', shown);
  // v6 §1: mutual exclusion
  if (shown) window.dispatchEvent(new CustomEvent('vfm-panel-open', { detail: 'lessons' }));
  if (shown && state.data) buildOverlay();
}
const narrow = () => window.matchMedia && window.matchMedia('(max-width: 50rem)').matches;
function wireDismiss() { // v6 §1: Escape + tap-outside (button/overlay interior exempt)
  window.addEventListener('keydown', ev => { if (ev.key === 'Escape') close(); });
  window.addEventListener('pointerdown', ev => {
    if (!shown) return;
    if ((overlay && overlay.contains(ev.target)) || (btn && btn.contains(ev.target))) return;
    close();
  }, true);
  window.addEventListener('vfm-panel-open', ev => { if (ev.detail !== 'lessons') close(); });
}

function inject() {
  const style = document.createElement('style');
  style.textContent = `#lessonoverlay { position: fixed; left: 0.5rem; top: 3rem;
      box-sizing: border-box; width: min(32rem, 42vw); max-width: 42vw; max-height: 80vh;
      overflow-y: auto; z-index: 21; background: rgba(11,16,32,0.97);
      border: 1px solid #22334f; border-radius: 8px; padding: 1rem 1.2rem;
      font-size: 0.82rem; line-height: 1.45; color: #cfe0f5; }
    #lessonoverlay h2 { font-size: 0.95rem; margin: 0 0 0.5rem; color: #58a6ff; }
    .lesson-row { border-top: 1px solid #1c2740; padding: 0.4rem 0; cursor: pointer; }
    .lesson-row:hover { background: rgba(68,170,255,0.08); }
    .lesson-head { font-weight: 700; color: #d29922; }
    .lesson-verdict { color: #f0883e; font-style: italic; }
    .lesson-energy { font-size: 0.75rem; }
    .lesson-keys-h { font-weight: 700; color: #f85149; margin: 0.35rem 0 0.2rem; }
    .lesson-key { padding: 0.18rem 0 0.18rem 0.4rem; border-left: 2px solid #f85149; cursor: pointer; }
    .lesson-key:hover { background: rgba(248,81,73,0.1); }
    .lesson-ann { margin: 0.18rem 0 0.18rem 0.4rem; }
    .lesson-card { margin: 0.24rem 0 0.24rem 0.4rem; }
    .lesson-card-h { font-weight: 700; }
    .lesson-card-try { color: #8b949e; }
    .lesson-card.sev-error .lesson-card-h { color: #f85149; }
    .lesson-card.sev-warning .lesson-card-h { color: #d29922; }
    .lesson-card.sev-ok .lesson-card-h { color: #3fb950; }
    .lesson-card.sev-note .lesson-card-h, .lesson-card.sev-tip .lesson-card-h { color: #58a6ff; }
    .sev-error { color: #f85149; } .sev-warn { color: #d29922; }
    .sev-ok { color: #3fb950; } .sev-info { color: #cfe0f5; }
    .lesson-ref { font-size: 0.72rem; color: #8b949e; font-style: italic; margin: 0 0 0.3rem 0.4rem; }
    .lesson-summary { border: 1px solid #22334f; border-radius: 0.4rem;
      padding: 0.45rem 0.6rem; margin: 0.3rem 0 0.5rem; background: rgba(22,32,58,0.55); }
    .lesson-summary-h { font-size: 0.68rem; letter-spacing: 0.07em; color: #58a6ff;
      font-weight: 700; margin: 0.25rem 0 0.15rem; }
    .lesson-summary-l { font-size: 0.78rem; color: #cfe0f5; padding: 0.06rem 0; }
    .lesson-habit { font-size: 0.78rem; color: #d29922; cursor: pointer; padding: 0.08rem 0; }
    .lesson-habit:hover { text-decoration: underline; }
    .lesson-muted { font-size: 0.75rem; color: #6e7681; font-style: italic;
      margin: 0.15rem 0 0.15rem 0.4rem; }
    .lesson-glossary { margin-top: 0.6rem; }
    .lesson-glossary dl { display: grid; grid-template-columns: auto 1fr; gap: 0.1rem 0.6rem; }
    .lesson-glossary dt { font-weight: 700; color: #58a6ff; }
    #topbar button.lessons-active { background: #1f6feb; color: #fff; }
    #lessonoverlay .panel-head { position: sticky; top: -1rem; display: flex;
      justify-content: space-between; align-items: center; gap: 0.5rem;
      background: #0d1526; margin: -1rem -1.2rem 0.5rem;
      padding: 0.5rem 0.6rem 0.5rem 1.2rem; z-index: 2; }
    #lessonoverlay .panel-head span { font-size: 0.85rem; color: #58a6ff; font-weight: 700; }
    #lessonoverlay .panel-x { min-width: 40px; min-height: 40px; font-size: 1.15rem;
      line-height: 1; padding: 0; border: none; background: transparent; color: #8fa3bf; }`; // v5: #controls gone
  document.head.appendChild(style);
  overlay = document.createElement('div');
  overlay.id = 'lessonoverlay';
  overlay.style.display = 'none'; // DEFAULT HIDDEN — opt-in
  document.body.appendChild(overlay);
  btn = document.createElement('button');
  btn.textContent = 'Lessons';
  btn.setAttribute('aria-label', 'lessons overlay');
  btn.addEventListener('click', toggle);
  const controls = $('controls');
  (controls || $('topbar')).appendChild(btn);
}

export function initLessons() {
  inject();
  wireDismiss();
  window.addEventListener('keydown', ev => {
    const tag = ((ev.target && ev.target.tagName) || '').toUpperCase();
    if (tag === 'SELECT' || tag === 'INPUT') return; // same guard as help/controls
    if (ev.key !== 'l' && ev.key !== 'L') return;
    ev.preventDefault();
    toggle();
  });
  onPerspectiveChange(() => { if (shown && state.data) buildOverlay(); });
}