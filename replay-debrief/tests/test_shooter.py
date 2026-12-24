"""tools/shooter.py: a round belongs to the jet whose nose it left, not the nearest one."""
import re

import debrief_json as dj
from build_standalone import _UI
from shooter import FIT_DEG, MAX_OFF_DEG, shooter_of

NORTH = (0.0, 0.0, 0.0, 1.0)                 # nose +z
EAST = (0.0, 0.70710678, 0.0, 0.70710678)    # nose +x


def jet(eid, name, pos, quat):
    v = (0.0, 0.0, 200.0) if quat is NORTH else (200.0, 0.0, 0.0)
    kfs = [(float(t), tuple(p + v[c] * t for c, p in enumerate(pos)), v, quat) for t in range(3)]
    return {'eid': eid, 'etype': 1, 'meta': (eid, name), 'kfs': kfs}


def fired_north(t, pos):
    return {'tidx': 3, 't': t, 'pos': pos, 'vel': (0.0, 0.0, 1230.0)}


def test_muzzle_direction_beats_distance():
    a, b = jet(0, 'Dave', (0, 0, 0), NORTH), jet(1, 'Bob', (0, 0, 400), EAST)
    on_top_of_b = fired_north(0.5, (100.0, 0.0, 400.0))
    assert shooter_of(on_top_of_b, [a, b])[0] is a
    out = dj.extract_tracks({'tracks': [a, b], 'events': [on_top_of_b]}, 'Dave', 'Bob')
    assert out['bullets'][0]['shooter'] == 'Dave'


def test_similar_noses_fall_back_to_the_nearer_jet():
    a, b = jet(0, 'Dave', (0, 0, 0), NORTH), jet(1, 'Bob', (0, 0, 900), NORTH)
    assert shooter_of(fired_north(0.5, (0.0, 0.0, 120.0)), [a, b])[0] is a
    assert shooter_of(fired_north(0.5, (0.0, 0.0, 990.0)), [a, b])[0] is b


def test_lobby_round_that_fits_no_nose_is_unknown():
    jets = [jet(i, n, (500 * i, 0, 0), EAST) for i, n in enumerate(('Dave', 'Bob', 'Cat'))]
    ev = [fired_north(0.5, (0.0, 0.0, 0.0)), {**fired_north(0.5, (0.0, 0.0, 0.0)), 'vel': (1230.0, 0.0, 0.0)}]
    hdr = {'dave_label': 'Dave', 'opp_label': 'Bob'}
    got = dj._multi_parts({'tracks': jets, 'events': ev}, hdr, None)['bullets']
    assert [b['shooter'] for b in got] == [None, 'Dave']


def test_constants_match_the_browser_side():
    with open(f'{_UI}/src/game-numbers.js') as f:
        js = f.read()
    assert float(re.search(r'SHOOTER_FIT_DEG: (\d+)', js).group(1)) == FIT_DEG
    assert float(re.search(r'SHOOTER_MAX_OFF_DEG: (\d+)', js).group(1)) == MAX_OFF_DEG
