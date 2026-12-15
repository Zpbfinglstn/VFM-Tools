#!/usr/bin/env python3
"""Standalone packaging generator (Phase 7): bakes the dev UI into ONE clickable
HTML file — no server, no terminal, offline forever.

How it works: all four ES modules inline as classic IIFE scripts (file:// forbids
modules), cross-module bindings resolve lazily through `with(NS)` wrappers (the
app<->controls/doctrine eval-time cycle is safe because no module calls another
at eval time — the phase-4 ruling; top-of-IIFE destructuring could NOT survive
it: APP must pre-exist as {} for doctrine/controls, while app.js's trailing
bootstrap needs their exports). All 247 replays inline as lazy
`<script type="application/json">` data tags (file:// forbids fetch), parsed on
demand per selection. 'bullets' (3.9 MB corpus-wide, rendered by no UI code path)
is stripped — the only data divergence, recorded in the manifest.

Dev source (ui/static/*.js, serve.py, index.html) stays the source of truth;
this artifact is GENERATED — never hand-edit. Regenerate: python ui/build_standalone.py
"""
import argparse
import json
import os
import re
import sys

_UI = os.path.dirname(os.path.abspath(__file__))
MODULES = {'vrbparse.js': 'VRBPARSE', 'render.js': 'RENDER', 'cockpit.js': 'COCKPIT', 'energy.js': 'ENERGY', 
           'jetmodels.js': 'JETMODELS', 'settings.js': 'SETTINGS', 'overlays.js': 'OVERLAYS',
           'hud.js': 'HUD', 'perspective.js': 'PERSPECTIVE',
           'regime.js': 'REGIME', 'doctrine-engine.js': 'DOCTRINE_ENGINE',
           'help.js': 'HELP', 'coach.js': 'COACH', 'doctrine.js': 'DOCTRINE', 'controls.js': 'CONTROLS',
           'lessons.js': 'LESSONS', 'upload.js': 'UPLOAD', 'app.js': 'APP'}
# emission order: APP last (BOOTSTRAP runs after all namespaces); deps before
# dependents — JETMODELS/SETTINGS before RENDER (render.js imports them), COCKPIT
# before HUD (hud.js imports it), VRBPARSE before UPLOAD, HELP before DOCTRINE
ORDER = ['jetmodels.js', 'settings.js', 'perspective.js', 'regime.js', 'vrbparse.js', 'render.js', 'cockpit.js', 'energy.js',
         'hud.js', 'overlays.js', 'help.js', 'coach.js', 'doctrine.js',
         'controls.js', 'lessons.js', 'doctrine-engine.js', 'upload.js', 'app.js']

# v4 bundle (Dave 2026-12-14): three demo replays embedded so first-run users see the
# full system without uploading their own. Dave's own 1c/2c turn-kill demos land later.
# v5 phase 3 (Gemini spec): curriculum titles + build-time anonymization — real
# player names NEVER ship in the artifact (Pilot 1 / Pilot 2 everywhere, values+keys).
BUNDLED_REPLAYS = ['replay232', 'replay255', 'replay257',
                   'replay222']  # v16.3.1: Dave swap 233->232; v16.5.1: demo 04 -> 3v2 lobby (Gemini spec)
BUNDLE_TITLES = {
    'replay232': '01 \u00b7 T-16 vs T-15 \u2014 Dynamic Multi-Regime Fight to Gun Kill (1:47)',
    'replay255': '02 \u00b7 T-16 vs T-15 \u2014 Basic 2-Circle to Gun Kill (0:44)',
    'replay257': '03 \u00b7 T-15 vs T-16 \u2014 Basic 1-Circle to Gun Kill (0:34)',
    'replay222': '04 \u00b7 3v2 T-16 Lobby \u2014 3K/0D Furball (1:04)',
}

def _anonymize(obj, names):
    """Recursive display sanitizer: real player name -> Pilot alias everywhere
    (values AND dict keys - ledger.players is keyed by player name)."""
    if isinstance(obj, dict):
        return {names.get(k, k): _anonymize(v, names) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_anonymize(v, names) for v in obj]
    if isinstance(obj, str):
        return names.get(obj, obj)
    return obj
NS_OF = dict(MODULES)
EXPORT_RE = re.compile(r'^export\s+(?:async\s+)?(?:function|const|let|var|class)\s+(\w+)', re.M)
IMPORT_RE = re.compile(r"^import\s+\{([^}]+)\}\s+from\s+'\./([\w.-]+)';?[ \t]*$", re.M)

