"""Per-replay schema-1 JSON builder for the VFM debrief UI (Phase 1, data layer).

Reads the frozen engine (reconcile / regime / vrb_parser) and assembles one
JSON-safe cache dict for a single replay. Knows nothing about the corpus or
the CLI — that is ui/export.py's job. Engine text drift raises
FormatDriftError and is never silently cached.
"""
import bisect
import json
import math
import os
import re
import sys

_ENGINE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'engine')
if _ENGINE not in sys.path:
    sys.path.insert(0, _ENGINE)

from shooter import MAX_OFF_DEG, shooter_of  # noqa: E402  (same directory)

SCHEMA = 1

_END_RE = re.compile(r'^Match ended:\s*(.+?)\s*!?$', re.I)


def _vri_verdict(vri):
    """The game's own match verdict from .vri logEvents — the LAST 'Match ended:'
    line counts (same rule as src/library.js verdictOf / readMeta). The engine's
    reconcile only captures '<Team> wins!', so draws are recorded here as
    ledger['draw']. -> {'winTeam': 0|1|None, 'draw': bool}, or None when the log
    carries no verdict at all."""
    win_team, draw, found = None, False, False
    for ev in (vri or {}).get('logEvents') or []:
        m = _END_RE.match(str((ev or {}).get('message') or ''))
        if not m:
            continue
        found = True
        win_team = 0 if re.match(r'alpha wins', m.group(1), re.I) else \
                   1 if re.match(r'bravo wins', m.group(1), re.I) else None
        draw = bool(re.match(r'draw', m.group(1), re.I))
    return {'winTeam': win_team, 'draw': draw} if found else None


class FormatDriftError(Exception):
    """Raised when regime.run() text contains a non-empty line no parse rule
    consumes (the engine's output format drifted). Carries line number and
    content; the export harness fails the replay instead of caching it."""

    def __init__(self, lineno, line):
        super().__init__(f'unrecognized engine output line {lineno}: {line!r}')
        self.lineno = lineno
        self.line = line


HEADER_RE = re.compile(r'^=== REGIME REVIEW: (.+) ===$')
VS_RE = re.compile(r'^(.+) vs (.+) \| (\d+)/(\d+) kfs \| t=(\d+)s$')
TIMELINE_MARKER = '--- REGIME TIMELINE'
SEG_RE = re.compile(r'^  \[\s*([\d.]+)-\s*([\d.]+)s\s*\|\s*[\d.]+s\]\s(.*)$')
STATS_RE = re.compile(
    r'^      spd=(\d+)m/s\((\d+)kt\) alt=(\d+)m rng=(\d+)m '
    r'aspect=(-?\d+)/(-?\d+) turn=([+-][\d.]+) oturn=([+-][\d.]+) '
    r'pr=([+-][\d.]+) roll=([+-]\d+)$')
ANNOT_RE = re.compile(r'^      >> (.*)$')
POSTURE_RE = re.compile(r'^      posture: (.*)$')
TRANS_RE = re.compile(r'^  -> TRANSITION (.+) => (.+) @ ([\d.]+)s: (.*)$')
VERDICT_RE = re.compile(r'^      (?!>>|posture:)(.*)$')


