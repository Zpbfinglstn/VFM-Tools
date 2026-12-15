// Phase E2: gear/settings panel — toggleable scene visual options (Dave's item 2).
// F1 (Dave's items 1-3): cones + AB glow removed; horizon seconds-window replaced by
// trail length % (render.js draws it); nose vector added (ON), lift stays OFF.
// LEAF module: imports NOTHING (like help.js), so no ESM cycle. SETTINGS is the
// single source read live by overlays.js/render.js; mutated only by the panel UI.
// No persistence (fresh defaults per load — localStorage adds file:// variance);
// keys E/G (energy readout/graph) are bound in app.js and sync here via
// toggleSetting(); the panel stays the source of truth for the gear UI.
export const SETTINGS = {
  speedReadout: true,  // "near the aircraft by default" — Dave's words
  aoaReadout: true,    // α readout (nose-to-velocity angle; NOT "OA" = opponent aspect)
  altReadout: false,
  energyReadout: false,   // Dave: Es line near SPD/α/ALT (key E)
  // v16.3 §4 (Gemini): desktop default ON; <=800px stays opt-in (mobile clutter)
  energyGraph: typeof window === 'undefined' ? true : window.innerWidth > 800,
  tracers: true,       // bullet streaks, shooter-colored, recency alpha
  liftVector: false,   // q-rotated up-axis line from the icon (F1: to screen edge)
  noseVector: false,   // v16.5.1: OFF by default (Dave: distracting orange line); opt-in via Visuals
  cameraFocus: 'self', // v16.5.1: 'self' (selected player) | 'midpoint' (between self & bandit)
  trailDistFt: 10000,  // v16.3 §5: trailing ribbon distance behind the jet (ft); 0=off, 30000=full
  gunFunnel: true,     // v4: dynamic EEGS gun funnel in cockpit view
  offBoresightRings: false, // v9 §1.2: opt-in 10/20/30deg nose-anchored rings
};

// [key, aria-label] — 8 checkbox rows (the trail slider is separate)
const FIELDS = [
  ['speedReadout', 'speed readout'],
  ['aoaReadout', 'α readout'],
  ['altReadout', 'altitude readout'],
  ['tracers', 'gun tracers'],
  ['liftVector', 'lift vector'],
  ['noseVector', 'nose vector'],
  ['energyReadout', 'energy readout (Es)'],
  ['energyGraph', 'energy graph (Es vs t)'],
  ['gunFunnel', 'EEGS gun funnel'],
  ['offBoresightRings', 'off-boresight rings (10\u00b0\u201330\u00b0)'],
  ['anonymizeNames', 'anonymize names'], // v5: display-only Pilot 1/2 remap
];

let panel = null, gearBtn = null, shown = false;
const cbs = {};   // key -> checkbox, for key-handler sync (toggleSetting)

function row(label, checked, oninput) {
  const l = document.createElement('label');
  l.style.cssText = 'display:flex;gap:0.5rem;align-items:center;padding:0.22rem 0;cursor:pointer';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.setAttribute('aria-label', label);
  cb.checked = checked;
  cb.addEventListener('change', () => oninput(cb.checked));
  l.append(cb, document.createTextNode(label));
  return l;
}

function close() {
  if (!shown) return;
  shown = false;
  if (panel) panel.style.display = 'none';
  if (gearBtn) gearBtn.classList.remove('settings-active');
}
function toggle() {
  shown = !shown;
  if (panel) panel.style.display = shown ? '' : 'none';
  if (gearBtn) gearBtn.classList.toggle('settings-active', shown);
  // v6 §1: mutual exclusion — other popovers close themselves on this event
  if (shown) window.dispatchEvent(new CustomEvent('vfm-panel-open', { detail: 'settings' }));
}
// v6 §1 dismissal wiring lives in inject() (browser-only — this module is imported
// by node tests via perspective.js, so no top-level window access).
function wireDismiss() {
  window.addEventListener('keydown', ev => { if (ev.key === 'Escape') close(); });
  window.addEventListener('pointerdown', ev => {
    if (!shown) return;
    if ((panel && panel.contains(ev.target)) || (gearBtn && gearBtn.contains(ev.target))) return;
    close();
  }, true);
  window.addEventListener('vfm-panel-open', ev => { if (ev.detail !== 'settings') close(); });
}

