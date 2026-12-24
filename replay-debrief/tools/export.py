"""Batch export harness for the VFM debrief UI data layer (Phase 1).

Corpus CLI: parallel, resumable (skip-if-exists keyed on name+schema), atomic
per-replay writes (tmp + os.replace), ground-truth validation against .vri
BEFORE writing, per-replay failures isolated to cache/errors.json. Knows
nothing about parsing — that is ui/debrief_json.py's job.
"""
import argparse
import json
import os
import re
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone

_TOOLS = os.path.dirname(os.path.abspath(__file__))
_UI = os.path.dirname(_TOOLS)
if _TOOLS not in sys.path:
    sys.path.insert(0, _TOOLS)

import debrief_json  # noqa: E402  (path setup must run first)

DEFAULT_REPLAYS = os.environ.get('VFM_REPLAYS') or os.path.join(os.path.dirname(_UI), 'Replays')
DEFAULT_CACHE = os.environ.get('VFM_CACHE') or os.path.join(_UI, 'cache')
END_RE = re.compile(r'^Match ended: (.+?) wins!?$', re.I)
KILL_RE = re.compile(r'^(.+?) killed (.+?) with (.+?)\.?$')


def validate_ledger(rep, vri):
    """Ground-truth check of a built ledger against .vri; returns a list of
    violation strings (empty = pass)."""
    v = []
    players = (vri or {}).get('players', [])
    td = sum(p.get('deaths', 0) for p in players)
    tk = sum(p.get('kills', 0) for p in players)
    if rep.get('total_deaths') != td:
        v.append(f"total_deaths {rep.get('total_deaths')} != .vri sum {td}")
    if rep.get('total_kills') != tk:
        v.append(f"total_kills {rep.get('total_kills')} != .vri sum {tk}")
    if rep.get('counts_balanced') != (td == tk):
        v.append(f"counts_balanced {rep.get('counts_balanced')} "
                 f"inconsistent with sums {td}/{tk}")
    if len(rep.get('confirmed', [])) != len(rep.get('gun_kills', [])):
        v.append(f"confirmed {len(rep.get('confirmed', []))} != "
                 f"gun_kills {len(rep.get('gun_kills', []))}")
    return v


def _atomic_write_json(path, obj):
    """Write JSON via tmp file + os.replace — a killed worker never leaves a
    partial cache entry."""
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=d, prefix='.tmp_', suffix='.json')
    try:
        with os.fdopen(fd, 'w') as f:
            json.dump(obj, f)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def export_one(vrb_path, cache_dir, force=False):
    """-> "ok" | "skipped" | "error:<msg>". Skips when the cache file exists with
    schema==1 AND a recorded ledger['draw'] verdict (unless force) — entries from
    before draws were recorded are rebuilt so coach and library share one rule;
    validates against .vri BEFORE writing; FormatDriftError/validation failures
    propagate as error:<msg>."""
    name = os.path.splitext(os.path.basename(vrb_path))[0]
    out = os.path.join(cache_dir, 'replays', name + '.json')
    if not force and os.path.exists(out):
        try:
            with open(out) as f:
                cached = json.load(f)
            if cached.get('schema') == debrief_json.SCHEMA and 'draw' in (cached.get('ledger') or {}):
                return 'skipped'
        except (ValueError, OSError):
            pass  # corrupt/partial/pre-v17 -> rebuild
    try:
        rep = debrief_json.build(vrb_path)
        vri_path = os.path.splitext(vrb_path)[0] + '.vri'
        if os.path.exists(vri_path):
            with open(vri_path) as f:
                vri = json.load(f)
        else:
            vri = {}
        violations = validate_ledger(rep['ledger'], vri)
        if violations:
            return 'error:validation: ' + '; '.join(violations)
        _atomic_write_json(out, rep)
    except Exception as e:
        return f'error:{type(e).__name__}: {e}'
    return 'ok'


