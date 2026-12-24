// Shared UI kit: inline SVG icons, element helper, clock format, layout queries, toast, the
// jump cue, and the state of the side panel (Coach | Lessons). Styling lives in index.html;
// text always goes in through textContent, so callsigns from replay files cannot inject markup.
import { prefs } from './settings.js';

const SVG = 'http://www.w3.org/2000/svg';
const FILLED = { // solid playback shapes
  play: 'M8 5v14l11-7z', pause: 'M7 5h4v14H7zM13 5h4v14h-4z',
  stepBack: 'M6 5h2.5v14H6zM19 5v14l-9.5-7z', stepFwd: 'M15.5 5H18v14h-2.5zM5 5v14l9.5-7z',
};
const STROKED = {
  minus: 'M6 12h12', plus: 'M6 12h12M12 6v12', close: 'M6 6l12 12M18 6L6 18',
  left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', up: 'M5 15l7-7 7 7', down: 'M5 9l7 7 7-7',
  menu: 'M4 7h16M4 12h16M4 17h16', panel: 'M3 5h18v14H3zM15 5v14', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  library: 'M4 5h4v4H4zM4 15h4v4H4zM12 7h8M12 17h8',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 1 0 0-14M16 16l4.5 4.5',
  sliders: 'M4 7h9M19 7h1M4 17h2M12 17h8M13 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M6 17a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8M12 16.8v.2',
  nextMark: 'M5 20V4h10l-2.5 3.5L15 11H5M12 18h8M17 15l3 3-3 3', prevMark: 'M19 20V4H9l2.5 3.5L9 11h10M12 18H4M7 15l-3 3 3 3',
};

export function icon(name) {
  const s = document.createElementNS(SVG, 'svg'), p = document.createElementNS(SVG, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', 'ico' + (FILLED[name] ? ' ico-solid' : ''));
  p.setAttribute('d', FILLED[name] || STROKED[name] || '');
  s.appendChild(p);
  return s;
}

// h('button', { class, text, onclick, 'aria-label': ... }, child, ...)
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const k of Object.keys(props || {})) {
    const v = props[k];
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(x => x != null && x !== false));
  return e;
}

// Icon button. `text` adds a visible label that narrow layouts may hide (class .lbl).
export function iconBtn(name, label, onclick, { text, cls = '', id, title } = {}) {
  return h('button', { type: 'button', class: ('btn ' + cls).trim(), id, 'aria-label': label, title: title || label, onclick },
    icon(name), text ? h('span', { class: 'lbl', text }) : null);
}

export function clock(t, tenths = false) { // 83.46 -> 1:23 or 1:23.4
  const s = Math.max(0, tenths ? Math.floor(t * 10 + 1e-6) / 10 : Math.floor(t + 1e-6)), m = Math.floor(s / 60), r = s - m * 60;
  return `${m}:${tenths ? r.toFixed(1).padStart(4, '0') : String(Math.floor(r)).padStart(2, '0')}`;
}

// The same three queries the stylesheet uses.
const mq = q => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(q).matches;
export const isSheet = () => mq('(max-width: 50rem) and (min-height: 31.01rem)');   // panel = bottom sheet
export const isShort = () => mq('(max-height: 31rem)');                              // phone on its side
export const isCompact = () => mq('(max-width: 60rem), (max-height: 31rem)');        // toolbar folds into a menu

export function typing(ev) { // keyboard shortcuts stay out of form fields and other apps' chords
  const t = ev.target, tag = ((t && t.tagName) || '').toUpperCase();
  return ev.ctrlKey || ev.metaKey || ev.altKey || tag === 'SELECT' || tag === 'TEXTAREA'
    || (tag === 'INPUT' && !/^(checkbox|range|button)$/.test(t.type));
}

// A full-page layer (start screen, library) is open: shortcuts and Tab stay out of the app.
export function setLayer(name, on) {
  document.body.classList.toggle(name, on);
  document.getElementById('app').inert = layerOpen();
}
export const layerOpen = () => document.body.matches('.start, .modal');

let toastTimer = 0;
export function toast(msg, isErr) {
  let t = document.getElementById('vfm-toast');
  if (!t) { t = h('div', { id: 'vfm-toast', role: 'status' }); document.body.appendChild(t); }
  t.textContent = msg;
  t.className = isErr ? 'is-err' : '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, isErr ? 7000 : 3500);
}

export function hideToast() { const t = document.getElementById('vfm-toast'); if (t) t.hidden = true; }

// Short caption over the scene that says what a jump is about to show.
let cueTimer = 0;
export function cue(head, sub, sev) {
  const c = document.getElementById('vfm-cue');
  if (!c) return;
  c.replaceChildren(h('strong', { text: head }), h('span', { text: sub }));
  c.className = sev ? 'sev-' + sev : '';
  c.hidden = false;
  clearTimeout(cueTimer);
  cueTimer = setTimeout(() => { c.hidden = true; }, 6000);
}
export function hideCue() { const c = document.getElementById('vfm-cue'); if (c) c.hidden = true; }

// ---- side panel ----------------------------------------------------------------------
// Two tabs share one docked panel: beside the scene on a wide screen, a bottom sheet on a
// phone (its header row stays visible when closed). Modules listen for 'vfm-side'.
const side = { open: true, tab: 'coach', status: null, toggle: null, chevron: null, tabs: {} };
const BODY = { coach: 'docpanel', lessons: 'lessonoverlay' };
export const sideShows = tab => side.open && side.tab === tab;
export function mountSide(tab, body) { // a tab's content arrives after the panel state is known
  body.style.display = sideShows(tab) ? '' : 'none';
  document.getElementById('sidebody').appendChild(body);
}

