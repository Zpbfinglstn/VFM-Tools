#!/usr/bin/env python3
"""Standalone packaging generator (Phase 7): bakes the dev UI into ONE clickable
HTML file — no server, no terminal, offline forever.

How it works: every ES module becomes a classic IIFE script (file:// forbids modules) that
fills a namespace object. Imports turn into plain const bindings: from a module emitted
earlier they are destructured, from a later one (the app<->controls/doctrine cycles) each
function gets a small forwarder. Only functions may cross such a cycle; the build fails on
anything else. (Until v17 imports were with(NS) blocks, which keep a browser from optimising
any code inside them: trends over 246 duels took 99 s instead of 9, a frame twice as long.)
Replays inline as `<script type="application/json">` data tags, parsed on demand.

Dev source (src/*.js, serve.py, index.html) stays the source of truth;
this artifact is GENERATED — never hand-edit. Regenerate: python ui/build_standalone.py
"""
import argparse
import json
import os
import re
import sys

_UI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# emission order: APP last (BOOTSTRAP runs after all namespaces); deps before
# dependents — JETMODELS/SETTINGS before RENDER (render.js imports them), COCKPIT
# before HUD (hud.js imports it), VRBPARSE before UPLOAD, HELP before DOCTRINE
ORDER = ['state.js', 'jetmodels.js', 'settings.js', 'ui.js', 'library.js', 'perspective.js', 'game-numbers.js', 'regime.js', 'vrbparse.js', 'render.js', 'radar.js', 'cockpit.js', 'energy.js',
         'hud.js', 'overlays.js', 'help.js', 'findings.js', 'tactics.js', 'coach.js', 'debrief.js', 'doctrine.js',
         'controls.js', 'lessons.js', 'doctrine-engine.js', 'trends.js', 'display.js', 'libview.js', 'upload.js', 'app.js']

# namespace object per module: 'game-numbers.js' -> M_GAME_NUMBERS
NS_OF = {m: 'M_' + re.sub(r'\W', '_', m[:-3]).upper() for m in ORDER}

