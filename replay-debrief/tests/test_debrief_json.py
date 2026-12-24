"""Parser + builder tests for ui/debrief_json.py.

Fixture-driven tests are pure (no engine); the one @slow test invokes
build() on replay194 and checks the Step-2 acceptance numbers.
"""
import json
import os

import pytest

import debrief_json as dj
from paths import REPLAY194, needs_corpus, player_names

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURE = os.path.join(HERE, 'fixtures', 'sample_timeline.txt')



@pytest.fixture(scope='module')
def fixture_text():
    with open(FIXTURE) as f:
        return f.read()


def test_fixture_header(fixture_text):
    hdr = dj.parse_timeline(fixture_text)['header']
    assert hdr['dave_label'] == 'Dave'
    assert hdr['opp_label'] == 'Bandit-A'
    assert hdr['dave_kfs'] == 396
    assert hdr['opp_kfs'] == 426
    assert hdr['end_t'] == 93.0


def test_fixture_fully_consumed(fixture_text):
    """No FormatDriftError == every non-empty line matched a parse rule."""
    tl = dj.parse_timeline(fixture_text)
    assert len(tl['segments']) == 9
    for seg in tl['segments']:
        assert seg['stats'] is not None and seg['posture'] is not None
        assert seg['end'] > seg['start']
    assert len(tl['transitions']) == 8
    verdicts = [t for t in tl['transitions'] if t['verdict']]
    assert len(verdicts) == 2 and all(v['verdict'].startswith('VERDICT') for v in verdicts)


def test_fixture_first_segment_stats(fixture_text):
    seg = dj.parse_timeline(fixture_text)['segments'][0]
    assert seg['regime'] == 'DISENGAGE/TRANSIT'
    assert seg['stats'] == {'spd_ms': 247, 'spd_kt': 481, 'alt': 3049, 'rng': 3234,
                            'da': 7, 'oa': 7, 'turn': -1.5, 'oturn': 0.0,
                            'pr': 1.2, 'roll': -22}
    assert seg['annotations'] == []


def test_fixture_annotations_attached(fixture_text):
    tl = dj.parse_timeline(fixture_text)
    gun = next(s for s in tl['segments'] if s['regime'] == 'GUN ENGAGEMENT')
    assert len(gun['annotations']) == 3
    assert all(a.startswith(('WARNING:', 'Gun:', 'ERROR:')) for a in gun['annotations'])


def test_drift_detected(fixture_text):
    lines = fixture_text.splitlines()
    lines.insert(7, '      junk')
    with pytest.raises(dj.FormatDriftError) as ei:
        dj.parse_timeline('\n'.join(lines))
    assert ei.value.lineno == 7 and ei.value.line == '      junk'


def test_error_header_rejected():
    with pytest.raises(ValueError):
        dj.parse_timeline('ERROR: entities not identified')


def test_missing_header_rejected():
    with pytest.raises(ValueError):
        dj.parse_timeline('some random text\n--- REGIME TIMELINE ---\n')


def test_missing_marker_rejected():
    with pytest.raises(ValueError):
        dj.parse_timeline('=== REGIME REVIEW: x.vrb ===\nDave vs Bob | 5/5 kfs | t=9s\n')


def test_sanitize_ledger():
    rep = {'vrb': '/x/y.vrb', 'pair': (1, 2), 'eid2label': {3: 'Dave'},
           'n': None, 'b': True, 'f': 1.5}
    out = dj.sanitize_ledger(rep)
    assert 'vrb' not in out
    assert out['pair'] == [1, 2]
    assert out['eid2label'] == {'3': 'Dave'}
    assert out['n'] is None and out['b'] is True and out['f'] == 1.5


def test_sanitize_ledger_fail_loud():
    with pytest.raises(TypeError):
        dj.sanitize_ledger({'x': object()})
    with pytest.raises(TypeError):
        dj.sanitize_ledger({'x': float('nan')})


def _synthetic_res():
    kf = lambda pos: [(0.0, pos, (100.0, 0, 0), (0.0, 0, 0, 1.0)),
                      (1.0, (pos[0] + 100, pos[1], pos[2]), (100.0, 0, 0), (0, 0, 0, 1.0))]
    return {'tracks': [
                {'eid': 0, 'etype': 1, 'meta': (1, 'Dave'), 'kfs': kf((0, 0, 0))},
                {'eid': 1, 'etype': 1, 'meta': (2, 'Bob'), 'kfs': kf((500, 0, 0))}],
            'events': [{'tidx': 3, 't': 0.1, 'pos': (10.0, 0, 0), 'vel': (800, 0, 0)},
                       {'tidx': 3, 't': 0.2, 'pos': (490.0, 0, 0), 'vel': (800, 0, 0)},
                       {'tidx': 5, 't': 0.3, 'targetId': 0}]}