HEAD_CSS = """
  html, body { margin: 0; height: 100%; background: #0b1020; color: #cfe0f5;
               font: 14px/1.4 system-ui, sans-serif; overflow: hidden; }
  #app { display: flex; flex-direction: column; height: 100vh; height: 100dvh; }
  #topbar { display: flex; gap: 1ch; align-items: center; flex: 0 0 auto;
            padding: 0.6ch 1ch; position: relative; z-index: 30; }
  #hud { flex: 1 1 auto; text-align: right; white-space: pre; opacity: 0.92;
         overflow: hidden; text-overflow: ellipsis; }
  #scene { flex: 1 1 auto; width: 100%; min-height: 0; display: block; cursor: grab; }
  #scrub { flex: 0 0 7vh; height: 7vh; min-height: 0; width: 100%; display: block; cursor: pointer;
           border-top: 1px solid #22334f; }
  #scene, #scrub { touch-action: none; user-select: none; -webkit-user-select: none; } /* v7 §1: parity with static/index.html — the standalone build was missing this, which is what broke touch on Dave's Pixel */
  select { background: #16203a; color: inherit; border: 1px solid #22334f;
           border-radius: 4px; max-width: min(32ch, 32vw); text-overflow: ellipsis; }
#topbar { background: rgba(16,24,40,0.82); backdrop-filter: blur(12px);
            -webkit-backdrop-filter: blur(12px); }
  #docpanel, #lessonoverlay, #settingspanel { backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px); font-variant-numeric: tabular-nums;
    border-color: rgba(120,165,255,0.16) !important; }
  #hud, #transport { font-variant-numeric: tabular-nums; }
  #splash { position: fixed; inset: 0; z-index: 99; display: flex;
            align-items: center; justify-content: center; background: #0b1020;
            font-size: 1.2rem; opacity: 0.9; }
  @media (max-width: 50rem) { /* v5 phase 3: mirrors index.html mobile rules */
    #scrub { flex: 0 0 44px; height: 44px; }
    #lessonoverlay, #settingspanel, #helpoverlay {
      left: 8px !important; right: 8px !important; width: auto !important;
      max-width: none !important; transform: none !important;
      top: calc(var(--topbar-h, 52px) + 6px); bottom: auto; }
    #topbar, #docpanel, #lessonoverlay, #settingspanel {
      backdrop-filter: none; -webkit-backdrop-filter: none; }
    #topbar { background: rgba(11,16,32,0.96); }
    #docpanel, #lessonoverlay, #settingspanel { background: rgba(11,16,32,0.96) !important; }
  }
"""

BODY_HTML = """<div id="splash"><img id="splash-emblem" alt="" style="height:96px;width:96px;border-radius:50%;display:none;margin-bottom:12px">Loading Dave's VFM Replay Debrief…</div>
<div id="app">
  <div id="topbar">
    <select id="replay" aria-label="replay"></select>
    <span id="hud">loading…</span>
  </div>
  <canvas id="scene"></canvas>
  <canvas id="scrub" aria-label="timeline scrubber"></canvas>
</div>"""

# Runs the standalone bootstrap AFTER all namespaces are populated. E1: the
# standalone artifact carries NO embedded data — it boots straight to the upload
# screen (UPLOAD.initUpload) and hides the splash immediately, since the upload
# overlay replaces it. Dev mode (http://) is NOT built here; it uses app.js's own
# protocol-gated boot (auto-load cache), so the 27-case harness is untouched.
BOOTSTRAP = """<script>
CONTROLS.initControls();
DOCTRINE.initDoctrine();
HELP.initHelp();
LESSONS.initLessons();
SETTINGS.initSettings();
UPLOAD.initUpload();
try {
  var _se = document.getElementById('splash-emblem');
  var _fl = document.getElementById('vfm-favicon');
  if (window.ASSETS) {
    if (_se && ASSETS.emblem) { _se.src = ASSETS.emblem; _se.style.display = 'block'; }
    if (_fl && ASSETS.emblem) _fl.href = ASSETS.emblem;
  }
} catch (e) {}
document.getElementById('splash').style.display = 'none';
</script>"""

