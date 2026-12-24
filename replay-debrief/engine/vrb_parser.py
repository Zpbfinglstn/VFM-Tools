#!/usr/bin/env python3
"""VFM .vrb parser — ported from VTReplayConverter (LSantos2003, MIT-ish, community RE of Boundless Dynamics replay format).

Format: whole file = one LZ4 block. After decompress:
  int32 version (=1)
  int32 motionTrackCount
  per track: int32 entityId, int32 entityType, byte hasMeta(>0 -> TrackMetadata{int32 identity, str label}),
             int32 kfCount, keyframes: first = [f32 t, f32x3 pos, f32x3 vel, i32 quat],
             rest = delta: [f32 dt, u8 flags(bit1 pos, bit2 vel, bit4 quat), optional f32x3 dpos, f32x3 dvel, i32 dquat]
  int32 customTrackCount; per: int32 trackId, str kfTypeName, str metaTypeName, int32 kfCount, keyframes (type-specific)
  int32 eventCount; per: u8 typeIdx (0 Motion,1 Event,2 WorldEvent,3 BulletEvent,4 BulletEnd,5 Damage), type-specific payload
EventTypes enum: 0 Explosion, 1 Bullet, 2 Flare, 3 Chaff, 4 BulletHit, 5 Damage
"""
import os
import struct, sys, math

class CustomTrackUnsupported(Exception):
    """Raised when a replay contains custom tracks whose keyframe layout we don't
    know. Typed (not SystemExit) so a caller/UI can catch it and fall back to
    motion-track-only analysis instead of the process dying."""
    pass

def decompress(path):
    import lz4.block
    with open(path, 'rb') as f:
        data = f.read()
    return lz4.block.decompress(data, uncompressed_size=len(data) * 255)

class Reader:
    def __init__(self, data):
        self.d = data; self.p = 0
    def i(self):
        v = struct.unpack_from('<i', self.d, self.p)[0]; self.p += 4; return v
    def f(self):
        v = struct.unpack_from('<f', self.d, self.p)[0]; self.p += 4; return v
    def b(self):
        v = self.d[self.p]; self.p += 1; return v
    def s(self):
        n = self.i(); v = self.d[self.p:self.p+n].decode('utf-8', 'replace'); self.p += n; return v
    def v3(self):
        return (self.f(), self.f(), self.f())
    def eof(self):
        return self.p >= len(self.d)

def quat_int_to_q(qi, mode):
    """Decode packed quaternion int. mode 'i16': 4x int16 LE /32767; 'i8': 4x int8 /127."""
    if mode == 'i16':
        b = struct.pack('<i', qi)
        q = struct.unpack('<4h', b)
        return tuple(x/32767.0 for x in q)
    else:
        b = struct.pack('<i', qi)
        q = struct.unpack('<4b', b)
        return tuple(x/127.0 for x in q)

