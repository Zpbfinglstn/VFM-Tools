// Phase C: help overlay + jargon glossary. Pure LEAF module — imports NOTHING
// (no ESM cycle, unlike the doctrine/app edges). GLOSSARY is the SINGLE SOURCE
// for both this overlay and doctrine.js's panel tooltips (doctrine imports it).
// These are NEW UI-side technical definitions, NOT cached doctrine commentary —
// the verbatim rule covers doctrine strings only; panel annotations stay byte-identical.

export const GLOSSARY = {
  RNG: 'range to bandit (ft)',
  CLS: 'closure rate, + = closing (kt)',
  DA: 'ATA/AON — own nose-to-LOS angle (0° = nose on bandit; NOT target aspect), self jet (deg)',
  OA: 'ATA/AON — bandit nose-to-LOS angle (0° = bandit nose on you), bandit jet (deg)',
  'α': 'angle between nose axis and velocity vector (computed from telemetry)',
  ATA: 'antenna train angle / angle-off-the-nose — own nose-to-LOS (0° = nose on bandit; NOT target aspect)',
  AA: 'USAF aspect angle from bandit nose — 0° = dead six, 90° = beam, 180° = head-on (AT-38B 2-2)',
  HCA: 'heading crossing angle (angle-off) between own and bandit noses — required-gun-lead proxy (AT-38B 2-3)',
  DA_OA: 'nose-to-LOS angles (ATA/AON), self/bandit jets (deg)',
  TURN: 'turn rate (deg/s)',
  OTURN: 'opponent turn rate (deg/s)',
  PR: 'pitch rate (deg/s)',
  LEAD: 'required gun lead angle (deg)',
  REGIME: 'classified flight-maneuver phase (Shaw BFM taxonomy label)',
  POSTURE: 'ATA/AA tracking-solution state (OFFENSE/DEFENSE/MUTUAL/NEUTRAL)',
  GUN: 'lit when bandit inside gun envelope (rng <= 4,000 ft, da <= 45 deg, lead <= 18 deg)',
  ES: 'specific energy = altitude + v²/2g — displayed in ft, computed in m; computed from telemetry (Es delta drives doctrine energy calls)',
};

// every key + mouse action, documented (help contract)
const CONTROLS = [
  'Space — play / pause',
  '← / → — step to previous / next segment (smooth tween)',
  '↑ / ↓ — playback speed (transport stepper, 0.25x – 16x)',
  '[ / ] — previous / next replay',
  'Home / End — jump to start / end',
  'C — cockpit (first-person) view',
  'E — energy (Es) readout near aircraft',
  'G — energy-vs-time graph (bottom-right)',
  'L or Lessons — lessons overlay (engine facts + curated refs)',
  'D or Coach — doctrine panel',
  '? — this help',
  'drag — orbit camera  |  wheel — zoom  |  dblclick — reset view',
  'scrub strip — click/drag to set time  |  dropdown — select replay',
];

let overlay = null, helpBtn = null, shown = false;

function buildOverlay() {
  overlay.textContent = '';
  const head = document.createElement('div'); // v6 §1: sticky header + explicit ×
  head.className = 'panel-head';
  const hs = document.createElement('span');
  hs.textContent = 'Controls';
  const x = document.createElement('button');
  x.className = 'panel-x'; x.textContent = '\u00d7';
  x.setAttribute('aria-label', 'close controls help');
  x.addEventListener('click', close);
  head.append(hs, x);
  overlay.appendChild(head);
  const ul = document.createElement('ul');
  for (const c of CONTROLS) {
    const li = document.createElement('li');
    li.textContent = c;
    ul.appendChild(li);
  }
  overlay.appendChild(ul);
  const h2 = document.createElement('h2');
  h2.textContent = 'Glossary';
  overlay.appendChild(h2);
  const dl = document.createElement('dl');
  for (const [term, def] of Object.entries(GLOSSARY)) {
    const dt = document.createElement('dt');
    dt.textContent = term;
    const dd = document.createElement('dd');
    dd.textContent = def;
    dl.appendChild(dt);
    dl.appendChild(dd);
  }
  overlay.appendChild(dl);
}

