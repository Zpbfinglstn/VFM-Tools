#!/usr/bin/env python3
"""VFM replay tool — parse Virtual Fighter Maneuvers replays (.vri + .vrb).

.vri schema (real): {name, s_timeRecorded "M/D/YYYY h:mm:ss PM", duration,
  players:[{name, elo, rank, kills, deaths, team, vehicle}], logEvents:[{time, message}],
  mpState, playersPerTeam, mapIdx, metadataVersion, matchLog}
Messages: "X killed Y with Gun|AIM-9.", "Match ended: Alpha|Bravo wins!", "X crashed.",
  "Match started.", "... disconnected."

.vrb: binary body. Structure: u32 version; [i32 len][name] player records; spawn state
  (alt 3036.0m, spd 246.14 m/s); record stream [tag f0-f6][len][5-6 f32 LE][tail] ~30B.
  Field semantics UNRESOLVED without Assembly-CSharp.dll.

Usage:
  python3 vfm_replay_tool.py profile          # Dave's aggregate stats + ELO timeline
  python3 vfm_replay_tool.py match <name>     # one replay dump
  python3 vfm_replay_tool.py binary <name>    # structural .vrb parse
"""
import json, os, re, struct, sys, glob
from collections import Counter, defaultdict
from datetime import datetime