def parse_timeline(text):
    """Parse regime.run() output -> {"header", "segments", "transitions"}.

    Raises ValueError on 'ERROR:' engine output, a missing '=== REGIME
    REVIEW:' header or a missing '--- REGIME TIMELINE' marker; FormatDriftError
    on any non-empty body line no parse rule consumes.
    """
    if text.startswith('ERROR:'):
        raise ValueError(text.strip())
    lines = text.splitlines()
    header, idx = _parse_header(lines)
    while idx < len(lines) and not lines[idx].startswith(TIMELINE_MARKER):
        idx += 1
    if idx >= len(lines):
        raise ValueError('missing --- REGIME TIMELINE marker')
    segments, transitions = [], []
    cur = None
    expect_verdict = False
    for n in range(idx + 1, len(lines)):
        line = lines[n]
        if not line.strip():
            continue
        m = SEG_RE.match(line)
        if m:
            cur = {'start': float(m.group(1)), 'end': float(m.group(2)),
                   'regime': m.group(3), 'annotations': [], 'posture': None,
                   'stats': None}
            segments.append(cur)
            expect_verdict = False
            continue
        m = TRANS_RE.match(line)
        if m:
            transitions.append({'t': float(m.group(3)), 'from': m.group(1),
                                'to': m.group(2), 'cause': m.group(4),
                                'verdict': None})
            expect_verdict = True
            continue
        m = ANNOT_RE.match(line)
        if m:
            _need_seg(cur, n, line)['annotations'].append(m.group(1))
            continue
        m = POSTURE_RE.match(line)
        if m:
            _need_seg(cur, n, line)['posture'] = m.group(1)
            expect_verdict = False
            continue
        m = STATS_RE.match(line)
        if m:
            _need_seg(cur, n, line)['stats'] = {
                'spd_ms': int(m.group(1)), 'spd_kt': int(m.group(2)),
                'alt': int(m.group(3)), 'rng': int(m.group(4)),
                'da': int(m.group(5)), 'oa': int(m.group(6)),
                'turn': float(m.group(7)), 'oturn': float(m.group(8)),
                'pr': float(m.group(9)), 'roll': int(m.group(10))}
            expect_verdict = False
            continue
        if expect_verdict:
            m = VERDICT_RE.match(line)
            if m:
                transitions[-1]['verdict'] = m.group(1)
                expect_verdict = False
                continue
        raise FormatDriftError(n, line)
    return {'header': header, 'segments': segments, 'transitions': transitions}


def _parse_header(lines):
    """Consume the two-line '=== REGIME REVIEW ===' header; return (dict, next idx)."""
    idx = next((i for i, l in enumerate(lines) if l.strip()), None)
    if idx is None or not HEADER_RE.match(lines[idx]):
        raise ValueError('missing === REGIME REVIEW: header')
    idx += 1
    while idx < len(lines) and not lines[idx].strip():
        idx += 1
    m = VS_RE.match(lines[idx]) if idx < len(lines) else None
    if not m:
        raise ValueError(f'missing header vs-line: {lines[idx]!r}' if idx < len(lines)
                         else 'missing header vs-line')
    header = {'dave_label': m.group(1), 'opp_label': m.group(2),
              'dave_kfs': int(m.group(3)), 'opp_kfs': int(m.group(4)),
              'end_t': float(m.group(5))}
    return header, idx + 1


def _need_seg(cur, n, line):
    if cur is None:
        raise FormatDriftError(n, line)
    return cur


def _jsonable(v):
    """Recursively coerce a ledger value to JSON-safe types; TypeError on leftovers."""
    if isinstance(v, dict):
        return {str(k): _jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_jsonable(x) for x in v]
    if v is None or isinstance(v, (str, bool, int)):
        return v
    if isinstance(v, float):
        if math.isfinite(v):
            return v
        raise TypeError(f'non-finite float {v} in ledger')
    raise TypeError(f'non-JSON value of type {type(v).__name__} in ledger')


def sanitize_ledger(rep):
    """reconcile.reconcile() dict -> JSON-safe copy: tuples->lists, int keys->str,
    'vrb' path dropped, every other key verbatim. TypeError on non-serializable
    leftovers (fail loud rather than silently drop)."""
    return {str(k): _jsonable(v) for k, v in rep.items() if k != 'vrb'}


def _nearest_idx(ts, t):
    """Index of the keyframe nearest in time (mirrors review.Track.at)."""
    i = bisect.bisect_left(ts, t)
    if i == 0:
        return 0
    if i >= len(ts):
        return len(ts) - 1
    return i if abs(ts[i] - t) <= abs(ts[i - 1] - t) else i - 1


def _round_kfs(kfs):
    """[(t, pos3, vel3, q4)] -> [[t, x,y,z, vx,vy,vz, qx,qy,qz,qw]] rounded for size."""
    return [[round(k[0], 2), round(k[1][0], 1), round(k[1][1], 1), round(k[1][2], 1),
             round(k[2][0], 1), round(k[2][1], 1), round(k[2][2], 1),
             round(k[3][0], 3), round(k[3][1], 3), round(k[3][2], 3),
             round(k[3][3], 3)] for k in kfs]


