#!/usr/bin/env python3
"""Estimate per-jet performance models from VFM replay telemetry.

Pools motion samples across all replays, grouped by vehicle ID (from .vri),
and estimates: thrust/drag (energy curves vs altitude), max sustained turn,
corner speed, stall/max-AoA proxy, and acceleration per jet.
"""
import sys, os, json, math, struct, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vrb_parser import parse
from review import Track, q_to_euler, wrap, G

REPLAYS = os.environ.get('VFM_REPLAYS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'Replays')

def load_pool():
    """Return {vehicle_id: [sample_dict, ...]} pooled across all replays."""
    pool = {0: [], 1: [], 2: []}
    vrbs = sorted(glob.glob(os.path.join(REPLAYS, '*.vrb')))
    for i, vrb in enumerate(vrbs):
        vri = vrb[:-4] + '.vri'
        if not os.path.exists(vri):
            continue
        try:
            meta = json.load(open(vri))
            res = parse(vrb, verbose=False)
        except Exception as e:
            print(f"  skip {os.path.basename(vrb)}: {e}")
            continue
        # map player name -> vehicle
        name_veh = {p['name']: p.get('vehicle') for p in meta.get('players', [])}
        labels = {tr['eid']: tr['meta'][1] for tr in res['tracks'] if tr['meta']}
        for tr in res['tracks']:
            if not tr['meta']:
                continue
            veh = name_veh.get(tr['meta'][1])
            if veh not in (0, 1, 2):
                continue
            T = Track(tr['eid'], tr['meta'][1], tr['kfs'])
            # sustained |turn|: rolling 1s mean per keyframe
            sust = [None]*T.n
            for i in range(T.n):
                win = [abs(T.turn[j]) for j in range(T.n)
                       if T.turn[j] is not None and abs(T.t[j]-T.t[i]) <= 1.0]
                if win: sust[i] = sum(win)/len(win)
            for i in range(2, T.n - 2):
                dt = T.t[i+2] - T.t[i-2]   # wider window: +-2 kfs ~ +-0.44s
                if dt <= 0:
                    continue
                ax = [(T.vel[i+2][j] - T.vel[i-2][j]) / dt for j in range(3)]
                spd = T.spd[i]
                if spd < 1:
                    continue
                at = sum(ax[j] * T.vel[i][j] for j in range(3)) / spd
                an2 = sum(a*a for a in ax) - at*at
                an = math.sqrt(max(0, an2))
                # outlier clip: total accel > 15g = differentiation artifact
                amag = math.sqrt(at*at + an2)
                if amag > 15 * G:
                    continue
                pool[veh].append({
                    'alt': T.pos[i][1], 'spd': spd, 'at': at, 'an': an,
                    'g': an / G, 't': T.t[i],
                    'turn': T.turn[i], 'pr': T.pitch_rate[i], 'sturn': sust[i],
                })

        if (i+1) % 50 == 0:
            print(f"  processed {i+1}/{len(vrbs)}")
    return pool

def envelope(samples, key, bins, fn, label):
    """Compute fn over bins of `key`."""
    out = []
    for lo, hi in bins:
        sel = [s for s in samples if lo <= s[key] < hi]
        if len(sel) < 20:
            continue
        out.append((lo, hi, fn(sel), len(sel)))
    return out

def max_spd(sel): return max(s['spd'] for s in sel)
def p95_spd(sel):
    v = sorted(s['spd'] for s in sel)
    return v[int(len(v)*0.95)]
def max_g(sel): return max(s['g'] for s in sel)
def max_turn(sel):
    ts = [abs(s['turn']) for s in sel if s['turn'] is not None]
    return max(ts) if ts else 0
def p99_g(sel):
    v = sorted(s['g'] for s in sel)
    return v[int(len(v)*0.99)] if v else 0
def sust_turn(sel):
    ts = [s['sturn'] for s in sel if s.get('sturn') is not None]
    return max(ts) if ts else 0
def p95_at(sel):
    v = sorted(s['at'] for s in sel)
    return v[int(len(v)*0.95)] if v else 0
def max_at(sel): return max(s['at'] for s in sel)
def med_at(sel):
    v = sorted(s['at'] for s in sel)
    return v[len(v)//2]

def analyze(pool, veh):
    S = pool[veh]
    if not S:
        return f"vehicle {veh}: NO SAMPLES"
    lines = [f"=== VEHICLE {veh} ({len(S)} samples) ==="]
    alt_bins = [(0,1000),(1000,2000),(2000,3000),(3000,4000),(4000,6000),(6000,99999)]
    spd_bins = [(100,200),(200,250),(250,300),(300,350),(350,400),(400,9999)]
    lines.append("  -- top speed by altitude (max / p95) --")
    for lo,hi,n,c in envelope(S,'alt',alt_bins,max_spd,'spd'):
        p = [s for s in S if lo<=s['alt']<hi]
        lines.append(f"    alt {lo:5d}-{hi:5d}: max={max_spd(p):5.0f} p95={p95_spd(p):5.0f} n={c}")
    lines.append("  -- tangential accel by speed (T-D proxy, m/s^2) --")
    for lo,hi,n,c in envelope(S,'spd',spd_bins,med_at,'at'):
        p = [s for s in S if lo<=s['spd']<hi]
        lines.append(f"    spd {lo:4d}-{hi:4d}: med_at={med_at(p):+6.2f} p95_at={p95_at(p):+6.2f} n={c}")
    lines.append("  -- sustained turn (1s mean, deg/s) by speed --")
    for lo,hi,n,c in envelope(S,'spd',spd_bins,sust_turn,'turn'):
        p = [s for s in S if lo<=s['spd']<hi]
        lines.append(f"    spd {lo:4d}-{hi:4d}: sust_turn={sust_turn(p):5.1f} n={c}")
    lines.append("  -- g-load p99 by speed --")
    for lo,hi,n,c in envelope(S,'spd',spd_bins,p99_g,'g'):
        p = [s for s in S if lo<=s['spd']<hi]
        lines.append(f"    spd {lo:4d}-{hi:4d}: p99_g={p99_g(p):4.1f} max_g={max_g(p):4.1f} n={c}")
    # stall proxy: lowest speed where sustained turn still possible
    slow = [s for s in S if s['spd'] < 200]
    if slow:
        lines.append(f"  -- slow-flight samples (<200 m/s): {len(slow)}, min spd={min(s['spd'] for s in slow):.0f}, max_g={max(s['g'] for s in slow):.1f}")
    # SEP (specific excess power) 2D: alt x speed -> median a_t -> SEP = V*at/g
    lines.append("  -- SEP m/s (V*at/g) by alt x speed --")
    ab = [(0,2000),(2000,3500),(3500,99999)]
    sb = [(150,250),(250,320),(320,450)]
    hdr = "    alt\\spd   " + "".join(f"{lo}-{hi}   " for lo,hi in sb)
    lines.append(hdr)
    for alo,ahi in ab:
        row = f"    {alo:5d}-{ahi:5d} "
        for slo,shi in sb:
            cell = [s for s in S if alo<=s['alt']<ahi and slo<=s['spd']<shi]
            if len(cell) >= 30:
                ats = sorted(s['at'] for s in cell)
                med = ats[len(ats)//2]
                vmed = sorted(s['spd'] for s in cell)[len(cell)//2]
                sep = vmed*med/G
                row += f"{sep:+7.1f} "
            else:
                row += "    n/a  "
        lines.append(row)
    # corner speed: speed bin with max sustained turn
    best = max(spd_bins, key=lambda b: sust_turn([s for s in S if b[0]<=s['spd']<b[1]]))
    lines.append(f"  -- corner speed (peak sust turn): ~{best[0]}-{best[1]} m/s ({sust_turn([s for s in S if best[0]<=s['spd']<best[1]]):.0f} deg/s)")
    # stall/max-AoA proxy: lowest speed bin with p99 g >= 8
    stall = None
    for lo,hi in spd_bins:
        p = [s for s in S if lo<=s['spd']<hi]
        if p and p99_g(p) >= 8.0:
            stall = lo
            break
    lines.append(f"  -- controlled-flight floor (p99 g>=8): ~{stall} m/s" if stall else "  -- no bin reached p99 g>=8")
    return "\n".join(lines)

if __name__ == '__main__':
    pool = load_pool()
    for veh in (0,1,2):
        print(analyze(pool, veh))
        print()