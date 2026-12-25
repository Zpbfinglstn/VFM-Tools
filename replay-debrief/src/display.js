// Display options panel (toolbar "Display", element ids kept from the old gear panel).
import { SETTINGS, setSetting, onSetting } from './settings.js';
import { h, iconBtn, popover, panelHead } from './ui.js';

// [group, [key, aria-label, what it is]]
const GROUPS = [
  ['Next to each jet', [['speedReadout', 'speed readout', 'Speed (IAS and Mach)'], ['aoaReadout', 'α readout', 'Angle of attack (α)'],
    ['altReadout', 'altitude readout', 'Altitude'], ['energyReadout', 'energy readout (Es)', 'Energy height (E)']]],
  ['In the scene', [['tracers', 'gun tracers', 'Gun tracers'], ['liftVector', 'lift vector', 'Lift vector'],
    ['noseVector', 'nose vector', 'Nose line'], ['energyGraph', 'energy graph (Es vs t)', 'Energy graph (G)'],
    ['futurePath', 'future path', 'Future flight path'], ['heightLine', 'height lines', 'Height lines to the ground']]],
  ['Cockpit', [['gunFunnel', 'EEGS gun funnel', 'Gun funnel'],
    ['offBoresightRings', 'off-boresight rings (10\u00b0\u201330\u00b0)', 'Off-boresight rings, 10\u00b0 to 30\u00b0']]],
  ['Privacy', [['anonymizeNames', 'anonymize names', 'Hide callsigns (Pilot 1, Pilot 2)']]],
];

const boxes = {};
const repaint = () => window.dispatchEvent(new CustomEvent('vfm-settings-trail')); // app.js: redraw, paused too

function trailRow() {
  const cap = h('label', { for: 'trail-slider' });
  const say = () => {
    const v = SETTINGS.trailDistFt;
    cap.textContent = 'Trail length: ' + (v <= 0 ? 'off' : v >= 30000 ? 'full match' : v.toLocaleString('en-US') + ' ft');
  };
  const sl = h('input', { type: 'range', id: 'trail-slider', min: '0', max: '30000', step: '1000', 'aria-label': 'trail length in feet' });
  sl.value = String(SETTINGS.trailDistFt);
  sl.addEventListener('input', () => { setSetting('trailDistFt', Number(sl.value)); say(); repaint(); });
  say();
  return h('div', { class: 'opt-trail' }, cap, sl);
}

export function initSettings() {
  const panel = h('div', { id: 'settingspanel', class: 'pop', role: 'dialog', 'aria-label': 'Display options' });
  let btn = null;
  const pop = popover(panel, () => btn, 'settings');
  panel.append(panelHead('Display options', 'close visual options', pop.close));
  for (const [title, fields] of GROUPS) {
    panel.append(h('h3', { text: title }));
    for (const [key, aria, text] of fields) {
      const cb = boxes[key] = h('input', { type: 'checkbox', 'aria-label': aria });
      cb.checked = !!SETTINGS[key];
      cb.addEventListener('change', () => { setSetting(key, cb.checked); repaint(); });
      panel.append(h('label', { class: 'opt' }, cb, h('span', { text })));
    }
    if (title === 'In the scene') panel.append(trailRow());
  }
  panel.append(h('p', { class: 'muted', text: 'These choices are remembered in this browser.' }));
  onSetting((key, v) => { if (boxes[key]) boxes[key].checked = !!v; });
  document.body.appendChild(panel);
  btn = iconBtn('sliders', 'settings', pop.toggle, { text: 'Display', id: 'vfm-displaybtn', title: 'Display options: readouts, tracers, trail length, hide callsigns' });
  document.getElementById('tb-more').appendChild(btn);
}