def _track_label(tr):
    """Mirror regime.run()'s Track label (regime.py:129): meta label, else
    str(eid) — multi-aircraft replays carry unnamed tracks the engine still
    identifies by eid (e.g. opponent label '15')."""
    return tr['meta'][1] if tr['meta'] else str(tr['eid'])


def extract_tracks(res, dave_label, opp_label):
    """parse() result -> {"tracks", "keyframes", "bullets", "hits"} with rounded arrays.
    Bullet 'shooter' = the jet whose nose it left (shooter.py), by label.
    'hits' = Damage events (tidx 5) — the game's own hit registration (F2 ruling
    e683b3a: data-driven tracers, no geometric COLLIDE_M). Raises KeyError if a
    label has no matching track."""
    by_label = {_track_label(tr).lower(): tr for tr in res['tracks']}
    pairs = {}
    for key, label in (('dave', dave_label), ('opponent', opp_label)):
        tr = by_label.get(label.lower())
        if tr is None:
            raise KeyError(f'no track for {key} label {label!r}')
        pairs[key] = tr
    tracks = {k: {'eid': tr['eid'], 'label': _track_label(tr), 'n_kfs': len(tr['kfs'])}
              for k, tr in pairs.items()}
    keyframes = {k: _round_kfs(tr['kfs']) for k, tr in pairs.items()}
    bullets = []
    hits = []
    for e in res['events']:
        if e['tidx'] == 5:  # F2: Damage events = the game's own hit registration
            hits.append({'t': round(e['t'], 2), 'targetId': e['targetId']})
            continue
        if e['tidx'] != 3:
            continue
        best, _ = shooter_of(e, pairs.values())
        bullets.append({'t': round(e['t'], 2),
                        'pos': [round(x, 1) for x in e['pos']],
                        'vel': [round(x, 1) for x in e['vel']],
                        'shooter': _track_label(best)})
    return {'tracks': tracks, 'keyframes': keyframes, 'bullets': bullets,
            'hits': hits}


def _multi_parts(res, hdr, vri_players):
    """v16.5 (Gemini spec + addendum): multi-aircraft (>2 players) payload —
    allTracks (every labeled aircraft, keys dave/opponent/p<eid>), keyframes for
    all of them, missiles (>350 m/s max speed) and flares (<=350 m/s) with
    launch-point shooter inference (nearest aircraft within 500 m), and bullets
    given to the aircraft whose nose they left (shooter.py; else None). Mirrors
    src/vrbparse.js classifyProjectiles/inferShooter + upload.js toCacheShape.
    Returns None when the replay is not multi-aircraft."""
    aircraft = [tr for tr in res['tracks'] if tr['meta'] and len(tr['kfs']) >= 2]
    if len(aircraft) <= 2:
        return None
    team_of = {str(p.get('name', '')).lower(): p.get('team')
               for p in (vri_players or [])}
    dl, ol = str(hdr['dave_label']).lower(), str(hdr['opp_label']).lower()

    def key_of(tr):
        lab = _track_label(tr).lower()
        if lab == dl:
            return 'dave'
        if lab == ol:
            return 'opponent'
        return 'p' + str(tr['eid'])

    all_tracks = [{'key': key_of(tr), 'eid': tr['eid'], 'label': _track_label(tr),
                   'team': team_of.get(_track_label(tr).lower()),
                   'n_kfs': len(tr['kfs'])} for tr in aircraft]
    keyframes = {key_of(tr): _round_kfs(tr['kfs']) for tr in aircraft}
    missiles, flares = [], []
    for tr in res['tracks']:
        if tr['meta'] or len(tr['kfs']) < 2:
            continue
        max_sp = max(math.hypot(k[2][0], k[2][1], k[2][2]) for k in tr['kfs'])
        rec = {'eid': tr['eid'], 'kfs': _round_kfs(tr['kfs']),
               'tStart': round(tr['kfs'][0][0], 2),
               'tEnd': round(tr['kfs'][-1][0], 2),
               'maxSpd': round(max_sp, 1), 'etype': tr.get('etype')}
        if max_sp > 350:
            t0, p0 = tr['kfs'][0][0], tr['kfs'][0][1]
            best, best_d = None, float('inf')
            for a in aircraft:
                k = min(a['kfs'], key=lambda k: abs(k[0] - t0))
                d = math.dist(p0, k[1])
                if d < best_d:
                    best_d, best = d, a
            if best is not None and best_d <= 500:
                rec['shooter'] = _track_label(best)
                rec['shooterTeam'] = team_of.get(_track_label(best).lower())
            else:
                rec['shooter'] = None
                rec['shooterTeam'] = None
            missiles.append(rec)
        else:
            rec['shooter'] = None
            rec['shooterTeam'] = None
            flares.append(rec)
    # bullets: the jet whose nose the round left; None when nobody's fits
    bullets = []
    for e in res['events']:
        if e['tidx'] != 3:
            continue
        best, off = shooter_of(e, aircraft)
        bullets.append({'t': round(e['t'], 2),
                        'pos': [round(x, 1) for x in e['pos']],
                        'vel': [round(x, 1) for x in e['vel']],
                        'shooter': _track_label(best) if best and off <= MAX_OFF_DEG else None})
    return {'allTracks': all_tracks, 'keyframes': keyframes,
            'missiles': missiles, 'flares': flares, 'bullets': bullets}