REPLAY_DIR = os.environ.get('VFM_REPLAYS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'Replays')
ME = "Dave"

def load_replays():
    out = []
    for path in sorted(glob.glob(os.path.join(REPLAY_DIR, "*.vri"))):
        with open(path) as f:
            m = json.load(f)
        m["_path"] = path
        m["_ts"] = None
        try:
            m["_ts"] = datetime.strptime(m["s_timeRecorded"], "%m/%d/%Y %I:%M:%S %p")
        except Exception:
            pass
        out.append(m)
    out.sort(key=lambda m: (m["_ts"] is None, m["_ts"] or datetime.min))
    return out

def parse_events(m):
    kills, wins, crashes = [], None, []
    for ev in m.get("logEvents", []):
        msg = ev["message"]
        km = re.match(r"^(.+?) killed (.+?) with (.+?)\.?$", msg)
        if km:
            kills.append((ev["time"], km.group(1), km.group(2), km.group(3)))
            continue
        wm = re.match(r"^Match ended: (.+?) wins", msg)
        if wm:
            wins = wm.group(1)
            continue
        cm = re.match(r"^(.+?) crashed\.$", msg)
        if cm:
            crashes.append((ev["time"], cm.group(1)))
    return kills, wins, crashes

def profile():
    replays = load_replays()
    print(f"{len(replays)} replays; {ME} in {sum(1 for m in replays if any(p['name']==ME for p in m['players']))}")

    games = 0; wins = 0; losses = 0; draws = 0
    kills = 0; deaths = 0; crashes = 0
    veh_use = Counter(); veh_wl = defaultdict(lambda: [0, 0])
    map_wl = defaultdict(lambda: [0, 0]); map_games = Counter()
    weapons = Counter()
    elo_timeline = []
    opponents_beating_me = Counter()
    kill_times = []

    for m in replays:
        myp = next((p for p in m["players"] if p["name"] == ME), None)
        if not myp:
            continue
        games += 1
        k, w, c = parse_events(m)
        for t, a, v, wpn in k:
            if a == ME:
                weapons[wpn] += 1
                kill_times.append(t)
        for t, who in c:
            if who == ME:
                crashes += 1
        myteam = myp["team"]
        team_name = {0: "Alpha", 1: "Bravo"}[myteam]
        if w is None:
            draws += 1
        elif w == team_name:
            wins += 1
            veh_wl[myp["vehicle"]][0] += 1
            map_wl[m["mapIdx"]][0] += 1
        else:
            losses += 1
            veh_wl[myp["vehicle"]][1] += 1
            map_wl[m["mapIdx"]][1] += 1
            for p in m["players"]:
                if p["team"] != myteam:
                    opponents_beating_me[p["name"]] += 1
        kills += myp["kills"]; deaths += myp["deaths"]
        veh_use[myp["vehicle"]] += 1
        map_games[m["mapIdx"]] += 1
        elo_timeline.append((m["_ts"], myp["elo"], myp["rank"], myp["kills"], myp["deaths"],
                             myp["vehicle"], m["mapIdx"], "W" if w == team_name else ("L" if w else "D"), m["name"]))

    kd = kills / deaths if deaths else float("inf")
    print(f"\n=== {ME} ===")
    print(f"games {games} | W {wins} - L {losses} - D {draws} | win% {100*wins/games:.1f}")
    print(f"kills {kills} | deaths {deaths} | crashes {crashes} | K/D {kd:.2f}")
    print(f"weapons: {dict(weapons)}")
    print(f"avg kills/game {kills/games:.2f}, avg deaths/game {deaths/games:.2f}")

    print(f"\nvehicle use / W-L:  (0=?, 1=?, 2=?)")
    for v in sorted(veh_use):
        w_, l_ = veh_wl[v]
        print(f"  vehicle {v}: {veh_use[v]:3d} games, {w_}W-{l_}L ({100*w_/(w_+l_) if w_+l_ else 0:.0f}% win)")

    print(f"\nmap performance:")
    for mp in sorted(map_games):
        w_, l_ = map_wl[mp]
        print(f"  map {mp}: {map_games[mp]:3d} games, {w_}W-{l_}L ({100*w_/(w_+l_) if w_+l_ else 0:.0f}%)")

    if elo_timeline:
        print(f"\nELO timeline (first 5 / last 5):")
        for row in elo_timeline[:5]:
            print(f"  {row}")
        print("  ...")
        for row in elo_timeline[-5:]:
            print(f"  {row}")
        els = [r[1] for r in elo_timeline if r[0]]
        if els:
            print(f"  ELO {els[0]} -> {els[-1]} ({els[-1]-els[0]:+d}) over {len(els)} matches")

    print(f"\ntop opponents that beat me: {opponents_beating_me.most_common(8)}")

def match(name):
    m = next((x for x in load_replays() if x["name"] == name), None)
    if not m:
        print("not found"); return
    print(json.dumps({k: v for k, v in m.items() if not k.startswith("_")}, indent=1))

def binary(name):
    path = os.path.join(REPLAY_DIR, name + ".vrb")
    with open(path, "rb") as f:
        data = f.read()
    print(f"{name}.vrb: {len(data)} bytes")
    print(f"version: {struct.unpack('<I', data[:4])[0]}")
    off = 4; names = []
    while off + 4 <= len(data):
        ln = struct.unpack("<i", data[off:off+4])[0]
        if not (1 <= ln <= 32): break
        cand = data[off+4:off+4+ln]
        if all(32 <= b < 127 for b in cand):
            names.append(cand.decode()); off += 4 + ln
        else: break
    print(f"player records: {names} (header ends ~{off})")
    tags = [mm.start() for mm in re.finditer(rb"[\xf0-\xf6][\x00-\x0f]", data)]
    clean = [(tags[i], tags[i+1]-tags[i]) for i in range(len(tags)-1) if 25 <= tags[i+1]-tags[i] <= 40]
    print(f"record candidates: {len(tags)}, clean (25-40B): {len(clean)}")
    if clean:
        print(f"record sizes: {dict(sorted(Counter(g for _, g in clean).items()))}")
        print(f"tag bytes: {dict(sorted(Counter(data[o] for o, _ in clean).items()))}")

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "profile"
    if cmd == "profile": profile()
    elif cmd == "match" and len(sys.argv) > 2: match(sys.argv[2])
    elif cmd == "binary" and len(sys.argv) > 2: binary(sys.argv[2])
    else: print(__doc__)