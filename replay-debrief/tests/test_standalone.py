"""Generator smoke tests (Phase 7; E1 upload-first). Builds the real artifact once
(module scope) into a tmp dir and asserts the standalone contract: no module syntax
in scripts, data tags restricted to the approved demo bundle (privacy: no Dave
replays), size <1 MB, splash + canvas + upload bootstrap present."""
import os
import re

import pytest

from build_standalone import _UI, build, BUNDLED_REPLAYS


@pytest.fixture(scope='module')
def artifact(tmp_path_factory):
    out = str(tmp_path_factory.mktemp('dist') / 'vfm-debrief.html')
    man = build(os.path.join(_UI, 'cache'), os.path.join(_UI, 'static'), out)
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
        # public copy: real callsign literals removed (they leaked pilot names in the
        # dev copy). Drop one name per line into tests/real_names.txt (gitignored,
        # never committed) to make this gate bite locally.
        _rn = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'real_names.txt')
        reals = [l.strip() for l in open(_rn) if l.strip()] if os.path.exists(_rn) else ['__no_real_names_committed__']
        for real in reals:
            assert real not in body, f'real name leaked into bundle: {real}'


def test_size_bound(artifact):
    assert os.path.getsize(artifact[0]) < 1_000_000  # modules + upload + 3-replay demo bundle


def test_bootstrap_present(artifact):
    html = _html(artifact)
    for needle in ('id="splash"', 'id="scene"', 'id="scrub"', 'UPLOAD.initUpload',
                   'CONTROLS.initControls', 'DOCTRINE.initDoctrine',
                   'id="vfm-index"', 'id="vfm-data-0"'):
        assert needle in html, f'{needle} missing from artifact'