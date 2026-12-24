"""Lifecycle tests for ui/export.py: validate, skip/resume, force, atomicity,
index, CLI smoke. Engine calls go through export_one()/build() on replay194
plus a --limit 3 CLI smoke (spec Step 4), parallelized to stay in budget."""
import json
import os

import pytest

import debrief_json as dj
import export

from paths import REPLAY194, REPLAYS, needs_corpus

OK_LEDGER = {'total_deaths': 2, 'total_kills': 2, 'counts_balanced': True,
             'confirmed': [None], 'gun_kills': [None]}


def _fake_build(ledger=None):
    led = dict(OK_LEDGER if ledger is None else ledger)
    return {'schema': 1, 'name': 'replay194', 'ledger': led,
            'timeline': {}, 'tracks': {}, 'keyframes': {}, 'bullets': []}


def test_validate_passes():
    vri = {'players': [{'name': 'Dave', 'kills': 0, 'deaths': 2},
                       {'name': 'Bandit-A', 'kills': 2, 'deaths': 0}]}
    assert export.validate_ledger(OK_LEDGER, vri) == []


def test_validate_flags_violations():
    vri = {'players': [{'name': 'Dave', 'kills': 0, 'deaths': 2},
                       {'name': 'Bandit-A', 'kills': 2, 'deaths': 0}]}
    bad = dict(OK_LEDGER, total_deaths=99, counts_balanced=False, confirmed=[])
    v = export.validate_ledger(bad, vri)
    assert len(v) == 3


@needs_corpus
def test_export_one_ok_then_skipped(tmp_path):
    """Real engine run (Step-3 acceptance): ok, then skipped on rerun."""
    r1 = export.export_one(REPLAY194, str(tmp_path))
    assert r1 == 'ok'
    assert export.export_one(REPLAY194, str(tmp_path)) == 'skipped'
    with open(tmp_path / 'replays' / 'replay194.json') as f:
        data = json.load(f)
    assert data['schema'] == 1 and data['ledger']['total_deaths'] == 2


@needs_corpus
def test_force_reexport(tmp_path, monkeypatch):
    monkeypatch.setattr(dj, 'build', lambda p: _fake_build())
    assert export.export_one(REPLAY194, str(tmp_path), force=True) == 'ok'
    assert (tmp_path / 'replays' / 'replay194.json').exists()


@needs_corpus
def test_corrupt_cache_rebuilt(tmp_path, monkeypatch):
    """Schema != 1 (or corrupt) -> rebuilt, not skipped."""
    (tmp_path / 'replays').mkdir()
    (tmp_path / 'replays' / 'replay194.json').write_text('{"schema": 0}')
    monkeypatch.setattr(dj, 'build', lambda p: _fake_build())
    assert export.export_one(REPLAY194, str(tmp_path)) == 'ok'


def _stale_cache(tmp_path, ledger):
    (tmp_path / 'replays').mkdir(exist_ok=True)
    (tmp_path / 'replays' / 'replayX.json').write_text(json.dumps(_fake_build(ledger)))


def test_stale_cache_without_draw_rebuilt(tmp_path, monkeypatch):
    """v17 (review item 1): schema-1 entries from before the draw verdict (no
    ledger['draw']) are rebuilt, not skipped — coach and library share one rule."""
    _stale_cache(tmp_path, OK_LEDGER)
    fresh = dict(total_deaths=0, total_kills=0, counts_balanced=True,
                 confirmed=[], gun_kills=[], draw=False)
    monkeypatch.setattr(dj, 'build', lambda p: _fake_build(fresh))
    vrb = str(tmp_path / 'replayX.vrb')   # no .vri sibling -> validates against {}
    assert export.export_one(vrb, str(tmp_path)) == 'ok'


def test_cache_with_draw_key_skipped(tmp_path):
    """Pure skip test: schema 1 + recorded ledger['draw'] -> skipped, no build."""
    _stale_cache(tmp_path, dict(OK_LEDGER, draw=False))
    assert export.export_one(str(tmp_path / 'replayX.vrb'), str(tmp_path)) == 'skipped'


def test_tampered_ledger_not_written(tmp_path, monkeypatch):
    """Validation runs BEFORE write: violations -> error, nothing on disk."""
    tampered = _fake_build(dict(OK_LEDGER, total_deaths=99))
    monkeypatch.setattr(dj, 'build', lambda p: tampered)
    result = export.export_one(REPLAY194, str(tmp_path))
    assert result.startswith('error:validation')
    assert not (tmp_path / 'replays').exists() or not list((tmp_path / 'replays').iterdir())


@needs_corpus
def test_build_index(tmp_path):
    """Step-3 acceptance: 259 replays, replay194 dave 0/2 veh 1, 89/90/91 veh 2,
    replay54 MISMATCH."""
    index = export.build_index(str(tmp_path), REPLAYS)
    assert index['schema'] == 1 and index['count'] == 259
    by = {r['name']: r for r in index['replays']}
    assert by['replay194']['dave'] == {'kills': 0, 'deaths': 2, 'vehicle': 1}
    assert by['replay194']['counts_balanced'] is True
    for n in ('replay89', 'replay90', 'replay91'):
        assert by[n]['dave']['vehicle'] == 2
    assert by['replay54']['counts_balanced'] is False
    assert 'MISMATCH' in by['replay54']['flags']
    assert json.load(open(tmp_path / 'index.json'))['count'] == 259


@needs_corpus
def test_cli_limit_smoke(tmp_path):
    """--limit 3 with 3 workers: exit 0, 3 cache files, full index written."""
    rc = export.main(['--replays', REPLAYS, '--cache', str(tmp_path),
                      '--limit', '3', '--workers', '3'])
    assert rc == 0
    assert len(os.listdir(tmp_path / 'replays')) == 3
    assert json.load(open(tmp_path / 'index.json'))['count'] == 259
    assert not (tmp_path / 'errors.json').exists()


@needs_corpus
def test_cli_only_typo_reported(tmp_path, capsys):
    """Judge Issue 2: unmatched --only names are named, exit 1."""
    rc = export.main(['--replays', REPLAYS, '--cache', str(tmp_path),
                      '--only', 'replay999999'])
    assert rc == 1
    assert 'replay999999' in capsys.readouterr().err


def test_cli_empty_dir_exits_1(tmp_path):
    empty = tmp_path / 'empty'
    empty.mkdir()
    rc = export.main(['--replays', str(empty), '--cache', str(tmp_path / 'c')])
    assert rc == 1


@needs_corpus
def test_cli_limit_negative_is_everything(tmp_path):
    """--limit <= 0 means no slicing (everything selected)."""
    rc = export.main(['--replays', REPLAYS, '--cache', str(tmp_path),
                      '--only', 'replay194,replay1,replay2', '--limit', '-2',
                      '--workers', '3'])
    assert rc == 0
    assert len(os.listdir(tmp_path / 'replays')) == 3