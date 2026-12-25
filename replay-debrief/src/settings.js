// View options (what the scene draws) and the small store that remembers them between visits.
// LEAF module: imports NOTHING. SETTINGS is the single source read live by overlays.js,
// render.js and energy.js; display.js owns the panel, app.js binds keys E and G.
export const SETTINGS = {
  speedReadout: true,  // "near the aircraft by default" — Dave's words
  aoaReadout: true,    // α readout (nose-to-velocity angle; NOT "OA" = opponent aspect)
  altReadout: true,    // height matters as much as speed in the 3D view
  energyReadout: false,   // Dave: Es line near SPD/α/ALT (key E)
  // v16.3 §4 (Gemini): desktop default ON; <=800px stays opt-in (mobile clutter)
  energyGraph: typeof window === 'undefined' ? true : window.innerWidth > 800 && window.innerHeight > 500,
  tracers: true,       // bullet streaks, shooter-colored, recency alpha
  liftVector: false,   // q-rotated up-axis line from the icon (F1: to screen edge)
  noseVector: false,   // v16.5.1: OFF by default (Dave: distracting orange line); opt-in via Display
  cameraFocus: 'self', // v16.5.1: 'self' (selected player) | 'midpoint' (between self & bandit)
  trailDistFt: 20000,  // v17: trailing ribbon distance behind the jet (ft); 0=off, 30000=full
  futurePath: false,   // v17: dashed team-tint line from each jet to the end of the replay (any trail length)
  heightLine: true,    // v17: vertical post + 1,000 ft ticks down to the ground (the ground track stays)
  gunFunnel: true,     // v4: dynamic EEGS gun funnel in cockpit view
  offBoresightRings: false, // v9 §1.2: opt-in 10/20/30deg nose-anchored rings
  anonymizeNames: false,    // v5: display-only Pilot 1/2 remap
};

// localStorage when the browser allows it (some block it on file:// or in private windows);
// otherwise the values simply last as long as the page.
const KEY = 'vfm-debrief-view-1';
let store = null;
function read() {
  if (store) return store;
  try { store = JSON.parse(localStorage.getItem(KEY)); } catch (e) { store = null; }
  if (!store || typeof store !== 'object' || Array.isArray(store)) store = {};
  return store;
}
export const prefs = {
  get(k, fallback) { const s = read(); return Object.prototype.hasOwnProperty.call(s, k) ? s[k] : fallback; },
  set(k, v) { read()[k] = v; try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* not available: page-only */ } },
};

// Copy saved options over the defaults; anything of the wrong type is ignored.
export function restoreSettings() {
  const saved = prefs.get('settings', {});
  for (const k of Object.keys(SETTINGS)) if (saved && typeof saved[k] === typeof SETTINGS[k]) SETTINGS[k] = saved[k];
  if (SETTINGS.cameraFocus !== 'midpoint') SETTINGS.cameraFocus = 'self';
  SETTINGS.trailDistFt = Math.min(30000, Math.max(0, SETTINGS.trailDistFt || 0));
}

const watchers = [];
export function onSetting(cb) { watchers.push(cb); }
export function setSetting(key, value) { // a choice the user made: apply, remember, tell the panel
  SETTINGS[key] = value;
  prefs.set('settings', Object.assign({}, prefs.get('settings', {}), { [key]: value }));
  for (const cb of watchers) cb(key, value);
}
export function toggleSetting(key) {
  setSetting(key, !SETTINGS[key]);
  return SETTINGS[key];
}
