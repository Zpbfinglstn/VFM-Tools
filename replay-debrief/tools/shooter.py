"""Who fired a round: the same rule as shooterOf() in src/vrbparse.js; keep them identical.

The .vrb does not name the shooter, and the jet nearest the round is often the target in a
close pass. A round leaves along its shooter's nose (within 5 degrees for 99% of the corpus),
so of the jets whose nose fits within FIT_DEG of the best fit, the nearest one fired.
"""
import bisect
import math

FIT_DEG = 10       # TH.SHOOTER_FIT_DEG in src/game-numbers.js
MAX_OFF_DEG = 20   # TH.SHOOTER_MAX_OFF_DEG: in a lobby, a worse fit than this is "unknown"


def _fit(kfs, times, t, pos, vel):
    """(degrees between muzzle direction and nose, metres from the round) for one jet."""
    i = max(0, bisect.bisect_right(times, t) - 1)
    a, b = kfs[i], kfs[min(i + 1, len(kfs) - 1)]
    f = min(1.0, max(0.0, (t - a[0]) / (b[0] - a[0]))) if b[0] > a[0] else 0.0
    p = [a[1][c] + f * (b[1][c] - a[1][c]) for c in range(3)]
    m = [vel[c] - (a[2][c] + f * (b[2][c] - a[2][c])) for c in range(3)]
    x, y, z, w = (a if f <= 0.5 else b)[3]
    nose = (2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y))
    dot = sum(m[c] * nose[c] for c in range(3)) / (math.hypot(*m) or 1.0)
    return math.degrees(math.acos(max(-1.0, min(1.0, dot)))), math.dist(pos, p)


def shooter_of(event, tracks):
    """(track, off_deg) for a BulletEvent {'t', 'pos', 'vel'}; (None, None) without tracks.
    Tracks are vrb_parser tracks: kfs = [(t, pos3, vel3, quat4), ...]."""
    fits = []
    for tr in tracks:
        if not tr['kfs']:
            continue
        times = tr.get('_times')
        if times is None:
            times = tr['_times'] = [k[0] for k in tr['kfs']]
        off, dist = _fit(tr['kfs'], times, event['t'], event['pos'], event['vel'])
        fits.append((off, dist, tr))
    if not fits:
        return None, None
    best = min(f[0] for f in fits)
    off, _, tr = min((f for f in fits if f[0] <= best + FIT_DEG), key=lambda f: f[1])
    return tr, off
