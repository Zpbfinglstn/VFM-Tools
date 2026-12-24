#!/usr/bin/env python3
"""Cross-check Dave's circle-sim sustained-turn curves (from in-game turn diagrams)
against telemetry-derived sustained turn (energy-stable windows)."""
import sys, os, json, math, re, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vrb_parser import parse
from review import Track, G

HTML = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'circle-sim.html')
KT = 0.5144  # knots -> m/s

def load_sim_data():
    html = open(HTML).read()
    # extract SPEEDS and DATA arrays
    speeds = [int(x) for x in re.search(r'const SPEEDS = \[(.*?)\];', html, re.S).group(1).split(',')]
    data = {}
    for jet in ('T15','T16','T18'):
        m = re.search(rf'{jet}: \[(.*?)\]', html, re.S)
        data[jet] = [float(x) for x in m.group(1).split(',')]
    return speeds, data

def sim_curve(speeds, data, jet):
    """Return list of (speed_ms, rate_degs) and peak info."""
    pts = [(s*KT, r) for s, r in zip(speeds, data[jet])]
    rates = data[jet]
    mx = max(rates); mi = rates.index(mx)
    band = [speeds[i] for i,r in enumerate(rates) if r >= mx-0.5]
    return pts, mx, speeds[mi], (min(band), max(band))

def telemetry_sustained(pool_veh, min_win_s=10.0, spd_tol=5.0, pitch_gate=35.0):
    """Energy-stable sustained turn: windows >= min_win_s where speed stays within
    +-spd_tol of window mean; return max |turn| per speed bin."""
    # pool_veh: list of samples with t, spd, turn (from Track) — need per-track; here
    # we pass a list of Track objects instead.
    out = []
    for T in pool_veh:
        n = T.n
        i = 0
        while i < n:
            # find window >= min_win_s
            j = i
            while j < n and T.t[j] - T.t[i] < min_win_s:
                j += 1
            if j >= n: break
            spds = [T.spd[k] for k in range(i, j+1)]
            mean = sum(spds)/len(spds)
            # pitch gate: every sample in window must be |pitch| < gate
            import math as _m
            pitch_ok = all(abs(_m.degrees(T.euler[k][1])) < pitch_gate for k in range(i, j+1))
            if max(spds)-min(spds) <= 2*spd_tol and pitch_ok:
                turns = sorted(abs(T.turn[k]) for k in range(i, j+1) if T.turn[k] is not None)
                if turns:
                    out.append((mean, turns[len(turns)//2]))  # MEDIAN = sustained rate
            i += 1
    return out

def bin_compare(sim_pts, tel_pts, bins):
    lines = []
    for lo, hi in bins:
        sim_r = [r for (s, r) in sim_pts if lo <= s < hi]
        tel_r = [r for (s, r) in tel_pts if lo <= s < hi]
        sim_v = max(sim_r) if sim_r else None
        tel_v = max(tel_r) if tel_r else None
        lines.append(f"    {lo:4.0f}-{hi:4.0f} m/s: sim_max={sim_v if sim_v is not None else '--':>5} tel_max={tel_v if tel_v is not None else '--':>6} (n_sim={len(sim_r)},n_tel={len(tel_r)})")
    return lines

if __name__ == '__main__':
    speeds, data = load_sim_data()
    print("=== SIM CURVES (Dave's circle-sim, from in-game turn diagrams) ===")
    for jet in ('T15','T16','T18'):
        pts, mx, opt, band = sim_curve(speeds, data, jet)
        print(f"  {jet}: peak {mx:.1f} deg/s @ {opt} kts ({opt*KT:.0f} m/s), band {band[0]}-{band[1]} kts")
    # telemetry: re-derive sustained per vehicle
    REPLAYS = os.environ.get('VFM_REPLAYS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'Replays')
    pools = {0: [], 1: [], 2: []}
    vrbs = sorted(glob.glob(os.path.join(REPLAYS, '*.vrb')))
    for vrb in vrbs:
        vri = vrb[:-4] + '.vri'
        if not os.path.exists(vri): continue
        try:
            meta = json.load(open(vri)); res = parse(vrb, verbose=False)
        except Exception: continue
        name_veh = {p['name']: p.get('vehicle') for p in meta.get('players', [])}
        for tr in res['tracks']:
            if not tr['meta']: continue
            veh = name_veh.get(tr['meta'][1])
            if veh in (0,1,2):
                pools[veh].append(Track(tr['eid'], tr['meta'][1], tr['kfs']))
    print("\n=== TELEMETRY SUSTAINED (energy-stable >=5s windows, +-10 m/s) ===")
    bins = [(60,120),(120,180),(180,240),(240,300),(300,360),(360,450)]
    for veh in (0,1,2):
        pts = telemetry_sustained(pools[veh])
        print(f"  vehicle {veh} ({len(pools[veh])} tracks, {len(pts)} sustained windows):")
        for line in bin_compare([(0,0)]*0, pts, bins):  # placeholder
            pass
        # compare each sim jet
        for jet in ('T15','T16','T18'):
            sim_pts, mx, opt, band = sim_curve(speeds, data, jet)
            print(f"    vs {jet} (peak {mx:.0f}@{opt*KT:.0f}m/s):")
            for lo,hi in bins:
                sim_r = [r for (s,r) in sim_pts if lo<=s<hi]
                tel_r = [r for (s,r) in pts if lo<=s<hi]
                sv = f"{max(sim_r):5.1f}" if sim_r else "   --"
                tv = f"{max(tel_r):6.1f}" if tel_r else "    --"
                print(f"      {lo:4.0f}-{hi:4.0f} m/s: sim={sv} tel={tv} (n={len(sim_r)}/{len(tel_r)})")