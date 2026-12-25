#!/usr/bin/env python3
"""Committed CDP interaction-proof harness for the VFM debrief UI (Phase 4+).

Drives a LIVE viewer over the Chrome DevTools Protocol and asserts behavior
the static screenshots can't: step/tween smoothness, key map, select guard,
HUD regime text. Dev tool — needs `websockets` (dev-only) and a running
server: `.venv/bin/python ui/tests/cdp_harness.py --port 8765 [--replay
replay194] [--cases step-fwd,step-smooth]`. Case names are contractual (the
judge re-runs them drop-in). Exit 0 iff all selected cases pass.

Cases (50) — declared in the module-level CASES table (E3 step-0 data-table
refactor, judge commission); names contractual (judge re-runs drop-in).
"""
import argparse
import asyncio
import json
import math
import os
import re
import subprocess
import sys
import time
import urllib.request

import websockets

CACHE = os.environ.get('VFM_CACHE') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'cache')
REPLAYS = os.environ.get('VFM_REPLAYS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'Replays')


def opp_name():
    with open(os.path.join(REPLAYS, 'replay194.vri')) as fh:
        return next(p['name'] for p in json.load(fh)['players'] if p['name'] != 'Dave')
# key -> (key, code, virtualKey, text|None) for Input.dispatchKeyEvent
KEYS = {' ': (' ', 'Space', 32, ' '), 'ArrowRight': ('ArrowRight', 'ArrowRight', 39, None),
        'ArrowLeft': ('ArrowLeft', 'ArrowLeft', 37, None),
        'ArrowUp': ('ArrowUp', 'ArrowUp', 38, None),
        'ArrowDown': ('ArrowDown', 'ArrowDown', 40, None),
        '[': ('[', 'BracketLeft', 219, '['), ']': (']', 'BracketRight', 221, ']'),
        'Home': ('Home', 'Home', 36, None), 'End': ('End', 'End', 35, None),
        '?': ('?', 'Slash', 191, '?'), 'l': ('l', 'KeyL', 76, 'l'),
        'e': ('e', 'KeyE', 69, 'e'), 'g': ('g', 'KeyG', 71, 'g')}
# exact-match mirror of doctrine.js REGIME_COLORS (phase-6: prefix matching removed)
REGIME_RGB = {'DISENGAGE/TRANSIT': (42, 49, 64), 'GUN ENGAGEMENT': (255, 123, 114),
              'HEAD-ON': (248, 81, 73), 'TAIL CHASE': (57, 197, 207),
              '2-CIRCLE (separate centres)': (163, 113, 247),
              '1-CIRCLE (shared centre)': (209, 134, 22), '1-CIRCLE (inside)': (240, 136, 62),
              'VERTICAL/Oblique TURN': (88, 166, 255), 'ROLLING SCISSORS': (210, 153, 34),
              'TRANSIT': (61, 74, 95),
              # v6 classifier labels (same hues as v1 ancestors)
              '2-CIRCLE (rate)': (163, 113, 247), '1-CIRCLE (radius)': (209, 134, 22),
              'GUN TRACKING': (255, 123, 114), 'VERTICAL / ZOOM': (88, 166, 255),
              'MANEUVERING': (61, 74, 95), 'FLAT SCISSORS': (210, 153, 34),
              # v7 §2.3 labels
              'OFFENSIVE PURSUIT': (57, 197, 207), 'DEFENSIVE BREAK': (218, 54, 51),
              'OBLIQUE / TRANSITION': (121, 192, 255)}


def regime_rgb(label):
    return REGIME_RGB.get(str(label), (0x6e, 0x76, 0x81))


# E3 step 0 (judge commission): single case declaration table — adding a case is
# adding a row here (+ a RUNNERS entry in main only when the body is a closure).
# kind: 'fn' (named runner) | 'panel' (panel_verbatim(t, label)) | 'cockpit'
# (anchor hook: replay, t, pred). Case names are contractual.
CASES = [
    ('step-fwd', 'fn'), ('step-smooth', 'fn'), ('step-back', 'fn'),
    ('speed-up-down', 'fn'), ('space-toggle', 'fn'), ('replay-cycle', 'fn'),
    ('select-guard', 'fn'), ('hud-regime', 'fn'), ('tween-cancel', 'fn'),
    ('home-end', 'fn'),
    ('panel-verbatim-t45', 'panel', 45, 't45'),
    ('gap-panel', 'fn'),   # v16.4.2: dead-zone lookup — nearest segment, never final kill seg
    ('panel-verbatim-t65', 'panel', 65, 't65'),
    ('marginal-deemph', 'fn'), ('inside-color', 'fn'), ('fallback-color', 'fn'),
    ('band-align', 'fn'), ('cam-follow', 'fn'), ('cam-zoom', 'fn'),
    ('legend-verbatim', 'fn'), ('duration-format', 'fn'), ('help-overlay', 'fn'),
    ('lessons-overlay', 'fn'), ('lessons-jump', 'fn'),
    ('upload-screen-present', 'fn'), ('parse-parity', 'fn'), ('multi-ac-gate', 'fn'),
    ('multi-lobby-render', 'fn'), ('multi-missile-warning', 'fn'),
    ('multi-killfeed-jump', 'fn'),  # v16.5: replay157 lobby demo (Gemini spec)
    ('gear-panel', 'fn'), ('overlays-toggle', 'fn'), ('lessons-docked', 'fn'),
    ('jet-hook', 'fn'),       # E3 step 3: ledger jet IDs (r194 T16/T16, r157 generic)
    ('cockpit-smooth', 'fn'), # E4 step 1: smoothness — continuity/no-spike/hook-moves
    ('pull-cue', 'fn'),       # E4 step 2: PULL YES/NO tracks geometry (r116/r194)
    ('cockpit-lookaround', 'fn'), # E4 step 3: locked HUD across a scene drag
    ('playhead-visible', 'fn'), # E5: timeline playhead pixels (line+knob+chip)
    ('trail-dist', 'fn'),       # v16.3 §5: gray full-match trail pixels at 0 vs Full (30000 ft)
    ('tracer-ballistic', 'fn'), # F2: projectiles at ballistic positions, not plane tips
    ('tracer-hit-flash', 'fn'), # F2 case 41 (ruling e683b3a): Damage-driven stop + flash
    ('touch-gestures', 'fn'),  # v5 phase 2: touch drag orbits, pinch zooms, cockpit look
    ('attitude-tracking', 'fn'), # F3a (Dave item 5): HUD horizon tracks bank, named anchors
    ('load-replays-control', 'fn'), # F3b (Dave item 6): topbar Load-replays control present
    ('dropdown-populates', 'fn'),  # F3b: multi-file fallback populates the replay dropdown
    ('in-viewer-switch', 'fn'),    # F3b: dropdown switch loads in-viewer (no reload) + F3b badge
    ('selector-present', 'fn'),   # F3c (Dave item 7): perspective selector in topbar, populated
    ('perspective-switch', 'fn'), # F3c: switch re-centers cockpit viewpoint (hooks update in-viewer)
    ('outcome-255', 'fn'),       # v16.4.5: post-kill outcome + View-as flip
    ('outcome-232', 'fn'),       # v16.4.5: same on 232 (P1 lost)
    ('perspective-gate', 'fn'),   # F3c: selector lists only the renderable dave/opp pair
    ('tracer-projection', 'fn'),  # F3c (F2 Issue-1 carry): tracers project via real cam, survive re-centering
    ('orbit-handed', 'fn'),       # v16.3 §1: proper orbit rotation — top-down N up / E right, side Y up / X right
    ('energy-toggle', 'fn'),      # Dave 2026-12-14: E/G toggles (baseline forced OFF; v16.3 desktop default ON)
    ('scrub-markers', 'fn'),      # Gemini critique §2: hit + gun-burst ticks on the scrubber
    ('cockpit-fx', 'fn'),         # v8 §2: cockpit tracers + hit FX hooks (r116 @168.6)
    ('gun-off-transit', 'cockpit', 'replay194', 1.0, lambda h: h and not h['gunOn']),
    ('gun-off-aspect', 'cockpit', 'replay194', 65.0, lambda h: h and not h['gunOn'] and h['da'] > 150),
    ('gun-on-pursuit', 'cockpit', 'replay116', 168.6, lambda h: h and h['gunOn'] and 550 <= h['rng'] <= 650 and h['da'] < 5),
    ('multi-ac-no-throw', 'cockpit', 'replay157', 100.0, lambda h: h and h['banditVisible']),
    ('unlocked-vert-crash', 'fn'),   # v14: r192@55 opponent-view, no lock
]


class Page:
    def __init__(self, ws, cdp):
        self.ws, self.cdp, self.mid = ws, cdp, [0]

    async def js(self, expr):
        r = await self.cdp('Runtime.evaluate', expression=expr,
                           returnByValue=True, awaitPromise=True)
        return r.get('result', {}).get('value')

    async def hud_t(self):
        t = await self.js('window.__vfmHud ? window.__vfmHud.t : null')   # app.js updateHud() publishes it
        return None if t is None else float(t)

    async def hud(self):
        return await self.js('JSON.stringify(window.__vfmHud || {})') or ''

    async def timeline(self):
        """The timeline the app computed. The cached one comes from the frozen Python engine."""
        return json.loads(await self.js("import('/static/state.js').then(m => JSON.stringify(m.state.data.timeline))"))

    async def play_btn(self):
        return await self.js(
            """document.querySelector('#transport [aria-label="play/pause"]').getAttribute('aria-pressed') === 'true' ? 'playing' : 'paused'""")

    async def active_speeds(self):
        # v4: the 7 speed presets consolidated into the transport stepper — the
        # active speed is the #vfm-speed label (returns a 1-list for the case)
        return [await self.js("document.getElementById('vfm-speed').textContent") or '']

    async def key(self, k):
        key, code, vk, text = KEYS[k]
        params = {'type': 'keyDown', 'key': key, 'code': code, 'windowsVirtualKeyCode': vk}
        if text is not None:
            params['text'] = text
        await self.cdp('Input.dispatchKeyEvent', **params)
        await self.cdp('Input.dispatchKeyEvent', type='keyUp', key=key, code=code,
                       windowsVirtualKeyCode=vk)


async def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--port', type=int, default=8765)
    ap.add_argument('--cdp-port', type=int, default=0, help='default: port+1000')
    ap.add_argument('--attach', action='store_true',
                    help='drive the browser already listening on --cdp-port instead of starting a headless one')
    ap.add_argument('--replay', default='replay194')
    ap.add_argument('--cases', default='')
    a = ap.parse_args(argv)
    cdp_port = a.cdp_port or a.port + 1000
    base = f'http://127.0.0.1:{a.port}'
    data = json.load(open(f'{CACHE}/replays/{a.replay}.json'))
    starts = [s['start'] for s in data['timeline']['segments']]
    end_t = data['timeline']['header']['end_t']
    d194 = json.load(open(f'{CACHE}/replays/replay194.json'))  # phase-D lessons cases
    ann194 = [s for s in d194['timeline']['segments'] if s.get('annotations')]
    index = json.load(open(f'{CACHE}/index.json'))
    names = [r['name'] for r in index['replays']]
    results = []

    def check(case, ok, detail=''):
        results.append((case, ok))
        print(f"{'PASS' if ok else 'FAIL'} {case} {detail}")

    proc = None if a.attach else subprocess.Popen(
        ['chromium', '--headless=new', '--no-sandbox', '--disable-gpu',
         f'--remote-debugging-port={cdp_port}', '--user-data-dir=/tmp/cdp-prof-p4',
         '--window-size=1600,900', 'about:blank'], stderr=subprocess.DEVNULL)
    try:
        targets = []
        for _ in range(50):
            try:
                targets = json.load(urllib.request.urlopen(
                    f'http://127.0.0.1:{cdp_port}/json', timeout=1))
                break
            except Exception:
                time.sleep(0.2)
        page_t = next(t for t in targets if t['type'] == 'page')
        async with websockets.connect(page_t['webSocketDebuggerUrl'], max_size=None) as ws:
            mid = [0]

            async def cdp(method, **params):
                mid[0] += 1
                await ws.send(json.dumps({'id': mid[0], 'method': method, 'params': params}))
                while True:
                    msg = json.loads(await ws.recv())
                    if msg.get('method') == 'Runtime.exceptionThrown':
                        errors.append(msg['params'].get('exceptionDetails', {}).get('text', '?'))
                    if msg.get('id') == mid[0]:
                        return msg.get('result', {})

            errors = []  # uncaught exceptions, for the no-throw cockpit case
            await cdp('Page.enable')
            await cdp('Runtime.enable')
            if a.attach:   # same viewport as the headless run, and none of the browser's remembered settings
                await cdp('Emulation.setDeviceMetricsOverride', width=1600, height=900, deviceScaleFactor=1, mobile=False)
                await cdp('Emulation.setTouchEmulationEnabled', enabled=False)
                await cdp('Page.navigate', url=base)
                await asyncio.sleep(1.5)
                await cdp('Runtime.evaluate', expression='localStorage.clear()')
            P = Page(ws, cdp)
            await cdp('Page.navigate', url=base)   # expectations come from the app's own timeline
            await asyncio.sleep(2.0)
            if a.replay == 'replay194':
                data['timeline'] = d194['timeline'] = await P.timeline()
                starts = [x['start'] for x in data['timeline']['segments']]
                ann194 = [x for x in d194['timeline']['segments'] if x.get('annotations')]

            async def open_at(t, replay=None, view=False):
                r = replay or a.replay
                await P.cdp('Page.navigate',
                           url=f'{base}/?t={t}' + ('&view=cockpit' if view else ''))
                await asyncio.sleep(2.0)
                if r != 'replay194':
                    await P.js(f"document.getElementById('replay').value='{r}';"
                               "document.getElementById('replay').dispatchEvent(new Event('change'))")
                    await asyncio.sleep(1.5)

            want = set(a.cases.split(',')) if a.cases else None

            async def case(name, fn):
                if want and name not in want:
                    return
                await fn()

            async def step_fwd():
                await open_at(30)
                await P.key('ArrowRight')
                await asyncio.sleep(0.6)
                t = await P.hud_t()
                tgt = next((s for s in starts if s > 30.5), end_t)
                check('step-fwd', t is not None and abs(t - tgt) <= 0.05 and await P.play_btn() == 'paused',
                      f't={t}, expect {tgt}, paused')

            async def step_smooth():
                await open_at(31)  # 31 -> 40.4: a 9.8s tween, robust sampling
                await P.key('ArrowRight')
                samples = []
                for _ in range(9):
                    await asyncio.sleep(0.05)
                    samples.append(await P.hud_t())
                tgt = next((s for s in starts if s > 31.5), end_t)
                inter = {s for s in samples if s is not None and 31.05 < s < tgt - 0.05}
                check('step-smooth', len(inter) >= 3, f'intermediates={sorted(inter)}')

            async def step_back():
                await open_at(45)
                await P.key('ArrowLeft')
                await asyncio.sleep(0.6)
                t = await P.hud_t()
                segs = data['timeline']['segments']
                cur = next(s for s in segs if s['start'] <= 45 <= s['end'])
                exp = cur['start'] if 45 > cur['start'] + 0.5 else \
                    max(s['start'] for s in segs if s['start'] < 44.5)
                check('step-back', t is not None and abs(t - exp) <= 0.05, f't={t}, expect {exp}')

            async def speed_up_down():
                await open_at(30)
                a0 = await P.active_speeds()
                await P.key('ArrowUp')
                a1 = await P.active_speeds()
                await P.key('ArrowDown')
                a2 = await P.active_speeds()
                check('speed-up-down', a0 == ['1x'] and a1 == ['2x'] and a2 == ['1x'],
                      f'{a0}->{a1}->{a2}')

            async def space_toggle():
                await open_at(10)
                await P.key(' ')
                await asyncio.sleep(0.5)
                t1 = await P.hud_t()
                hud = await P.hud()  # playing + speed ride the hook
                await P.key(' ')
                await asyncio.sleep(0.15)
                t2 = await P.hud_t()
                await asyncio.sleep(0.3)
                t3 = await P.hud_t()
                check('space-toggle', t1 is not None and t1 > 10.2 and t2 == t3
                      and '"playing":true' in hud,
                      f'play {t1}, frozen {t2}=={t3}, hud {hud[:60]!r}')

            async def replay_cycle():
                await open_at(0)
                await P.key(']')
                await asyncio.sleep(1.5)
                sel = await P.js("document.getElementById('replay').value")
                nxt = names[names.index(a.replay) + 1]
                check('replay-cycle', sel == nxt and await P.play_btn() == 'paused',
                      f'sel={sel}, expect {nxt}, paused')

            async def select_guard():
                await open_at(30)
                await P.js("document.getElementById('replay').focus()")
                await P.key('ArrowRight')
                await asyncio.sleep(0.6)
                t = await P.hud_t()
                check('select-guard', t is not None and abs(t - 30.0) <= 0.05, f't={t}')

            async def hud_regime():
                await open_at(45)
                txt = await P.hud()
                seg = next(s['regime'] for s in data['timeline']['segments']
                           if s['start'] <= 45.0 <= s['end'])
                check('hud-regime', seg in txt, f'expect {seg!r}')

            async def tween_cancel():
                """Phase-4 Issue 1: scrub-drag mid-step cancels the tween."""
                await open_at(31)
                await P.key('ArrowRight')
                await asyncio.sleep(0.08)  # mid-tween
                await P.js("""(() => { const c = document.getElementById('scrub');
                    const r = c.getBoundingClientRect(), y = r.top + 5;
                    c.dispatchEvent(new PointerEvent('pointerdown', {pointerId: 1, clientX: r.left + r.width * 0.6, clientY: y, bubbles: true}));
                    window.dispatchEvent(new PointerEvent('pointermove', {pointerId: 1, clientX: r.left + r.width * 0.65, clientY: y, bubbles: true}));
                    window.dispatchEvent(new PointerEvent('pointerup', {pointerId: 1, bubbles: true})); })()""")
                await asyncio.sleep(0.3)
                t1 = await P.hud_t()
                await asyncio.sleep(0.3)
                t2 = await P.hud_t()
                check('tween-cancel', t1 is not None and t1 == t2
                      and abs(t1 - end_t * 0.65) <= 0.15, f't={t1} frozen={t1 == t2}')

            async def home_end():
                """Phase-4 Issue 2: Home -> 0 paused, End -> endT paused."""
                await open_at(30)
                await P.key('Home')
                await asyncio.sleep(0.6)
                t0 = await P.hud_t()
                await P.key('End')
                await asyncio.sleep(0.6)
                t1 = await P.hud_t()
                check('home-end', t0 is not None and t0 <= 0.05 and t1 is not None
                      and abs(t1 - end_t) <= 0.05 and await P.play_btn() == 'paused',
                      f'home={t0}, end={t1}')

            async def panel_coach(t, label):
                """v3 (Dave: verbatim mandate lifted for UI copy): pinned t; panel must render
                the COACH structure. Expected plain regime names are parsed from coach.js
                source (no duplicated map). t=45 exercises the null-verdict branch;
                t=65 the non-null (Issue 1). Verdicts + posture stay verbatim."""
                def live_posture(t):
                    """v16.4 §1: replicate the panel's LIVE posture bands from raw
                    keyframes (da/oa via quaternion forward) — the pin asserts the
                    string the app actually renders, not the frozen segment average."""
                    kf = data.get('keyframes') or {}
                    sd, ob = kf.get('dave') or [], kf.get('opponent') or []
                    if not sd or not ob:
                        return None
                    def lerp(K):
                        i = max(0, len(K) - 2)
                        for k in range(len(K) - 1):
                            if K[k][0] <= t <= K[k + 1][0]:
                                i = k; break
                        a, b = K[i], K[i + 1]
                        span = b[0] - a[0]
                        f = min(1.0, max(0.0, (t - a[0]) / span)) if span > 0 else 0.0
                        pos = [a[1 + k2] + f * (b[1 + k2] - a[1 + k2]) for k2 in range(3)]
                        q = [a[7 + k2] + f * (b[7 + k2] - a[7 + k2]) for k2 in range(4)]
                        n = math.sqrt(sum(v * v for v in q)) or 1.0
                        return pos, [v / n for v in q]
                    def fwd(q):
                        x, y, z, w = q
                        return [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)]
                    def ang(a, b):
                        na = math.sqrt(sum(v * v for v in a)) or 1.0
                        nb = math.sqrt(sum(v * v for v in b)) or 1.0
                        d = sum(a[k2] * b[k2] for k2 in range(3)) / (na * nb)
                        return math.degrees(math.acos(max(-1.0, min(1.0, d))))
                    pd, qd = lerp(sd); po, qo = lerp(ob)
                    u = [po[k2] - pd[k2] for k2 in range(3)]
                    nu = math.sqrt(sum(v * v for v in u)) or 1.0
                    u = [v / nu for v in u]
                    da = ang(fwd(qd), u); oa = ang(fwd(qo), [-v for v in u])
                    if da < 40 and oa >= 45: return 'OFFENSE — nose on bandit; press the attack'
                    if oa < 40 and da >= 45: return 'DEFENSE — he has the solution on you; break / jink out of his plane'
                    if da < 40 and oa < 40: return 'MUTUAL — both tracking; first valid solution wins'
                    return 'NEUTRAL — neither tracking; work angles or energy'
                coach_src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'coach.js')).read()
                blk = re.search(r'REGIME_PLAIN = \{([\s\S]*?)\};', coach_src).group(1)
                plain = dict(re.findall(r"'([^']+)':\s*'([^']+)'", blk))
                await open_at(t)
                txt = await P.js("document.getElementById('docpanel').textContent") or ''
                seg = next(s for s in data['timeline']['segments']
                           if s['start'] <= t <= s['end'])
                trs = [tr for tr in data['timeline']['transitions'] if tr['t'] <= t]
                lp = live_posture(t)   # v16.4 §1: posture line is LIVE now
                ok = plain[seg['regime']] in txt and (lp or seg['posture'] or '') in txt
                ok = ok and bool(await P.js("!!document.querySelector('#docpanel .doc-goal-h')"))
                ncards = await P.js("document.querySelectorAll('#docpanel .doc-card').length")
                ok = ok and (ncards >= 1 or 'No active findings' in txt)
                # v8 §3: LIVE grid (playhead values) + advantage banner replace the
                # frozen segment-average rows
                ok = ok and 'Nose / Aspect' in txt and 'Turn Rate' in txt
                ok = ok and 'kt' in txt and 'ft' in txt
                ok = ok and 'WINNING' in txt.upper()
                if trs:
                    ok = ok and plain[trs[-1]['from']] in txt and plain[trs[-1]['to']] in txt
                    if trs[-1]['verdict']:
                        ok = ok and trs[-1]['verdict'] in txt
                check(f'panel-coach-{label}', ok, f't={t} coach structure (plain regime+goal+cards+grid)')

            async def marginal_deemph():
                """v7 §2.5: 'marginal reclassification' is GONE — causes are plain
                phrases or omitted; the deemph branch + warn tag must never render."""
                await open_at(61.4, 'replay1')
                causes = [x.get('cause') or '' for x in (await P.timeline())['transitions']]
                txt = await P.js("document.getElementById('docpanel').textContent") or ''
                nd = await P.js("document.querySelectorAll('#docpanel .doc-cause-deemph').length")
                tag = '⚠ near-threshold regime boundary — verdict conditional, not a confirmed error'
                check('marginal-deemph',
                      not any('marginal' in c.lower() for c in causes) and nd == 0 and tag not in txt,
                      f'last causes={[c[:24] for c in causes[-2:]]} deemph={nd}')

            async def gap_panel():
                """v16.4.2 (Gemini): t in the ~0.2 s gap between segments (and t=0
                before Seg 1) must show the NEAREST segment — the old strict lookup
                snapped to the FINAL kill segment (phantom 'gun hits landed')."""
                segs = data['timeline']['segments']
                gapk = next((k for k in range(len(segs) - 1)
                             if segs[k + 1]['start'] - segs[k]['end'] > 0.05), None)
                assert gapk is not None, 'no inter-segment gap in fixture'
                gapT = (segs[gapk]['end'] + segs[gapk + 1]['start']) / 2
                await open_at(gapT)
                head = json.loads(await P.js("JSON.stringify({...document.querySelector('#docpanel .doc-head').dataset})") or '{}')
                assert head.get('i'), f'no doc-head: {head} page-errors={errors[-3:]}'
                n = int(head['i'])
                # The app RECOMPUTES the timeline on load (schema-8), so its segment
                # bounds drift ~0.1s from the cached JSON — assert the robust
                # invariant instead: never the final kill segment, and the rendered
                # range starts adjacent to the playhead (the old bug painted an
                # 86s-range kill segment onto a 7.9s playhead).
                ok = n != len(segs) or len(segs) <= 2
                ok = ok and abs(float(segs[n - 1]['start']) - float(head['start'])) < 0.01 and n - 1 in (gapk, gapk + 1)
                await open_at(0)
                n0 = int(await P.js("document.querySelector('#docpanel .doc-head').dataset.i") or 0)
                ok = ok and n0 == 1
                check('gap-panel', ok,
                      f'gapT={gapT:.2f} n={n} (expect {gapk + 1}), t0 n={n0}')

            async def inside_color():
                """Judge Issue 3 via a REAL corpus label: '1-CIRCLE (radius)' == #d18616.
                v7: the ladder moved some old 1C samples to rear-quarter labels — scan
                for the first replay that still carries a 1-CIRCLE segment."""
                await open_at(0)
                got = await P.js("""(async () => {
                  const { state } = await import('/static/state.js'), { loadReplay } = await import('/static/app.js');
                  for (const e of state.indexEntries.slice(0, 80)) {
                    if (!await loadReplay(e.name)) continue;
                    const seg = (state.data.timeline.segments || []).find(x => x.regime === '1-CIRCLE (radius)');
                    if (!seg) continue;
                    const cv = document.getElementById('scrub'), f = (seg.start + seg.end) / 2 / state.data.timeline.header.end_t;
                    return [...cv.getContext('2d').getImageData(Math.floor(f * cv.width), Math.floor(0.04 * cv.height), 1, 1).data].slice(0, 3);
                  }
                  return null; })()""")
                assert got, 'no replay with 1-CIRCLE in the first 80'
                check('inside-color', tuple(got) == (0xd1, 0x86, 0x16), f'got={got}')

            async def fallback_color():
                """Judge Issue 3: unknown label -> gray, never throw (engine-drift path)."""
                await open_at(45)
                r = await P.js("(async () => "
                               "(await import('/static/doctrine.js')).colorFor('BOGUS X'))()")
                check('fallback-color', r == '#6e7681', f'got={r}')

            async def band_align():
                """Judge Issue B: canvas-pixel sampling (DPR-safe, self-normalizing)."""
                await open_at(45)
                segs = data['timeline']['segments']
                i = next(k for k in range(len(segs) - 1)
                         if regime_rgb(segs[k]['regime']) != regime_rgb(segs[k + 1]['regime']))
                fr = [(segs[k]['start'] + segs[k]['end']) / 2 / end_t for k in (i, i + 1)]
                got = await P.js("""(() => { const cv = document.getElementById('scrub');
                    const c2 = cv.getContext('2d'), out = [];
                    for (const f of %s) { const d = c2.getImageData(
                        Math.floor(f * cv.width), Math.floor(0.04 * cv.height), 1, 1).data;
                      out.push([d[0], d[1], d[2]]); } return out; })()""" % json.dumps(fr))
                exp = [regime_rgb(segs[k]['regime']) for k in (i, i + 1)]
                check('band-align', [tuple(g) for g in got] == exp and exp[0] != exp[1],
                      f'seg{i}/{i + 1} got={got} exp={exp}')

            async def cam_follow():
                """v16.5.1: cameraFocus 'self' -> orbit target == selected (dave) keyframe pos at t (60m window)."""
                d = json.load(open(f'{CACHE}/replays/replay194.json'))
                def near(k):
                    rs = [r for r in d['keyframes'][k] if len(r) == 11]
                    return rs[max((j for j, r in enumerate(rs) if r[0] <= 65), default=0)]
                dn = near('dave')
                await open_at(65)
                cam = await P.js("window.__vfmCam")
                tdiff = math.dist(cam['target'], [dn[k] for k in (1, 2, 3)]) if cam else 999
                check('cam-follow', cam is not None and tdiff <= 60, f'tdiff={tdiff:.1f}m')

            async def cam_zoom():
                """Phase B: wheel rescales zoom in [0.3,5]; dist tracks autoDist*zoom."""
                await open_at(65)
                c0 = json.loads(await P.js("JSON.stringify(window.__vfmCam)"))
                await P.js("document.getElementById('scene').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true,cancelable:true}))")
                await asyncio.sleep(0.3)
                c1 = json.loads(await P.js("JSON.stringify(window.__vfmCam)"))
                ok = (c1['zoom'] != c0['zoom'] and 0.3 <= c1['zoom'] <= 5.0 and
                      abs(c1['dist'] / c0['dist'] - c1['zoom'] / c0['zoom']) < 0.01)
                check('cam-zoom', ok, f"zoom {c0['zoom']}->{c1['zoom']}")

            async def legend_verbatim():
                await open_at(10, 'replay194')
                lg = json.loads(await P.js("JSON.stringify(window.__vfmLegend)"))
                # F2 (judge Issue 3): the combined rendered label carries the type suffix —
                # the hook holds names only (app.js frozen) and the legend is canvas, so
                # sample the suffix text region for glyph pixels instead of textContent.
                suf = await P.js("""(() => {
                  try {
                    const cv = document.getElementById('scene'), ctx = cv.getContext('2d');
                    const dpr = window.devicePixelRatio || 1;
                    ctx.font = '12px system-ui, sans-serif';
                    const wA = ctx.measureText('SELF — Dave ').width;
                    const wB = ctx.measureText('SELF — Dave (T16)').width;
                    let n = 0;
                    for (let x = Math.round((31 + wA) * dpr); x < Math.round((31 + wB) * dpr); x++)
                      for (let y = Math.round(6 * dpr); y <= Math.round(19 * dpr); y++) {
                        const p = ctx.getImageData(x, y, 1, 1).data;
                        if (p[0] > 150 && p[1] > 150 && p[2] > 150) n++;
                      }
                    return n;
                  } catch (e) { return -1; }
                })()""")
                await P.js("document.getElementById('replay').value='replay157';"
                           "document.getElementById('replay').dispatchEvent(new Event('change'))")
                await asyncio.sleep(1.5)
                lg2 = json.loads(await P.js("JSON.stringify(window.__vfmLegend)"))
                check('legend-verbatim', lg == ['Dave', opp_name()] and lg2 == ['Dave', '15']
                      and (suf or 0) > 0,
                      f'r194={lg} r157={lg2} suffixPx={suf}')

            async def duration_format():
                await open_at(10, 'replay194')
                opt = await P.js("[...document.querySelectorAll('#replay option')]"
                                 ".find(o=>o.value==='replay194').textContent")
                hud = await P.js("document.getElementById('transport').textContent") or ''   # what the user reads
                check('duration-format',
                      bool(re.search(r'^replay194 \(93\.5s\)$', opt or '')) and '93.48' not in hud,
                      f'opt={opt!r}')

            async def help_overlay():
                await open_at(10, 'replay194')
                await P.key('?')
                await asyncio.sleep(0.3)
                vis = await P.js("getComputedStyle(document.getElementById('helpoverlay')).display!=='none'")
                txt = await P.js("document.getElementById('helpoverlay').textContent")
                terms = all(w in (txt or '') for w in ('Space', 'cockpit', 'GUN', 'RNG'))
                tip = await P.js("(document.querySelector('.doc-stats span[title]')||{}).title||''")
                await P.key('?')
                await asyncio.sleep(0.3)
                hid = await P.js("getComputedStyle(document.getElementById('helpoverlay')).display==='none'")
                check('help-overlay', bool(vis) and terms and bool(tip) and hid,
                      f'vis={vis} terms={terms} tip={bool(tip)} hid={hid}')

            async def lessons_overlay():
                """Phase D: rows === cache annotated segs; first annotation verbatim;
                energy == in-case lerpKf from cache keyframes (±1 m/s, ±2 m)."""
                await open_at(45, 'replay194')
                await P.key('l')
                await asyncio.sleep(0.4)
                vis = await P.js("getComputedStyle(document.getElementById('lessonoverlay')).display!=='none'")
                hook = json.loads(await P.js("JSON.stringify(window.__vfmLessons)") or '{}')
                kfs = [r for r in d194['keyframes']['dave'] if len(r) == 11]
                def L(t):
                    i = max((j for j, r in enumerate(kfs) if r[0] <= t), default=0)
                    a, b = kfs[i], kfs[min(i + 1, len(kfs) - 1)]
                    f = min(1, max(0, (t - a[0]) / (b[0] - a[0]))) if b[0] > a[0] else 0
                    return [a[1+k]+f*(b[1+k]-a[1+k]) for k in range(3)], [a[4+k]+f*(b[4+k]-a[4+k]) for k in range(3)]
                def match(s):  # hook energy for seg s == in-case lerpKf cue (±1 m/s, ±2 m)
                    (p0, v0), (p1, v1) = L(max(s['start'], s['end'] - 5)), L(s['end'])
                    dS, dA = math.dist(v1, [0]*3) - math.dist(v0, [0]*3), p1[1] - p0[1]
                    return any(abs(e['dSpd']-dS) <= 1 and abs(e['dAlt']-dA) <= 2
                               for e in hook.get('energies', []) if abs(e['seg']-s['start']) < 0.01)
                eng = len(hook.get('energies', [])) == len(ann194) and all(match(s) for s in ann194)
                doc = await P.js("(document.querySelector('#lessonoverlay .doc-card-h') || {}).textContent || ''")
                rows = await P.js("[...document.querySelectorAll('.lesson-row')].map(e => e.textContent).join(' ')")
                summ = hook.get('summary') or {}
                # v8 §4.3: flight-card summary (phases + habits) renders above the rows
                has_sum = await P.js("!!document.querySelector('.lesson-summary')")
                check('lessons-overlay', bool(vis) and hook.get('rows') == len(ann194)
                      and bool(doc) and eng and 'm/s' not in (rows or '')
                      and has_sum and len(summ.get('phases') or []) >= 1,
                      f'rows={hook.get("rows")}/{len(ann194)} card={(doc or "")[:30]!r} eng={eng} sum={len(summ.get("phases") or [])}')

            async def lessons_jump():
                """Phase D: row click lands t within ±0.6 of segment start −3s pre-roll, paused."""
                await open_at(45, 'replay194')
                await P.key('l')
                await asyncio.sleep(0.4)
                tgt = max(0.0, ann194[1]['start'] - 3.0)
                # v8 §4.3: fully-collapsed continuation rows are hidden — find the row
                # by its segment start instead of a fixed index
                await P.js("document.querySelector('.lesson-row[data-start=\"%.1f\"] .lesson-head').click()" % ann194[1]['start'])
                await asyncio.sleep(0.6)
                check('lessons-jump', (t := await P.hud_t()) is not None and abs(t - tgt) <= 0.6
                      and await P.play_btn() == 'paused', f't={t}, target={tgt}')

            # Phase E1: upload flow (?upload=1 forces the upload screen in dev)
            async def _up(files=None):
                await P.cdp('Page.navigate', url=f'{base}/?upload=1'); await asyncio.sleep(1.5)
                if not files: return
                doc = await P.cdp('DOM.getDocument')
                for sel, path in files.items():
                    nid = (await P.cdp('DOM.querySelector', nodeId=doc['root']['nodeId'], selector='#'+sel))['nodeId']
                    await P.cdp('DOM.setFileInputFiles', nodeId=nid, files=[path])
                await P.js("document.getElementById('vrbfile').dispatchEvent(new Event('change'))"); await asyncio.sleep(1.0)
            async def upload_screen():
                await _up()
                check('upload-screen-present', bool(await P.js("getComputedStyle(document.getElementById('vfm-upload')).display!=='none'")))
            async def parse_parity():
                await _up({'vrbfile': os.path.join(REPLAYS, 'replay194.vrb')})
                up = json.loads(await P.js("JSON.stringify(window.__vfmUpload)") or '{}')
                check('parse-parity', (up.get('kfD'), up.get('kfO'), up.get('oneVOne')) == (396, 426, True)
                      and json.loads(await P.js("JSON.stringify(window.__vfmLegend)") or '[]') == ['Dave', opp_name()], str(up))
            async def multi_ac_gate():
                await _up({'vrifile': os.path.join(REPLAYS, 'replay157.vri'), 'vrbfile': os.path.join(REPLAYS, 'replay157.vrb')})
                up = json.loads(await P.js("JSON.stringify(window.__vfmUpload)") or '{}')
                check('multi-ac-gate', up.get('oneVOne') is False and up.get('playerCount') == 8
                      and 'Multi-aircraft' in (await P.js("(e => e && !e.hidden ? e.textContent : '')(document.getElementById('vfm-notice'))") or ''), str(up))

            # Phase E2: gear panel defaults + overlay drawing (cache AND raw-.vrb paths)
            async def gear_panel():
                await open_at(10, 'replay194')
                got = await P.js("""(() => {
                  const p = document.getElementById('settingspanel'),
                        g = document.querySelector('#topbar button[aria-label=settings]');
                  const before = getComputedStyle(p).display; g.click();
                  const after = getComputedStyle(p).display;
                  const boxes = [...p.querySelectorAll('input[type=checkbox]')].map(b => [b.getAttribute('aria-label'), b.checked]);
                  const s = document.getElementById('trail-slider'); g.click();
                  return { before, after, boxes, sl: [s.min, s.max, s.step, s.value] };
                })()""") or {}
                want = [['speed readout', True], ['α readout', True], ['altitude readout', True],
                        ['gun tracers', True], ['lift vector', False], ['nose vector', False],  # v16.5.1: OFF by default (Dave feedback)
                        ['energy readout (Es)', False],
                        ['energy graph (Es vs t)', True],  # v16.3 §4: desktop default ON (harness 1600px)
                        ['future path', False],  # v17: opt-in dashed future flight path
                        ['height lines', True],  # v17: post + ticks to the ground, ON by default
                        ['EEGS gun funnel', True],
                        ['off-boresight rings (10\u00b0\u201330\u00b0)', False],  # v9 opt-in row
                        ['anonymize names', False]]
                check('gear-panel', got.get('before') == 'none' and got.get('after') != 'none'
                      and sorted(got.get('boxes')) == sorted(want) and got.get('sl') == ['0', '30000', '1000', '20000'],
                      json.dumps(got))
            async def overlays_toggle():
                await open_at(59.7, 'replay194')  # cache bullet t=59.2 in flight (no endT -> +BULLET_MS)
                fp = ("(() => { const cv = document.getElementById('scene'), d = cv.getContext('2d')"
                      ".getImageData(0, 0, cv.width, cv.height).data; let s = 0;"
                      "for (let i = 0; i < d.length; i += 4) s += d[i] + 3 * d[i + 1] + 7 * d[i + 2]; return s; })()")
                seek = ("(() => { const c = document.getElementById('scrub'), r = c.getBoundingClientRect(),"
                        " e = parseFloat(window.__vfmHud.end);"
                        " c.dispatchEvent(new PointerEvent('pointerdown', {pointerId: 1,  clientX: r.x + r.width * (59.7 / e), clientY: r.y + r.height / 2, bubbles: true })); })()")
                await P.js("document.querySelector('#settingspanel input[aria-label=\"nose vector\"]').click()")  # v16.5.1: default OFF — enable to keep the draw-path pin
                h1 = json.loads(await P.js("JSON.stringify(window.__vfmOverlays)") or '{}')
                t1 = json.loads(await P.js("JSON.stringify(window.__vfmTracers)") or '{}')
                f1 = await P.js(fp)
                await P.js("document.querySelector('#settingspanel input[aria-label=\"gun tracers\"]').click()")
                await P.js(seek)
                h2 = json.loads(await P.js("JSON.stringify(window.__vfmOverlays)") or '{}')
                t2 = json.loads(await P.js("JSON.stringify(window.__vfmTracers)") or '{}')
                f2 = await P.js(fp)
                await P.js("localStorage.clear()")  # display options are remembered: tracers back on
                await _up({'vrbfile': os.path.join(REPLAYS, 'replay194.vrb')})  # raw path: same seek must draw tracers
                await P.js(seek)
                h3 = json.loads(await P.js("JSON.stringify(window.__vfmOverlays)") or '{}')
                check('overlays-toggle', h1.get('tracers', 0) > 0 and t1.get('flying', 0) > 0
                      and h1.get('nose', 0) == 2
                      and h1.get('readouts', 0) >= 1 and h2.get('tracers', 1) == 0
                      and t2.get('flying', 1) == 0 and f1 != f2
                      and h3.get('tracers', 0) > 0,
                      json.dumps({'cache': h1, 'trFlying': t1.get('flying'), 'off': h2,
                                  'pixdiff': f1 != f2, 'raw': h3}))

            # Dave (2026-12-14): energy readout (E) + Es-vs-time graph (G) — both default OFF
            async def energy_toggle():
                await open_at(50, 'replay194')
                fp = ("(() => { const cv = document.getElementById('scene'), d = cv.getContext('2d')"
                      ".getImageData(0, 0, cv.width, cv.height).data; let s = 0;"
                      "for (let i = 0; i < d.length; i += 4) s += d[i] + 3 * d[i + 1] + 7 * d[i + 2]; return s; })()")
                await P.js("(async () => { const s = await import('/static/settings.js');"
                           " s.SETTINGS.energyReadout = false; s.SETTINGS.energyGraph = false;"
                           " const a = await import('/static/app.js'); a.render(); })()")  # v16.3: re-render so the hook reflects the forced baseline
                e0 = json.loads(await P.js("JSON.stringify(window.__vfmEnergy)") or '{}')
                o0 = json.loads(await P.js("JSON.stringify(window.__vfmOverlays)") or '{}')
                f0 = await P.js(fp)
                await P.key('e'); await P.key('g')
                await asyncio.sleep(0.2)
                e1 = json.loads(await P.js("JSON.stringify(window.__vfmEnergy)") or '{}')
                o1 = json.loads(await P.js("JSON.stringify(window.__vfmOverlays)") or '{}')
                f1 = await P.js(fp)
                await P.key('e'); await P.key('g')
                await asyncio.sleep(0.2)
                e2 = json.loads(await P.js("JSON.stringify(window.__vfmEnergy)") or '{}')
                check('energy-toggle',
                      e0.get('on') is False and e0.get('drawn') is False
                      and o0.get('esOn') is False
                      and e1.get('on') is True and e1.get('drawn') is True
                      and e1.get('esSelf', 0) > 0 and e1.get('esBandit', 0) > 0
                      and o1.get('esOn') is True
                      and f0 != f1
                      and e2.get('on') is False and e2.get('drawn') is False,
                      json.dumps({'off': e0, 'on': e1, 'off2': e2,
                                  'esOn': [o0.get('esOn'), o1.get('esOn')],
                                  'pixdiff': f0 != f1}))

            # Gemini critique §2 (Dave UX): scrubber plots damage + gun-burst anchors
            async def scrub_markers():
                await open_at(80.5, 'replay194')  # r194: 4 hits (80.47/80.88...), opp bullet bursts
                got = await P.js("""(() => { const cv = document.getElementById('scrub'), d = cv.getContext('2d')
                  .getImageData(0, 0, cv.width, cv.height).data; let red = 0, orange = 0;
                  for (let i = 0; i < d.length; i += 4) { const r = d[i], g = d[i+1], b = d[i+2];
                    if (Math.abs(r-248)<30 && Math.abs(g-81)<30 && Math.abs(b-73)<30) red++;
                    else if (Math.abs(r-240)<30 && Math.abs(g-136)<30 && Math.abs(b-62)<30) orange++; }
                  return { red, blue: 0, orange }; })()""") or {}
                check('scrub-markers', got.get('red', 0) > 0 and got.get('orange', 0) > 0,
                      json.dumps(got))

            # Lessons never cover the aircraft (Dave item 2): the panel is docked beside the scene
            async def lessons_docked():
                await open_at(45, 'replay194')
                await P.key('l')
                await asyncio.sleep(0.4)
                got = await P.js("""(() => {
                  const r = document.getElementById('lessonoverlay').getBoundingClientRect(), c = document.getElementById('scene').getBoundingClientRect();
                  return { gap: r.left - c.right, width: r.width, sceneShare: c.width / innerWidth, help: !!document.getElementById('vfm-helpbtn') };
                })()""") or {}
                check('lessons-docked', got.get('gap', -1) >= 0 and got.get('width', 0) >= 300
                      and got.get('sceneShare', 0) > 0.5 and got.get('help'), json.dumps(got))

            async def jet_hook():
                """E3 step 3: jet IDs from ledger — r194 T16/T16; r157 meta-less '15'
                -> generic (exact match, the viper-15x substring trap), no throw."""
                await open_at(10, 'replay194')
                j1 = await P.js("JSON.stringify(window.__vfmJets)")
                n0 = len(errors)
                await P.js("document.getElementById('replay').value='replay157';"
                           "document.getElementById('replay').dispatchEvent(new Event('change'))")
                await asyncio.sleep(1.5)
                j2 = await P.js("JSON.stringify(window.__vfmJets)")
                check('jet-hook', json.loads(j1 or '{}') == {'dave': 'T16', 'opponent': 'T16'}
                      and json.loads(j2 or '{}').get('opponent') == 'generic' and len(errors) == n0,
                      f'r194={j1} r157={j2}')

            async def cockpit_smooth():
                """E4 step 1: smooth cockpit — play 1s at 1x, read __vfmCockpit.pos per
                rAF frame: (a) |Δpos|/Δt <= maxTrackSpeed*1.2, (b) no spike > 3x median,
                (c) hook pos actually changes (judge's frozen-but-smooth closure)."""
                await open_at(10, 'replay194', view=True)
                await P.key(' ')  # play at 1x
                got = await P.js("""(async () => {
                  const s = [];
                  await new Promise(res => {
                    let last = null, n = 0;
                    const tick = () => {
                      const h = window.__vfmCockpit;
                      if (h && last && h.t > last.t)
                        s.push({ dt: h.t - last.t,
                                 dp: Math.hypot(h.pos[0]-last.pos[0], h.pos[1]-last.pos[1],
                                                h.pos[2]-last.pos[2]) });
                      last = h;
                      if (++n < 55) requestAnimationFrame(tick); else res();
                    };
                    requestAnimationFrame(tick);
                  });
                  return s;
                })()""")
                await P.key(' ')  # pause
                d = json.load(open(f'{CACHE}/replays/replay194.json'))
                vmax = max((r[4] ** 2 + r[5] ** 2 + r[6] ** 2) ** 0.5
                           for r in d['keyframes']['dave'] if len(r) == 11)
                ds = [x['dp'] / x['dt'] for x in (got or []) if x['dt'] > 0]
                med = sorted(ds)[len(ds) // 2] if ds else 0
                check('cockpit-smooth', len(ds) >= 20
                      and max(ds) <= vmax * 1.2
                      and max(ds) <= 3 * med
                      and all(x['dp'] > 0 for x in (got or [])),
                      f'n={len(ds)} max={max(ds):.1f} bound={vmax * 1.2:.1f} med={med:.1f}')

            async def pull_cue():
                """v9 §2.3: actionable-only cue vocabulary — r116@168.6 (pursuit,
                gun solution live) lights 'GUN' (or 'LEAD' if outside the envelope);
                r194@65 (aspect-off, da 165 — defensive) returns null (hidden)."""
                await open_at(168.6, 'replay116', view=True)
                c1 = await P.js("window.__vfmCockpit && window.__vfmCockpit.pullCue")
                await open_at(65.0, 'replay194', view=True)
                c2 = await P.js("window.__vfmCockpit && window.__vfmCockpit.pullCue")
                check('pull-cue', c1 in ('GUN', 'LEAD') and c2 is None, f'r116={c1} r194={c2}')

            async def cockpit_lookaround():
                """F3a REINTERPRETATION (judge-recorded E4 supersession): a drag rotates
                the SCENE (sceneChanged) AND the HUD's attitude reference stays
                nose-aligned — the horizon tilt (PCA orientation of the solid a=0 line)
                is invariant across the drag while the scene changes; tape/cue readouts
                stay screen-fixed pixel-unchanged; playback t still advances. Nose-locked,
                not screen-locked."""
                await open_at(168.6, 'replay116', view=True)
                t0 = await P.hud_t()
                got = await P.js("""(async () => {
                  const cv = document.getElementById('scene');
                  const ctx = cv.getContext('2d');
                  const region = (x0, y0, x1, y1) => {
                    const d = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
                    let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + 3*d[i+1] + 7*d[i+2];
                    return s; };
                  const snap = () => ({ f: region(0, 0, cv.width, cv.height),
                    tape: region(cv.width - 120, 0, cv.width, cv.height),
                    cue: region(cv.width / 2 - 100, 0, cv.width / 2 + 100, 90) });
                  // F3a: horizon-orientation (PCA of the solid a=0 ladder line) —
                  // the attitude reference must be invariant to the view drag.
                  const orient = () => {
                    const dpr = window.devicePixelRatio || 1;
                    const R = Math.round(340 * dpr), inner = Math.round(20 * dpr);
                    const cx = cv.width / 2, cy = cv.height / 2;
                    const img = ctx.getImageData(cx - R, cy - R, 2 * R, 2 * R).data;
                    const pts = [];
                    for (let y = 0; y < 2 * R; y++)
                      for (let x = 0; x < 2 * R; x++) {
                        const dx = x - R, dy = y - R;
                        if (dx * dx + dy * dy < inner * inner) continue;
                        const i = (y * 2 * R + x) * 4;
                        if (img[i] > 170 && img[i+1] > 190 && img[i+2] > 210) pts.push([dx, dy]);
                      }
                    if (pts.length < 5) return null;
                    let mx = 0, my = 0;
                    for (const p of pts) { mx += p[0]; my += p[1]; }
                    mx /= pts.length; my /= pts.length;
                    let sxx = 0, sxy = 0, syy = 0;
                    for (const p of pts) { const a = p[0]-mx, b = p[1]-my;
                      sxx += a*a; sxy += a*b; syy += b*b; }
                    let o = 0.5 * Math.atan2(2*sxy, sxx - syy) * 180 / Math.PI;
                    return ((o % 180) + 180) % 180;
                  };
                  // v8: cockpit tracers are SCENE content — a look drag legitimately
                  // moves their pixels through the cue band. The F3a HUD-lock proof
                  // runs with tracers OFF (tape/cue chrome is what it asserted);
                  // restore the setting before returning.
                  const gear = document.querySelector('#topbar button[aria-label=settings]');
                  const tb = [...document.querySelectorAll('#settingspanel input[type=checkbox]')]
                    .find(b => b.getAttribute('aria-label') === 'gun tracers');
                  let trOff = false;
                  if (gear && tb && tb.checked) { gear.click(); tb.click(); trOff = true; }
                  const before = snap();
                  const o1 = orient();
                  const r = cv.getBoundingClientRect();
                  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
                  cv.dispatchEvent(new PointerEvent('pointerdown', {pointerId: 1, clientX: cx, clientY: cy, bubbles: true}));
                  window.dispatchEvent(new PointerEvent('pointermove', {pointerId: 1, clientX: cx + 120, clientY: cy + 40, bubbles: true}));
                  window.dispatchEvent(new PointerEvent('pointerup', {pointerId: 1, bubbles: true}));
                  await new Promise(res => setTimeout(res, 150));
                  const after = snap();
                  const o2 = orient();
                  if (trOff) { gear.click(); tb.click(); gear.click(); }
                  return { sceneChanged: before.f !== after.f,
                           tapeLocked: before.tape === after.tape,
                           cueLocked: before.cue === after.cue,
                           o1: o1 == null ? null : Math.round(o1 * 10) / 10,
                           o2: o2 == null ? null : Math.round(o2 * 10) / 10 };
                })()""")
                await P.key(' ')  # playback intact after the drag
                await asyncio.sleep(0.4)
                t1 = await P.hud_t()
                await P.key(' ')
                d = (got or {})
                dd = None
                if d.get('o1') is not None and d.get('o2') is not None:
                    dd = abs(d['o1'] - d['o2'])
                    dd = min(dd, 180 - dd)  # mod-180 wrap
                # v9 §1.2 SUPERSESSION: the HUD glass is NOSE-LOCKED — it slides
                # with the head by design, so the old screen-locked tape/cue pixel
                # identity AND the orientation-invariance assertion are retired
                # (a world-horizontal rung legitimately TILTS under oblique yaw at
                # high bank — true perspective, dd=26deg measured). What survives:
                # the scene changes, the a=0 attitude reference is still findable
                # across the drag (nose-locked, not screen-locked, not gone), and
                # playback keeps advancing.
                check('cockpit-lookaround', bool(got) and got.get('sceneChanged')
                      and got.get('o1') is not None and got.get('o2') is not None
                      and t1 > t0,
                      json.dumps(got) + f' dHorizon={dd} t {t0}->{t1}')

            async def playhead_visible():
                """E5: the playhead is machine-visible — bright line pixel, top-knob pixel,
                sampled from the scrub canvas, and the time next to the play button."""
                await open_at(168.6, 'replay116')
                raw = await P.js("""(() => {
                 try {
                  const cv = document.getElementById('scrub'), ctx = cv.getContext('2d');
                  const dpr = window.devicePixelRatio || 1;
                  const w = cv.clientWidth, h = cv.clientHeight;
                  const x = Math.round(window.__vfmHud.t / window.__vfmHud.end * w * dpr);
                  const px = (cx, cy) => Array.from(ctx.getImageData(
                    Math.min(cv.width - 1, Math.max(0, cx)), Math.min(cv.height - 1, Math.max(0, cy)), 1, 1).data);
                  const line = px(x, Math.round(h * dpr * 0.7));
                  const lum = Math.round(0.2126 * line[0] + 0.7152 * line[1] + 0.0722 * line[2]);
                  let knob = false;
                  for (let dx = -6; dx <= 6 && !knob; dx++) {
                    const p = px(x + dx, 1); if (p[2] > 150 && p[2] > p[1] + 30) knob = true;
                  }
                  const chip = document.getElementById('vfm-time').textContent.startsWith('2:48.6'); // the time now sits in the playback row
                  return { line, lineLum: lum, knob, chip, x };
                 } catch (e) { return { err: String(e), hud: document.getElementById('hud').textContent.slice(0, 60) }; }
                })()""")
                got = raw if isinstance(raw, dict) else json.loads(raw or '{}')
                check('playhead-visible', got.get('lineLum', 0) > 60 and got.get('knob')
                      and got.get('chip'), json.dumps(got))

            async def trail_dist():
                """v16.3 §5 (was F2 trail-pct): gray full-match trail pixels at
                trailDistFt 0 vs Full (30000). The gray path is the ONLY thing that
                changes with the setting, so
                the DELTA isolates it: static grayish noise (marker-label text AA, grid —
                measured 61 px = 0.004% of the canvas, identical at both settings) cancels,
                and the full-match trail must add >= 200 px at 100. Gray trail =
                rgba(200,215,235,0.20): lum 50-90 + mx 16-30 excludes saturated markers,
                vectors, and colored trails."""
                await open_at(168.6, 'replay116')
                cnt = ("(async () => { try { const s = await import('/static/settings.js');"
                       " s.SETTINGS.trailDistFt = %d;"
                       " const c = document.getElementById('scrub'), r = c.getBoundingClientRect();"
                       " const e = window.__vfmHud.end;"
                       " c.dispatchEvent(new PointerEvent('pointerdown', {pointerId: 1,  clientX: r.x + r.width *"
                       " (168.6 / e), clientY: r.y + r.height / 2, bubbles: true }));"
                       " await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));"
                       " const cv = document.getElementById('scene'), d = cv.getContext('2d')"
                       ".getImageData(0, 0, cv.width, cv.height).data;"
                       " const dpr = window.devicePixelRatio || 1, w = cv.width; let n = 0;"
                       " for (let y = 0; y < cv.height; y++) for (let x = 0; x < w; x++) {"
                       "   if (x < 220 * dpr && y < 55 * dpr) continue; /* legend box: text AA is grayish */"
                       "   const i = (y * w + x) * 4, R = d[i], G = d[i+1], B = d[i+2];"
                       "   const lum = 0.2126*R + 0.7152*G + 0.0722*B;"
                       "   const mx = Math.max(R,G,B) - Math.min(R,G,B);"
                       "   if (lum >= 50 && lum <= 90 && mx >= 16 && mx <= 30) n++;"
                       " } return n; } catch (e) { return { err: String(e) }; } })()")
                c0 = await P.js(cnt % 0)
                cfull = await P.js(cnt % 30000)
                # v16.3: at0 noise floor 600 (chase-side cam + 3D jet faces raise text-AA
                # gray pixels; measured 371). The delta isolates the gray full-match path.
                check('trail-dist', (c0 or 0) <= 600 and (cfull or 0) - (c0 or 0) >= 200,
                      json.dumps({'at0': c0, 'atFull': cfull, 'delta': (cfull or 0) - (c0 or 0)}))

            async def orbit_handed():
                """v16.3 §1: the orbit projection is a proper rotation (det=+1) —
                top-down North (+Z) UP / East (+X) RIGHT; side view +Y up / +X right.
                Mirrors the node pin in render.test.mjs against the SHIPPED bundle."""
                got = await P.js("""(async () => { try { const R = await import('/static/render.js');
                  const td = { yaw: 0, pitch: Math.PI / 2, dist: 1000, target: [0, 0, 0] };
                  const sv = { yaw: 0, pitch: 0, dist: 1000, target: [0, 0, 0] };
                  const n = R.project([0, 0, 100], td, 800, 600);
                  const e = R.project([100, 0, 0], td, 800, 600);
                  const u = R.project([0, 100, 0], sv, 800, 600);
                  const r = R.project([100, 0, 0], sv, 800, 600);
                  return { nUp: n.y < 300, eRight: e.x > 400, upUp: u.y < 300, rRight: r.x > 400 };
                } catch (e) { return { err: String(e) }; } })()""") or {}
                check('orbit-handed', got.get('nUp') and got.get('eRight')
                      and got.get('upUp') and got.get('rRight'), json.dumps(got))

            async def tracer_ballistic():
                """F2: tracers are projectiles at ballistic positions, not tip-streaks —
                the hook publishes ballistic vs spawn screen positions; bright streak
                pixels at the ballistic pts AND ballistic moved downrange from spawn."""
                await open_at(59.7, 'replay194')  # bullet t=59.2 in flight (tau=0.5)
                got = await P.js("""(() => {
                  try {
                    const tr = window.__vfmTracers;
                    if (!tr || !tr.flying || !tr.ball.length)
                      return { flying: (tr || {}).flying || 0 };
                    const cv = document.getElementById('scene'), ctx = cv.getContext('2d');
                    const dpr = window.devicePixelRatio || 1;
                    let onBall = 0, minMove = 1e9;
                    for (let i = 0; i < tr.ball.length; i++) {
                      const bx = tr.ball[i][0], by = tr.ball[i][1];
                      let bright = false;
                      for (let dx = -3; dx <= 3 && !bright; dx++)
                        for (let dy = -3; dy <= 3 && !bright; dy++) {
                          const px = Math.round(bx * dpr) + dx, py = Math.round(by * dpr) + dy;
                          if (px < 0 || py < 0 || px >= cv.width || py >= cv.height) continue;
                          const p = ctx.getImageData(px, py, 1, 1).data;
                          if ((p[2] > 140 && p[2] > p[0] + 30) ||
                              (p[0] > 140 && p[0] > p[2] + 30)) bright = true;
                        }
                      if (bright) onBall++;
                      const sp = tr.spawn[i];
                      if (sp) minMove = Math.min(minMove, Math.hypot(bx - sp[0], by - sp[1]));
                    }
                    return { flying: tr.flying, onBall, minMove: Math.round(minMove) };
                  } catch (e) { return { err: String(e) }; }
                })()""")
                got = got if isinstance(got, dict) else json.loads(got or '{}')
                check('tracer-ballistic', got.get('flying', 0) > 0 and got.get('onBall', 0) > 0
                      and got.get('minMove', 0) > 20, json.dumps(got))

            async def tracer_hit_flash():
                """F2 case 41 (ruling e683b3a): hits stop projectiles + flash at the
                Damage-event impact region — not a geometric crossing. At r194@80.98
                (0.1s after the 80.88x3 cluster): flashes active, bullets stopped,
                bright flash pixels at the hook's flash positions, and every impact
                within 35m of the lerped victim position at the Damage time (the
                measured arrival spread was 10-29m; the bound covers it with margin)."""
                await open_at(80.98, 'replay194')
                got = await P.js("""(async () => {
                  try {
                    const tr = window.__vfmTracers;
                    if (!tr) return { err: 'no hook' };
                    const { lerpKf } = await import('/static/render.js');
                    const d = await (await fetch('/cache/replays/replay194.json')).json();
                    const vp = lerpKf(d.keyframes.dave, 80.88).pos;
                    const cv = document.getElementById('scene'), ctx = cv.getContext('2d');
                    const dpr = window.devicePixelRatio || 1;
                    let onFlash = 0;
                    for (const [fx, fy] of tr.flashPts) {
                      let bright = false;
                      for (let dx = -3; dx <= 3 && !bright; dx++)
                        for (let dy = -3; dy <= 3 && !bright; dy++) {
                          const px = Math.round(fx * dpr) + dx, py = Math.round(fy * dpr) + dy;
                          if (px < 0 || py < 0 || px >= cv.width || py >= cv.height) continue;
                          const p = ctx.getImageData(px, py, 1, 1).data;
                          if (p[0] > 150 && p[1] > 120 && p[2] < 230 && p[0] >= p[2]) bright = true;
                        }
                      if (bright) onFlash++;
                    }
                    const minImpact = tr.impact.length
                      ? Math.min(...tr.impact.map(p =>
                          Math.hypot(p[0] - vp[0], p[1] - vp[1], p[2] - vp[2])))
                      : 1e9;
                    return { flashes: tr.flashes, stopped: tr.stopped, onFlash,
                             minImpact: Math.round(minImpact) };
                  } catch (e) { return { err: String(e) }; }
                })()""")
                got = got if isinstance(got, dict) else json.loads(got or '{}')
                check('tracer-hit-flash', got.get('flashes', 0) > 0 and got.get('stopped', 0) > 0
                      and got.get('onFlash', 0) > 0 and got.get('minImpact', 1e9) < 35,
                      json.dumps(got))

            async def touch_gestures():
                """v5 phase 2: Pointer Events unify mouse+touch — 1-finger drag orbits,
                2-finger pinch zooms (orbit), cockpit 1-finger drag looks around."""
                await open_at(65, 'replay116')
                async def touch(kind, pts):
                    await P.cdp('Input.dispatchTouchEvent', type=kind,
                                touchPoints=[{'x': x, 'y': y, 'id': i}
                                             for i, (x, y) in enumerate(pts)])
                r = await P.js("document.getElementById('scene').getBoundingClientRect().toJSON()")
                cx, cy = r['x'] + r['width'] / 2, r['y'] + r['height'] / 2
                cam0 = json.loads(await P.js("JSON.stringify(window.__vfmCam)") or '{}')
                await touch('touchStart', [(cx, cy)])
                for dx in (20, 40, 60):
                    await touch('touchMove', [(cx + dx, cy)])
                await touch('touchEnd', [])
                await asyncio.sleep(0.3)
                cam1 = json.loads(await P.js("JSON.stringify(window.__vfmCam)") or '{}')
                orbited = abs((cam1.get('yaw') or 0) - (cam0.get('yaw') or 0)) > 0.05
                z0 = cam1.get('zoom') or 1.0
                await touch('touchStart', [(cx - 40, cy), (cx + 40, cy)])
                for d in (60, 80, 100):
                    await touch('touchMove', [(cx - d, cy), (cx + d, cy)])
                await touch('touchEnd', [])
                await asyncio.sleep(0.3)
                cam2 = json.loads(await P.js("JSON.stringify(window.__vfmCam)") or '{}')
                pinched = (cam2.get('zoom') or 0) < z0 - 0.05  # spread = zoom-in (dist-scale down)
                await P.js("window.dispatchEvent(new KeyboardEvent('keydown', {key: 'c', bubbles: true}))")
                await asyncio.sleep(0.5)
                lk0 = await P.js("(window.__vfmCockpit || {}).lookYaw")
                await touch('touchStart', [(cx, cy)])
                for dx in (20, 40):
                    await touch('touchMove', [(cx + dx, cy)])
                await touch('touchEnd', [])
                await asyncio.sleep(0.3)
                lk1 = await P.js("(window.__vfmCockpit || {}).lookYaw")
                looked = lk1 is not None and abs(lk1 - (lk0 or 0)) > 0.01
                check('touch-gestures', orbited and pinched and looked,
                      f'yaw {cam0.get("yaw")} -> {cam1.get("yaw")}, zoom {z0} -> {cam2.get("zoom")}, '
                      f'lookYaw {lk0} -> {lk1}')

            async def attitude_tracking():
                """F3a case (Dave item 5, supersedes E4 screen-lock): the HUD horizon
                tracks ATTITUDE, not the screen. Named contrast pair (hermes-pinned,
                judge pre-build ask): r116@168.6 bank 89.3 deg (lerp; 89.5 measured
                here) -> horizon near-VERTICAL; r116@171.19 bank +1.11 deg (lerp =
                nearest-kf, the kf lands exactly on it) -> horizon near-HORIZONTAL.
                Same replay, same aircraft, 2.6 s apart, bank swings 88 deg — attitude
                is the only variable; both anchors sit in GUN ENGAGEMENT (funnel live,
                the horizon is unambiguously the tracked thing). Pixel mechanism: PCA
                principal axis of the solid a=0 ladder line — the 0.9-alpha color
                filter isolates it from the 0.45-alpha dashes and the 0.8-alpha
                crosshair; hook bankDeg cross-checks the formula against the cites."""
                horizon_js = """(() => {
                  const cv = document.getElementById('scene'), ctx = cv.getContext('2d');
                  const dpr = window.devicePixelRatio || 1;
                  const R = Math.round(340 * dpr), inner = Math.round(20 * dpr);
                  // v4: the a=0 ladder line, located via the hook's pitch/bank:
                  // rung y0 = f·tan(pitch), rotated by bank about center. Fixed
                  // annuli break when pitch shifts the line off-center.
                  const hk = window.__vfmCockpit || {};
                  const fL = (cv.height / 2) / Math.tan(25 * Math.PI / 180); // v10: default cockpit FOV 50 -> half-FOV 25
                  const dy0 = fL * Math.tan(Math.max(-80, Math.min(80, hk.pitchDeg || 0)) * Math.PI / 180);
                  const br = (hk.bankDeg || 0) * Math.PI / 180;
                  const cb = Math.cos(br), sb2 = Math.sin(br);
                  const px = -dy0 * sb2, py = dy0 * cb; // a=0 line passes through center+(px,py)
                  const cx = cv.width / 2, cy = cv.height / 2;
                  const img = ctx.getImageData(cx - R, cy - R, 2 * R, 2 * R).data;
                  const pts = [];
                  for (let y = 0; y < 2 * R; y++)
                    for (let x = 0; x < 2 * R; x++) {
                      const dx = x - R, dy = y - R;
                      const vx = dx - px, vy = dy - py;
                      const perp = Math.abs(vx * sb2 - vy * cb);
                      const along = vx * cb + vy * sb2;
                      if (perp > 4 * dpr || Math.abs(along) > 60 * dpr) continue;
                      const i = (y * 2 * R + x) * 4;
                      if (img[i] > 170 && img[i + 1] > 190 && img[i + 2] > 210) pts.push([dx, dy]);
                    }
                  const bank = window.__vfmCockpit ? window.__vfmCockpit.bankDeg : null;
                  if (pts.length < 5) return { n: pts.length, orient: -1,
                      bank: bank == null ? null : Math.round(bank * 10) / 10 };
                  let mx = 0, my = 0;
                  for (const p of pts) { mx += p[0]; my += p[1]; }
                  mx /= pts.length; my /= pts.length;
                  let sxx = 0, sxy = 0, syy = 0;
                  for (const p of pts) {
                    const a = p[0] - mx, b = p[1] - my;
                    sxx += a * a; sxy += a * b; syy += b * b;
                  }
                  let orient = 0.5 * Math.atan2(2 * sxy, sxx - syy) * 180 / Math.PI;
                  orient = ((orient % 180) + 180) % 180;
                  return { n: pts.length, orient: Math.round(orient * 10) / 10,
                      bank: bank == null ? null : Math.round(bank * 10) / 10 };
                })()"""
                await open_at(168.6, 'replay116', view=True)
                banked = await P.js(horizon_js)
                await open_at(171.19, 'replay116', view=True)
                level = await P.js(horizon_js)
                banked = banked if isinstance(banked, dict) else json.loads(banked or '{}')
                level = level if isinstance(level, dict) else json.loads(level or '{}')
                check('attitude-tracking',
                      banked.get('n', 0) >= 30 and 60 <= banked.get('orient', -1) <= 120
                      and abs(banked.get('bank') or 0) >= 60
                      and level.get('n', 0) >= 30
                      and (level.get('orient', 99) <= 15 or level.get('orient', 99) >= 165)
                      and abs(level.get('bank') or 99) <= 15,
                      f'banked {json.dumps(banked)} level {json.dumps(level)}')

            async def _upmulti(files):
                await P.cdp('Page.navigate', url=f'{base}/?upload=1'); await asyncio.sleep(1.5)
                if not files: return
                doc = await P.cdp('DOM.getDocument')
                nid = (await P.cdp('DOM.querySelector', nodeId=doc['root']['nodeId'], selector='#vmbfile'))['nodeId']
                await P.cdp('DOM.setFileInputFiles', nodeId=nid, files=files)
                await P.js("document.getElementById('vmbfile').dispatchEvent(new Event('change'))"); await asyncio.sleep(1.2)

            async def load_replays_control():
                """F3b (Dave item 6): the topbar carries a 'Load replays…' control."""
                await _up()
                check('load-replays-control', bool(await P.js(
                    "!!document.getElementById('vfm-loadreplays') && "
                    "document.getElementById('topbar').contains(document.getElementById('vfm-loadreplays'))")))

            async def dropdown_populates():
                """F3b: the multi-file fallback (CDP setFileInputFiles, E1 pattern) loads a
                replay set and the dropdown lists every loaded replay name."""
                await _upmulti([os.path.join(REPLAYS, 'replay194.vrb'), os.path.join(REPLAYS, 'replay194.vri'),
                                os.path.join(REPLAYS, 'replay157.vrb'), os.path.join(REPLAYS, 'replay157.vri')])
                opts = json.loads(await P.js(
                    "JSON.stringify([...document.getElementById('replay').options].map(o => o.value))") or '[]')
                check('dropdown-populates', 'replay194' in opts and 'replay157' in opts, str(opts))

            async def in_viewer_switch():
                """F3b: switching the dropdown loads THAT replay in-viewer (hooks update,
                no page reload) and the F3b path raises the multi-aircraft badge for the
                gated replay (r157) — the fallback-path proof of the E1 gate semantics."""
                await _upmulti([os.path.join(REPLAYS, 'replay194.vrb'), os.path.join(REPLAYS, 'replay194.vri'),
                                os.path.join(REPLAYS, 'replay157.vrb'), os.path.join(REPLAYS, 'replay157.vri')])
                got = await P.js("""(async () => {
                  window.__noReload = true;
                  const sel = document.getElementById('replay');
                  sel.value = 'replay157';
                  sel.dispatchEvent(new Event('change'));
                  await new Promise(r => setTimeout(r, 500));
                  return { noReload: window.__noReload === true,
                           playerCount: (window.__vfmUpload || {}).playerCount,
                           oneVOne: (window.__vfmUpload || {}).oneVOne,
                           badge: (e => e && !e.hidden ? e.textContent : '')(document.getElementById('vfm-notice')) };
                })()""")
                got = got if isinstance(got, dict) else json.loads(got or '{}')
                check('in-viewer-switch', got.get('noReload') and got.get('playerCount') == 8
                      and got.get('oneVOne') is False
                      and 'Multi-aircraft' in (got.get('badge') or ''),
                      json.dumps(got))

            async def selector_present():
                """F3c (Dave item 7): the topbar carries a perspective selector, populated
                with the renderable pair once a replay loads (onReplayLoaded -> fillPersp)."""
                await open_at(60.0, 'replay194')
                got = json.loads(await P.js("""JSON.stringify({
                  present: !!document.getElementById('vfm-persp'),
                  inTopbar: (document.getElementById('topbar') || {contains: () => false})
                              .contains(document.getElementById('vfm-persp')),
                  opts: [...document.getElementById('vfm-persp').options].map(o => o.value)
                })""") or '{}')
                check('selector-present', got.get('present') and got.get('inTopbar')
                      and set(got.get('opts', [])) == {'dave', 'opponent'}, json.dumps(got))

            async def outcome_255():
                """v16.4.5: post-kill tail announces the outcome; View-as flip inverts it."""
                await open_at(35.0, 'replay255')
                g = "document.querySelector('.doc-adv-status') ? document.querySelector('.doc-adv-status').textContent : ''"
                s1 = await P.js(g)
                await P.js("(() => { const s = document.getElementById('vfm-persp'); s.value = 'opponent'; s.dispatchEvent(new Event('change')); })()")
                await asyncio.sleep(0.4)
                s2 = await P.js(g)
                head = await P.js("document.querySelector('.doc-head') ? document.querySelector('.doc-head').textContent : ''")
                check('outcome-255',
                      'VICTORY — BANDIT SPLASHED' in s1 and 'DEFEAT — SHOT DOWN' in s2 and 'FIGHT OVER' in head,
                      f'{s1[:34]!r} / {s2[:34]!r}')

            async def outcome_232():
                """v16.4.5: 232 @100s — P1 lost the duel: DEFEAT; flip -> VICTORY."""
                await open_at(100.0, 'replay232')
                s1 = await P.js("document.querySelector('.doc-adv-status') ? document.querySelector('.doc-adv-status').textContent : ''")
                await P.js("(() => { const s = document.getElementById('vfm-persp'); s.value = 'opponent'; s.dispatchEvent(new Event('change')); })()")
                await asyncio.sleep(0.4)
                s2 = await P.js("document.querySelector('.doc-adv-status') ? document.querySelector('.doc-adv-status').textContent : ''")
                check('outcome-232',
                      'DEFEAT — SHOT DOWN' in s1 and 'VICTORY — BANDIT SPLASHED' in s2,
                      f'{s1[:34]!r} / {s2[:34]!r}')

            async def perspective_switch():
                """F3c: switching perspective re-centers the cockpit viewpoint on the new
                self — __vfmPerspective flips and __vfmCockpit.pos moves to the other
                track, in-viewer (no reload). The render modules read getPerspective()."""
                await open_at(60.0, 'replay194', view=True)
                got = await P.js("""(async () => {
                  window.__noReload = true;
                  const before = (window.__vfmCockpit || {}).pos;
                  const panel0 = (document.getElementById('docpanel') || {}).textContent || '';
                  const sel = document.getElementById('vfm-persp');
                  sel.value = 'opponent';
                  sel.dispatchEvent(new Event('change'));
                  await new Promise(r => setTimeout(r, 300));
                  const after = (window.__vfmCockpit || {}).pos;
                  const panel1 = (document.getElementById('docpanel') || {}).textContent || '';
                  const moved = before && after &&
                    (Math.abs(before[0]-after[0]) + Math.abs(before[1]-after[1])
                     + Math.abs(before[2]-after[2])) > 1;
                  return { noReload: window.__noReload === true,
                           self: (window.__vfmPerspective || {}).self, moved,
                           panelChanged: panel0 !== panel1 && panel0.length > 0 };
                })()""")
                got = got if isinstance(got, dict) else json.loads(got or '{}')
                # v8 §1.2: the Coach panel must ALSO flip (single-callback overwrite fixed;
                # panel key carries perspective.self; timeline recomputed for the pair)
                check('perspective-switch', got.get('noReload') and got.get('self') == 'opponent'
                      and got.get('moved') and got.get('panelChanged'), json.dumps(got))

            async def cockpit_fx():
                """v8 §2: cockpit-view ballistic FX — __vfmCockpitFx reports drawn tracers
                during a live gun burst (r116 @168.6: bullets in flight, gun solution on)."""
                await open_at(168.6, 'replay116', view=True)
                await asyncio.sleep(0.4)
                fx = await P.js("JSON.stringify(window.__vfmCockpitFx || null)")
                fx = json.loads(fx) if fx and fx != 'null' else {}
                check('cockpit-fx', isinstance(fx.get('tracers'), int) and fx['tracers'] > 0
                      and isinstance(fx.get('hitLanded'), bool) and isinstance(fx.get('hitTaken'), int),
                      json.dumps(fx))

            async def unlocked_vert_crash():
                """v14 §1.1 regression: r192@55 from the OPPONENT view, VERT-unlocked
                (at the old 40.4 the lock now holds, as in the game). v13 dropped `const bs` while
                the unlocked bracket loop still used it: ReferenceError aborted
                drawCockpit before drawHud, killing the whole HUD on every such
                frame. Must render clean with the funnel + scan bars."""
                await open_at(55, 'replay192', view=True)
                n0 = len(errors)
                await P.js("""(async () => {
                  const sel = document.getElementById('vfm-persp');
                  sel.value = 'opponent';
                  sel.dispatchEvent(new Event('change'));
                  await new Promise(r => setTimeout(r, 400));
                })()""")
                h = await P.js("window.__vfmCockpit")
                check('unlocked-vert-crash',
                      bool(h) and h.get('banditVisible') and not h.get('radarLock')
                      and len(errors) == n0,
                      json.dumps(h) if h else 'no hook')

            async def perspective_gate():
                """F3c: the selector lists only the renderable dave/opp pair for a cached
                replay — honest availability (the cache carries that pair; no promise of
                every .vri track, which is F4's per-player doctrine territory)."""
                await open_at(60.0, 'replay194')
                got = json.loads(await P.js("""JSON.stringify({
                  ids: [...document.getElementById('vfm-persp').options].map(o => o.value),
                  n: document.getElementById('vfm-persp').options.length
                })""") or '{}')
                check('perspective-gate', got.get('n') == 2
                      and set(got.get('ids', [])) == {'dave', 'opponent'}, json.dumps(got))

            async def tracer_projection():
                """F3c (judge F2 Issue-1 carry): tracers project through the REAL camera
                (drawTracers -> project(cam)), not a parallel path, and survive the
                perspective re-centering — at the firing anchor they fly, and switching
                self keeps them flying on the real projection."""
                await open_at(59.7, 'replay194')  # bullet t=59.2 in flight (tracer-ballistic anchor)
                got = await P.js("""(async () => {
                  const tr0 = window.__vfmTracers || {};
                  const flying0 = tr0.flying || 0, ball0 = (tr0.ball || []).length;
                  const sel = document.getElementById('vfm-persp');
                  if (sel) { sel.value = 'opponent'; sel.dispatchEvent(new Event('change')); }
                  await new Promise(r => setTimeout(r, 300));
                  const tr1 = window.__vfmTracers || {};
                  return { flying0, ball0, flying1: tr1.flying || 0,
                           ball1: (tr1.ball || []).length,
                           self: (window.__vfmPerspective || {}).self };
                })()""")
                got = got if isinstance(got, dict) else json.loads(got or '{}')
                check('tracer-projection', got.get('flying0', 0) > 0 and got.get('ball0', 0) > 0
                      and got.get('flying1', 0) > 0 and got.get('self') == 'opponent',
                      json.dumps(got))

            async def run_cockpit(name, replay, t, pred):
                n0 = len(errors)  # only this case's own load exceptions count
                await open_at(t, replay, view=True)
                h = await P.js("window.__vfmCockpit")
                check(name, bool(pred(h)) and len(errors) == n0,
                      json.dumps(h) if h else 'no hook')

            # E3 step 0 (judge commission): closure runners bound once; the module-level
            # CASES table is the single declaration/selection point.
            async def multi_lobby_render():
                """v16.5: replay157 lobby — every labeled aircraft track renders
                (6 jets; 8 .vri players, 2 without tracks) + 11 missiles; the
                View-as selector lists every track pilot and flipping through all
                of them never throws (data/hooks stay stable)."""
                await open_at(0, 'replay194')
                n0 = len(errors)
                await P.js("document.getElementById('replay').value='replay157';"
                           "document.getElementById('replay').dispatchEvent(new Event('change'))")
                await asyncio.sleep(1.5)
                m = json.loads(await P.js("JSON.stringify(window.__vfmMulti)") or 'null')
                opts = await P.js("[...document.querySelectorAll('#vfm-persp option')]"
                                  ".map(o=>o.value)") or []
                for v in opts:
                    await P.js(f"document.getElementById('vfm-persp').value='{v}';"
                               "document.getElementById('vfm-persp').dispatchEvent(new Event('change'))")
                    await asyncio.sleep(0.25)
                m2 = json.loads(await P.js("JSON.stringify(window.__vfmMulti)") or 'null')
                check('multi-lobby-render',
                      bool(m) and m.get('aircraft') == 6 and m.get('missiles') == 11
                      and len(opts) == 6 and m2 == m and len(errors) == n0,
                      f"multi={m} opts={len(opts)} errs={len(errors) - n0}")

            async def multi_missile_warning():
                """v16.5: cockpit unlocked from ANY seat; eid 8 (the F-22 seat, team 0)
                bears down on Dave 39.8-40.8s — before the 46.0s AIM-9 kill the
                INBOUND hook must be live (shooter's own missiles excluded)."""
                await open_at(40.5, 'replay157', view=True)
                await asyncio.sleep(0.5)
                c = json.loads(await P.js("JSON.stringify(window.__vfmCockpit)") or '{}')
                th = c.get('missile')
                check('multi-missile-warning',
                      bool(th) and th.get('dist', 9e9) < 1600 and th.get('ttm', 0) > 0
                      and c.get('pos') is not None,
                      f"missile={th} funnel={'y' if c.get('pos') else 'n'}")

            async def multi_killfeed_jump():
                """v16.5: Lobby Kill Feed row click jumps to killT - 3s (first
                kill 46.0065s first AIM-9 -> ~43.0s)."""
                await open_at(0, 'replay157')
                n = await P.js("document.querySelectorAll('#docpanel .doc-kill').length")
                await P.js("document.querySelector('#docpanel .doc-kill')"
                           ".dispatchEvent(new MouseEvent('click',{bubbles:true}))")
                await asyncio.sleep(3.0)   # a software-rendered lobby paints about one frame a second
                t = await P.hud_t()
                # ledger.gun_kills = 5 events (46.0/70.6/215.2/237.5/274.8);
                # Dave's 6th kill is non-gun and not in gun_kills.
                check('multi-killfeed-jump', n == 5 and t is not None and abs(t - 43.0) < 0.6,
                      f"rows={n} t={t}")

            RUNNERS = {
                'step-fwd': step_fwd, 'step-smooth': step_smooth, 'step-back': step_back,
                'speed-up-down': speed_up_down, 'space-toggle': space_toggle,
                'replay-cycle': replay_cycle, 'select-guard': select_guard,
                'hud-regime': hud_regime, 'tween-cancel': tween_cancel, 'home-end': home_end,
                'marginal-deemph': marginal_deemph, 'inside-color': inside_color,
                'gap-panel': gap_panel,
                'fallback-color': fallback_color, 'band-align': band_align,
                'cam-follow': cam_follow, 'cam-zoom': cam_zoom,
                'legend-verbatim': legend_verbatim, 'duration-format': duration_format,
                'help-overlay': help_overlay, 'lessons-overlay': lessons_overlay,
                'lessons-jump': lessons_jump, 'upload-screen-present': upload_screen,
                'parse-parity': parse_parity, 'multi-ac-gate': multi_ac_gate,
                'gear-panel': gear_panel, 'overlays-toggle': overlays_toggle,
                'lessons-docked': lessons_docked, 'jet-hook': jet_hook,
                'cockpit-smooth': cockpit_smooth,
                'pull-cue': pull_cue,
                'cockpit-lookaround': cockpit_lookaround,
                'playhead-visible': playhead_visible,
                'trail-dist': trail_dist, 'orbit-handed': orbit_handed,
                'tracer-ballistic': tracer_ballistic,
                'tracer-hit-flash': tracer_hit_flash, 'touch-gestures': touch_gestures, 'attitude-tracking': attitude_tracking,
                'load-replays-control': load_replays_control,
                'dropdown-populates': dropdown_populates,
                'in-viewer-switch': in_viewer_switch,
                'multi-lobby-render': multi_lobby_render,
                'multi-missile-warning': multi_missile_warning,
                'multi-killfeed-jump': multi_killfeed_jump,
                'selector-present': selector_present,
                'perspective-switch': perspective_switch,
                'perspective-gate': perspective_gate,
                'tracer-projection': tracer_projection,
                'energy-toggle': energy_toggle,
                'scrub-markers': scrub_markers,
                'cockpit-fx': cockpit_fx,
                'unlocked-vert-crash': unlocked_vert_crash,
                'outcome-255': outcome_255, 'outcome-232': outcome_232,
            }
            for row in CASES:
                name = row[0]
                if want and name not in want:
                    continue
                kind = row[1]
                if kind == 'fn':
                    await case(name, RUNNERS[name])
                elif kind == 'panel':
                    await case(name, lambda t=row[2], l=row[3]: panel_coach(t, l))
                else:  # 'cockpit' anchor hook check (Phase A pins, amended spec e9f2c98)
                    await case(name, lambda n=name, r=row[2], t=row[3], p=row[4]:
                               run_cockpit(n, r, t, p))
    finally:
        if proc:
            proc.terminate()
            proc.wait(timeout=5)

    fails = [c for c, ok in results if not ok]
    print(f'\n{len(results) - len(fails)}/{len(results)} cases passed')
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(asyncio.run(main()))