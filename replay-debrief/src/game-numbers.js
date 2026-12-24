// Every number the coaching takes from the GAME rather than from a manual.
// Measured by tools/measure_numbers.mjs, which holds the exact definitions: run it after adding
// replays. A duel is a replay with exactly two pilots, the same rule that switches coaching on.
// Real-world limits (3,000 ft gun range, 150 KIAS floor, ...) do not apply to VFM, so no
// manual page is ever cited for a value in this file.
export const CORPUS = {
  replays: 256, copies: 3,  // different recordings; copies of one under another name do not count
  duels: 243, pilotReplays: 486,   // both seats of every duel are measured
  bursts: 1084,
  events: 34400,            // recorded bullet events in those duels
  nearestWrong: 1168,       // of them, how many the jet NEAREST the round did not fire
  fullLoads: 8, overLoads: 2,   // lives that fired exactly / more than GUN_LOAD rounds
  eventsPerSecond: 50,      // while the trigger is held
};

// Gun load & rounds-per-event — measured from the owner's in-game video (v1.2.9 HUD cam):
// the counter falls at 100 rounds per second (400, 396, 389, 385, 380, 376, 369, 365 read at
// 20 frames/s) while replays record 50 bullet events per second (CORPUS.eventsPerSecond) —
// ONE bullet event is TWO rounds. The load is an inference: 8 lives stop at exactly 250 events
// = 500 rounds, and only 2 go over (251 and 254). The video itself is not measured by the script.
// Every user-visible rounds count converts events by this.
export const ROUNDS_PER_EVENT = 2;
export const GUN_LOAD = 500;

// Detector thresholds.
export const TH = {
  SHOOTER_FIT_DEG: 10,      // re-attribute a round when the other nose fits this much better
  SHOOTER_MAX_OFF_DEG: 20,  // lobby: nobody's nose this close to the muzzle direction = unknown
  BURST_GAP_S: 0.7,         // trigger released this long = new burst
  GUN_MIN_FT: 500,
  GUN_EFFECTIVE_FT: 5000,   // hit rate per burst holds to here, then halves (EV.range*)
  AIM_DEG: 6,               // nose this close to the computed aim point = a shot was there
  HELD_FIRE_S: 0.8,
  TRACKED_AIM_DEG: 10,      // his nose this close to his aim point when he fires on you
  NOSE_ON_DEG: 45,          // you point at him this closely = head-on exchange, not a defence
  JINK_DEG: 45,             // turn-plane change that separates being hit from not (EV.jink)
  JINK_FROM_S: -0.5, JINK_TO_S: 1.0,   // window around his first round
  SLOW_KT: 350,             // hit rate when shot at doubles below this (EV.slow)
  SLOW_HOLD_S: 5, SLOW_RANGE_FT: 6000,
  REAR_DEG: 60,             // rear quarter: his aspect and your nose both inside this
  REAR_RANGE_FT: 4000,
  OVERTAKE_KT: 50,          // speed excess in his rear quarter (EV.overtake)
  OVERSHOOT_S: 6,
  GROUND_M: 60,             // about 200 ft: damage nobody fired, this low, is the ground
  MERGE_RANGE_M: 1200, MERGE_HCA: 120, MERGE_CLOSURE_MS: 150,
  MERGE_ANGLES: 30,         // angles 4 s after the pass that predict the next hit (EV.angles)
  LEAD_TURN_DPS: 4,
  SPEED_GAP_KT: 30,         // speed difference that decides who gains in a circle (EV.oneCircle)
  RATE_GAP_DPS: 1.5,
  ENERGY_FT: 4000,          // smaller energy gaps show no clear effect (EV.energy, EV.energySmall)
};