# v17 bundle: six demo replays embedded so first-run users see the full system without
# uploading their own — one-circle, two-circle, a radius fight, a rate fight, a dynamic
# fight and a 3v2 lobby, in that order. Titles are parsed by demoCard() in src/upload.js
# as 'NN · <jets> — <title> (m:ss)'; the (m:ss) is the app's clock() of the replay's
# timeline end_t. v5 phase 3 (Gemini spec): curriculum titles + build-time anonymization —
# real player names NEVER ship in the artifact (Pilot 1 / Pilot 2 everywhere, values+keys).
BUNDLED_REPLAYS = ['replay257', 'replay255', 'replay201', 'replay100', 'replay232', 'replay222']
BUNDLE_TITLES = {
    'replay257': '01 \u00b7 T-15 vs T-16 \u2014 One-Circle Basics (0:34)',
    'replay255': '02 \u00b7 T-16 vs T-15 \u2014 Two-Circle Basics (0:44)',
    'replay201': '03 \u00b7 T-16 vs T-16 \u2014 One-Circle Radius Fight (0:41)',
    'replay100': '04 \u00b7 T-16 vs T-15 \u2014 Sustained Two-Circle Rate Fight (1:18)',
    'replay232': '05 \u00b7 T-16 vs T-15 \u2014 Dynamic Fight: Turns, Scissors, and Defence (1:47)',
    'replay222': '06 \u00b7 T-16 / T-18 Lobby \u2014 3v2 Furball (1:04)',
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
EXPORT_RE = re.compile(r'^export\s+(?:async\s+)?(?:function|const|let|var|class)\s+(\w+)', re.M)
IMPORT_RE = re.compile(r"^import\s+\{([^}]+)\}\s+from\s+'\./([\w.-]+)';?[ \t]*$", re.M)

SPLASH = '<div id="splash" style="position:fixed;inset:0;z-index:99;display:grid;place-items:center;background:#0b0f17">Loading</div>\n'


def page_parts(static_dir):
    """The stylesheet and the #app markup, taken from src/index.html so the build cannot
    drift from the dev page. Fails loudly when the page no longer has the expected shape."""
    with open(os.path.join(static_dir, 'index.html'), encoding='utf-8') as f:
        page = f.read()
    css = re.search(r'<style>([\s\S]*?)</style>', page)
    body = re.search(r'<body>\s*(<div id="app">[\s\S]*?)\s*<script type="module"', page)
    if not css or not body:
        raise ValueError('index.html: <style> block or #app markup not found')
    return css.group(1), SPLASH + body.group(1)


# Runs the standalone bootstrap AFTER all namespaces are populated. E1: the
# standalone artifact carries NO embedded data — it boots straight to the upload
# screen (UPLOAD.initUpload) and hides the splash immediately, since the upload
# overlay replaces it. Dev mode (http://) is NOT built here; it uses app.js's own
# protocol-gated boot (auto-load cache), so the 27-case harness is untouched.
BOOTSTRAP = """<script>
M_SETTINGS.restoreSettings();
M_CONTROLS.initControls();
M_DOCTRINE.initDoctrine();
M_LESSONS.initLessons();
M_LIBVIEW.initLibrary();
M_HELP.initHelp();
M_UPLOAD.initUpload();
M_DISPLAY.initSettings();
if (window.ASSETS && ASSETS.emblem) document.getElementById('vfm-favicon').href = ASSETS.emblem;
document.getElementById('splash').remove();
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


def _bindings(name, imports, sources):
    """Import statements as const bindings (see the module docstring)."""
    out = []
    for names, src in imports:
        names = [n.strip() for n in names.split(',') if n.strip()]
        ns = NS_OF[src]
        exported = EXPORT_RE.findall(sources[src])
        missing = [n for n in names if n not in exported]
        if missing:
            raise ValueError(f'{name}: {missing} not exported by {src}')
        if ORDER.index(src) < ORDER.index(name):
            out.append(f'const {{ {", ".join(names)} }} = {ns};')
            continue
        for n in names:   # cycle: the other module is not evaluated yet
            if not re.search(rf'^export\s+(?:async\s+)?(?:function\s+{n}\b|const\s+{n}\s*=\s*(?:async\s*)?(?:\w+|\([^)]*\))\s*=>)', sources[src], re.M):
                raise ValueError(f'{name}: "{n}" from {src} is a value imported across a cycle; move it to a leaf module')
            out.append(f'const {n} = (...a) => {ns}.{n}(...a);')
    return '\n'.join(out) + '\n'


def module_to_iife(name, js, sources):
    """Strip imports/exports, wrap the body in an IIFE returning its exports. Raises on any
    leftover import (drift guard: a new import form needs the generator to learn it)."""
    imports = IMPORT_RE.findall(js)
    exports = EXPORT_RE.findall(js)
    if not exports and name != 'app.js':
        raise ValueError(f'{name}: no exports found')
    body = IMPORT_RE.sub('', js)
    body = re.sub(r'^export\s+', '', body, flags=re.M)
    if re.search(r'^\s*import\b', body, re.M):
        raise ValueError(f'{name}: unresolved import after stripping')
    boot = TRAIL_BOOT.search(body)
    if boot:
        body = body[:boot.start()] + '\n'
    elif name == 'app.js':
        raise ValueError('app.js: trailing E1 boot block not found — TRAIL_BOOT '
                         'regex drifted; standalone would double-init')
    # Object.assign into the PRE-DECLARED namespace: forwarders keep a reference to it
    return ('Object.assign(%s, function () {\n"use strict";\n' % NS_OF[name]) + _bindings(name, imports, sources) + body \
        + '\nreturn { %s };\n}());\n' % ', '.join(exports)


def build(cache_dir, static_dir, out_path, bundle_all=False):
    """Emit the standalone HTML; returns {"bytes", "replays", "stripped"} manifest.
    E1 (amended v4): NO Dave replays embedded — privacy. The only data tags are the
    six BUNDLED_REPLAYS demo replays (index + per-replay JSON), so a first-run user
    sees the full system immediately; everything else is still parsed in-browser from
    a user-uploaded .vrb. cache_dir feeds the bundle index/data."""
    # v4: brand assets inline as data URIs (single-file portability); missing file -> key omitted,
    # UI falls back to CSS glow / hides the img (onerror handlers)
    import base64
    asset_parts = []
    # v5: hero/emblem ship as WebP (<=960px / 192px) — the full-res JPEG base64 was
    # the payload bloat.
    for aname, exts in (('hero', ('.webp', '.jpg')), ('emblem', ('.webp', '.jpg'))):
        for ext in exts:
            ap = os.path.join(static_dir, 'assets', aname + ext)
            if os.path.isfile(ap):
                mime = 'image/webp' if ext == '.webp' else 'image/jpeg'
                with open(ap, 'rb') as f:
                    asset_parts.append(
                        f"{aname}: 'data:{mime};base64,{base64.b64encode(f.read()).decode()}'")
                break
    css, body_html = page_parts(static_dir)
    scripts = ['<script>\nwindow.ASSETS = {' + ', '.join(asset_parts) + '};\n</script>']
    scripts.append('<script>\nvar ' + ', '.join(f'{n} = {{}}' for n in NS_OF.values()) + ';\n</script>')
    sources = {}
    for mod in ORDER:
        with open(os.path.join(static_dir, mod), encoding='utf-8') as f:
            sources[mod] = f.read()
    for mod in ORDER:
        scripts.append('<script>\n' + module_to_iife(mod, sources[mod], sources) + '</script>')
    # v4 bundle: <script id="vfm-index"> + <script id="vfm-data-<name>"> (loadReplay /
    # loadIndex prefer these over fetch). '</' escaped so JSON can never close the tag.
    import json as _json
    # v12: --all bundles EVERY cached replay (full-corpus artifact for grading /
    # external review, ~31MB); default stays the six demo replays (privacy, E1 v4)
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
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
            '<meta name="color-scheme" content="dark">\n'
            '<title>Dave\'s VFM Replay Debrief</title>\n<link rel="icon" id="vfm-favicon">\n'
            '<style>' + css + '</style>\n'
            '</head>\n<body>\n' + body_html + '\n' + '\n'.join(scripts) + '\n</body>\n</html>\n')
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(html)
    return {'bytes': os.path.getsize(out_path), 'replays': len(bundled), 'stripped': []}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--cache', default=os.path.join(_UI, 'cache'))
    ap.add_argument('--static', default=os.path.join(_UI, 'src'))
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