#!/usr/bin/env python3
"""VFM regime engine: segment replay at every flight-regime change, describe each
segment with technical data, classify into Shaw BFM maneuvers, flag doctrine errors.

Doctrine grounded in R. Shaw, 'Fighter Combat: Tactics and Maneuvering' ch.2
(Basic Fighter Maneuvers) + sustained/instantaneous turn appendix.
"""
import sys, os, json, math, struct, glob, bisect
# NOTE: no sys.path hack — modules resolve from this script's own directory
# (workspace/vfm-replay). The old insert(0, scratch) shadowed the fixed parser.
from vrb_parser import parse
from review import Track, q_to_euler, wrap, G
import doctrine

KT = 0.5144  # knots -> m/s
REPLAYS = os.environ.get('VFM_REPLAYS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'Replays')

# ---------- feature window ----------
def window_features(D, O, i, j, bullets, dave_eid=None, win_s=1.5):
    """Aggregate features over a ~win_s window centered on keyframe indices i,j."""
    n = D.n
    lo = max(0, i-3); hi = min(n, i+4)
    spds = [D.spd[k] for k in range(lo,hi)]
    alts = [D.pos[k][1] for k in range(lo,hi)]
    # geometry at center
    dp = [O.pos[j][k]-D.pos[i][k] for k in range(3)]
    rng = math.sqrt(sum(x*x for x in dp))
    # roll rate (from euler roll)
    def roll_rate(T, k):
        if k<=0 or k>=T.n-1: return 0.0
        dt = T.t[k+1]-T.t[k-1]
        return math.degrees(wrap(T.euler[k+1][2]-T.euler[k-1][2]))/dt if dt>0 else 0.0
    droll = roll_rate(D, i)
    prate = D.pitch_rate[i] if D.pitch_rate[i] is not None else 0
    turn = D.turn[i] if D.turn[i] is not None else 0
    oturn = O.turn[j] if O.turn[j] is not None else 0
    # aspect
    def fwd(q): return (2*(q[0]*q[2]+q[3]*q[1]), 2*(q[1]*q[2]-q[3]*q[0]), 1-2*(q[0]**2+q[1]**2))
    if rng > 1:
        u = [x/rng for x in dp]
        dfx,dfy,dfz = fwd(D.kfs[i][3]); da = math.degrees(math.acos(max(-1,min(1,dfx*u[0]+dfy*u[1]+dfz*u[2]))))
        ofx,ofy,ofz = fwd(O.kfs[j][3]); tu=[-x for x in u]; oa = math.degrees(math.acos(max(-1,min(1,ofx*tu[0]+ofy*tu[1]+ofz*tu[2]))))
        aa = 180.0 - oa   # USAF aspect angle: 0 = dead six, 90 = beam, 180 = head-on (v3 §2.1)
        hca = math.degrees(math.acos(max(-1,min(1,dfx*ofx+dfy*ofy+dfz*ofz))))   # heading-crossing angle (angle-off)
        def vel(T, k):
            a, b = max(0, k-1), min(T.n-1, k+1); dt = T.t[b]-T.t[a]
            return [(T.pos[b][c]-T.pos[a][c])/dt for c in range(3)] if dt > 0 else [0.0,0.0,0.0]
        vD, vO = vel(D, i), vel(O, j)
        closure = -((vO[0]-vD[0])*u[0] + (vO[1]-vD[1])*u[1] + (vO[2]-vD[2])*u[2])   # + = closing
    else: da=oa=aa=hca=closure=0.0
    firing = any(abs(b['t']-D.t[i])<1.0 for b in bullets)
    # Dave-attributed firing (bullets tagged with 'shooter' in run()) — gun/miss rules
    # MUST use this, not 'firing' (any bullet), or opponent fire reads as Dave's miss.
    dave_firing = (firing if dave_eid is None else
                   any(b.get('shooter')==dave_eid and abs(b['t']-D.t[i])<1.0 for b in bullets))
    cD = D.center[i] if i < len(D.center) else None
    cO = O.center[j] if j < len(O.center) else None
    csep = math.dist(cD, cO) if (cD is not None and cO is not None) else None
    return {'t':D.t[i],'rng':rng,'da':da,'oa':oa,'aa':aa,'hca':hca,'closure':closure,'spd':sum(spds)/len(spds),'alt':sum(alts)/len(alts),
            'droll':droll,'prate':prate,'turn':turn,'oturn':oturn,'firing':firing,'dave_firing':dave_firing,
            'centre_sep':csep,'fpr':D.fprate[i],'ofpr':O.fprate[j]}

def classify(f, prev_roll_sign):
    """Shaw BFM maneuver classification from window features."""
    rng, da, oa, cl = f['rng'], f['da'], f['oa'], f.get('cl',0)
    if rng > 3000:
        return 'DISENGAGE/TRANSIT'
    if f.get('dave_firing', f['firing']):
        return 'GUN ENGAGEMENT'
    if da < 40 and oa < 40:
        return 'HEAD-ON'
    # scissors: roll reversals + yaw
    if rng < 1200 and abs(f['droll']) > 20 and abs(f['turn']) > 5:   # v3 §2.2: scissors is a CLOSE-range fight (was unbounded to 3000m)
        return 'ROLLING SCISSORS' if prev_roll_sign != 0 else 'FLAT SCISSORS'
    # vertical: sustained pitch rate
    if abs(f['prate']) > 8:
        return 'VERTICAL/Oblique TURN'
    # turn fight — discriminator is TURN-CENTRE SEPARATION (frontier consult + synthetic
    # test: turn SENSE alone is AMBIGUOUS — both signs occur in 1C and 2C).
    #   separate centres -> 2-CIRCLE; coincident + opposite sense -> 1-CIRCLE;
    #   coincident + same sense -> TAIL CHASE (offensive/defensive by ATA/AA downstream).
    if rng < 1800:
        csep = f.get('centre_sep')
        same = (f['turn']*f['oturn']) > 0
        # not a turn fight if neither is actually turning (close-range level = transit,
        # and near-level flight inflates turn radius -> bogus centre separation)
        if f.get('fpr', 0) < 3 and f.get('ofpr', 0) < 3:
            return 'TRANSIT'
        if csep is not None:
            if csep >= 250:
                return '2-CIRCLE (separate centres)'
            if same and abs(f['turn']) > 3:
                return 'TAIL CHASE'
            return '1-CIRCLE (shared centre)'
        # no centre data (invalid / low perp-accel) -> interim sense fallback, UNRELIABLE
        if same and abs(f['turn']) > 3:
            return '2-CIRCLE TURN'
        if abs(f['turn']) > abs(f['oturn']) + 3:
            return '1-CIRCLE (inside)'
        if abs(f['oturn']) > abs(f['turn']) + 3:
            return '1-CIRCLE (opp inside)'
        return 'TURN (even)'
    return 'TRANSIT'

def roll_sign(f):
    return 1 if f['droll'] > 5 else (-1 if f['droll'] < -5 else 0)

def transition_cause(fb, fa):
    """Explain WHY the regime flipped at a boundary: dominant energy/geometry/state change.
    Source-independent physics layer (verdict/doctrine added separately)."""
    def m(fs, k): return sum(x[k] for x in fs) / len(fs)
    keys = ['rng', 'spd', 'alt', 'da', 'oa', 'turn', 'oturn', 'prate', 'droll']
    d = {k: m(fa, k) - m(fb, k) for k in keys}
    fire_on = any(x.get('dave_firing',x['firing']) for x in fa) and not any(x.get('dave_firing',x['firing']) for x in fb)
    fire_off = any(x.get('dave_firing',x['firing']) for x in fb) and not any(x.get('dave_firing',x['firing']) for x in fa)
    causes = []
    if abs(d['rng']) > 400:
        causes.append(f"range {'opened' if d['rng'] > 0 else 'closed'} {abs(d['rng']):.0f}m")
    if abs(d['spd']) > 15:
        causes.append(f"speed {'gained' if d['spd'] > 0 else 'bled'} {abs(d['spd']):.0f}m/s")
    if abs(d['alt']) > 150:
        causes.append(f"altitude {'climbed' if d['alt'] > 0 else 'descended'} {abs(d['alt']):.0f}m")
    if abs(d['oa']) > 30:
        causes.append(f"opp aspect shifted {d['oa']:+.0f}deg")
    if abs(d['oturn']) > 8:
        causes.append(f"opp turn rate {d['oturn']:+.0f}deg/s")
    if fire_on: causes.append("gun solution acquired")
    if fire_off: causes.append("gun solution lost / fire stopped")
    if not causes:
        causes.append("marginal reclassification (geometry near a threshold)")
    return "; ".join(causes[:3])

def run(vrb, dave_name='dave'):
    res = parse(vrb, verbose=False)
    labels = {tr['eid']: tr['meta'][1] for tr in res['tracks'] if tr['meta']}
    tracks = {tr['eid']: Track(tr['eid'], tr['meta'][1] if tr['meta'] else str(tr['eid']), tr['kfs']) for tr in res['tracks']}
    dave_eid = next((e for e,l in labels.items() if l.lower()==dave_name), None)
    if dave_eid is None:
        return "ERROR: entities not identified"
    D = tracks[dave_eid]
    # Per-jet sustained peak from the .vri players[].vehicle (0=T15,1=T16,2=T18) — NOT the .vrb
    # entityType, which is the TEAM (Dave+opp always differ; Dave vehicle = T16 x244, T18 x3, T15 x0).
    # Approximate: sim-curves extrapolated from a single-altitude screenshot; a starting point.
    import json
    jet_peak = doctrine.JET_DEFAULT_PEAK
    try:
        vri_path = (vrb[:-4] if vrb.endswith('.vrb') else vrb) + '.vri'
        if os.path.exists(vri_path):
            vd = json.load(open(vri_path))
            dv = next((p.get('vehicle') for p in vd.get('players', [])
                       if str(p.get('name', '')).strip().lower() == dave_name), None)
            if dv is not None:
                jet_peak = doctrine.JET_PEAK_MS.get(dv, doctrine.JET_DEFAULT_PEAK)
    except Exception:
        pass
    # Opponent = the non-Dave track that actually engages Dave (smallest closest-approach),
    # NOT merely the first non-Dave track (wrong in multi-aircraft replays).
    others = [e for e in tracks if e != dave_eid]
    if not others:
        return "ERROR: entities not identified"
    def _min_dist(eid):
        O2 = tracks[eid]; best = 1e18
        for i in range(0, D.n, 4):
            j = O2.at(D.t[i]); best = min(best, math.dist(D.pos[i], O2.pos[j]))
        return best
    opp_eid = min(others, key=_min_dist)
    O = tracks[opp_eid]
    # Bullet attribution: BulletEvent carries NO shooter field, so infer it —
    # each bullet's origin is nearest to the aircraft that fired it.
    bullets = [e for e in res['events'] if e['tidx']==3]
    for b in bullets:
        di = D.at(b['t']); oi = O.at(b['t'])
        b['shooter'] = dave_eid if math.dist(b['pos'], D.pos[di]) <= math.dist(b['pos'], O.pos[oi]) else opp_eid
    dmg = {}
    for e in res['events']:
        if e['tidx']==5: dmg.setdefault(e['targetId'],[]).append(e['t'])

    out = [f"=== REGIME REVIEW: {os.path.basename(vrb)} ===",
           f"{D.label} vs {O.label} | {D.n}/{O.n} kfs | t={max(D.t[-1],O.t[-1]):.0f}s",
           ""]
    # segment
    segs = []  # (start_t, end_t, regime, feats[])
    cur = None; prev_rs = 0
    i = 0
    # HARD BOUNDARY at death: an aircraft's track ends when it is killed, so cap the
    # timeline at the shorter track end — never classify against a dead opponent's stale
    # last keyframe (frontier consult: "at() must return invalid for a dead opponent").
    o_end = O.t[-1] if O.n else D.t[-1]
    # HYSTERESIS: a candidate regime must persist HYST frames (~0.66s each) before the
    # switch commits — suppresses threshold chatter (2C<->TRANSIT marginal flips) while
    # preserving sustained, real maneuver changes.
    HYST = 3
    pend = None; pend_n = 0
    while i < D.n and D.t[i] <= o_end:
        j = O.at(D.t[i])
        f = window_features(D, O, i, j, bullets, dave_eid=dave_eid)
        # closure
        if i>0:
            dt = D.t[i]-D.t[i-1]
            if dt>0:
                r2 = math.dist(D.pos[i-1], O.pos[max(0,j-1)])
                f['cl'] = (r2-f['rng'])/dt
        reg = classify(f, prev_rs)
        rs = roll_sign(f) if 'SCI' in reg else 0
        if cur is None:
            cur = [D.t[i], D.t[i], reg, [f]]
        elif reg == cur[2]:
            cur[1] = D.t[i]; cur[3].append(f); pend = None; pend_n = 0   # stable: reset pending
        elif reg == pend:
            pend_n += 1
            if pend_n >= HYST:                       # candidate persisted -> commit switch
                segs.append(cur); cur = [D.t[i], D.t[i], reg, [f]]; pend = None; pend_n = 0
            else:
                cur[1] = D.t[i]; cur[3].append(f)   # hold old regime meanwhile
        else:
            pend = reg; pend_n = 1; cur[1] = D.t[i]; cur[3].append(f)   # new candidate, hold old
        prev_rs = rs
        i += 3  # ~0.66s steps
    if cur: segs.append(cur)

    # kill chatter + holes: fold any segment shorter than MIN_SEG into the previous one.
    # (old merge only joined SAME-regime neighbours, but consecutive segs ALWAYS differ in
    #  regime — the loop above already merged those — so it was a no-op; and the <1.0s drop
    #  below left timeline holes. Folding removes both.)
    MIN_SEG = 2.5
    merged = []
    for s in segs:
        if s[1]-s[0] < MIN_SEG and merged:
            merged[-1][1] = s[1]; merged[-1][3] += s[3]   # fold short seg into previous (no hole)
        else:
            merged.append(s)

    out.append("--- REGIME TIMELINE (flight changes annotated) ---")
    prev_fs = None; prev_reg = None
    for (ts, te, reg, fs) in merged:
        if te-ts < 1.0: continue
        # Opponent energy reference = segment AVERAGE over [ts,te] — matches Dave's segment-avg
        # es reference. (Was a midpoint point-sample O.at(tm): inconsistent like-for-like, and it
        # flipped ~10% of marginal energy lessons vs a consistent both-average reference.)
        lo = bisect.bisect_left(O.t, ts); hi = bisect.bisect_right(O.t, te)
        if hi <= lo:                      # no opp kf inside (degenerate) -> nearest single kf
            oi = O.at((ts + te) / 2); lo, hi = oi, oi + 1
        opp_spd = sum(O.spd[k] for k in range(lo, hi)) / (hi - lo)
        opp_alt = sum(O.pos[k][1] for k in range(lo, hi)) / (hi - lo)
        ctx = {'D': D, 'O': O, 'dmg': dmg, 'dave_eid': dave_eid, 'ts': ts, 'te': te,
               'opp_spd': opp_spd, 'opp_alt': opp_alt, 'jet_peak': jet_peak}
        if prev_fs is not None and reg != prev_reg:
            out.append(f"  -> TRANSITION {prev_reg} => {reg} @ {ts:.1f}s: {transition_cause(prev_fs[-3:], fs[:3])}")
            v = doctrine.transition_verdict(prev_reg, reg, (prev_fs[-3:], fs[:3]), ctx)
            if v:
                out.append(f"      {v}")
        avg = lambda k: sum(x[k] for x in fs)/len(fs)
        out.append(f"  [{ts:6.1f}-{te:6.1f}s | {te-ts:4.1f}s] {reg}")
        out.append(f"      spd={avg('spd'):.0f}m/s({avg('spd')/KT:.0f}kt) alt={avg('alt'):.0f}m rng={avg('rng'):.0f}m "
                   f"aspect={avg('da'):.0f}/{avg('oa'):.0f} turn={avg('turn'):+.1f} oturn={avg('oturn'):+.1f} "
                   f"pr={avg('prate'):+.1f} roll={avg('droll'):+.0f}")
        # doctrine annotations (Shaw + AT-38B + No Guts No Glory)
        for a in doctrine.segment_doctrine(reg, fs, avg, ctx):
            out.append(f"      >> {a}")
        # ATA/AA posture — who holds the tracking solution (da=Dave nose-vs-LOS, oa=opp's)
        ada = avg('da'); aoa = avg('oa')
        dave_has = ada < 40; opp_has = aoa < 40
        if opp_has and not dave_has:
            posture = "DEFENSE — he has the solution on you; break / defensive-turn, don't stay in his cone"
        elif dave_has and not opp_has:
            posture = "OFFENSE — you have the solution on him; press the attack"
        elif dave_has and opp_has:
            posture = "MUTUAL — both tracking; first correct solution wins"
        else:
            posture = "NEUTRAL — neither tracking; reposition to regain an angle"
        out.append(f"      posture: {posture}")
        prev_fs = fs; prev_reg = reg
    return "\n".join(out)

def debrief(vrb):
    """Complete debrief = death/kill reconciliation ledger + maneuver regime timeline."""
    import reconcile
    return (reconcile.format_reconcile(reconcile.reconcile(vrb))
            + "\n\n" + run(vrb))

if __name__ == '__main__':
    vrb = sys.argv[1] if len(sys.argv)>1 else os.path.join(os.environ.get('VFM_REPLAYS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'Replays'), 'replay246.vrb')
    print(debrief(vrb))