function syncSide() {
  const root = document.getElementById('side');
  if (!root) return;
  document.getElementById('app').classList.toggle('side-closed', !side.open);
  for (const [tab, id] of Object.entries(BODY)) {
    const on = sideShows(tab), body = document.getElementById(id);
    if (body) body.style.display = on ? '' : 'none';
    if (side.tabs[tab]) { side.tabs[tab].classList.toggle('active', on); side.tabs[tab].setAttribute('aria-pressed', String(on)); }
  }
  if (side.toggle) { side.toggle.classList.toggle('active', side.open); side.toggle.setAttribute('aria-pressed', String(side.open)); }
  if (side.chevron) {
    side.chevron.replaceChildren(icon(isSheet() ? (side.open ? 'down' : 'up') : 'close'));
    side.chevron.setAttribute('aria-label', side.open ? 'close panel' : 'open panel');
  }
  window.dispatchEvent(new CustomEvent('vfm-side', { detail: { open: side.open, tab: side.tab } }));
}
export function setSide(open, tab, remember = true) {
  side.open = open;
  if (tab) side.tab = tab;
  if (remember && !isSheet() && !isShort()) prefs.set('sideOpen', open);
  if (remember) prefs.set('sideTab', side.tab);
  syncSide();
}
export function toggleSide(tab) {
  if (tab && !sideShows(tab)) setSide(true, tab); else setSide(!side.open, tab);
}
export function setSideStatus(text, color) {
  if (!side.status || side.status.textContent === text) return;
  side.status.textContent = text;
  side.status.style.color = color || '';
}
export function sideToggleButton() {
  side.toggle = iconBtn('panel', 'toggle debrief panel', () => toggleSide(), { text: 'Panel', id: 'vfm-sidebtn', title: 'Show or hide the debrief panel' });
  return side.toggle;
}

export function initSide() {
  const root = document.getElementById('side');
  if (!root || side.status) return;
  const tab = (key, text, title) => (side.tabs[key] = h('button', { type: 'button', text, title,
    onclick: () => (isSheet() ? toggleSide(key) : setSide(true, key)) }));
  side.status = h('button', { type: 'button', id: 'side-status', 'aria-label': 'live status, opens the Coach tab', onclick: () => toggleSide('coach') });
  side.chevron = h('button', { type: 'button', class: 'btn btn-quiet', id: 'side-close', onclick: () => toggleSide() });
  root.prepend(h('div', { id: 'side-size', title: 'Drag to resize, double-click to reset' }),
    h('div', { id: 'side-head' }, side.status,
      h('div', { class: 'seg', role: 'group', 'aria-label': 'panel content' }, tab('coach', 'Coach', 'Live coaching for this moment (D)'), tab('lessons', 'Lessons', 'Match debrief and every phase (L)')),
      side.chevron));
  wireResize(document.getElementById('side-size'));
  side.tab = prefs.get('sideTab', 'coach') === 'lessons' ? 'lessons' : 'coach';
  side.open = isSheet() || isShort() ? false : prefs.get('sideOpen', true) !== false;
  syncSide();
  if (window.matchMedia) window.matchMedia('(max-width: 50rem) and (min-height: 31.01rem)').addEventListener('change', syncSide);
}

function wireResize(grip) {
  const app = document.getElementById('app');
  const apply = px => app.style.setProperty('--side-w', Math.round(px) + 'px');
  const saved = Number(prefs.get('sideW', 0));
  if (saved >= 300 && saved <= 1200) apply(saved);
  let drag = null;
  grip.addEventListener('pointerdown', ev => { drag = ev.pointerId; grip.setPointerCapture(ev.pointerId); ev.preventDefault(); });
  grip.addEventListener('pointermove', ev => {
    if (drag !== ev.pointerId) return;
    apply(Math.min(window.innerWidth * 0.6, Math.max(300, window.innerWidth - ev.clientX)));
  });
  for (const t of ['pointerup', 'pointercancel']) grip.addEventListener(t, ev => {
    if (drag !== ev.pointerId) return;
    drag = null;
    prefs.set('sideW', document.getElementById('side').offsetWidth);
  });
  grip.addEventListener('dblclick', () => { app.style.removeProperty('--side-w'); prefs.set('sideW', 0); });
}

// ---- popovers ------------------------------------------------------------------------
// Settings, help and the load menu are mutually exclusive, close on Escape and on a tap
// outside. Returns { toggle, close, shown }.
export function popover(panel, button, name, onShow) {
  let shown = false;
  const set = on => {
    if (on === shown) return;
    shown = on;
    panel.style.display = on ? '' : 'none';
    const b = button();
    if (b) { b.classList.toggle('active', on); b.setAttribute('aria-expanded', String(on)); }
    if (on) { window.dispatchEvent(new CustomEvent('vfm-panel-open', { detail: name })); if (onShow) onShow(); }
  };
  panel.style.display = 'none';
  window.addEventListener('keydown', ev => { if (ev.key === 'Escape' && shown) { ev.stopImmediatePropagation(); set(false); } }, true);
  window.addEventListener('pointerdown', ev => {
    const b = button();
    if (shown && !panel.contains(ev.target) && !(b && b.contains(ev.target))) set(false);
  }, true);
  window.addEventListener('vfm-panel-open', ev => { if (ev.detail !== name) set(false); });
  return { toggle: () => set(!shown), close: () => set(false), shown: () => shown };
}
export function panelHead(title, label, onclose) {
  return h('div', { class: 'panel-head' }, h('h2', { text: title }), iconBtn('close', label, onclose, { cls: 'btn-quiet panel-x' }));
}