# app.js's dev-mode trailing bootstrap lines — stripped from the body here (the
# inline scripts run during parsing, before later modules' namespaces exist; the
# explicit BOOTSTRAP runs after all nine). Matches the E1 protocol-gated boot block.
# v5: the boot comment evolves ("(amended v4)" etc.) — match the prefix, and
# FAIL LOUDLY if it ever stops matching (a missed strip = double-init in
# standalone: two transports, two upload screens, ReferenceErrors).
TRAIL_BOOT = re.compile(r'\n// E1 boot[^\n]*\n[\s\S]*?\ninitSettings\(\);\s*$')


def _json_tag(tag_id, obj):
    """Inert JSON data tag; '</' escaped so no string can close the script early."""
    text = json.dumps(obj, separators=(',', ':')).replace('</', '<\\/')
    return f'<script type="application/json" id="{tag_id}">{text}</script>'


def module_to_iife(name, js):
    """Strip imports/exports, wrap the body in an IIFE returning its exports.

    Cross-module imports become `with(NS){` wrappers (lazy binding at reference
    time — the only shape that survives the app<->controls/doctrine eval cycle).
    Raises on any leftover import (drift guard: a new module import means the
    generator needs a new dependency edge, not a silent misbuild).
    """
    imports = IMPORT_RE.findall(js)
    exports = EXPORT_RE.findall(js)
    if not exports:
        raise ValueError(f'{name}: no exports found')
    body = IMPORT_RE.sub('', js)
    body = re.sub(r'^export\s+', '', body, flags=re.M)
    if re.search(r'^\s*import\b', body, re.M):
        raise ValueError(f'{name}: unresolved import after stripping')
    boot = TRAIL_BOOT.search(body)
    if boot:
        body = body[:boot.start()] + '\n'
        if 'loadIndex' not in exports:
            exports.append('loadIndex')  # bootstrap contract (generator-side)
    elif name == 'app.js':
        raise ValueError('app.js: trailing E1 boot block not found — TRAIL_BOOT '
                         'regex drifted; standalone would double-init')
    ns = NS_OF[name]
    deps = ''.join(f'with({NS_OF[src]}) {{\n' for _, src in imports)
    close = '}\n' * len(imports)
    ret = 'return { %s };\n' % ', '.join(exports)
    # Object.assign into the PRE-DECLARED live namespace: `with(NS)` closures bind
    # to that object, so reassignment (NS = ...) would leave them reading a stale {}
    # no imports -> deps/close empty -> plain IIFE; imports -> nested with() blocks
    # tail: '}' fn body + '()' IIFE call + ')' Object.assign call + ';'
    return ('Object.assign(%s, function () {\n' % ns) + deps + body + '\n' + ret + close + '}());\n'