def build(vrb_path):
    """Full schema-1 per-replay dict. Calls reconcile(), regime.run() and
    vrb_parser.parse() once each. Raises FormatDriftError / ValueError / KeyError
    on engine drift or missing identity — never returns a partial cache entry."""
    import reconcile
    import regime
    import vrb_parser
    rep = reconcile.reconcile(vrb_path)
    timeline = parse_timeline(regime.run(vrb_path))
    res = vrb_parser.parse(vrb_path, verbose=False)
    hdr = timeline['header']
    parts = extract_tracks(res, hdr['dave_label'], hdr['opp_label'])
    out = {'schema': SCHEMA,
           'name': os.path.splitext(os.path.basename(vrb_path))[0],
           'ledger': sanitize_ledger(rep),
           'timeline': timeline,
           'tracks': parts['tracks'],
           'keyframes': parts['keyframes'],
           'bullets': parts['bullets'],
           'hits': parts['hits']}
    # v16.5: multi-aircraft replays (>2 .vri players) carry the lobby payload —
    # allTracks/missiles/flares, NO 1v1 timeline (segments stay []; the UI renders
    # the lobby scoreboard + kill feed instead of doctrine).
    vri = None
    vri_path = os.path.splitext(vrb_path)[0] + '.vri'
    if os.path.exists(vri_path):
        try:
            with open(vri_path) as f:
                vri = json.load(f)
        except (OSError, ValueError):
            vri = None
    vri_players = (vri or {}).get('players')
    # v17 (review item 1): record the game's draw verdict — the engine's winner string
    # only captures "<Team> wins!", so ledger['draw'] is the draw signal for the coach
    # (src/library.js verdictOf). Always set: export_one uses its presence to spot
    # cache entries exported before draws were recorded.
    out['ledger']['draw'] = bool((_vri_verdict(vri) or {}).get('draw'))
    mp = _multi_parts(res, hdr, vri_players)
    if mp:
        out['timeline'] = {'header': hdr, 'segments': [], 'transitions': []}
        out['allTracks'] = mp['allTracks']
        # pair keyframes (dave/opponent — regime's hdr labels, possibly a stray
        # closest-approach track like r157's '15') + every aircraft key
        out['keyframes'] = {**parts['keyframes'], **mp['keyframes']}
        out['missiles'] = mp['missiles']
        out['flares'] = mp['flares']
        out['bullets'] = mp['bullets']
        out['_oneVOne'] = False
        out['_playerCount'] = len(vri_players) if vri_players else len(mp['allTracks'])
    return out