def _vri_entry(vrb_path, cache_dir):
    """Cheap per-replay index entry from .vri metadata only (no engine, no
    telemetry). Flags mirror format_reconcile's .vri-derivable ones: unlogged
    deaths/kills and count MISMATCH."""
    name = os.path.splitext(os.path.basename(vrb_path))[0]
    entry = {'name': name, 'duration': None, 'mapIdx': None, 'winner': None,
             'dave': {'kills': 0, 'deaths': 0, 'vehicle': None},
             'counts_balanced': None, 'flags': '', 'cached': False}
    vri_path = os.path.splitext(vrb_path)[0] + '.vri'
    try:
        with open(vri_path) as f:
            vri = json.load(f)
    except (OSError, ValueError):
        entry['flags'] = 'no .vri'
        return entry
    entry['duration'] = vri.get('duration')
    entry['mapIdx'] = vri.get('mapIdx')
    winner = None
    logged_victim, logged_killer = {}, {}
    for ev in vri.get('logEvents', []):
        msg = ev.get('message', '')
        m = END_RE.match(msg)
        if m:
            winner = m.group(1)
            continue
        m = KILL_RE.match(msg)
        if m:
            logged_victim[m.group(2)] = logged_victim.get(m.group(2), 0) + 1
            logged_killer[m.group(1)] = logged_killer.get(m.group(1), 0) + 1
    entry['winner'] = winner
    td = tk = 0
    for p in vri.get('players', []):
        td += p.get('deaths', 0)
        tk += p.get('kills', 0)
        if str(p.get('name', '')).strip().lower() == 'dave':
            entry['dave'] = {'kills': p.get('kills', 0), 'deaths': p.get('deaths', 0),
                             'vehicle': p.get('vehicle')}
    entry['counts_balanced'] = td == tk
    flags = []
    ud = td - sum(logged_victim.values())
    uk = tk - sum(logged_killer.values())
    if ud:
        flags.append(f'{ud} death(s) with no damage cluster (crash/gap)')
    if uk:
        flags.append(f'{uk} kill(s) with no log message (crash credit/gap)')
    if not entry['counts_balanced']:
        flags.append('death/kill count MISMATCH')
    entry['flags'] = '; '.join(flags)
    entry['cached'] = os.path.exists(os.path.join(cache_dir, 'replays', name + '.json'))
    return entry


def build_index(cache_dir, replays_dir):
    """Scan all .vrb in replays_dir (+ .vri metadata + cache presence) -> schema-1
    index dict, written atomically to cache_dir/index.json. Idempotent; runs
    last in main() and via --index-only."""
    names = sorted(f for f in os.listdir(replays_dir) if f.endswith('.vrb'))
    replays = [_vri_entry(os.path.join(replays_dir, n), cache_dir) for n in names]
    index = {'schema': debrief_json.SCHEMA,
             'generated': datetime.now(timezone.utc).isoformat(timespec='seconds'),
             'count': len(replays), 'replays': replays}
    _atomic_write_json(os.path.join(cache_dir, 'index.json'), index)
    return index


def _worker(args):
    vrb, cache_dir, force = args
    return (os.path.basename(vrb), export_one(vrb, cache_dir, force))


def main(argv=None):
    """CLI: --replays --cache --workers --force --only a,b,c --index-only --limit N.
    Parallel export (default 8 workers); failures isolated to cache/errors.json;
    exit 0 iff every replay exported+validated (or skipped) and no errors."""
    ap = argparse.ArgumentParser(description='VFM debrief UI cache export (Phase 1)')
    ap.add_argument('--replays', default=DEFAULT_REPLAYS)
    ap.add_argument('--cache', default=DEFAULT_CACHE)
    ap.add_argument('--workers', type=int, default=8)
    ap.add_argument('--force', action='store_true', help='re-export even if cached')
    ap.add_argument('--only', default='', help='comma-separated replay stems')
    ap.add_argument('--index-only', action='store_true')
    ap.add_argument('--limit', type=int, default=0)
    a = ap.parse_args(argv)

    if not os.path.isdir(a.replays):
        print(f'No replays folder at {a.replays} — put .vrb/.vri files there, '
              f'or set VFM_REPLAYS to the folder.', file=sys.stderr)
        return 1

    if a.index_only:
        index = build_index(a.cache, a.replays)
        print(f"index: {index['count']} replays -> {os.path.join(a.cache, 'index.json')}")
        return 0

    vrbs = [os.path.join(a.replays, f) for f in sorted(os.listdir(a.replays))
            if f.endswith('.vrb')]
    if a.only:
        want = {s.strip() for s in a.only.split(',') if s.strip()}
        matched, keep = set(), []
        for p in vrbs:
            stem = os.path.splitext(os.path.basename(p))[0]
            hits = [w for w in want if stem == w or stem == w.removeprefix('replay')]
            if hits:
                keep.append(p)
                matched.update(hits)
        vrbs = keep
        unmatched = sorted(want - matched)
        if unmatched:
            print(f'no replays match: {", ".join(unmatched)}', file=sys.stderr)
    if a.limit > 0:
        vrbs = vrbs[:a.limit]
    if not vrbs:
        print('no replays selected', file=sys.stderr)
        return 1

    workers = max(1, min(a.workers, os.cpu_count() or 1))
    errors = {}
    counts = {'ok': 0, 'skipped': 0}
    with ProcessPoolExecutor(max_workers=workers) as ex:
        for name, result in ex.map(_worker, [(p, a.cache, a.force) for p in vrbs]):
            if result == 'ok':
                counts['ok'] += 1
            elif result == 'skipped':
                counts['skipped'] += 1
            else:
                errors[name] = result
    err_path = os.path.join(a.cache, 'errors.json')
    if errors:
        _atomic_write_json(err_path, errors)
    elif os.path.exists(err_path):
        os.unlink(err_path)
    index = build_index(a.cache, a.replays)
    print(f"exported {counts['ok']}, skipped {counts['skipped']}, "
          f"errors {len(errors)}; index count {index['count']}")
    return 0 if not errors else 1


if __name__ == '__main__':
    sys.exit(main())