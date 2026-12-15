"""Pytest setup for ui/tests: path setup + marker registration.

Puts ui/ (for `import debrief_json` / `import export`) and the repo root
(for engine imports inside debrief_json) on sys.path before any test module
is imported.
"""
import os
import sys

_UI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_ROOT = os.path.dirname(_UI)
for _p in (_UI, _ROOT):
    if _p not in sys.path:
        sys.path.insert(0, _p)

REPLAYS = '/workspace/Replays'
REPLAY194 = os.path.join(REPLAYS, 'replay194.vrb')


def pytest_configure(config):
    config.addinivalue_line(
        'markers', 'slow: invokes the engine (parse/reconcile ~20s per replay)')