def test_extract_tracks_synthetic():
    out = dj.extract_tracks(_synthetic_res(), 'Dave', 'Bob')
    assert out['tracks'] == {'dave': {'eid': 0, 'label': 'Dave', 'n_kfs': 2},
                             'opponent': {'eid': 1, 'label': 'Bob', 'n_kfs': 2}}
    assert [b['shooter'] for b in out['bullets']] == ['Dave', 'Bob']
    assert all(len(row) == 11 for side in out['keyframes'].values() for row in side)
    assert out['keyframes']['dave'][0][0] == 0.0


def test_extract_tracks_missing_label():
    with pytest.raises(KeyError):
        dj.extract_tracks(_synthetic_res(), 'Dave', 'Nobody')


def test_extract_tracks_metaless_opponent():
    """Multi-aircraft replays: unnamed tracks are identified by str(eid),
    mirroring regime.run()'s label fallback (regime.py:129)."""
    res = _synthetic_res()
    res['tracks'].append({'eid': 15, 'etype': 0, 'meta': None,
                          'kfs': [(0.0, (10.0, 0, 0), (100.0, 0, 0), (0, 0, 0, 1.0))]})
    out = dj.extract_tracks(res, 'Dave', '15')
    assert out['tracks']['opponent'] == {'eid': 15, 'label': '15', 'n_kfs': 1}


def test_vri_verdict():
    """v17 (review item 1): the game's draw verdict is parsed from .vri logEvents —
    the engine's winner string only captures '<Team> wins!', so build() records
    ledger['draw'] from here (same rule as src/library.js verdictOf)."""
    ev = lambda msg: {'message': msg}
    assert dj._vri_verdict({'logEvents': [ev('Match ended: Alpha wins!')]}) == {'winTeam': 0, 'draw': False}
    assert dj._vri_verdict({'logEvents': [ev('Match ended: Bravo wins!')]}) == {'winTeam': 1, 'draw': False}
    assert dj._vri_verdict({'logEvents': [ev('Match ended: Draw')]}) == {'winTeam': None, 'draw': True}
    # the LAST verdict counts; other log lines are ignored; no verdict -> None
    two = [ev('Match ended: Alpha wins!'), ev('Match ended: Draw')]
    assert dj._vri_verdict({'logEvents': two}) == {'winTeam': None, 'draw': True}
    assert dj._vri_verdict({'logEvents': [ev('Dave killed Bob with gun.'), ev('Match ended: Bravo wins!')]}) == {'winTeam': 1, 'draw': False}
    assert dj._vri_verdict({'logEvents': []}) is None
    assert dj._vri_verdict(None) is None
    assert dj._vri_verdict({}) is None


@needs_corpus
@pytest.mark.slow
def test_build_replay194():
    """Step-2 acceptance: build() on replay194 matches README §5 / hermes baseline."""
    rep = dj.build(REPLAY194)
    assert rep['schema'] == 1 and rep['name'] == 'replay194'
    led = rep['ledger']
    assert led['total_deaths'] == 2 and led['total_kills'] == 2
    assert led['counts_balanced'] is True
    assert led['draw'] is False   # v17: verdict recorded; replay194 is not a draw
    assert len(led['confirmed']) == 1
    gk = led['confirmed'][0]
    opp = next(n for n in player_names('replay194') if n != 'Dave')
    assert gk['killer'] == opp and gk['victim'] == 'Dave'
    cl = gk['cluster']
    assert cl is not None and cl['shooter_label'] == opp
    assert abs(cl['t'] - 80.8) < 1.5
    assert rep['timeline']['header']['dave_label'] == 'Dave'
    assert rep['tracks']['dave']['n_kfs'] == 396
    assert rep['tracks']['opponent']['n_kfs'] == 426
    assert len(rep['keyframes']['dave']) == 396
    assert all(b['shooter'] in ('Dave', opp) for b in rep['bullets'])
    json.dumps(rep)  # fully JSON-serializable


@pytest.mark.slow
def test_drift_never_cached_via_export(tmp_path):
    """A FormatDriftError from build() surfaces as error: and writes nothing."""
    import export

    def _boom(path):
        raise dj.FormatDriftError(3, '      junk')

    orig = dj.build
    dj.build = _boom
    try:
        result = export.export_one(REPLAY194, str(tmp_path))
    finally:
        dj.build = orig
    assert result.startswith('error:FormatDriftError')
    assert not os.path.exists(tmp_path / 'replays')