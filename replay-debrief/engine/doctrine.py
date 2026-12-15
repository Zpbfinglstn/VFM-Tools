#!/usr/bin/env python3
"""Doctrine rules engine for VFM debriefs.

Grounds verdict / mistake / recommendation logic in official tactics:
  - R. Shaw, "Fighter Combat: Tactics and Maneuvering" (BFM theory, energy)
  - USAF TAC AT-38B "Air-to-Air Fighter Phase Manual" (May 1986, Holloman AFB)
    — pursuit curves, LOS rate, energy maneuverability (Es/Ps), Rule of 45s,
      offensive/defensive BFM, common errors. Cited as [AT-38B pNN].
  - "No Guts No Glory" air-to-air tactics manual (aggressiveness principle).

Each rule fires on telemetry features the regime engine already computes:
  da = Dave aspect (deg, Dave nose vs Dave->opp line; small = Dave tracking opp)
  oa = opp aspect  (deg, opp nose vs opp->Dave line;    small = opp tracking Dave)
  rng = range m, cl = closure m/s, spd = m/s, alt = m, turn/oturn = deg/s,
  prate = pitch rate deg/s, droll = roll rate deg/s, firing = bool.
Verdicts are ADVISORY: they encode doctrine, not ground truth about the pilot.
"""
KT = 0.5144
G = 9.81
VC = 220.0          # corner speed m/s (generic floor; T16 opt ~237 m/s / 460 kt)
FT = 3.28084        # m -> ft
# Per-jet sustained peak speed (m/s) from sim_curves peaks. APPROXIMATE — Dave extrapolated
# these from a single-altitude in-game energy-diagram screenshot; a starting point, not definitive.
# Keyed by .vri players[].vehicle: 0=T15 Excalibur (540kt), 1=T16 Falchion (460kt), 2=T18 Cutlass (445kt).
# Dave flies T16 (244/247 replays) + T18 (3); never T15. (entityType is the TEAM, not the jet.)
JET_PEAK_MS = {0: 540 * KT, 1: 460 * KT, 2: 445 * KT}
JET_DEFAULT_PEAK = 460 * KT   # T16 fallback when jet unknown
PEAK_JET_NAME = {540: 'T15 Excalibur', 460: 'T16 Falchion', 445: 'T18 Cutlass'}  # jet name by resolved peak (reverse of JET_PEAK_MS)


def es(alt, spd):
    """Specific energy proxy (height + kinetic), m. [AT-38B ch3 / Shaw energy]"""
    return alt + spd * spd / (2 * G)


def _m(fs, k):
    return sum(x[k] for x in fs) / len(fs) if fs else 0.0


