// UI contracts that need no browser: clock text, remembered settings, no markup built from strings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { clock } from '../src/ui.js';
import { SETTINGS, prefs, restoreSettings, setSetting, onSetting, toggleSetting } from '../src/settings.js';

const SRC = new URL('../src/', import.meta.url);
const files = readdirSync(SRC).filter(f => f.endsWith('.js'));
const read = f => readFileSync(new URL(f, SRC), 'utf8');

test('clock: m:ss, optional tenths, never 0:60', () => {
  assert.deepEqual([0, 9.99, 59.96, 60, 83.46, 605].map(t => clock(t)), ['0:00', '0:09', '0:59', '1:00', '1:23', '10:05']);
  assert.deepEqual([0, 59.96, 83.46].map(t => clock(t, true)), ['0:00.0', '0:59.9', '1:23.4']);
});
test('settings: wrong types in the store are ignored, choices are remembered, storage may be missing', () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });   // as on some file:// pages
  try {
    const before = Object.assign({}, SETTINGS), heard = [];
    onSetting((k, v) => heard.push([k, v]));
    setSetting('trailDistFt', 5000);
    assert.equal(toggleSetting('tracers'), !before.tracers);
    assert.deepEqual(heard, [['trailDistFt', 5000], ['tracers', !before.tracers]]);
    Object.assign(SETTINGS, before);
    restoreSettings();
    assert.equal(SETTINGS.trailDistFt, 5000); assert.equal(SETTINGS.tracers, !before.tracers);
    prefs.set('settings', { trailDistFt: 'long', tracers: 1, cameraFocus: 'mars', nope: true });
    Object.assign(SETTINGS, before);
    restoreSettings();
    assert.deepEqual(Object.assign({}, SETTINGS), before);
  } finally { if (saved) Object.defineProperty(globalThis, 'localStorage', saved); else delete globalThis.localStorage; }
});
test('callsigns come from files: no module builds markup from strings', () => {
  for (const f of files) assert.ok(!/\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/.test(read(f)), f);
});
test('controls use inline SVG or plain text: no emoji, media or dingbat glyphs that may be missing', () => {
  for (const f of [...files, 'index.html']) {
    const bad = read(f).match(/[\u2300-\u23ff\u2500-\u27bf\u2b00-\u2bff]|[\u{1f000}-\u{1faff}]/u) || read(f).match(/\\u(?:23|2[5-7])[0-9a-f]{2}|\\u\{1f/i);
    assert.equal(bad && bad[0], null, f);
  }
});
test('one stylesheet: modules carry no CSS of their own', () => {
  for (const f of files) assert.ok(!/createElement\(['"]style['"]\)|cssText/.test(read(f)), f);
});
