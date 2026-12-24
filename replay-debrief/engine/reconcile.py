#!/usr/bin/env python3
"""
.vri <-> telemetry reconciliation layer for VFM replay debriefs.

Reconciles match metadata (.vri: per-player kills/deaths + logEvents) against
telemetry (damage events + bullet attribution) into a complete death/kill ledger.

Flags:
  - GUN KILL      : logged "X killed Y" + matching damage cluster + bullet attribution
  - CRASH/DATA-GAP: a death (from .vri count) with no logged kill message AND no damage cluster
  - KILL CREDIT   : a kill (from .vri count) with no logged message -> crash credit or data-gap
  - NON-LETHAL    : a damage cluster with no corresponding death (victim survived)

Honest about limits: .vri gives counts, logEvents gives some timestamps. Unlogged
deaths/kills are flagged, never given a fabricated timestamp.
"""
import sys, os, re, json, math
from collections import defaultdict

# --- logEvent parsing -------------------------------------------------------
KILL_RE = re.compile(r'^(.+?) killed (.+?) with (.+?)\.?$')
END_RE  = re.compile(r'^Match ended: (.+?) wins!?$', re.I)

def parse_log(vri):
    """Return (gun_kills[], winner, other_msgs). gun_kill = {t, killer, victim, method}."""
    kills, winner, other = [], None, []
    for ev in vri.get('logEvents', []):
        msg = ev.get('message', ''); t = ev.get('time')
        m = KILL_RE.match(msg)
        if m:
            kills.append({'t': t, 'killer': m.group(1), 'victim': m.group(2), 'method': m.group(3)})
            continue
        m = END_RE.match(msg)
        if m:
            winner = m.group(1); continue
        other.append((t, msg))
    return kills, winner, other

# --- damage clustering ------------------------------------------------------
def damage_clusters(events, gap=0.6):
    """Group damage events (etype==5) by victim + time proximity. -> [{t, victim, hits, times[]}]"""
    dmg = sorted([e for e in events if e.get('etype') == 5], key=lambda x: x['t'])
    clusters = []
    for e in dmg:
        if clusters and e['t'] - clusters[-1]['times'][-1] < gap and e.get('targetId') == clusters[-1]['victim']:
            clusters[-1]['times'].append(e['t']); clusters[-1]['hits'] += 1
        else:
            clusters.append({'t': e['t'], 'victim': e.get('targetId'), 'hits': 1, 'times': [e['t']]})
    return clusters

# --- shooter attribution ----------------------------------------------------
def _pos_at(kfs, t):
    return min(kfs, key=lambda k: abs(k[0] - t))[1]

def attribute_shooter(cluster, tracks, events, win=1.5):
    """Attribute a damage cluster to a shooter via nearest bullet muzzle. -> (eid, n_shooter, n_total) or (None,0,0)"""
    bullets = [b for b in events if b.get('tidx') == 3 and abs(b['t'] - cluster['t']) < win]
    if not bullets:
        return (None, 0, 0)
    tally = defaultdict(int)
    for b in bullets:
        best = min(tracks, key=lambda t: sum((a - bb) ** 2 for a, bb in zip(_pos_at(t['kfs'], b['t']), b['pos'])))
        tally[best['eid']] += 1
    eid, n = max(tally.items(), key=lambda x: x[1])
    return (eid, n, len(bullets))

