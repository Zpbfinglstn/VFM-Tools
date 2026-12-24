"""Repo-relative test locations. Replays are not committed: see README."""
import json
import os

import pytest

UI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPLAYS = os.path.abspath(os.environ.get('VFM_REPLAYS')
                          or os.path.join(UI, '..', 'Replays'))
CACHE = os.path.abspath(os.environ.get('VFM_CACHE') or os.path.join(UI, 'cache'))
REPLAY194 = os.path.join(REPLAYS, 'replay194.vrb')
needs_corpus = pytest.mark.skipif(not os.path.exists(REPLAY194),
                                  reason='needs Replays/ corpus')


def player_names(stem):
    """Callsigns in a replay's .vri, so tests never hard-code other players."""
    with open(os.path.join(REPLAYS, stem + '.vri')) as fh:
        return [p['name'] for p in json.load(fh)['players']]
