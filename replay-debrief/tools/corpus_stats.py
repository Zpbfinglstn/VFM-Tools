#!/usr/bin/env python3
"""Corpus-wide game-number extraction for the VFM debrief tool.

Parses every Replays/*.vrb (+ .vri metadata; cached regime labels when present)
and writes ONE JSON of measured numbers: unit/range verification, gun envelope,
missiles, per-vehicle flight envelope, 1v1 win factors. Stdlib + lz4 only (lz4
via the frozen engine parser). Repo-relative paths; VFM_REPLAYS overrides the
replay dir. Never emits another player's callsign: seats are 'dave'/'opp',
winners come from kill/death counts, vehicles/elos are numbers.
"""
import argparse, json, math, os, re, sys
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # replay-debrief
sys.path.insert(0, os.path.join(ROOT, 'engine'))
import vrb_parser  # noqa: E402
from shooter import shooter_of  # noqa: E402  (same directory)

REPLAYS = os.environ.get('VFM_REPLAYS') or os.path.join(ROOT, '..', 'Replays')
CACHE = os.path.join(ROOT, 'cache', 'replays')
KT, FT, G = 0.5144, 3.28084, 9.81
JET_PEAK_KT = {0: 485, 1: 460, 2: 445}  # doctrine-engine.js JET_PEAK_MS, for comparison
END_RE = re.compile(r'^Match ended: (.+?) wins!?$', re.I)


def tas_to_ias(tas, alt):
    """Port of src/render.js tasToIas (ISA compressible CAS) -> (kt, mach)."""
    h = max(0.0, alt or 0)
    T0, P0, a0, L, gg, R = 288.15, 101325.0, 340.294, 0.0065, 9.80665, 287.058
    if h <= 11000:
        T = T0 - L * h; P = P0 * (T / T0) ** (gg / (R * L))
    else:
        T = 216.65; P = P0 * (216.65 / T0) ** (gg / (R * L)) * math.exp(-gg * (h - 11000) / (R * T))
    a = math.sqrt(1.4 * R * T); m = tas / a
    cas = a0 * math.sqrt(5 * ((P * ((1 + 0.2 * m * m) ** 3.5 - 1) / P0 + 1) ** (2 / 7) - 1))
    return cas * 1.94384, m


def pct(xs, p):
    if not xs: return None
    xs = sorted(xs); return round(xs[min(len(xs) - 1, int(p * (len(xs) - 1)))], 2)


def dist(xs):
    xs = [x for x in xs if x is not None]
    return {'n': len(xs), 'med': pct(xs, .5), 'p5': pct(xs, .05), 'p95': pct(xs, .95),
            'min': pct(xs, 0), 'max': pct(xs, 1)} if xs else {'n': 0}


def wilson(k, n):
    if n == 0: return [None, None]
    p = k / n; z = 1.96; d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d; e = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(max(0, c - e), 3), round(min(1, c + e), 3)]


def lerp_at(kfs, t):
    """(pos, vel) linearly interpolated at time t (render.js lerpKf equivalent)."""
    if t <= kfs[0][0]: return kfs[0][1], kfs[0][2]
    if t >= kfs[-1][0]: return kfs[-1][1], kfs[-1][2]
    lo, hi = 0, len(kfs) - 1
    while hi - lo > 1:
        mid = (lo + hi) >> 1
        if kfs[mid][0] <= t: lo = mid
        else: hi = mid
    f = (t - kfs[lo][0]) / (kfs[hi][0] - kfs[lo][0] or 1)
    return ([kfs[lo][1][c] + f * (kfs[hi][1][c] - kfs[lo][1][c]) for c in range(3)],
            [kfs[lo][2][c] + f * (kfs[hi][2][c] - kfs[lo][2][c]) for c in range(3)])


def fwd(q):
    x, y, z, w = q
    return (2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y))


def ang(a, b):
    return math.degrees(math.acos(max(-1, min(1, sum(x * y for x, y in zip(a, b))))))


