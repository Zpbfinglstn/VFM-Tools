// Help: every shortcut, what the timeline marks mean, and the glossary. GLOSSARY is the single
// source for this panel and for the tooltips on the Coach numbers (doctrine.js imports it).
import { h, iconBtn, popover, panelHead, typing, layerOpen } from './ui.js';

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
  GUN: 'lit when bandit inside gun envelope (rng <= 5,000 ft, da <= 45 deg, lead <= 18 deg)',
  LOCK: 'lock circle on the HUD: the solid arc is range (a full turn = 12,000 ft), the caret outside is his aspect (12 o\'clock = flying away, 6 = at you), a cross inside means he is outside the view',
  HUD: 'LOCK/VERT, rounds left and the stick box (lower right) are worked out from the recorded motion and shots: the replay file does not store them',
  ES: 'specific energy = altitude + v²/2g — displayed in ft, computed in m; computed from telemetry (Es delta drives doctrine energy calls)',
};

// every key and gesture, documented: [group, [keys separated by |, what it does]]
const SHORTCUTS = [
  ['Playback', [['Space', 'Play or pause'], ['Left|Right', 'Previous or next phase of the fight'], ['N', 'Jump to the next finding'],
    ['Shift+N', 'Jump to the previous finding'], ['Up|Down', 'Faster or slower, 0.25x to 16x'], ['Home|End', 'Start or end']]],
  ['View', [['C', 'Orbit or cockpit view'], ['E', 'Energy readout next to each jet'], ['G', 'Energy graph'],
    ['Drag', 'Turn the camera, or look around in the cockpit'], ['Wheel / pinch', 'Zoom'], ['Double-click / double-tap', 'Reset the view']]],
  ['Panels', [['D', 'Coach'], ['L', 'Lessons'], ['?', 'This help'], ['Esc', 'Close what is open']]],
  ['Replays', [['R', 'Replay library and trends'], ['[|]', 'Previous or next replay in the library list']]],
];
// colours match doctrine.js drawBands / drawEventMarkers
const MARKS = [['#f85149', 'dot', 'Mistake that cost you'], ['#e3b341', 'dot', 'Warning'], ['#8b949e', 'dot', 'Note'], ['#3fb950', 'dot', 'Done well'],
  ['#44aaff', 'bar', 'You fired'], ['#f0883e', 'bar', 'Bandit fired'], ['#f85149', 'bar', 'A hit on either jet']];

export function initHelp() {
  const panel = h('div', { id: 'helpoverlay', class: 'pop pop-wide', role: 'dialog', 'aria-label': 'Help' });
  let btn = null;
  const pop = popover(panel, () => btn, 'help');
  panel.append(panelHead('Shortcuts and help', 'close controls help', pop.close));
  const cols = h('div', { class: 'help-cols' });
  for (const [title, rows] of SHORTCUTS) cols.append(h('section', null, h('h3', { text: title }),
    ...rows.map(([keys, what]) => h('div', { class: 'help-row' }, h('span', { class: 'keys' }, ...keys.split('|').map(k => h('kbd', { text: k }))), h('span', { text: what })))));
  panel.append(cols, h('h3', { text: 'Timeline' }),
    h('p', { text: 'The coloured band shows the phases of the fight; click or drag anywhere to go there. Marks below the band:' }),
    h('div', { class: 'help-marks' }, ...MARKS.map(([color, kind, text]) => {
      const m = h('span', { class: 'mark-' + kind }); m.style.background = color;
      return h('span', { class: 'help-mark' }, m, text);
    })),
    h('h3', { text: 'Glossary' }),
    h('dl', null, ...Object.entries(GLOSSARY).flatMap(([t, d]) => [h('dt', { text: t }), h('dd', { text: d })])));
  document.body.appendChild(panel);
  btn = iconBtn('help', 'controls', pop.toggle, { text: 'Help', id: 'vfm-helpbtn', title: 'Shortcuts, timeline key and glossary (?)' });
  document.getElementById('tb-more').appendChild(btn);
  window.addEventListener('keydown', ev => {
    if (ev.key !== '?' || typing(ev) || layerOpen()) return;   // '?' = Shift+/ on US layouts
    ev.preventDefault();
    pop.toggle();
  });
}
