#!/usr/bin/env python3
"""Independent lesson verification for VFM debrief.
Recomputes telemetry from RAW keyframes (bypassing engine stats), then:
  (1) validates cached segment stats vs re-derived features,
  (2) validates each annotation's numeric claims vs re-derived telemetry.
Runs across all 1v1 replays. Reports discrepancies."""
import os
import json, glob, math, re, collections

CD = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'cache', 'replays')
G = 9.81; KT = 0.5144; FT = 3.28084

def fwd(q):
    return (2*(q[0]*q[2]+q[3]*q[1]), 2*(q[1]*q[2]-q[3]*q[0]), 1-2*(q[0]*q[0]+q[1]*q[1]))

def interp(kfs, t):
    if t <= kfs[0][0]:   k = kfs[0]
    elif t >= kfs[-1][0]: k = kfs[-1]
    else:
        k = kfs[-1]
        for i in range(len(kfs)-1):
            if kfs[i][0] <= t <= kfs[i+1][0]:
                a, b = kfs[i], kfs[i+1]
                f = (t-a[0])/(b[0]-a[0]) if b[0] != a[0] else 0.0
                pos = [a[1+j]+f*(b[1+j]-a[1+j]) for j in range(3)]
                vel = [a[4+j]+f*(b[4+j]-a[4+j]) for j in range(3)]
                q   = [a[7+j]+f*(b[7+j]-a[7+j]) for j in range(4)]
                n = math.sqrt(sum(x*x for x in q)) or 1.0
                k = [t, *pos, *vel, *[x/n for x in q]]
                break
    return {'pos': k[1:4], 'vel': k[4:7], 'quat': k[7:11]}

def es(alt, spd): return alt + spd*spd/(2*G)

def seg_feats(dk, ok, t0, t1):
    times = [k[0] for k in dk if t0-1e-9 <= k[0] <= t1+1e-9] or [(t0+t1)/2]
    if len(times) > 40: times = times[::max(1, len(times)//40)]
    L = collections.defaultdict(list)
    for t in times:
        D = interp(dk, t); O = interp(ok, t)
        d = [O['pos'][i]-D['pos'][i] for i in range(3)]
        rng = math.hypot(*d)
        if rng < 1e-6: continue
        u = [x/rng for x in d]
        fD = fwd(D['quat']); da = math.degrees(math.acos(max(-1, min(1, sum(fD[i]*u[i] for i in range(3))))))
        fO = fwd(O['quat']); tu = [-x for x in u]
        oa = math.degrees(math.acos(max(-1, min(1, sum(fO[i]*tu[i] for i in range(3))))))
        L['da'].append(da); L['oa'].append(oa); L['rng'].append(rng)
        L['spd'].append(math.hypot(*D['vel'])); L['alt'].append(D['pos'][1])
        L['ospd'].append(math.hypot(*O['vel'])); L['oalt'].append(O['pos'][1])
    m = {k: (sum(v)/len(v) if v else 0.0) for k, v in L.items()}
    m['es_delta'] = es(m['alt'], m['spd']) - es(m['oalt'], m['ospd'])
    return m

# ---- run ----
replays = []
for f in sorted(glob.glob(f'{CD}/*.json')):
    d = json.load(open(f))
    if len(d.get('ledger', {}).get('players', {})) == 2:
        replays.append((f.split('/')[-1][:-5], d))

stat_dev = collections.defaultdict(list)   # feature -> |recomputed - cached|
claim_checked = 0; claim_bad = []
seg_checked = 0
for name, d in replays:
    dk = d['keyframes']['dave']; ok = d['keyframes']['opponent']
    for s in d['timeline']['segments']:
        st = s.get('stats', {})
        rf = seg_feats(dk, ok, s['start'], s['end'])
        seg_checked += 1
        # (1) stats vs re-derived
        for ck, rk in (('rng','rng'), ('da','da'), ('oa','oa'), ('spd_ms','spd'), ('alt','alt')):
            if ck in st and rk in rf:
                stat_dev[ck].append(abs(st[ck]-rf[rk]))
        # (2) annotation claims vs re-derived
        for a in s['annotations']:
            m = re.search(r'Es ([+-]?\d+)m', a)
            if m:
                claim_checked += 1
                if abs(int(m.group(1))-rf['es_delta']) > max(60, 0.15*abs(rf['es_delta'])):
                    claim_bad.append((name, s['start'], 'es', int(m.group(1)), round(rf['es_delta'])))
            m = re.search(r'da=(\d+)/oa=(\d+)deg, rng=(\d+)m', a)
            if m:
                claim_checked += 1
                da_c, oa_c, rng_c = int(m.group(1)), int(m.group(2)), int(m.group(3))
                if abs(da_c-rf['da']) > 25 or abs(oa_c-rf['oa']) > 25 or abs(rng_c-rf['rng']) > max(400, 0.25*rf['rng']):
                    claim_bad.append((name, s['start'], 'da/oa/rng', (da_c,oa_c,rng_c), (round(rf['da']),round(rf['oa']),round(rf['rng']))))
            m = re.search(r'attacking at (\d+)kt / (\d+)ft / (\d+)deg', a)
            if m:
                claim_checked += 1
                kt_c, ft_c, da_c = int(m.group(1)), int(m.group(2)), int(m.group(3))
                if abs(kt_c - rf['spd']/KT) > 40 or abs(ft_c - rf['rng']*FT) > max(1500, 0.3*rf['rng']*FT) or abs(da_c-rf['da']) > 25:
                    claim_bad.append((name, s['start'], '45s', (kt_c,ft_c,da_c), (round(rf['spd']/KT),round(rf['rng']*FT),round(rf['da']))))

print(f'replays: {len(replays)} | segments checked: {seg_checked} | numeric claims checked: {claim_checked}')
print('\n=== (1) cached stats vs re-derived (median / max abs dev) ===')
for k, v in stat_dev.items():
    v.sort(); med = v[len(v)//2]; mx = v[-1]
    print(f'  {k:8} n={len(v):5} median={med:7.2f} max={mx:8.2f} p95={v[int(len(v)*0.95)]:8.2f}')
print(f'\n=== (2) annotation claims mismatched: {len(claim_bad)} / {claim_checked} ===')
for b in claim_bad[:25]:
    print('  ', b)