function close() {
  if (!shown) return;
  shown = false;
  if (overlay) overlay.style.display = 'none';
  if (helpBtn) helpBtn.classList.remove('help-active');
}
function toggle() {
  shown = !shown;
  if (overlay) overlay.style.display = shown ? '' : 'none';
  if (helpBtn) helpBtn.classList.toggle('help-active', shown);
  // v6 §1: mutual exclusion
  if (shown) window.dispatchEvent(new CustomEvent('vfm-panel-open', { detail: 'help' }));
}
function wireDismiss() { // v6 §1: Escape + tap-outside (button/overlay interior exempt)
  window.addEventListener('keydown', ev => { if (ev.key === 'Escape') close(); });
  window.addEventListener('pointerdown', ev => {
    if (!shown) return;
    if ((overlay && overlay.contains(ev.target)) || (helpBtn && helpBtn.contains(ev.target))) return;
    close();
  }, true);
  window.addEventListener('vfm-panel-open', ev => { if (ev.detail !== 'help') close(); });
}

function inject() {
  const style = document.createElement('style');
  style.textContent = `#helpoverlay { position: fixed; left: 50%; top: 50%;
      transform: translate(-50%,-50%); max-width: 34rem; max-height: 80vh;
      overflow-y: auto; z-index: 20; background: rgba(11,16,32,0.96);
      border: 1px solid #22334f; border-radius: 8px; padding: 1rem 1.2rem;
      font-size: 0.85rem; line-height: 1.5; color: #cfe0f5; }
    #helpoverlay h2 { font-size: 0.95rem; margin: 0.6rem 0 0.3rem; color: #58a6ff; }
    #helpoverlay ul { margin: 0 0 0.4rem; padding-left: 1.1rem; }
    #helpoverlay dl { margin: 0; display: grid; grid-template-columns: auto 1fr;
      gap: 0.1rem 0.6rem; }
    #helpoverlay dt { font-weight: 700; color: #d29922; }
    #helpoverlay dd { margin: 0; }
    #topbar button.help-active { background: #1f6feb; color: #fff; }
    #helpoverlay .panel-head { position: sticky; top: -1rem; display: flex;
      justify-content: space-between; align-items: center; background: #0d1526;
      margin: -1rem -1.2rem 0.5rem; padding: 0.5rem 0.6rem 0.5rem 1.2rem; z-index: 2; }
    #helpoverlay .panel-head span { font-size: 0.95rem; color: #58a6ff; font-weight: 700; }
    #helpoverlay .panel-x { min-width: 40px; min-height: 40px; font-size: 1.15rem;
      line-height: 1; padding: 0; border: none; background: transparent; color: #8fa3bf; }`; // v5: #controls gone
  document.head.appendChild(style);
  overlay = document.createElement('div');
  overlay.id = 'helpoverlay';
  overlay.style.display = 'none'; // DEFAULT HIDDEN — help is opt-in
  document.body.appendChild(overlay);
  buildOverlay();
  helpBtn = document.createElement('button');
  helpBtn.textContent = 'Controls'; // Dave item 2: rename "?" -> "Controls"
  helpBtn.setAttribute('aria-label', 'controls');
  helpBtn.addEventListener('click', toggle);
  const controls = document.getElementById('controls');
  (controls || document.getElementById('topbar')).appendChild(helpBtn);
}

export function initHelp() {
  inject();
  wireDismiss();
  window.addEventListener('keydown', ev => {
    const tag = ((ev.target && ev.target.tagName) || '').toUpperCase();
    if (tag === 'SELECT' || tag === 'INPUT') return; // same guard as controls/doctrine
    if (ev.key !== '?') return; // '?' = Shift+/ on US layouts
    ev.preventDefault();
    toggle();
  });
}