# ---------------------------------------------------------------- segment rules
def segment_doctrine(reg, fs, avg, ctx):
    """Return list of annotation strings for one regime segment. ctx: dict with
    D,O (Track), dmg, dave_eid, ts, te, opp_spd, opp_alt."""
    ann = []
    D, O = ctx['D'], ctx['O']
    dmg, dave_eid = ctx['dmg'], ctx['dave_eid']
    ts, te = ctx['ts'], ctx['te']
    spd, alt, rng = avg('spd'), avg('alt'), avg('rng')
    da, oa = avg('da'), avg('oa')
    aa, hca, closure = avg('aa'), avg('hca'), avg('closure')   # v3 §2.1 true-angle features
    turn, oturn, prate = avg('turn'), avg('oturn'), avg('prate')
    dave_hit = any(t for tgt, tl in dmg.items() if tgt == dave_eid for t in tl if ts - .5 <= t <= te + .5)
    opp_hit = any(t for tgt, tl in dmg.items() if tgt != dave_eid for t in tl if ts - .5 <= t <= te + .5)
    nfire = sum(1 for x in fs if x.get('dave_firing', x['firing']))

    dave_es = es(alt, spd)
    opp_es = es(ctx['opp_alt'], ctx['opp_spd'])
    es_delta = dave_es - opp_es

    # --- 1. Energy state (regime-specific; sustained-peak speed from sim-curves, NOT generic corner) ---
    # 2-circle = RATE fight: below sustained-peak speed you lose the turn contest.
    # 1-circle / flat scissors / tail chase = RADIUS fight won SLOW: flag HIGH speed (big radius), not low.
    # (old 'TURN' in reg also matched 'VERTICAL/Oblique TURN' -> now explicit; old generic VC=220
    #  below-corner ERROR contradicted Shaw p161/p109: 1C & flat scissors are won slow.)
    sustained_peak = ctx.get('jet_peak', JET_DEFAULT_PEAK)   # per-jet (approx); ctx supplies Dave's jet peak
    is_2c = '2-CIRCLE' in reg
    is_1c_flat = ('1-CIRCLE' in reg) or ('FLAT SCISSORS' in reg) or (reg == 'TAIL CHASE')
    if is_2c and spd < sustained_peak * 0.95:   # 5% margin: don't warn when essentially AT peak (453 vs 461kt)
        jet_name = PEAK_JET_NAME.get(round(sustained_peak / KT), 'T16 Falchion')
        ann.append(f"WARNING: 2-circle is a RATE fight — at {spd/KT:.0f}kt you're below your {jet_name}'s sustained peak (~{sustained_peak/KT:.0f}kt); you'll lose the sustained-turn contest. [sim-curves]")
    if is_1c_flat and spd > sustained_peak * 1.15:
        ann.append(f"NOTE: 1-circle/flat scissors is won SLOW (smallest radius) — at {spd/KT:.0f}kt you're fast = large radius; slow to convert. [Shaw p161]")
    if es_delta < -80 and ('TURN' in reg or 'CIRCLE' in reg):
        ann.append(f"WARNING: energy disadvantage (Es {es_delta:+.0f}m vs opp) — he can out-climb/out-run you; "
                   f"don't out-turn a jet with more energy. [AT-38B ch3 Es]")
    if es_delta > 120 and ('TRANSIT' in reg or 'DISENGAGE' in reg):
        ann.append(f"OK: energy advantage (Es {es_delta:+.0f}m) — you can dictate whether to engage or break. [AT-38B ch3]")

    # --- 2. Tail presented / defensive geometry (AT-38B p66-68) ---
    # "presented tail" = bandit BEHIND you (da>90: opp off your nose plane) AND tracking you (oa<45).
    # Not merely "opp pointing at you" — in a head-on/2-circle both nose each other; that's not a tail presentation.
    if da > 90 and oa < 45 and rng < 2500:
        ann.append(f"WARNING: bandit behind you at 5-7 o'clock and tracking (da={da:.0f}/oa={oa:.0f}deg, rng={rng:.0f}m) — "
                   f"worst-case defensive geometry. Hard-turn to rotate the vulnerable cone; reverse only on high LOS rate. [AT-38B p68/p70]")
    if dave_hit and da > 90 and oa < 45:
        ann.append("ERROR: hit while being tracked from behind — you presented your tail. "
                   "REC: break/defensive-turn earlier; don't stay in his cone. [AT-38B ch5]")

    # --- 3. Pursuit curve / gun validity (AT-38B p28) ---
    # da = Dave's aspect (nose-vs-LOS) = the lead angle the gun needs. Realistic gun lead ~10-15°.
    # (old labels wrong: da<25&oa<25 is a head-on not "pure pursuit both sides"; da>60 is outside
    #  the solution not "high deflection"; oa>90 is opp aspect, not "lag" — dropped the oa clause.)
    if reg == 'GUN ENGAGEMENT' and nfire > 0:
        if aa < 30:
            ann.append(f"Gun: near-pure pursuit (AA={aa:.0f}°) — first valid solution wins; fire early, break after your shot. [AT-38B 4-11]")
        elif aa <= 120:
            lead = ('your nose offset matches the required lead' if abs(da - hca) <= 15 else
                    ('you are UNDER-leading — push the nose across toward the angle-off' if da < hca
                     else 'you are OVER-leading — relax back toward the angle-off'))
            ann.append(f"Gun: deflection shot (AA={aa:.0f}°, HCA={hca:.0f}°) — {lead}; a boresight/pure-pursuit aim won't connect. [AT-38B 4-11]")
        else:
            ann.append(f"Gun: high-aspect snapshot (AA={aa:.0f}°) — outside an easy solution; needs big lead or reposition to a better angle. [AT-38B 8-4]")

    # --- 4. Rule of 45s (AT-38B p51) ---
    if aa < 90 and da < 45 and closure > 25 * KT and (spd > 450 * KT or (aa > 45 and rng < 4500 / FT)):
        ann.append(f"Rule of 45s: attacking at {spd/KT:.0f}kt / {rng*FT:.0f}ft, ATA {da:.0f}° / bandit AA {aa:.0f}°, closing {closure/KT:.0f}kt — "
                   "excess-overtake geometry; terminate the acceleration maneuver to avoid a 3-9 overshoot. [AT-38B 4-2]")

    # --- 5. Scissors energy (AT-38B p74 / Shaw) ---
    if 'SCISSORS' in reg:
        if spd < 160 * KT:
            ann.append(f"ERROR: scissors at {spd/KT:.0f}kt — below the 160kt stall-protection margin; control authority is degraded. "
                       "Unload and rebuild speed before re-engaging. [AT-38B 8-1]")
        elif reg == 'FLAT SCISSORS' and spd > ctx['opp_spd'] and closure > 0:
            ann.append(f"WARNING: flat-scissors overshoot risk — {(spd-ctx['opp_spd'])/KT:.0f}kt faster than bandit with {closure/KT:.0f}kt closure; "
                       "staying fast and low risks overtaking into his 6. Bleed speed or reverse turn direction. [Shaw 82-84]")
        elif nfire > 0 and not opp_hit:
            ann.append("Scissors: you had the early gun window (energy + separation) — take it before the energy decays. [AT-38B p74]")

    # --- 6. Vertical / energy payoff (AT-38B p42 Ps) ---
    if 'VERTICAL' in reg and prate > 8 and spd < VC:
        ann.append(f"ERROR: climbing at {prate:+.0f}deg/s while decaying to {spd:.0f}m/s — Ps=dh/dt+(V/g)dV/dt (specific power: climb rate + accel term) says a climb "
                   "without thrust payoff bleeds Es; transition to vertical only to trade space, not to stall. [AT-38B p42]")

    # --- 7. Gun solution miss (existing, sharpened) ---
    if reg == 'GUN ENGAGEMENT' and nfire > 0 and not opp_hit:
        ann.append(f"ERROR: {nfire} firing windows, no opp damage — aiming/lead error at rng {rng*FT:.0f}ft, ATA {da:.0f}°/AA {aa:.0f}°. "
                   "Tracers without hits = correction needed, not more trigger. [Shaw gunnery]")
    if reg == 'GUN ENGAGEMENT' and dave_hit and not opp_hit:
        ann.append("ERROR: lost the gun exchange — you were the turning target. Use vertical dispersion, not a flat turn fight. [AT-38B ch5]")

    # --- 8. Hit while winning the turn (existing) ---
    if ('TURN' in reg or 'CIRCLE' in reg) and dave_hit and not opp_hit and es_delta > 0:
        ann.append("ERROR: hit while energy-advantaged in the turn — you presented your tail anyway. "
                   "If you can't out-rate him, don't out-turn him; go vertical or break. [Shaw ch2]")
    return ann