def parse(path, quat_mode='i8', verbose=True):
    data = decompress(path)
    r = Reader(data)
    ver = r.i()
    assert ver == 1, f"unexpected version {ver}"
    ntrk = r.i()
    tracks = []
    for _ in range(ntrk):
        eid = r.i(); etype = r.i()
        meta = None
        if r.b() > 0:
            ident = r.i(); label = r.s()
            meta = (ident, label)
        nkf = r.i()
        kfs = []
        prev = None  # (t, pos, vel, q_floats, packed_int32)
        for i in range(nkf):
            t = r.f()
            if prev is None:
                pos = r.v3(); vel = r.v3(); packed = r.i()
                q = quat_int_to_q(packed, 'i8')
            else:
                t = t + prev[0]
                fl = r.b()
                dpos = r.v3() if fl & 1 else (0.0, 0.0, 0.0)
                dvel = r.v3() if fl & 2 else (0.0, 0.0, 0.0)
                pos = tuple(p + d for p, d in zip(prev[1], dpos))
                vel = tuple(v + d for v, d in zip(prev[2], dvel))
                if fl & 4:
                    # delta is int32 arithmetic on the PACKED quaternion (cross-byte borrows),
                    # NOT 4 independent int8 component deltas. packed_cur = wrap32(prev + num).
                    num = r.i()
                    packed = ((prev[4] + num + 2**31) % 2**32) - 2**31
                    q = quat_int_to_q(packed, 'i8')
                else:
                    packed = prev[4]; q = prev[3]
            nq = math.sqrt(sum(x*x for x in q)) or 1.0
            q = tuple(x/nq for x in q)
            kfs.append((t, pos, vel, q))
            prev = (t, pos, vel, q, packed)
        tracks.append(dict(eid=eid, etype=etype, meta=meta, kfs=kfs))
    nct = r.i()
    ctracks = []
    for _ in range(nct):
        tid = r.i(); kfname = r.s(); mname = r.s()
        nkf = r.i()
        ctracks.append(dict(tid=tid, kf=kfname, meta=mname, nkf=nkf))
        raise CustomTrackUnsupported(f"custom track type {kfname!r} — keyframe layout needed; motion-track-only analysis available if caller catches this")
    # event track
    events = []
    ne = r.i()
    for _ in range(ne):
        tidx = r.b()
        t = r.f()
        etype = r.b() if tidx != 0 else -1  # MotionKeyframe has no eventType byte
        ev = dict(tidx=tidx, t=t, etype=etype)
        if tidx == 2:   # WorldEvent: fp + quat
            ev['pos'] = r.v3(); ev['qi'] = r.i()
        elif tidx == 3: # BulletEvent (VFM layout): fp, vel, bId, endPt, endVel, endT
            ev['pos'] = r.v3(); ev['vel'] = r.v3(); ev['bid'] = r.i()
            ev['endPos'] = r.v3(); ev['endVel'] = r.v3(); ev['endT'] = r.f()
        elif tidx == 4: # BulletEnd: bId
            ev['bid'] = r.i()
        elif tidx == 5: # Damage: targetId
            ev['targetId'] = r.i()
        events.append(ev)
    return dict(ver=ver, tracks=tracks, ctracks=ctracks, events=events, pos=r.p, total=len(data), data=data, reader=r, nct=nct)

if __name__ == '__main__':
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.environ.get('VFM_REPLAYS') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'Replays'), 'replay1.vrb')
    res = parse(path)
    print(f"version {res['ver']}, {len(res['tracks'])} motion tracks, consumed {res['pos']}/{res['total']} bytes")
    for tr in res['tracks']:
        kfs = tr['kfs']
        print(f"\ntrack eid={tr['eid']} etype={tr['etype']} meta={tr['meta']} kfs={len(kfs)}")
        if kfs:
            t0, pos0, vel0, qi0 = kfs[0]
            t1, pos1, vel1, qi1 = kfs[-1]
            print(f"  t: {t0:.2f} -> {t1:.2f}")
            print(f"  pos0: {tuple(round(x,1) for x in pos0)}")
            print(f"  vel0: {tuple(round(x,1) for x in vel0)}  |v|={sum(x*x for x in vel0)**0.5:.1f}")
            print(f"  posN: {tuple(round(x,1) for x in pos1)}")
            print(f"  quat0 i8: {tuple(round(x,3) for x in quat_int_to_q(qi0,'i8'))}")
    evs = res.get('events', [])
    from collections import Counter
    print(f"\nevents: {len(evs)} consumed={res['pos']}/{res['total']}")
    print("  typeIdx histogram:", dict(Counter(e['tidx'] for e in evs)))
    print("  eventType histogram:", dict(Counter(e['etype'] for e in evs)))
    bullets = [e for e in evs if e['tidx']==3][:3]
    for b in bullets:
        print(f"  bullet t={b['t']:.1f} pos={tuple(round(x,1) for x in b['pos'])} vel={tuple(round(x,1) for x in b['vel'])} bid={b['bid']} end={tuple(round(x,1) for x in b['endPos'])} endT={b['endT']:.1f}")