#!/usr/bin/env python3
"""VFM full-replay tactical review engine.

Parses .vrb telemetry -> per-sample flight features -> relative geometry ->
tactical phase segmentation -> doctrine rule evaluation -> timestamped review.

Doctrine rules v1 are standard BFM (BoB/Shaw/PX-derived); Dave's fighter
manual PDFs will refine/replace them.
"""
import sys, json, math, struct
# no sys.path hack — vrb_parser resolves from this script's own directory
from vrb_parser import parse

G = 9.81

def unpack_q(qi):
    b = struct.pack('<i', qi)
    return [x/127.0 for x in struct.unpack('<4b', b)]

def q_to_euler(q):
    """q=(x,y,z,w) -> (heading, pitch, roll) radians, aerospace ZYX."""
    x, y, z, w = q
    fx = 2*(x*z + w*y); fy = 2*(y*z - w*x); fz = 1 - 2*(x*x + y*y)
    pitch = math.asin(max(-1, min(1, fy)))
    heading = math.atan2(fx, fz)
    ux = 2*(x*y - w*z); uy = 1 - 2*(x*x + z*z); uz = 2*(y*z + w*x)
    roll = math.atan2(ux, uy)
    return heading, pitch, roll

def wrap(a):
    while a > math.pi: a -= 2*math.pi
    while a < -math.pi: a += 2*math.pi
    return a

class Track:
    def __init__(self, eid, label, kfs):
        self.eid, self.label, self.kfs = eid, label, kfs
        self.n = len(kfs)
        self.t = [k[0] for k in kfs]
        self.pos = [k[1] for k in kfs]
        self.vel = [k[2] for k in kfs]
        self.spd = [math.sqrt(sum(v*v for v in k[2])) for k in kfs]
        self.euler = [q_to_euler(k[3]) for k in kfs]
        self.turn = [0.0]*self.n
        self.pitch_rate = [0.0]*self.n
        self.g = [0.0]*self.n
        self.sep = [0.0]*self.n
        self.fprate = [0.0]*self.n      # flight-path turn rate |v×a|/|v|^2 (deg/s) — no attitude singularity
        self.center = [None]*self.n     # turn centre (x,y,z) = pos + (|v|^2/|a_perp|)*a_perp_hat
        self.valid = [True]*self.n      # False across gap/teleport cuts (never difference across)
        for i in range(self.n):
            if 0 < i < self.n-1:
                dt = self.t[i+1] - self.t[i-1]
                # kinematic cut detection: gap (>1s) either side, or teleport (|dpos|>3|v|dt)
                pre = self.t[i] - self.t[i-1]; post = self.t[i+1] - self.t[i]
                cut = pre > 1.0 or post > 1.0
                if i > 0 and pre > 0 and math.dist(self.pos[i], self.pos[i-1]) > 3.0*self.spd[i-1]*pre:
                    cut = True
                if i < self.n-1 and post > 0 and math.dist(self.pos[i+1], self.pos[i]) > 3.0*self.spd[i]*post:
                    cut = True
                if cut:
                    self.valid[i] = False
                if dt > 0 and self.valid[i]:
                    dh = wrap(self.euler[i+1][0] - self.euler[i-1][0])
                    dp = wrap(self.euler[i+1][1] - self.euler[i-1][1])
                    # pitch-gate: euler heading unstable near +/-90 pitch;
                    # jump-filter: skip if neighbor rotation > 60 deg (teleport/artifact)
                    qs = self.kfs
                    dot = sum(a*b for a, b in zip(qs[i-1][3], qs[i+1][3]))
                    ang = 2*math.acos(min(1.0, abs(dot)))
                    pitch_ok = abs(self.euler[i][1]) < math.radians(60)
                    self.turn[i] = (math.degrees(dh)/dt) if (pitch_ok and ang < math.radians(60)) else None
                    self.pitch_rate[i] = math.degrees(dp)/dt
                    ax = [(self.vel[i+1][j]-self.vel[i-1][j])/dt for j in range(3)]
                    amag = math.sqrt(sum(a*a for a in ax))
                    self.g[i] = amag/G
                    at = sum(ax[j]*self.vel[i][j] for j in range(3))/max(self.spd[i],1)
                    # Ps (specific excess power) = dh/dt + (V/g)*dV/dt = climb rate + kinetic term.
                    self.sep[i] = self.vel[i][1] + self.spd[i]*at/G
                    # flight-path turn rate |v×a|/|v|^2 = |a_perp|/|v| (deg/s) — singularity-free,
                    # matches circle-sim sustained curves, works in oblique planes
                    v = self.vel[i]; sp = max(self.spd[i], 1e-6)
                    vh = [x/sp for x in v]
                    adota = sum(ax[j]*vh[j] for j in range(3))
                    a_perp = [ax[j] - adota*vh[j] for j in range(3)]
                    aperp = math.sqrt(sum(x*x for x in a_perp))
                    self.fprate[i] = math.degrees(aperp/sp)
                    # turn centre = pos + (|v|^2/|a_perp|)*a_perp_hat (needs real perp accel)
                    if aperp > 1e-3:
                        R = (sp*sp)/aperp
                        self.center[i] = tuple(self.pos[i][j] + R*(a_perp[j]/aperp) for j in range(3))
            else:
                src = min(i+1, self.n-1)
                self.g[i] = self.g[src] if src < self.n else 0
                self.turn[i] = self.turn[src] if src < self.n else 0
                self.sep[i] = self.sep[src] if src < self.n else 0
                self.pitch_rate[i] = self.pitch_rate[src] if src < self.n else 0
                self.fprate[i] = self.fprate[src] if src < self.n else 0

    def at(self, t):
        return min(range(self.n), key=lambda k: abs(self.t[k]-t))