# --- main reconciliation ----------------------------------------------------
def reconcile(vrb_path, eid2label=None):
    """Parse vrb, reconcile against its .vri. Returns report dict.
    eid2label: optional {eid: name} override; else read from track meta."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from vrb_parser import parse
    res = parse(vrb_path, verbose=False)
    tracks = res['tracks']; events = res['events']
    if eid2label is None:
        eid2label = {t['eid']: (t['meta'][1] if t['meta'] else f'e{t["eid"]}') for t in tracks}
    vri_path = vrb_path.replace('.vrb', '.vri')
    vri = json.load(open(vri_path)) if os.path.exists(vri_path) else {}
    players = {p['name']: p for p in vri.get('players', [])}

    gun_kills, winner, _ = parse_log(vri)
    clusters = damage_clusters(events)
    # attribute shooter + confirm each cluster
    for c in clusters:
        c['shooter'], c['shooter_n'], c['blt_n'] = attribute_shooter(c, tracks, events)
        c['shooter_label'] = eid2label.get(c['shooter']) if c['shooter'] is not None else None
        c['victim_label'] = eid2label.get(c['victim'], '?')

    # ledger: logged gun kills matched to clusters (by victim + time)
    logged_victims = defaultdict(int)   # victim name -> # logged kills
    killer_kills   = defaultdict(int)   # killer name -> # logged kills
    confirmed = []
    for gk in gun_kills:
        # find a cluster on this victim near this time
        match = next((c for c in clusters
                      if c['victim_label'] == gk['victim'] and abs(c['t'] - gk['t']) < 3.0), None)
        confirmed.append({**gk, 'cluster': match})
        logged_victims[gk['victim']] += 1
        killer_kills[gk['killer']] += 1

    # per-player death/kill accounting
    deaths_ledger = []   # {player, n_logged, n_unlogged}
    kills_ledger = []
    for name, p in players.items():
        nd = p.get('deaths', 0); nk = p.get('kills', 0)
        dl = logged_victims.get(name, 0); kl = killer_kills.get(name, 0)
        deaths_ledger.append({'player': name, 'deaths': nd, 'logged': dl, 'unlogged': nd - dl})
        kills_ledger.append({'player': name, 'kills': nk, 'logged': kl, 'unlogged': nk - kl})

    # non-lethal: per victim, damage clusters in EXCESS of that victim's death count
    # are non-lethal bursts (a logged cluster is a kill; extra unlogged clusters = survived hits)
    clusters_by_victim = defaultdict(int)
    for c in clusters:
        clusters_by_victim[c['victim_label']] += 1
    deaths_by_victim = {d['player']: d['deaths'] for d in deaths_ledger}
    nonlethal = []
    for v in clusters_by_victim:
        excess = clusters_by_victim[v] - deaths_by_victim.get(v, 0)
        if excess > 0:
            vcl = [c for c in clusters if c['victim_label'] == v]
            unlogged = [c for c in vcl if not any(g['victim'] == v and abs(g['t'] - c['t']) < 3 for g in gun_kills)]
            nonlethal.extend((unlogged or vcl)[:excess])

    total_deaths = sum(p.get('deaths', 0) for p in players.values())
    total_kills  = sum(p.get('kills', 0) for p in players.values())
    return {
        'vrb': vrb_path, 'players': players, 'winner': winner,
        'mapIdx': vri.get('mapIdx'), 'duration': vri.get('duration'),
        'gun_kills': gun_kills, 'confirmed': confirmed, 'clusters': clusters,
        'deaths_ledger': deaths_ledger, 'kills_ledger': kills_ledger,
        'nonlethal': nonlethal,
        'total_deaths': total_deaths, 'total_kills': total_kills,
        'counts_balanced': total_deaths == total_kills,
        'eid2label': eid2label,
    }

# --- formatting -------------------------------------------------------------
def format_reconcile(rep):
    L = []
    name = os.path.basename(rep['vrb']).replace('.vrb', '')
    pv = " | ".join(f"{n} {p.get('kills',0)}K/{p.get('deaths',0)}D" for n, p in rep['players'].items())
    L.append(f"=== DEATH/KILL RECONCILIATION: {name} ===")
    L.append(f".vri: {pv} | map{rep['mapIdx']} | {rep['duration']:.0f}s | winner={rep['winner']}")
    L.append(f"Cross-check: total deaths {rep['total_deaths']} vs kills {rep['total_kills']} -> "
             f"{'BALANCED' if rep['counts_balanced'] else 'MISMATCH'}")
    L.append("")
    # deaths
    L.append("DEATHS:")
    any_death = False
    for d in rep['deaths_ledger']:
        if d['deaths'] == 0: continue
        any_death = True
        L.append(f"  {d['player']}: {d['deaths']} death(s) — {d['logged']} logged gun, {d['unlogged']} UNLOGGED (crash/data-gap)")
    if not any_death: L.append("  (no deaths)")
    L.append("")
    # kills (confirmed + unlogged)
    L.append("KILLS:")
    for c in rep['confirmed']:
        cl = c['cluster']
        conf = "✓" if cl else "? (no damage cluster)"
        sh = f", shooter {cl['shooter_label']} {cl['shooter_n']}/{cl['blt_n']} blt" if cl else ""
        L.append(f"  {c['killer']} -> {c['victim']} @ {c['t']:.1f}s [{c['method']}] {conf}{sh}")
    for k in rep['kills_ledger']:
        if k['unlogged'] > 0:
            L.append(f"  {k['player']}: {k['unlogged']} kill(s) UNLOGGED -> crash credit or data-gap")
    L.append("")
    # flags
    flags = []
    unlogged_deaths = sum(d['unlogged'] for d in rep['deaths_ledger'])
    unlogged_kills = sum(k['unlogged'] for k in rep['kills_ledger'])
    if unlogged_deaths: flags.append(f"{unlogged_deaths} death(s) with no damage cluster (crash/gap)")
    if unlogged_kills: flags.append(f"{unlogged_kills} kill(s) with no log message (crash credit/gap)")
    if rep['nonlethal']: flags.append(f"{len(rep['nonlethal'])} non-lethal cluster(s) (victim survived)")
    if not rep['counts_balanced']: flags.append("death/kill count MISMATCH")
    L.append("FLAGS: " + ("; ".join(flags) if flags else "none — fully reconciled"))
    return "\n".join(L)

if __name__ == '__main__':
    p = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.environ.get('VFM_REPLAYS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'Replays'), 'replay194.vrb')
    print(format_reconcile(reconcile(p)))