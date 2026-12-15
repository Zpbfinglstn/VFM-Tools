#!/usr/bin/env python3
"""F4-i/F4-ii parity oracle — dumps the EXACT full-precision input the engine consumes,
so the JS port is tested on identical data (the cache rounds keyframes to 1-3 dp, which
flips marginal Shaw thresholds; parity must compare JS-vs-engine on full precision).

Track selection mirrors regime.run(): dave = label == dave_name; opp = non-dave track with
smallest closest-approach (sampled every 4th kf); bullets attributed to nearest muzzle and
stored as LABEL (cache convention); hits = Damage events (tidx 5) full-precision; jet_peak =
Dave's per-jet sustained peak from the .vri vehicle (doctrine.JET_PEAK_MS).

  python parity_oracle.py <vrb>                         -> raw inputs
  python parity_oracle.py <vrb> --segments             -> + engine_segments/transitions (LIVE)
  python parity_oracle.py <vrb> --segments --dave NAME -> + swap pair (NAME as dave)
kfs are FLAT [t, px,py,pz, vx,vy,vz, qx,qy,qz,qw] (full precision, no rounding).
"""
import sys, os, json, math

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)   # upload layout: tests -> folder root
sys.path.insert(0, os.path.join(ROOT, 'engine'))   # vrb_parser / review / regime
sys.path.insert(0, os.path.join(ROOT, 'tools'))    # debrief_json
from vrb_parser import parse          # noqa: E402
from review import Track              # noqa: E402


def _min_dist(D, O2):
    best = 1e18
    for i in range(0, D.n, 4):
        j = O2.at(D.t[i]); best = min(best, math.dist(D.pos[i], O2.pos[j]))
    return best


def oracle(vrb, with_segments=False, dave_name='dave'):
    res = parse(vrb, verbose=False)
    labels = {tr['eid']: tr['meta'][1] for tr in res['tracks'] if tr['meta']}
    tracks = {tr['eid']: Track(tr['eid'], tr['meta'][1] if tr['meta'] else str(tr['eid']),
                               tr['kfs']) for tr in res['tracks']}
    dave_eid = next((e for e, l in labels.items() if l.lower() == dave_name), None)
    if dave_eid is None:
        return {'error': f'no track for dave_name {dave_name!r}'}
    D = tracks[dave_eid]
    others = [e for e in tracks if e != dave_eid]
    if not others:
        return {'error': 'no opponent track'}
    opp_eid = min(others, key=lambda e: _min_dist(D, tracks[e]))
    O = tracks[opp_eid]
    dave_label, opp_label = D.label, O.label
    bullets, hits = [], []
    for e in res['events']:
        if e['tidx'] == 5:                       # Damage events (full precision)
            hits.append({'t': e['t'], 'targetId': e['targetId']})
            continue
        if e['tidx'] != 3:
            continue
        di, oi = D.at(e['t']), O.at(e['t'])
        shooter = dave_label if math.dist(e['pos'], D.pos[di]) <= math.dist(e['pos'], O.pos[oi]) else opp_label
        bullets.append({'t': e['t'], 'pos': e['pos'], 'vel': e['vel'], 'shooter': shooter})

    # jet_peak from the .vri vehicle for dave_name (regime.py:137-148) — same source engine uses
    import doctrine
    jet_peak = doctrine.JET_DEFAULT_PEAK
    try:
        vri = (vrb[:-4] if vrb.endswith('.vrb') else vrb) + '.vri'
        if os.path.exists(vri):
            vd = json.load(open(vri))
            dv = next((p.get('vehicle') for p in vd.get('players', [])
                       if str(p.get('name', '')).strip().lower() == dave_name), None)
            if dv is not None:
                jet_peak = doctrine.JET_PEAK_MS.get(dv, doctrine.JET_DEFAULT_PEAK)
    except Exception:
        pass

    def flat(tr):
        return [[k[0], k[1][0], k[1][1], k[1][2], k[2][0], k[2][1], k[2][2],
                 k[3][0], k[3][1], k[3][2], k[3][3]] for k in tr.kfs]

    out = {'dave_kfs': flat(D), 'opp_kfs': flat(O), 'bullets': bullets, 'hits': hits,
           'dave_label': dave_label, 'dave_eid': dave_eid,
           'opp_label': opp_label, 'opp_eid': opp_eid, 'jet_peak': jet_peak}
    if with_segments:
        import regime, debrief_json
        tl = debrief_json.parse_timeline(regime.run(vrb, dave_name))
        out['engine_segments'] = tl['segments']
        out['engine_transitions'] = tl['transitions']
    return out


if __name__ == '__main__':
    dave_name = 'dave'
    if '--dave' in sys.argv:
        dave_name = sys.argv[sys.argv.index('--dave') + 1]
    print(json.dumps(oracle(sys.argv[1], '--segments' in sys.argv, dave_name)))