# ---------------------------------------------------------- transition verdict
def transition_verdict(prev_reg, new_reg, cause_feats, ctx):
    """Verdict on a regime transition: was the flight-regime change doctrinally sound?
    cause_feats: (before_fs, after_fs). Returns a short verdict string or ''."""
    fb, fa = cause_feats
    def m(fs, k): return _m(fs, k)
    dspd = m(fa, 'spd') - m(fb, 'spd')
    drng = m(fa, 'rng') - m(fb, 'rng')
    dalt = m(fa, 'alt') - m(fb, 'alt')
    spd = m(fa, 'spd'); rng = m(fa, 'rng')
    dave_es = es(m(fa, 'alt'), spd); opp_es = es(ctx['opp_alt'], ctx['opp_spd'])
    losing = dave_es < opp_es - 60

    # Extension is the ENERGY-ADVANTAGED fighter's tool (Shaw p144/p181): break contact on
    # YOUR terms. Old verdict had this INVERTED (called an advantaged breakoff "questionable"
    # and a disadvantaged one "correct").
    if 'TRANSIT' in new_reg or 'DISENGAGE' in new_reg:
        if drng > 400 and not losing:
            return "VERDICT: CORRECT disengagement — you held the energy/speed advantage, so extending to break is the advantaged fighter's tool (extend, pitch back by design). [Shaw p144/p181]"
        if drng > 400 and losing:
            return "VERDICT: QUESTIONABLE — you broke off while energy-DISadvantaged; extension is the advantaged fighter's tool, so running here can get you caught. [Shaw]"
    # entering vertical while bleeding = suspect
    if 'VERTICAL' in new_reg and dspd < -10:
        return "VERDICT: SUSPECT — transitioned to vertical while bleeding speed; without an energy payoff this gifts height/position. [AT-38B p42]"
    # entering turn fight below corner = suspect
    if ('TURN' in new_reg or 'CIRCLE' in new_reg) and spd < VC:
        return "VERDICT: SUSPECT — entered a turning fight below corner speed; you'll lose the sustained-turn contest. [Shaw ch2]"
    # gun engagement acquired
    if 'GUN' in new_reg:
        return "VERDICT: transitioned into a gun solution — verify lead/aspect before committing (Rule of 45s if fast/close). [AT-38B p28/p51]"
    return ""