function inject() {
  const style = document.createElement('style');
  style.textContent = `#settingspanel { position: fixed; top: 3rem; right: 0.5rem;
      width: 15rem; max-height: 70vh; overflow-y: auto; z-index: 22;
      background: rgba(11,16,32,0.95); border: 1px solid #22334f; border-radius: 8px;
      padding: 0.6rem 0.8rem; font-size: 0.8rem; line-height: 1.4; color: #cfe0f5; }
    #settingspanel h2 { font-size: 0.9rem; margin: 0 0 0.4rem; color: #58a6ff; }
    #settingspanel input[type=range] { width: 100%; }
    #topbar button.settings-active { background: #1f6feb; color: #fff; }
    #settingspanel .panel-head { position: sticky; top: 0; display: flex;
      justify-content: space-between; align-items: center; background: #0d1526;
      margin: -0.6rem -0.8rem 0.4rem; padding: 0.4rem 0.5rem 0.4rem 0.8rem; z-index: 2; }
    #settingspanel .panel-head span { font-size: 0.9rem; color: #58a6ff; font-weight: 600; }
    #settingspanel .panel-x { min-width: 40px; min-height: 40px; font-size: 1.15rem;
      line-height: 1; padding: 0; border: none; background: transparent; color: #8fa3bf; }`; // v5: #controls gone
  document.head.appendChild(style);
  panel = document.createElement('div');
  panel.id = 'settingspanel';
  panel.style.display = 'none'; // DEFAULT HIDDEN — opt-in via [⚙]
  const head = document.createElement('div'); // v6 §1: sticky header + explicit ×
  head.className = 'panel-head';
  const h = document.createElement('span');
  h.textContent = 'Visual options';
  const x = document.createElement('button');
  x.className = 'panel-x'; x.textContent = '\u00d7';
  x.setAttribute('aria-label', 'close visual options');
  x.addEventListener('click', close);
  head.append(h, x);
  panel.appendChild(head);
  for (const [key, label] of FIELDS) {
    const el = row(label, SETTINGS[key], v => { SETTINGS[key] = v; window.dispatchEvent(new CustomEvent('vfm-settings-trail')); });  // v16.4 §3: every Visuals toggle repaints even when paused
    cbs[key] = el.querySelector('input');
    panel.appendChild(el);
  }
  const cap = document.createElement('div');
  cap.style.cssText = 'opacity:0.7;font-size:0.72rem;margin-top:0.2rem';
  const sl = document.createElement('input');
  sl.type = 'range'; sl.id = 'trail-slider';
  sl.min = '0'; sl.max = '30000'; sl.step = '1000'; // v16.3 §5: feet; 30000 = Full
  sl.value = String(SETTINGS.trailDistFt);
  sl.setAttribute('aria-label', 'trail length in feet');
  const label = () => {
    const v = SETTINGS.trailDistFt;
    cap.textContent = v <= 0 ? 'Trail length: off'
      : v >= 30000 ? 'Trail length: full match'
      : 'Trail length: ' + v.toLocaleString('en-US') + ' ft';
  };
  sl.addEventListener('input', () => {
    SETTINGS.trailDistFt = Number(sl.value);
    label();
    window.dispatchEvent(new CustomEvent('vfm-settings-trail')); // app.js: live re-render (paused too)
  });
  label();
  panel.append(cap, sl);
  document.body.appendChild(panel);
  gearBtn = document.createElement('button');
  gearBtn.textContent = 'Visuals';
  gearBtn.setAttribute('aria-label', 'settings');
  gearBtn.title = 'Visual options — readouts, tracers, lift/nose vectors, trail length';
  gearBtn.addEventListener('click', toggle);
  const controls = document.getElementById('controls');
  (controls || document.getElementById('topbar')).appendChild(gearBtn);
}

export function toggleSetting(key) {  // app.js key handler (E/G) keeps panel in sync
  SETTINGS[key] = !SETTINGS[key];
  if (cbs[key]) cbs[key].checked = !!SETTINGS[key];
  return SETTINGS[key];
}

export function initSettings() {
  inject();
  wireDismiss();
}