// Evidence quoted in the coaching text. pct with its 95% interval (bootstrap over whole
// duels, because events inside one duel are not independent) and n = events. These are links
// seen in the replays, not proof of cause, and the thresholds were chosen on the same replays.
// One pilot flies in every duel; where that could make a figure, the script also prints the
// value with both seats weighted equally (largest difference: oneCircle, 61% instead of 67%).
export const EV = {
  // your burst -> at least one hit, by range at the first round
  rangeClose: { pct: 42, lo: 37, hi: 48, n: 303 },     // under 2,000 ft
  rangeMid: { pct: 33, lo: 29, hi: 37, n: 687 },       // 2,000-5,000 ft
  rangeFar: { pct: 16, lo: 8, hi: 25, n: 94 },         // beyond 5,000 ft
  inRange: { pct: 36, lo: 33, hi: 39, n: 990 },       // everything up to 5,000 ft
  burstSnap: { pct: 22, lo: 17, hi: 26, n: 246 },      // trigger held under 0.25 s, in range
  burstLong: { pct: 58, lo: 51, hi: 64, n: 235 },      // 1 s or longer, in range
  shotTaken: { pct: 50, lo: 46, hi: 54, n: 555 },      // nose on the aim point 0.8 s+, and fired
  headOn: { pct: 42, lo: 35, hi: 50, n: 203 },         // burst at a jet pointing back at you
  // his aimed burst (nose within 10 deg of the aim point) from inside 5,000 ft, you not pointing
  // at him -> you are hit
  noJink: { pct: 39, lo: 35, hi: 44, n: 449 },         // turn plane moved less than 45 deg
  hardPull: { pct: 36, lo: 30, hi: 42, n: 293 },       // of those, pulling 6 G or more
  jink: { pct: 28, lo: 24, hi: 33, n: 313 },           // 45 deg or more
  slow: { pct: 61, lo: 51, hi: 72, n: 113 },           // below 350 kt
  notSlow: { pct: 30, lo: 27, hi: 34, n: 649 },
  // bandit in your rear quarter -> hit within 9 s (n = reversals, and moments every 5 s without one)
  reversed: { pct: 37, lo: 30, hi: 46, n: 139 },
  keptTurning: { pct: 10, lo: 8, hi: 12, n: 1959 },
  moreReversalsWon: { pct: 22, lo: 13, hi: 32, n: 77 },   // duels won by the pilot who did it more
  // in his rear quarter inside 4,000 ft -> you fly out in front within 6 s (moments every 6 s)
  overtake: { pct: 21, lo: 14, hi: 29, n: 113 },       // more than 50 kt faster
  noOvertake: { pct: 3, lo: 2, hi: 4, n: 736 },
  // who lands the next gun hit after that; nobody = not counted
  anglesHeld: { pct: 72, lo: 68, hi: 76, n: 521 },     // 30+ deg better nose position for 5 s
  mergeAngles: { pct: 69, lo: 62, hi: 76, n: 243 },    // 30+ deg better 4 s after the pass
  energy: { pct: 63, lo: 54, hi: 73, n: 134 },         // 4,000 ft+ more energy for 5 s, neutral angles
  energySmall: { pct: 52, lo: 47, hi: 58, n: 332 },    // the same with 1,000-4,000 ft: no clear effect
  leadTurn: { pct: 70, lo: 59, hi: 79, n: 79 },        // turning harder before the pass -> won the angles
  // who gains angles over the next 5 s, neutral start, 30 kt+ speed difference
  oneCircle: { pct: 67, lo: 62, hi: 71, n: 376 },      // the SLOWER jet
  twoCircle: { pct: 56, lo: 54, hi: 58, n: 2040 },     // the FASTER jet
  rate: { pct: 60, lo: 58, hi: 62, n: 2841 },          // the jet turning 1.5+ deg/s faster, two-circle
};

// Best sustained turn: 90th percentile over 3 s windows in which energy stayed constant (n =
// windows). The curves are broad plateaus, not peaks: anywhere in `band` is within 1.5 deg/s of
// the best. The upper ends for the T-15 and T-18 are where the replays run out of such turns.
export const TURN_BAND = {
  0: { name: 'T-15', band: [240, 520], best: 19, n: 1112 },
  1: { name: 'T-16', band: [380, 500], best: 20.2, n: 10948 },
  2: { name: 'T-18', band: [260, 480], best: 19.8, n: 1627 },
};
// Energy gained per second when unloaded (under 2.5 G) at 400-500 kt, ft/s, 75th percentile.
export const UNLOADED_GAIN = { 0: 1180, 1: 890, 2: 730 };
// Median turn radius at 440-480 kt while pulling 4 G or more, mean of the three jets, ft.
export const TURN_RADIUS_FT = 2700;

// The tag shown next to a data-backed claim.
export const seen = e => `VFM replays, n=${e.n.toLocaleString('en-US')}`;