def kf_feats(kfs):
    """Per-keyframe (ias_kt, |flight-path turn rate| deg/s, load factor) central differences."""
    out = [(None, None, None)] * len(kfs)
    n = len(kfs)
    for i in range(1, n - 1):
        dt = kfs[i + 1][0] - kfs[i - 1][0]
        if dt <= 0: continue
        a = [(kfs[i + 1][2][j] - kfs[i - 1][2][j]) / dt for j in range(3)]
        v = kfs[i][2]; sp = math.sqrt(sum(x * x for x in v)) or 1e-6
        ad = sum(a[j] * v[j] for j in range(3)) / sp
        ap = math.sqrt(max(0.0, sum(x * x for x in a) - ad * ad))
        lf = math.sqrt(a[0] ** 2 + (a[1] + G) ** 2 + a[2] ** 2) / G
        out[i] = (tas_to_ias(sp, kfs[i][1][1])[0], math.degrees(ap / sp), lf)
    return out


def es_of(kf):
    return kf[1][1] + sum(x * x for x in kf[2]) / (2 * G)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    names = sorted(f[:-4] for f in os.listdir(REPLAYS) if f.endswith('.vrb'))

    S = defaultdict(list)
    bursts, missiles, wins, sci_spd = [], [], [], []
    env = {v: {'sust': [], 'inst': [], 'g': []} for v in (0, 1, 2)}
    flare_ev = Counter(); val = Counter()
    n1v1 = nmulti = nfail = ntracks = nkfs = 0

    for nm in names:
        try:
            res = vrb_parser.parse(os.path.join(REPLAYS, nm + '.vrb'), verbose=False)
        except Exception:
            nfail += 1; continue
        vri = json.load(open(os.path.join(REPLAYS, nm + '.vri')))
        players = vri.get('players', [])
        lab = [t for t in res['tracks'] if t['meta'] and len(t['kfs']) >= 2]
        ntracks += len(lab); nkfs += sum(len(t['kfs']) for t in lab)
        one = vri.get('playersPerTeam') == 1 and len(lab) == 2
        n1v1 += one; nmulti += (not one)
        for e in res['events']:
            if e['tidx'] == 2 and e['etype'] in (2, 3): flare_ev['1v1' if one else 'multi'] += 1
        blt = [e for e in res['events'] if e['tidx'] == 3]
        FC = {id(t): kf_feats(t['kfs']) for t in lab}
        veh = {}
        for t in lab:
            veh[id(t)] = next((p.get('vehicle') for p in players
                               if str(p.get('name', '')).lower() == str(t['meta'][1]).lower()), None)

        # ---- unit verification samples (all labeled tracks) ----
        for t in lab:
            kfs = t['kfs']; f = FC[id(t)]
            for i in range(0, len(kfs) - 1, 3):
                dt = kfs[i + 1][0] - kfs[i][0]
                if 0.02 < dt <= 1.0:
                    vm = (math.sqrt(sum(x * x for x in kfs[i][2])) +
                          math.sqrt(sum(x * x for x in kfs[i + 1][2]))) / 2
                    if vm > 30: S['der_ratio'].append(math.dist(kfs[i + 1][1], kfs[i][1]) / dt / vm)
            for i, (ik, fr, lf) in enumerate(f):
                if ik is None: continue
                S['ias'].append(ik); S['alt_m'].append(kfs[i][1][1]); S['lf'].append(lf)
                if veh[id(t)] in (0, 1, 2):
                    env[veh[id(t)]]['g'].append((ik, lf))
            # sustained (>=3s, near-constant Es) and instantaneous (>=1s) turn windows
            v = veh[id(t)]
            if v in (0, 1, 2):
                for win_s, store, step in ((3.0, 'sust', 2), (1.0, 'inst', 3)):
                    j = 0
                    for i in range(0, len(kfs), step):
                        while j < len(kfs) and kfs[j][0] - kfs[i][0] < win_s: j += 1
                        if j >= len(kfs): break
                        if win_s == 3.0 and abs(es_of(kfs[j]) - es_of(kfs[i])) >= 25.0: continue
                        seg = f[i:j + 1]
                        rates = [abs(x[1]) for x in seg if x[1] is not None]
                        iass = [x[0] for x in seg if x[0] is not None]
                        if rates and iass:
                            env[v][store].append((sum(iass) / len(iass),
                                                  (sum(rates) / len(rates)) if store == 'sust' else max(rates)))

        if not one:
            for t in res['tracks']:  # ---- missiles (multi-aircraft only) ----
                if t['meta'] or len(t['kfs']) < 2: continue
                kfs = t['kfs']
                mx = max(math.sqrt(sum(x * x for x in k[2])) for k in kfs)
                if mx <= 350: continue
                t0, p0 = kfs[0][0], kfs[0][1]
                best, bd = None, 1e18
                for ac in lab:
                    d = math.dist(p0, lerp_at(ac['kfs'], t0)[0])
                    if d < bd: bd, best = d, ac
                sh_team = veh.get(id(best)) if best is not None else None
                host = [ac for ac in lab if ac is not best and veh.get(id(ac)) != sh_team]
                hr = None
                if host:
                    hp = min(host, key=lambda ac: math.dist(p0, lerp_at(ac['kfs'], t0)[0]))
                    hr = math.dist(p0, lerp_at(hp['kfs'], t0)[0])
                tend = kfs[-1]
                minsep = min([math.dist(k[1], lerp_at(ac['kfs'], k[0])[0])
                              for ac in lab if ac is not best for k in kfs[::3]] or [1e9])
                dmg = any(e['tidx'] == 5 and abs(e['t'] - tend[0]) < 2.0 and
                          e.get('targetId') != (best['eid'] if best else None) for e in res['events'])
                missiles.append({'launch_rng_m': round(hr, 1) if hr else None,
                                 'shooter_dist_m': round(bd, 1), 'hit': bool(dmg or minsep < 30),
                                 'min_sep_m': round(minsep, 1), 'life_s': round(tend[0] - t0, 1),
                                 'maxspd_ms': round(mx, 0)})
            continue

        # ---- 1v1 ----
        dt_ = next((t for t in lab if str(t['meta'][1]).lower() == 'dave'), None)
        ot_ = next((t for t in lab if t is not dt_), None)
        if dt_ is None or ot_ is None:
            val['no_dave_track'] += 1; continue
        Dk, Ok = dt_['kfs'], ot_['kfs']
        t0 = max(Dk[0][0], Ok[0][0]); t1 = min(Dk[-1][0], Ok[-1][0])

        for e in blt:  # spawn offset, clock-lag, muzzle velocity
            pd = lerp_at(Dk, e['t'])[0]; po = lerp_at(Ok, e['t'])[0]
            dd = math.dist(e['pos'], pd); do = math.dist(e['pos'], po)
            S['spawn_off'].append(min(dd, do))
            sh = shooter_of(e, (dt_, ot_))[0]
            k = min(range(len(sh['kfs'])), key=lambda i: abs(sh['kfs'][i][0] - e['t']))
            S['muzzle'].append(math.dist(e['vel'], sh['kfs'][k][2]))
            if min(dd, do) > 25 and len(S['lag_off']) < 4000:
                off = min(((math.dist(e['pos'], lerp_at(sh['kfs'], e['t'] + x * 0.05)[0]), x * 0.05)
                           for x in range(-30, 31)))
                S['lag_off'].append(off[1]); S['lag_resid'].append(off[0])
        for e in res['events']:  # damage <-> bullet ballistic distance
            if e['tidx'] != 5: continue
            vic = ot_ if e['targetId'] == ot_['eid'] else dt_
            kv = lerp_at(vic['kfs'], e['t'])[0]; best = 1e18
            for b in blt:
                dt2 = e['t'] - b['t']
                if dt2 < 0: continue
                bp = [b['pos'][c] + b['vel'][c] * dt2 for c in range(3)]; bp[1] -= 0.5 * G * dt2 * dt2
                best = min(best, math.dist(bp, kv))
            if best < 1e17: S['ball_all' if kv[1] <= 30 else 'ball_air'].append(best)
        sep = [math.dist(lerp_at(Dk, t)[0], lerp_at(Ok, t)[0])
               for t in [t0 + x * 0.5 for x in range(int((t1 - t0) / 0.5) + 1)]]
        if sep: S['min_sep'].append(min(sep))
        for x in range(int((t1 - t0) / 5) + 1):  # nearest-kf vs lerp (regime.py rng quantization)
            tt = t0 + x * 5
            S['nn_err'].append(math.dist(Dk[min(range(len(Dk)), key=lambda i: abs(Dk[i][0] - tt))][1],
                                         lerp_at(Dk, tt)[0]))

        for shooter, other in ((dt_, ot_), (ot_, dt_)):  # gun bursts
            sk, ok_ = shooter['kfs'], other['kfs']
            sb = sorted((e for e in blt if shooter_of(e, (dt_, ot_))[0] is shooter), key=lambda e: e['t'])
            cur = []
            for e in sb + [None]:
                if cur and (e is None or e['t'] - cur[-1]['t'] > 0.7):
                    b0, b1 = cur[0]['t'], cur[-1]['t']
                    iq = min(range(len(sk)), key=lambda i: abs(sk[i][0] - b0))
                    jq = min(range(len(ok_)), key=lambda i: abs(ok_[i][0] - b0))
                    p0 = lerp_at(sk, b0)[0]; pt0 = lerp_at(ok_, b0)[0]
                    r = max(math.dist(p0, pt0), 1e-6)
                    u2 = [(pt0[c] - p0[c]) / r for c in range(3)]
                    fs, fo = fwd(sk[iq][3]), fwd(ok_[jq][3])
                    da = ang(fs, u2); aa = ang(fo, u2); hca = ang(fs, fo)  # regime.py convention
                    i0 = FC[id(shooter)][iq][0]; lfmax = max(
                        (x[2] for x in FC[id(shooter)][max(0, iq - 4):iq + 6] if x[2]), default=None)
                    hit = False
                    for de in res['events']:
                        if de['tidx'] != 5 or de['targetId'] != other['eid']: continue
                        if not (b0 - 0.5 <= de['t'] <= b1 + 2.0): continue
                        vp = lerp_at(ok_, de['t'])[0]
                        if vp[1] <= 30: continue
                        bd2 = 1e18
                        for b in blt:
                            dt2 = de['t'] - b['t']
                            if dt2 < 0: continue
                            bp = [b['pos'][c] + b['vel'][c] * dt2 for c in range(3)]
                            bp[1] -= 0.5 * G * dt2 * dt2
                            bd2 = min(bd2, math.dist(bp, vp))
                        if bd2 < 60: hit = True; break
                    bursts.append({'rng_m': r, 'da_deg': da, 'aa_deg': aa, 'hca_deg': hca,
                                   'ias_kt': i0, 'g': lfmax, 'hit': hit})
                    cur = []
                if e is not None: cur.append(e)

        # win factors
        dp = next((p for p in players if str(p.get('name', '')).lower() == 'dave'), None)
        op = next((p for p in players if str(p.get('name', '')).lower() != 'dave'), None)
        won = None
        mv = next((m for m in (END_RE.match(ev.get('message', '')) for ev in vri.get('logEvents', [])) if m), None)
        if mv and dp:  # Bravo=team1, Alpha=team0 — 216/217 consistent with kill counts
            won = (mv.group(1) == 'Bravo') == (dp.get('team') == 1)
        elif dp and op:
            if dp.get('kills', 0) > 0 and op.get('kills', 0) == 0: won = True
            elif op.get('kills', 0) > 0 and dp.get('kills', 0) == 0: won = False
            else: val['ambiguous_kills'] += 1
        row = {'name': nm, 'won': won, 'veh_d': dp.get('vehicle') if dp else None,
               'veh_o': op.get('vehicle') if op else None,
               'elo_d': dp.get('elo') if dp else None, 'elo_o': op.get('elo') if op else None}
        mt = next((t for t in [t0 + x * 0.4 for x in range(int((t1 - t0) / 0.4) + 1)]
                   if math.dist(lerp_at(Dk, t)[0], lerp_at(Ok, t)[0]) < 1000), None)
        row['mt'] = mt
        if mt is not None:
            pd, vd = lerp_at(Dk, mt); po, vo = lerp_at(Ok, mt)
            row['merge_ias_d'] = tas_to_ias(math.sqrt(sum(x * x for x in vd)), pd[1])[0]
            row['merge_ias_o'] = tas_to_ias(math.sqrt(sum(x * x for x in vo)), po[1])[0]
            row['merge_dalt_ft'] = abs(pd[1] - po[1]) * FT
            esd = eso = 0.0; ne = 0; lead = rq = None; passes = 0; in_pass = False
            fd_, fo_ = FC[id(dt_)], FC[id(ot_)]
            t = mt
            while t <= t1:
                pd2, vd2 = lerp_at(Dk, t); po2, vo2 = lerp_at(Ok, t)
                esd += pd2[1] + sum(x * x for x in vd2) / (2 * G)
                eso += po2[1] + sum(x * x for x in vo2) / (2 * G); ne += 1
                r = math.dist(pd2, po2)
                if r < 600: in_pass = True
                elif in_pass and r > 1800: passes += 1; in_pass = False
                iD = min(range(len(Dk)), key=lambda i: abs(Dk[i][0] - t))
                iO = min(range(len(Ok)), key=lambda i: abs(Ok[i][0] - t))
                frD = fd_[iD][1] or 0; frO = fo_[iO][1] or 0
                if lead is None and t > mt + 1:
                    if frD >= 10 > frO: lead = 'dave'
                    elif frO >= 10 > frD: lead = 'opp'
                if rq is None and r < 2500:
                    uD = [(po2[c] - pd2[c]) / r for c in range(3)]
                    if ang(fwd(Ok[iO][3]), uD) < 45: rq = 'dave'       # opp fleeing: dave on tail
                    elif ang(fwd(Dk[iD][3]), [-x for x in uD]) < 45: rq = 'opp'
                t += 0.5
            row['es_delta_ft'] = (esd - eso) / ne * FT if ne else None
            row['lead'] = lead; row['rq'] = rq; row['passes'] = passes
            loser_last = (Ok if won else Dk)[-1]
            row['ground'] = bool(won is not None and loser_last[1][1] < 50)
        wins.append(row)

    # ---- aggregate ----
    lo, hi = 200.0, 400.0
    for _ in range(50):
        mid = (lo + hi) / 2
        if tas_to_ias(mid, 2895.6)[0] < 530: lo = mid
        else: hi = mid
    tas530 = (lo + hi) / 2
    out = {'meta': {'replays': len(names), 'parsed': len(names) - nfail, 'one_v_one': n1v1,
                    'multi': nmulti, 'labeled_tracks': ntracks, 'keyframes': nkfs,
                    'replays_dir': REPLAYS, 'validation': dict(val),
                    'caveats': ['shooter-track keyframe clocks lag bullet events by ~0.3-0.7s in '
                                'some replays (spawn-offset tail); target-track clocks verified by '
                                'damage-ballistic test', 'attitudes/feats use nearest keyframe; '
                                'positions use lerp']},
           'units': {'der_ratio_vs_vel': dist(S['der_ratio']),
                     'load_factor_g981': dist(S['lf']),
                     'ias_kt': dist(S['ias']), 'alt_m': dist(S['alt_m']),
                     'muzzle_rel_ms': dist(S['muzzle']),
                     'spawn_offset_m': dist(S['spawn_off']),
                     'spawn_offset_frac_le25m': round(sum(1 for x in S['spawn_off'] if x <= 25) /
                                                      max(1, len(S['spawn_off'])), 3),
                     'spawn_lag_s': dist(S['lag_off']), 'spawn_lag_resid_m': dist(S['lag_resid']),
                     'bullet_damage_dist_air_m': dist(S['ball_air']),
                     'bullet_damage_dist_all_m': dist(S['ball_all']),
                     'min_merge_sep_m': dist(S['min_sep']),
                     'nn_kf_vs_lerp_err_m': dist(S['nn_err']),
                     'hud_check': {'ias530_at_9500ft_tas_ms': round(tas530, 1),
                                   'mach': round(tas_to_ias(tas530, 2895.6)[1], 3),
                                   'note': 'matches video HUD fact Mach 0.93 @ ~530kt near 9500ft'}},
           'gun': {'bursts': len(bursts),
                   'rng_ft': dist([b['rng_m'] * FT for b in bursts]),
                   'ias_kt': dist([b['ias_kt'] for b in bursts]),
                   'g': dist([b['g'] for b in bursts]),
                   'da_deg': dist([b['da_deg'] for b in bursts]),
                   'aa_deg': dist([b['aa_deg'] for b in bursts]),
                   'hca_deg': dist([b['hca_deg'] for b in bursts]),
                   'hit_rate_overall': wilson(sum(1 for b in bursts if b['hit']), len(bursts)),
                   'by_range_ft': [dict(bin=f'{lo2}-{hi2}ft', **_bin(bursts, lambda b: b['rng_m'] * FT, lo2, hi2))
                                   for lo2, hi2 in [(0, 1000), (1000, 2000), (2000, 3000), (3000, 4000),
                                                    (4000, 5000), (5000, 7000), (7000, 10**9)]],
                   'by_aa_deg': [dict(bin=f'{lo2}-{hi2}deg', **_bin(bursts, lambda b: b['aa_deg'], lo2, hi2))
                                 for lo2, hi2 in [(0, 30), (30, 60), (60, 90), (90, 120), (120, 150), (150, 181)]],
                   'hit_ranges_ft': dist([b['rng_m'] * FT for b in bursts if b['hit']]),
                   'waste_beyond_4000ft': {'n_no_hit': sum(1 for b in bursts if b['rng_m'] * FT > 4000 and not b['hit']),
                                           'n_bursts': sum(1 for b in bursts if b['rng_m'] * FT > 4000)}},
           'missiles': {'n': len(missiles), 'hits': sum(1 for m in missiles if m['hit']),
                        'launch_rng_m': dist([m['launch_rng_m'] for m in missiles]),
                        'min_sep_m': dist([m['min_sep_m'] for m in missiles]),
                        'maxspd_ms': dist([m['maxspd_ms'] for m in missiles]),
                        'note': 'missile tracks exist only in multi-aircraft replays; 1v1 corpus has none'},
           'flare_chaff_events': dict(flare_ev),
           'envelope': {}, 'wins': {}, 'scissors_ias_kt': dist(sci_spd)}
    for veh in (0, 1, 2):
        e = env[veh]; sus, inst = e['sust'], e['inst']
        def curve(pairs):
            bins = defaultdict(list)
            for x, y in pairs: bins[int(x // 20 * 20)].append(y)
            return [{'ias_kt': k, 'n': len(v), 'p90': pct(v, .9), 'max': round(max(v), 1)}
                    for k, v in sorted(bins.items()) if len(v) >= 5]
        sc, ic = curve(sus), curve(inst)
        corner = max(sc, key=lambda b: b['p90'])['ias_kt'] if sc else None
        collapse = None
        if sc and corner is not None:
            peak = max(b['p90'] for b in sc)
            bel = [b['ias_kt'] for b in sc if b['ias_kt'] < corner and b['p90'] < 0.6 * peak]
            collapse = min(bel) if bel else None
        gc = defaultdict(list)
        for ik, lf in e['g']: gc[int(ik // 20 * 20)].append(lf)
        out['envelope'][veh] = {'n_sust_windows': len(sus), 'n_inst_windows': len(inst),
                                'jet_peak_kt_doctrine': JET_PEAK_KT[veh],
                                'corner_speed_kt': corner, 'collapse_speed_kt': collapse,
                                'sustained_vs_ias': sc, 'instant_vs_ias': ic,
                                'max_g_vs_ias': [{'ias_kt': k, 'n': len(v), 'p95': pct(v, .95),
                                                  'max': round(max(v), 1)}
                                                 for k, v in sorted(gc.items()) if len(v) >= 5],
                                'sust_ias_p25_p75_kt': [pct([x for x, _ in sus], .25),
                                                        pct([x for x, _ in sus], .75)]}
    w = [r for r in wins if r['won'] is not None]
    wm = [r for r in w if r['mt'] is not None]
    def rate(sel):
        k = sum(1 for r in sel if r['won'])
        return {'n': len(sel), 'dave_win_rate': round(k / len(sel), 3) if sel else None,
                'wilson95': wilson(k, len(sel))}
    def conv(key):
        sel = [r for r in wm if r.get(key)]
        k = sum(1 for r in sel if (r[key] == 'dave') == r['won'])
        return {'n': len(sel), 'rate': round(k / len(sel), 3) if sel else None,
                'wilson95': wilson(k, len(sel))}
    out['wins'] = {'n_1v1_resolved': len(w), 'n_with_merge': len(wm), 'overall': rate(w),
                   'merge_ias_d_kt': dist([r.get('merge_ias_d') for r in wm]),
                   'merge_ias_d_winner_kt': dist([r['merge_ias_d'] for r in wm if r['won']]),
                   'merge_ias_d_loser_kt': dist([r['merge_ias_d'] for r in wm if not r['won']]),
                   'merge_ias_o_kt': dist([r.get('merge_ias_o') for r in wm]),
                   'merge_alt_diff_ft': dist([r.get('merge_dalt_ft') for r in wm]),
                   'es_delta_ft_winner_seat': dist([r['es_delta_ft'] for r in wm if r['won']]),
                   'es_delta_ft_loser_seat': dist([r['es_delta_ft'] for r in wm if not r['won']]),
                   'lead_turn_conv': conv('lead'), 'rq_first_conv': conv('rq'),
                   'passes_per_replay': dist([r['passes'] for r in wm]),
                   'ground_impact_deaths': sum(1 for r in w if r.get('ground')),
                   'by_matchup': {}}
    mm = defaultdict(list)
    for r in wm: mm[(r['veh_d'], r['veh_o'])].append(r)
    for k, v in sorted(mm.items(), key=lambda x: str(x[0])):
        if len(v) >= 8: out['wins']['by_matchup'][f'{k[0]}_vs_{k[1]}'] = rate(v)
    hi2 = [r for r in w if r['elo_d'] is not None and r['elo_o'] is not None and r['elo_d'] != r['elo_o']]
    hw = sum(1 for r in hi2 if (r['elo_d'] > r['elo_o']) == r['won'])
    out['wins']['elo'] = {'n': len(hi2), 'higher_elo_win_rate': round(hw / len(hi2), 3) if hi2 else None,
                          'wilson95': wilson(hw, len(hi2))}
    reg = Counter(); regw = Counter()
    for r in wm:
        cp = os.path.join(CACHE, r['name'] + '.json')
        if not os.path.exists(cp): continue
        for s in json.load(open(cp)).get('timeline', {}).get('segments', []):
            if s['end'] <= r['mt']: continue
            g = s['regime']
            b = ('2C' if '2-CIRCLE' in g else '1C' if '1-CIRCLE' in g else 'VERT' if 'VERTICAL' in g
                 else 'SCI' if 'SCISSORS' in g else 'HEADON' if 'HEAD-ON' in g else
                 'GUN' if 'GUN' in g else 'TAIL' if 'TAIL' in g else 'TRANSIT')
            reg[b] += round(s['end'] - s['start'], 1)
            if r['won']: regw[b] += round(s['end'] - s['start'], 1)
            if 'SCISSORS' in g and s.get('stats'): sci_spd.append(s['stats'].get('spd_kt'))
    out['wins']['regime_seconds_after_merge'] = dict(reg)
    out['wins']['regime_seconds_winner_seat'] = dict(regw)
    out['scissors_ias_kt'] = dist(sci_spd)
    with open(a.out, 'w') as f: json.dump(out, f, indent=1)
    print(f"used {len(names)} replays ({n1v1} 1v1, {nmulti} multi, {nfail} parse-fail), "
          f"{ntracks} labeled tracks, {nkfs} keyframes; {len(bursts)} gun bursts, "
          f"{len(missiles)} missile tracks, {len(w)} resolved 1v1s")
    return 0


def _bin(rows, keyfn, lo, hi):
    sel = [r for r in rows if lo <= keyfn(r) < hi]
    k = sum(1 for r in sel if r['hit'])
    return {'n': len(sel), 'hits': k, 'rate': round(k / len(sel), 3) if sel else None,
            'wilson95': wilson(k, len(sel))}


if __name__ == '__main__':
    sys.exit(main())
