"""Generator smoke tests (Phase 7; E1 upload-first). Builds the real artifact once
(module scope) into a tmp dir and asserts the standalone contract: no module syntax
in scripts, data tags restricted to the approved demo bundle (privacy: no Dave
replays), size <1 MB, splash + canvas + upload bootstrap present."""
import os
import re

import pytest

from build_standalone import _UI, build, BUNDLED_REPLAYS, ORDER, module_to_iife, page_parts
from paths import CACHE, player_names, needs_corpus

pytestmark = needs_corpus


@pytest.fixture(scope='module')
def artifact(tmp_path_factory):
    out = str(tmp_path_factory.mktemp('dist') / 'vfm-debrief.html')
    man = build(CACHE, os.path.join(_UI, 'src'), out)
    return out, man


def _html(artifact):
    with open(artifact[0]) as f:
        return f.read()


def test_no_module_syntax(artifact):
    scripts = re.findall(r'<script>(.*?)</script>', _html(artifact), re.S)
    assert scripts, 'no inline scripts found'
    for s in scripts:
        assert not re.search(r'^\s*(import|export)\b', s, re.M), \
            'module syntax inside an inline script — file:// would break'


def test_no_data_tags(artifact):
    # E1 (amended v4): privacy — the artifact embeds ONLY the approved demo bundle
    # (BUNDLED_REPLAYS + its index); no other replay data. The upload screen still
    # parses user .vrb files in-browser.
    html = _html(artifact)
    tags = re.findall(r'<script type="application/json" id="([^"]+)"', html)
    allowed = {'vfm-index'} | {f'vfm-data-{i}' for i in range(len(BUNDLED_REPLAYS))}
    assert set(tags) <= allowed, f'unexpected data tags: {set(tags) - allowed}'
    assert set(tags) == allowed, f'bundle incomplete: {allowed - set(tags)}'
    assert artifact[1]['replays'] == len(BUNDLED_REPLAYS)
    # v5 phase 3: bundled replays ship ANONYMIZED — no real player names in tags
    for t in re.findall(r'<script type="application/json" id="vfm-data-\d+">([\s\S]*?)</script>', html):
        body = t.replace('<\\/', '</')
        assert 'Pilot 1' in body, 'bundle not sanitized'
        for real in {n for stem in BUNDLED_REPLAYS for n in player_names(stem)}:
            assert real not in body, f'real name leaked into bundle: {real}'


def test_imports_are_plain_bindings(artifact):
    # with(NS) blocks stop the browser from optimising the code inside them: trends over
    # 246 duels took 99 s instead of 9 s in the built page. They must not come back.
    assert not re.search(r'\bwith\s*\(M_|\bwith\s*\([A-Z_]+\)\s*\{', _html(artifact))


def test_every_module_is_bundled():
    src = {f for f in os.listdir(os.path.join(_UI, 'src')) if f.endswith('.js')}
    assert src == set(ORDER)


def test_only_functions_cross_an_import_cycle():
    # app.js is evaluated last: a value imported from it would be undefined at that point
    sources = {'app.js': 'export const box = {};\nexport function go() {}\nexport const run = async (a) => a;\n'}
    ok = "import { go, run } from './app.js';\nexport const x = () => go(run);\n"
    out = module_to_iife('controls.js', ok, dict(sources, **{'controls.js': ok}))
    assert 'const go = (...a) => M_APP.go(...a);' in out and 'const run = (...a) => M_APP.run(...a);' in out
    bad = "import { box } from './app.js';\nexport const x = 1;\n"
    with pytest.raises(ValueError, match='value imported across a cycle'):
        module_to_iife('controls.js', bad, dict(sources, **{'controls.js': bad}))
    typo = "import { gone } from './app.js';\nexport const x = 1;\n"
    with pytest.raises(ValueError, match='not exported'):
        module_to_iife('controls.js', typo, dict(sources, **{'controls.js': typo}))


def test_page_matches_the_dev_page(artifact):
    css, body = page_parts(os.path.join(_UI, 'src'))
    html = _html(artifact)
    assert css in html and body in html


def test_size_bound(artifact):
    # modules + upload + 4-replay demo bundle; v16.5: Demo 04 (replay157) is a
    # 4:48 multiplayer lobby — 6 aircraft keyframes at full 4.6 Hz + 11 missiles
    # push the bundle to ~1.15 MB (fidelity kept; no decimation).
    assert os.path.getsize(artifact[0]) < 1_250_000


def test_bootstrap_present(artifact):
    html = _html(artifact)
    for needle in ('id="splash"', 'id="scene"', 'id="scrub"', 'UPLOAD.initUpload',
                   'CONTROLS.initControls', 'DOCTRINE.initDoctrine',
                   'id="vfm-index"', 'id="vfm-data-0"'):
        assert needle in html, f'{needle} missing from artifact'