# --- Doctrine knowledge base (Shaw + AT-38B), cited — teaching-app commentary source ---
import json, os
_KB = None
def load_kb():
    global _KB
    if _KB is None:
        p = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'doctrine_kb.json')
        try: _KB = json.load(open(p))
        except Exception: _KB = {}
    return _KB

# regime -> KB topics for step-by-step commentary
REGIME_TOPICS = {'HEAD-ON': ['merge_tactics', 'closure', 'geometry_angles'],
 '2-CIRCLE': ['two_circle', 'energy_management', 'geometry_angles'],
 '1-CIRCLE': ['one_circle', 'energy_management'],
 'TAIL CHASE': ['one_circle', 'geometry_angles'],
 'SCISSORS': ['scissors', 'roll_scissors', 'energy_management'],
 'VERTICAL': ['energy_management', 'extension', 'geometry_angles'],
 'GUN ENGAGEMENT': ['gunnery', 'high_angle_gun', 'pursuit_curves'],
 'TRANSIT': ['closure', 'geometry_angles', 'aggression']}
def commentary(regime, max_per_topic=2):
    """Cited doctrine passages for a regime — the teaching app's commentary source.
    Matches topic keys as SUBSTRINGS of the regime label, so '2-CIRCLE TURN' hits
    key '2-CIRCLE', 'ROLLING SCISSORS' hits 'SCISSORS', etc."""
    kb = load_kb(); out = []; seen = set()
    topics = []
    rl = regime.lower()
    for key, tl in REGIME_TOPICS.items():
        if key.lower() in rl:
            topics.extend(tl)
    for topic in topics:
        for h in kb.get(topic, [])[:max_per_topic]:
            k = h['text'][:50].lower()
            if k in seen: continue
            seen.add(k); out.append(h)
    return out