def build(cache_dir, static_dir, out_path, bundle_all=False):
    """Emit the standalone HTML; returns {"bytes", "replays", "stripped"} manifest.
    E1 (amended v4): NO Dave replays embedded — privacy. The only data tags are the
    three BUNDLED_REPLAYS demo replays (index + per-replay JSON), so a first-run user
    sees the full system immediately; everything else is still parsed in-browser from
    a user-uploaded .vrb. cache_dir feeds the bundle index/data."""
    # v4: brand assets inline as data URIs (single-file portability); missing file -> key omitted,
    # UI falls back to CSS glow / hides the img (onerror handlers)
    import base64
    asset_parts = []
    # v5: hero/emblem ship as WebP (<=960px / 192px) — the full-res JPEG base64 was
    # the payload bloat; dropzone stays JPEG (baked reticle art, q already tuned).
    for aname, exts in (('hero', ('.webp', '.jpg')), ('emblem', ('.webp', '.jpg')),
                        ('dropzone', ('.jpg',))):
        for ext in exts:
            ap = os.path.join(static_dir, 'assets', aname + ext)
            if os.path.isfile(ap):
                mime = 'image/webp' if ext == '.webp' else 'image/jpeg'
                with open(ap, 'rb') as f:
                    asset_parts.append(
                        f"{aname}: 'data:{mime};base64,{base64.b64encode(f.read()).decode()}'")
                break
    scripts = ['<script>\nwindow.ASSETS = {' + ', '.join(asset_parts) + '};\n</script>']
    scripts.append('<script>\nvar ' + ', '.join(f'{n} = {{}}' for n in NS_OF.values()) + ';\n</script>')
    for mod in ORDER:
        js = open(os.path.join(static_dir, mod)).read()
        scripts.append('<script>\n' + module_to_iife(mod, js) + '</script>')
    # v4 bundle: <script id="vfm-index"> + <script id="vfm-data-<name>"> (loadReplay /
    # loadIndex prefer these over fetch). '</' escaped so JSON can never close the tag.
    import json as _json
    # v12: --all bundles EVERY cached replay (full-corpus artifact for grading /
    # external review, ~31MB); default stays the 3 demo replays (privacy, E1 v4)
    if bundle_all:
        import glob as _glob
        names = sorted((_glob.glob(os.path.join(cache_dir, 'replays', '*.json'))),
                       key=lambda q: (int(''.join(c for c in os.path.basename(q) if c.isdigit()) or 0),
                                      os.path.basename(q)))
        names = [os.path.splitext(os.path.basename(q))[0] for q in names]
    else:
        names = BUNDLED_REPLAYS
    bundled, idx_entries = [], []
    for bi, name in enumerate(names):
        rp = os.path.join(cache_dir, 'replays', name + '.json')
        if not os.path.isfile(rp):
            continue
        d = _json.load(open(rp))
        hdr = d.get('timeline', {}).get('header', {})
        dave_name = hdr.get('dave_label') or 'Dave'
        players_led = d.get('ledger', {}).get('players', {}) or {}
        # v16.5 (addendum §2): multi-player replays map EVERY pilot deterministically
        # (sorted callsigns -> Pilot 2..8), not just the first opponent — zero real
        # lobby callsigns ship in index.html.
        others = sorted(k for k in players_led if k != dave_name)
        names = {dave_name: 'Pilot 1'}
        if others:
            for i, p in enumerate(others):
                names[p] = f'Pilot {i + 2}'
        if dave_name in players_led or len(players_led) > 1:
            d = _anonymize(d, names)
        led = d.get('ledger', {})
        players = led.get('players', {}) or {}
        dave_p = players.get('Pilot 1') or {}
        opp_p = players.get('Pilot 2') or {}
        _dv, _ov = dave_p.get('vehicle'), opp_p.get('vehicle')
        title = BUNDLE_TITLES.get(name) or (
            name + (f' \u00b7 {_dv} vs {_ov}'
                    if isinstance(_dv, str) and isinstance(_ov, str) else ''))
        idx_entries.append({
            'name': title, 'bundleIdx': bi,
            'duration': led.get('duration'), 'mapIdx': led.get('mapIdx'),
            'winner': led.get('winner'),
            'dave': {'kills': dave_p.get('kills'), 'deaths': dave_p.get('deaths'),
                     'vehicle': dave_p.get('vehicle')},
            'counts_balanced': led.get('counts_balanced'), 'flags': '', 'cached': True})
        bundled.append((bi, _json.dumps(d, separators=(',', ':'))))
    esc = lambda txt: txt.replace('</', '<\\/')
    if idx_entries:
        scripts.append('<script type="application/json" id="vfm-index">'
                       + esc(_json.dumps({'schema': 1, 'count': len(idx_entries), 'replays': idx_entries}))
                       + '</script>')
        for bi, txt in bundled:
            scripts.append(f'<script type="application/json" id="vfm-data-{bi}">' + esc(txt) + '</script>')
    scripts.append(BOOTSTRAP)
    html = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            '<title>Dave\'s VFM Replay Debrief</title>\n<link rel="icon" id="vfm-favicon">\n'
            '<style>' + HEAD_CSS + '</style>\n'
            '</head>\n<body>\n' + BODY_HTML + '\n' + '\n'.join(scripts) + '\n</body>\n</html>\n')
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, 'w') as f:
        f.write(html)
    return {'bytes': os.path.getsize(out_path), 'replays': len(bundled), 'stripped': []}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--cache', default=os.path.join(_UI, 'cache'))
    ap.add_argument('--static', default=os.path.join(_UI, 'static'))
    ap.add_argument('--out', default=os.path.join(_UI, 'dist', 'vfm-debrief.html'))
    ap.add_argument('--all', action='store_true',
                    help='bundle every cached replay (full-corpus artifact)')
    a = ap.parse_args(argv)
    man = build(a.cache, a.static, a.out, bundle_all=a.all)
    print(f"standalone: {man['bytes'] / 1e6:.1f} MB, {man['replays']} replays, "
          f"stripped={man['stripped']} -> {a.out}")
    return 0


if __name__ == '__main__':
    sys.exit(main())