// COACH — v3 presentation layer (Dave decision 2026-12-14: lift the verbatim mandate for UI
// coaching copy). Rule evaluation stays deterministic in doctrine(-engine); THIS module turns
// engine fact-strings + segment stats into human coaching copy. v8 §3: also the LIVE state
// source (playhead telemetry + advantage meter). Pure module: no DOM; imports are pure
// geometry/state leaves (cockpit geometry, render lerpKf, perspective) — no cycles.
// Display numbers in strict aviation units (kt / ft / deg / deg-s); engine internals stay SI.
import { geometry } from './cockpit.js';
import { lerpKf, tasToIas } from './render.js';
import { getPerspective, rawSideLabels } from './perspective.js';

export const KT = 0.5144;          // m/s -> kt
export const FT = 3.28084;         // m -> ft
const fmt = (x, d = 0) => Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

// ---------------------------------------------------------------- regime naming
export const REGIME_PLAIN = {
  '2-CIRCLE (separate centres)': 'Two-Circle Rate Fight',
  '2-CIRCLE TURN': 'Two-Circle Rate Fight',
  '1-CIRCLE (shared centre)': 'One-Circle Radius Fight',
  '1-CIRCLE (inside)': 'One-Circle Radius Fight',
  '1-CIRCLE (opp inside)': 'One-Circle Radius Fight',
  'TAIL CHASE': 'Tail Chase',
  'TURN (even)': 'Even Turn',
  'FLAT SCISSORS': 'Flat Scissors',
  'ROLLING SCISSORS': 'Rolling Scissors',
  'VERTICAL/Oblique TURN': 'Vertical / Oblique Turn',
  'GUN ENGAGEMENT': 'Gun Engagement',
  'HEAD-ON': 'Head-On Merge',
  'DISENGAGE/TRANSIT': 'Disengage / Transit',
  'TRANSIT': 'Transit',
  // v6 classifier labels
  '2-CIRCLE (rate)': 'Two-Circle Rate Fight',
  '1-CIRCLE (radius)': 'One-Circle Radius Fight',
  'GUN TRACKING': 'Gun Tracking',
  'VERTICAL / ZOOM': 'Vertical / Zoom',
  'MANEUVERING': 'Maneuvering',
  // v7 §2.3 labels
  'OFFENSIVE PURSUIT': 'Offensive Pursuit (On His Tail)',
  'DEFENSIVE BREAK': 'Defensive Survival (Bandit on Your Tail)',
  'OBLIQUE / TRANSITION': 'Transition / Out-of-Plane Turn',
};
export const regimePlain = r => REGIME_PLAIN[r] || r;

const family = reg => /2-CIRCLE/.test(reg) ? '2C'
  : /OFFENSIVE PURSUIT/.test(reg) ? 'OBFM'
  : /DEFENSIVE BREAK/.test(reg) ? 'DBFM'
  : /OBLIQUE/.test(reg) ? 'OBLQ'
  : /1-CIRCLE|TAIL CHASE|^TURN/.test(reg) ? '1C'
  : /ROLLING SCISSORS/.test(reg) ? 'RSCI'   // v16.4 §2: egg coaching splits from flat
  : /FLAT SCISSORS/.test(reg) ? 'FSCI'
  : /SCISSORS/.test(reg) ? 'SCISSORS'
  : /VERTICAL/.test(reg) ? 'VERT'
  : /GUN/.test(reg) ? 'GUN'
  : /HEAD-ON/.test(reg) ? 'HEADON'
  : /MANEUVER/.test(reg) ? 'MANEV' : 'TRANSIT';

// v7 §3: plain-English BFM instructor copy (AT-38B + Shaw grounded) — exact spec text.
const FAMILY_GOAL = {
  '2C': ['Two-Circle Rate Fight',
       "Both jets are turning nose-to-tail in separate circles. Speed drives turn rate here: hold near your jet's best sustained turn speed to swing your nose around faster than he can."],
  '1C': ['One-Circle Radius Fight',
       'Both jets are turning nose-to-nose inside the same tight space. Tighter turn radius wins here: slow down and pull high angle of attack to cut inside his turn.'],
  OBFM: ['Offensive Pursuit (On His Tail)',
       'You are behind the bandit and controlling the fight. Match his turn plane and manage your speed so you can close into gun range without flying past him.'],
  DBFM: ['Defensive Survival (Bandit on Your Tail)',
       "The bandit is behind you and lining up a shot. Turn hard into him to ruin his gun angle and force him to overshoot—don't fly straight or hold a predictable gentle turn."],
  FSCI: ['Flat Scissors',
       "Both jets are crossing back and forth at close range, trying to force the other out in front. Control your forward speed and time your roll reversals—don't stall out or overshoot past his nose."],
  RSCI: ['Rolling Scissors',
       "Both jets are spiraling in vertical/oblique barrel rolls trying to stay behind the other's 3/9 line. Roll canopy-to-canopy on the way up, point your lift vector slightly behind his flight path over the apex, check throttle on the downhill so you don't flush out in front, and keep enough speed at the bottom to carry over the top—or unload out of plane to extend if you hold the energy edge."],
  OBLQ: ['Transition / Out-of-Plane Turn',
       "The two jets are turning in different planes as the fight shifts geometry. Watch where the bandit's nose is moving so you can commit early to either a tight 1-circle or a fast 2-circle fight."],
  VERT: ['Vertical Fight',
       "The fight has pitched steeply up or down. Only pull straight up if you have more speed and energy than the bandit; otherwise you'll run out of airspeed at the top and become an easy target."],
  GUN: ['A gun solution is live.',
        'Verify lead against the angle-off; first valid solution wins - fire early, break after your shot.'],
  HEADON: ['Head-On Merge',
       "You and the bandit are flying straight toward each other. Pick your turn direction just before passing—turn into his turn for a slow 1-circle fight, or away from his turn for a fast 2-circle rate fight—and don't trade head-on gun shots."],
  TRANSIT: ['No decisive maneuver yet.',
            'Use your energy position to dictate whether to engage or to break.'],
  MANEV: ['Only one jet is manoeuvring - no contest geometry yet.',
          'Use the turn to reposition and preserve energy; a solo maneuver wins nothing until a contest forms.'],
};
const POSTURE_SUFFIX = {
  OFFENSE: ' You hold the advantage - press it.',
  DEFENSE: ' You are behind - survive first, then reverse the geometry.',
  MUTUAL: ' Neither side has the edge - mistakes decide this.',
};
export function goalFor(reg, posture) {
  const [h0, g] = FAMILY_GOAL[family(reg)] || FAMILY_GOAL.TRANSIT;
  const h = family(reg) === 'SCISSORS' ? (/ROLLING/.test(reg) ? 'Rolling Scissors' : 'Flat Scissors') : h0;
  const p = String(posture || '').toUpperCase().match(/^[A-Z]+/);   // cached postures are full sentences
  return { h, g: g + ((p && POSTURE_SUFFIX[p[0]]) || '') };
}

// ---------------------------------------------------------------- finding parse
// v16 §4.1: EVERY engine rule id maps 1:1 here — zero dropped annotations. Order
// matters: specific hit rules precede the generic gun-trade/aspect regexes.
const FINDING_RULES = [
  [/2-circle is a RATE fight/,          'twocircle_slow',     'warning'],
  [/too fast for a two-circle rate fight/, 'twocircle_fast',  'warning'],  // v16
  [/winning the two-circle rate fight/, 'rate_winning',       'ok'],       // v16
  [/losing the rate fight/,             'rate_losing',        'warning'],  // v8 §4
  [/Lufbery circle/,                    'lufbery_stalemate',  'note'],     // v16
  [/won SLOW/,                          'onecircle_fast',     'note'],
  [/speed advantage wasted/,            'onecircle_radius_trap', 'warning'], // v10 rule, wired v16
  [/energy disadvantage/,               'energy_disadv',      'warning'],
  [/energy advantage/,                  'energy_adv',         'ok'],
  [/bandit behind you/,                 'tail_presented',     'warning'],
  [/defensive overshoot opportunity/,   'defensive_overshoot_cue', 'warning'], // v16
  [/defensive break spoiled/,           'defensive_spoiled',  'ok'],       // v16
  [/staying in attacker's plane of motion/, 'hit_in_plane_break', 'error'], // v16
  [/hit while being tracked/,           'hit_tracked',        'error'],
  [/hit in head-on gun trade/,          'hit_headon_chicken', 'error'],    // v16 — before headon_gun_trade
  [/head-on gun trade/,                 'headon_gun_trade',   'warning'],  // v16
  [/hit in a high-aspect \/ nose-to-nose pass/, 'hit_high_aspect', 'error'], // v10 rule, wired v16
  [/hit by bandit snapshot/,            'hit_snapshot_general', 'error'],  // v16
  [/hit while energy-advantaged/,       'hit_energy_adv',     'error'],
  [/near-pure pursuit/,                 'gun_pursuit',        'tip'],
  [/deflection shot/,                   'gun_deflect',        'tip'],
  [/high-aspect snapshot/,              'gun_highaspect',     'warning'],
  [/missed tracking burst/,             'gun_miss_tracking',  'error'],    // v16
  [/firing out of bandit's plane of motion/, 'gun_out_of_pom', 'warning'], // v16
  [/firing out of gun range/,           'gun_out_of_range',   'warning'],  // v16
  [/gun hits landed/,                   'gun_hits_landed',    'ok'],       // v16
  [/Rule of 45s/,                       'rule45',             'warning'],
  [/stall-protection margin/,           'scissors_stall',     'error'],
  [/overshoot risk/,                    'scissors_overshoot', 'warning'],
  [/early gun window/,                  'scissors_earlygun',  'tip'],
  [/over-pulling bottom/,               'rolling_scissors_bottom_bleed', 'warning'], // v16
  [/out in front in rolling scissors/, 'rolling_scissors_out_in_front', 'warning'],   // v16.4
  [/lift vector off bandit in rolling scissors/, 'rolling_scissors_lift_misplaced', 'warning'], // v16.4
  [/energy-advantaged rolling scissors exit/, 'rolling_scissors_bail_opportunity', 'note'], // v16.4
  [/rolling scissors near the deck/, 'rolling_scissors_deck_danger', 'error'],        // v16.4
  [/climbing at .*deg\/s while decaying/, 'vertical_ps',    'error'],
  [/stalled out at the top/,            'slow_top_bleed',     'warning'],  // v10 rule, wired v16
  [/firing windows, no opp damage/,     'gun_miss',           'error'],
  [/lost the gun exchange/,             'gun_lost',           'error'],
  [/deck\/terrain impact/,              'cfit_deck',          'error'],    // v16
  [/dissimilar trap \(T-16 slow vs T-18\)/, 'dissim_rate_in_1c', 'warning'],     // v16
  [/dissimilar trap \(T-18 fast 2-circle/,  'dissim_angles_in_2c', 'warning'],   // v16
  [/dissimilar trap \(T-15 flat 2-circle/,  'dissim_t15_flat_2c', 'warning'],    // v16
  [/dissimilar trap \(T-16 slow\/low-energy/, 'dissim_t16_slow_t15', 'warning'], // v16
  [/slow merge entry/,                  'merge_entry_slow',   'warning'],  // v16
  [/won the merge lead turn/,           'merge_lead_won',     'ok'],       // v16
  [/lost the merge first turn/,         'merge_lead_lost',    'warning'],  // v16
  [/gave up offensive control/,         'lost_control_zone',  'note'],     // v8 §4
];
export function parseFinding(a) {
  const s = String(a);
  const sev = /^ERROR/i.test(s) ? 'error' : /^WARNING/i.test(s) ? 'warning'
            : /^OK/i.test(s) ? 'ok' : /^NOTE/i.test(s) ? 'note' : 'tip';
  for (const [re, id, defSev] of FINDING_RULES)
    if (re.test(s)) return { id, sev: sev === 'tip' ? defSev : sev, tag: (s.match(/\[([^\]]+)\]\s*$/) || [])[1] || '' };
  return { id: 'generic', sev, tag: '' };
}
// combat-impact ranking for KEY MOMENTS (v3 s3): hit > missed kill > energy/rate error > warning > note
export const IMPACT = {
  // v16 §4.1: hit diagnostics + CFIT top the ladder (combat outcome first)
  hit_tracked: 100, gun_lost: 100, hit_energy_adv: 100, cfit_deck: 100,
  hit_in_plane_break: 100, hit_headon_chicken: 100, hit_high_aspect: 100,
  hit_snapshot_general: 95, gun_miss: 80, gun_miss_tracking: 80,
  dissim_rate_in_1c: 70, dissim_angles_in_2c: 70, dissim_t15_flat_2c: 70, dissim_t16_slow_t15: 70,
  onecircle_radius_trap: 65, slow_top_bleed: 65, gun_out_of_pom: 65,
  defensive_overshoot_cue: 65, rolling_scissors_bottom_bleed: 65,
  rolling_scissors_deck_danger: 90, rolling_scissors_out_in_front: 65,   // v16.4
  rolling_scissors_lift_misplaced: 60, rolling_scissors_bail_opportunity: 45, // v16.4
  twocircle_slow: 60, energy_disadv: 60, tail_presented: 60, rule45: 60, scissors_stall: 60, vertical_ps: 60,
  rate_losing: 60, merge_lead_lost: 60, gun_out_of_range: 60,
  headon_gun_trade: 55, merge_entry_slow: 55, twocircle_fast: 55,
  lost_control_zone: 40, lufbery_stalemate: 40,
  onecircle_fast: 40, scissors_overshoot: 40, gun_highaspect: 40,
  gun_hits_landed: 35, rate_winning: 30, merge_lead_won: 30, defensive_spoiled: 30,
  energy_adv: 20, scissors_earlygun: 20, gun_pursuit: 20, gun_deflect: 20, generic: 10,
};

// ---------------------------------------------------------------- coaching cards
const num = (s, re) => { const m = s.match(re); return m ? fmt(parseFloat(m[1].replace(/,/g, ''))) : null; }; // v16.2 §4: comma-tolerant
const CARDS = {
  twocircle_slow: (s, c) => ({
    headline: 'Too slow for a two-circle rate fight',
    why: `You're turning at ${c.spdKt} kt, well below your ${c.jet || 'jet'}'s best rate speed (~${c.peakKt} kt). Below that speed your turn rate drops off and the faster jet pulls around the circle on you.`,
    try: `Ease off the stick briefly or drop your nose slightly to build back toward ~${c.peakKt} kt—or reverse nose-to-nose to force a slow one-circle fight instead.`,
    ref: 'AT-38B 3-13, 6-10; Shaw p.80' }),
  onecircle_fast: (s, c) => ({
    headline: 'Too fast for a tight one-circle fight',
    why: `At ${c.spdKt} kt your turn circle is too wide. In a one-circle or flat scissors fight, the tighter (slower) turn wins.`,
    try: 'Pull throttle back or trade speed for pitch to tighten your turn radius and cut inside the bandit.',
    ref: 'Shaw pp.78-80; AT-38B 6-8' }),
  energy_disadv: (s, c) => ({
    headline: 'Lower energy than the bandit',
    why: `You're down ${fmt(Math.abs(c.esFt))} ft of total energy (${fmt(c.esAltFt)} ft altitude, ${fmt(c.esSpdKt)} kt speed). Because he has more energy, he can climb above you or run away whenever he wants.`,
    try: 'Stay out of a vertical climb—he will out-climb you. Keep your nose level or slightly downhill to rebuild speed, or force a tight close-in fight to bleed his speed advantage.',
    ref: 'AT-38B 3-8, 3-13; Shaw pp.392-403' }),
  energy_adv: (s, c) => ({
    headline: 'Energy advantage — you control the fight',
    why: `You're up ${fmt(c.esFt)} ft of total energy. That gives you the power to climb for a better angle or extend away safely.`,
    try: "Use the extra energy to climb slightly (a high yo-yo) for a cleaner angle onto his tail, or extend out to reset—don't waste it pulling hard flat turns.",
    ref: 'AT-38B 3-8, 3-13; Shaw pp.392-403' }),
  tail_presented: (s, c) => ({
    headline: 'Bandit lining up behind your tail',
    why: `He is directly behind you at ${fmt(c.rngFt)} ft with his nose pointed at you—the most dangerous spot in a dogfight.`,
    try: 'Break hard into his turn to move out of his gun path; if he closes fast, reverse your turn right as he passes your wing line to force an overshoot.',
    ref: 'AT-38B 5-3, 5-12; Shaw pp.25-26' }),
  hit_tracked: () => ({
    headline: 'Hit while bandit held your tail',
    why: 'You stayed inside his gun cone while he tracked you from behind.',
    try: 'Break hard earlier—once a bandit is pointing at you within 3,000 ft, a steep turn across his nose (or an out-of-plane roll) is the only way to spoil his aim.',
    ref: 'AT-38B 5-3; Shaw pp.25-26' }),
  gun_pursuit: (s, c) => ({
    headline: 'Near-pure pursuit solution',
    why: `Aspect is minimal (${num(s, /AA=(\d+)/)} deg) - almost no lead required.`,
    try: 'First valid solution wins: fire early, then break after your shot.',
    ref: 'AT-38B 4-11, 8-4; Shaw pp.7-24' }),
  gun_deflect: (s, c) => ({
    headline: 'Deflection gun shot (aiming ahead of a crossing target)',
    why: /UNDER-leading/.test(s) ? "You aimed too close to the bandit's body—at this crossing angle your bullets pass behind his tail."
        : /OVER-leading/.test(s) ? "You aimed too far ahead of his nose—relax your pull slightly so he flies into your bullet stream."
        : 'Your nose lead matched the required intercept for this crossing angle.',
    try: 'Put the gun funnel/pipper ahead of his nose along his flight path and let him fly through your stream.',
    ref: 'AT-38B 4-11, 8-4; Shaw pp.7-24' }),
  gun_highaspect: (s, c) => ({
    headline: 'High-aspect snapshot',
    why: `At AA ${num(s, /AA=(\d+)/)} deg you are outside an easy gun solution - the crossing angle demands big lead.`,
    try: 'Take the snapshot only with clear lead, or reposition to a better angle.',
    ref: 'AT-38B 4-11, 8-4; Shaw pp.7-24' }),
  rule45: (s, c) => ({
    headline: 'Closing too fast — overshoot risk',
    why: `You're closing at ${fmt(c.closureKt)} kt from ${fmt(c.rngFt)} ft (${fmt(c.spdKt)} kt airspeed). If you keep pulling straight at him, you'll fly right past his tail and end up in front of his guns.`,
    try: 'Ease off the throttle or pull up out of his turn plane (a high yo-yo) to bleed off extra closure and drop back in behind his tail.',
    ref: 'AT-38B 4-2, 4-5; Shaw pp.71-72' }),
  scissors_stall: (s, c) => ({
    headline: 'Dangerously slow in scissors',
    why: `At ${fmt(c.spdKt)} kt you're near stall speed, where the jet stops responding sharply and becomes an easy target.`,
    try: 'Relax back-pressure on the stick and drop the nose slightly to get airflow back over the wings before reversing again.',
    ref: 'AT-38B 8-1' }),
  scissors_overshoot: (s, c) => ({
    headline: 'Flat-scissors overshoot risk',
    why: "You're faster than the bandit with positive closure - staying fast and low risks overtaking into his 6.",
    try: 'Bleed speed or reverse the direction of turn.',
    ref: 'Shaw pp.82-84' }),
  scissors_earlygun: () => ({
    headline: 'Early gun window in scissors',
    why: 'You had the gun window while energy and separation existed.',
    try: 'Take it before the energy decays - the window closes as the scissors drag on.',
    ref: 'AT-38B 5-10; Shaw pp.82-84' }),
  // v16.4 §2: the four rolling-scissors diagnostics (values interpolated from the
  // engine annotation strings — comma-tolerant num()).
  rolling_scissors_out_in_front: (s, c) => ({
    headline: 'Out in front in rolling scissors',
    why: `Averaging ${num(s, /averaging ([\d,]+)ft/)} ft ahead of his 3/9 line while equal or faster \u2014 the downhill can flush you past his 6.`,
    try: 'Trade speed for vertical over the apex and check throttle on the downhill to force him forward.',
    ref: 'Shaw pp.88-93; AT-38B 5-10' }),
  rolling_scissors_lift_misplaced: (s, c) => ({
    headline: 'Lift vector off bandit in rolling scissors',
    why: `Lift vector averaged ${num(s, /averaged ([\d,]+)\u00b0/)}\u00b0 off his flight path while losing angles \u2014 you're not canopy-to-canopy at the apex.`,
    try: 'Roll canopy-to-canopy going up and place your lift vector behind his tail at the apex.',
    ref: 'Shaw pp.90-94; AT-38B 5-10' }),
  rolling_scissors_bail_opportunity: (s, c) => ({
    headline: 'Energy-advantaged exit available',
    why: `Holding +${num(s, /\+([\d,]+)ft/)} ft Es inside rolling scissors \u2014 fighting slow in the egg wastes the edge.`,
    try: 'Unload over the top or downhill out of his gun plane and extend back into a fast two-circle fight.',
    ref: 'Shaw pp.94-96, 144; AT-38B 5-10' }),
  rolling_scissors_deck_danger: (s, c) => ({
    headline: 'Rolling scissors near the deck',
    why: 'Descending steeply below 2,500 ft AGL inside the egg \u2014 the bottom of the barrel roll is the ground.',
    try: 'Abort the bottom pull-through immediately, roll upright, and transition flat or extend.',
    ref: 'AT-38B 8-1; Shaw p.92' }),
  vertical_ps: (s, c) => ({
    headline: 'Climbing without enough speed',
    why: `You pitched steeply up while already slowing to ${fmt(c.spdKt)} kt, burning through your remaining airspeed.`,
    try: 'Only go vertical when you have surplus speed; level off or roll over the top early before you stall out in front of the bandit.',
    ref: 'AT-38B 3-9, 8-1; Shaw p.148' }),
  gun_miss: (s, c) => ({
    headline: 'Fired bursts without scoring hits',
    why: `You fired ${num(s, /ERROR: (\d+) firing/)} bursts from ${fmt(c.rngFt)} ft without landing damage.`,
    try: 'Pause firing and check whether your tracers are passing behind or in front of his flight path—adjust your lead before squeezing the trigger again.',
    ref: 'AT-38B 4-11, 8-4; Shaw pp.7-24' }),
  gun_lost: () => ({
    headline: 'Lost the gun exchange',
    why: 'You were the turning target in the exchange.',
    try: 'Use vertical dispersion, not a flat turn fight, to shake the shooter.',
    ref: 'AT-38B ch5' }),
  hit_energy_adv: () => ({
    headline: 'Hit despite having more energy',
    why: 'You entered this exchange with more energy than the bandit, but stayed in a flat turn where he could pull lead on you.',
    try: "When you have extra speed/altitude and can't out-turn him flat, use your energy to climb out of his plane or extend away instead of trading turns.",
    ref: 'Shaw pp.107-111; AT-38B 1-3' }),
  rate_losing: (s, c) => ({
    headline: 'Losing the two-circle rate fight',
    // v9 §3.3: speed context — "below best-rate" is only true below the corner
    // band; above peak*1.10 the fix is throttle management, not power.
    why: `He's turning ${fmt(c.oturn, 1)}\u00b0/s against your ${fmt(c.turn, 1)}\u00b0/s at ${fmt(c.spdKt)} kt — ` +
      (c.spdKt > (c.peakKt || 0) * 1.10
        ? `above your ~${fmt(c.peakKt)} kt best-rate speed: ease the throttle back toward corner speed before pulling more G.`
        : c.peakKt && c.spdKt >= c.peakKt * 0.85
          ? `even at corner speed he's pulling a tighter/higher-G turn — check your G-load or switch to a 1-circle/vertical counter.`
          : `below your ~${fmt(c.peakKt)} kt best-rate speed, your circle opens up and he pulls around it.`),
    try: c.spdKt > (c.peakKt || 0) * 1.10
      ? `Ease throttle toward ~${fmt(c.peakKt)} kt — you're turning fluffy above corner speed.`
      : c.peakKt && c.spdKt >= c.peakKt * 0.85
        ? 'Check G-load, or reverse nose-to-nose to force a slow one-circle radius fight instead.'
        : `Add power toward ~${fmt(c.peakKt)} kt — at this speed you simply can't match his rate.`,
    ref: 'AT-38B 3-13, 6-10; Shaw p.80' }),
  lost_control_zone: () => ({
    headline: 'Gave up offensive control (overshoot)',
    why: 'Your fast closure from behind turned the attack into a neutral scissors or defensive fight — the advantage you had is gone.',
    try: 'Ease the throttle earlier, or pull a high yo-yo before you reach his tail so the closure converts into a follow-up attack instead of an overshoot.',
    ref: 'AT-38B 4-6, 4-10; Shaw pp.67-72' }),
  // ---- v16: full-corpus wiring — every engine rule id has a card (§4.1) ----
  cfit_deck: () => ({
    headline: 'Hit the deck — no gunfire involved',
    why: 'The damage came from terrain/water impact, not the bandit. You went low with energy and did not recover.',
    try: 'Watch altitude during hard turns and pulls — keep a deck floor (~2,000 ft AGL) before any nose-low maneuver.',
    ref: 'AT-38B 8-1; Shaw p.164' }),
  hit_in_plane_break: () => ({
    headline: 'Hit while staying in his turn plane',
    why: "You broke inside the attacker's plane of motion — he simply followed your lift vector and tracked you.",
    try: 'Roll ~90° out of his plane when you break (guns jink) — an out-of-plane break forces him to re-saddle before he can shoot.',
    ref: 'Shaw pp.26-28; AT-38B 5-12' }),
  hit_headon_chicken: () => ({
    headline: 'Hit in the head-on trade',
    why: 'You flew straight through a head-on pass — the coin-flip geometry costs you the exchange.',
    try: 'Offset your merge and jink out of plane before the pass; never fly a clean head-on without a plan.',
    ref: 'Shaw p.29; AT-38B A-1-3' }),
  hit_high_aspect: () => ({
    headline: 'Hit in a high-aspect pass',
    why: 'You crossed his nose plane predictably while slow or off-energy.',
    try: 'Jink out of his plane of motion or tighten your radius before crossing his nose.',
    ref: 'Shaw pp.28,110; AT-38B 5-12' }),
  hit_snapshot_general: () => ({
    headline: 'Hit by a bandit snapshot',
    why: 'He got a firing solution from an angle you did not deny.',
    try: 'Deny his firing plane with an aggressive out-of-plane break or jink the moment your nose is pushed.',
    ref: 'Shaw pp.26-28; AT-38B 5-12' }),
  rate_winning: (s, c) => ({
    headline: 'Winning the rate fight',
    why: `Holding ${c.spdKt} kt IAS near corner (~${c.peakKt} kt) and out-rating him (${fmt(c.turn, 1)} vs ${fmt(c.oturn, 1)}°/s).`,
    try: 'Keep holding corner speed and G; let him bleed energy in your circle.',
    ref: 'AT-38B 3-13, 6-10; Shaw p.80' }),
  twocircle_fast: (s, c) => ({
    headline: 'Too fast for the rate fight',
    why: `At ${c.spdKt} kt IAS (above ~${c.peakKt} kt corner) your turn rate drops and your circle inflates.`,
    try: 'Ease throttle or pull oblique to bleed back to corner speed before re-engaging the circle.',
    ref: 'AT-38B 3-13; Shaw p.392' }),
  lufbery_stalemate: (s, c) => ({
    headline: 'Lufbery stalemate',
    why: `Neither jet has gained angles after ${num(s, /after (\d+)s/)}s of circling—you're both burning energy for nothing.`,
    try: 'Break the stalemate with an oblique or vertical energy conversion, or a subtle yo-yo.',
    ref: 'Shaw p.109; AT-38B A-1-4' }),
  headon_gun_trade: () => ({
    headline: 'Head-on gun trade',
    why: 'Firing at 180° aspect gives a tiny envelope and wastes your merge setup.',
    try: 'Offset for a lead turn instead — fly the angle, not the trigger.',
    ref: 'Shaw p.29; AT-38B 6-7' }),
  merge_entry_slow: (s, c) => ({
    headline: 'Slow merge entry',
    why: `Entered the merge at ${num(s, /at ([\d,]+)kt/)} kt IAS, below your ~${c.peakKt} kt corner speed.`,
    try: 'Build speed before the merge; arrive at corner speed or above.',
    ref: 'Shaw pp.101-102; AT-38B 6-7' }),
  merge_lead_won: (s, c) => ({
    headline: 'Won the merge lead turn',
    why: `Gained +${num(s, /\+(\d+)°/)}° of angular advantage out of the pass.`,
    try: 'Press it: keep turning with him or take the snapshot before he recovers.',
    ref: 'AT-38B 6-7; Shaw pp.74-76' }),
  merge_lead_lost: (s, c) => ({
    headline: 'Lost the merge first turn',
    why: `Surrendered ${num(s, /surrendered (\d+)°/)}° of angles out of the pass.`,
    try: 'Build flight-path separation and start your lead turn earlier next merge.',
    ref: 'AT-38B 6-7; Shaw pp.74-77' }),
  onecircle_radius_trap: () => ({
    headline: 'Speed advantage wasted in a radius fight',
    why: 'Being faster widened your turn circle — the slower jet pivoted inside and shot you.',
    try: 'Pull vertical or extend into a two-circle rate fight; do not trade radius while fast.',
    ref: 'Shaw pp.78-80' }),
  slow_top_bleed: (s, c) => ({
    headline: 'Stalled at the top of the climb',
    why: `Bled down to ${num(s, /down to ([\d,]+) kt/)} kt IAS at altitude while the bandit stayed fast.`,
    try: 'Keep speed through the top; a high yo-yo or forward slip converts height into airspeed.',
    ref: 'Shaw pp.81-82,148; AT-38B 3-9' }),
  defensive_overshoot_cue: (s, c) => ({
    headline: 'Defensive overshoot opportunity',
    why: `Bandit closing at ${num(s, /\(([\d,]+)kt\)/)} kt inside ${num(s, /inside ([\d,]+)ft/)} ft with his nose on you.`,
    try: 'Time a loaded reversal as he nears your 3/9 line to flush him in front.',
    ref: 'AT-38B 5-5; Shaw pp.67-68' }),
  defensive_spoiled: () => ({
    headline: 'Defensive break spoiled his attack',
    why: 'You opened his nose angle and range without taking hits — his solution is broken.',
    try: 'Look to extend, or reverse back into the fight from an unexpected angle.',
    ref: 'AT-38B 5-1, 6-3; Shaw pp.132-134' }),
  rolling_scissors_bottom_bleed: () => ({
    headline: 'Over-pulling the bottom of rolling scissors',
    why: 'High G while energy-down at the bottom of the egg bleeds the speed you need to climb back over the top.',
    try: 'Unload at the bottom — use sustained G, not max G, and rebuild speed before the reversal.',
    ref: 'AT-38B 5-10; Shaw pp.90-92' }),
  gun_hits_landed: (s, c) => ({
    headline: 'Gun hits landed',
    why: `Scored gun damage at ${num(s, /at ([\d,]+)ft/)} ft (AA ${num(s, /AA ([\d,]+)°/)}°)—clean execution.`,
    try: 'Repeat the same lead/aspect discipline; press the advantage before he breaks.',
    ref: 'Shaw pp.15-20; AT-38B 8-4' }),
  gun_miss_tracking: (s, c) => ({
    headline: 'Missed a tracking burst',
    why: `Fired inside ${num(s, /inside ([\d,]+)ft/)} ft at low aspect (AA ${num(s, /AA ([\d,]+)°/)}°) without scoring hits.`,
    try: 'Stabilize in his plane of motion and let the pipper ride his fuselage before squeezing.',
    ref: 'Shaw pp.16-19; AT-38B 8-4' }),
  gun_out_of_pom: (s, c) => ({
    headline: 'Firing out of his plane of motion',
    why: `Bank was ~${num(s, /~(\d+)°/)}° off his turn plane at AA ${num(s, /AA ([\d,]+)°/)}°—bullets crossed diagonally instead of riding his fuselage.`,
    try: 'Match his bank/POM so the pipper slides along the fuselage.',
    ref: 'AT-38B 4-11, 8-4; Shaw pp.17,20' }),
  gun_out_of_range: (s, c) => ({
    headline: 'Fired out of gun range',
    why: `Opened fire from ${num(s, /\(([\d,]+)ft\)/)} ft (beyond 4,000 ft) with no hits—wastes ammo and warns him early.`,
    try: 'Hold fire inside 4,000 ft; close the range first.',
    ref: 'Shaw pp.15,22-23; AT-38B 8-4' }),
  dissim_rate_in_1c: () => ({
    headline: 'Fighting the T-18 slow (dissimilar trap)',
    why: "Below 350 kt the T-18's tighter radius wins — you are fighting his game.",
    try: 'Extend or force a fast 430-490 kt two-circle rate fight.',
    ref: 'Shaw pp.141-160; AT-38B 3-14' }),
  dissim_angles_in_2c: () => ({
    headline: 'Trading fast 2-circles with the T-16 (dissimilar trap)',
    why: 'In the 430-490 kt band the T-16 out-rates you.',
    try: 'Reverse nose-to-nose into a slower one-circle radius fight.',
    ref: 'Shaw pp.142-148; AT-38B 3-14' }),
  dissim_t15_flat_2c: () => ({
    headline: 'Flat-rating a T-16 (dissimilar trap)',
    why: 'The T-16 out-rates you in a flat circle — you are burning your T/W advantage for nothing.',
    try: 'Use your thrust-to-weight in oblique/vertical energy maneuvers.',
    ref: 'Shaw pp.152-161; AT-38B 3-14' }),
  dissim_t16_slow_t15: () => ({
    headline: 'Low-energy vs the high-T/W T-15',
    why: 'Bleeding below 320 kt against a T-15 lets him dominate the vertical.',
    try: 'Rebuild toward 430-490 kt corner rate before re-engaging.',
    ref: 'Shaw pp.144,181; AT-38B 3-14' }),};

// ctx: {spdKt, rngFt, altFt, ata, aa, esFt, jet, peakKt}
export function cardFor(a, c) {
  const f = parseFinding(a);
  const tpl = CARDS[f.id];
  if (!tpl) return null;
  return { ...tpl(String(a), c), sev: f.sev, id: f.id };
}
const SEV_RANK = { error: 3, warning: 2, note: 1, tip: 1, ok: 0 };
export function cards(annotations, c) {
  const out = [];
  for (const a of annotations || []) { const k = cardFor(a, c); if (k) out.push(k); }
  out.sort((x, y) => (SEV_RANK[y.sev] - SEV_RANK[x.sev]) || (IMPACT[y.id] - IMPACT[x.id]));
  return out.slice(0, 3);
}

// ---------------------------------------------------------------- telemetry grid
// v7 §3: plain-English labels, strict aviation units, zero metric strings.
export function telemetryRows(c) {
  // v8 §3.3: LIVE playhead values (c.live) — segment averages froze through the
  // whole 115 s two-circle fight. Fallback: segment stats (uploads w/o keyframes).
  const L = c.live;
  if (!L) {
    const aaLabel = c.aa >= 60 && c.aa <= 120 ? ' — Side-on' : c.aa < 30 ? ' — Dead six' : c.aa > 150 ? ' — Head-on' : '';
    return [
      ['Speed', `${fmt(c.spdKt)} kt`, c.peakKt ? `best rate ~${fmt(c.peakKt)} kt` : ''],
      ['Altitude', `${fmt(c.altFt)} ft`, ''],
      ['Distance', `${fmt(c.rngFt)} ft`, c.closureKt == null ? '' : `${c.closureKt >= 0 ? '+' : '-'}${fmt(Math.abs(c.closureKt))} kt ${c.closureKt >= 0 ? 'closing' : 'opening'}`],
      ['Energy vs. Bandit', c.esFt == null ? '-' : `${c.esFt >= 0 ? '+' : '-'}${fmt(Math.abs(c.esFt))} ft`,
       c.esAltFt == null || c.esSpdKt == null ? ''
         : `(${c.esAltFt >= 0 ? '+' : '-'}${fmt(Math.abs(c.esAltFt))} ft alt, ${c.esSpdKt >= 0 ? '+' : '-'}${fmt(Math.abs(c.esSpdKt))} kt)`],
      ['Your Nose Off Bandit', `${fmt(c.ata)}°`, 'ATA — angle between your nose and the bandit'],
      ['Bandit Angle', `${fmt(c.aa)}°${aaLabel}`, ''],
      ['Turn Rate (You / Bandit)', `${fmt(c.turn, 1)} / ${fmt(c.oturn, 1)} °/s`, ''],
    ];
  }
  const aaLabel = L.aaDeg >= 60 && L.aaDeg <= 120 ? 'Side-on' : L.aaDeg < 30 ? 'Dead six' : L.aaDeg > 150 ? 'Head-on' : '';
  const corner = L.peakKt != null
    ? (L.selfSpdKt >= L.peakKt * 0.85 ? 'in corner band'
       : `${fmt(Math.round(L.peakKt * 0.85))} kt slow for rate`) : '';
  const sgn = (v, d = 0, u = '') => (v == null ? '—' : `${v >= 0 ? '+' : '-'}${fmt(Math.abs(v), d)}${u}`);
  // v16.5.1 (Discord feedback): structured color parts (row[3] = [[color, text], ...])
  // so gridPanel color-codes YOU (#44aaff blue) vs BANDIT (#ff6666 red) on every
  // aircraft-specific metric; Energy/Ps deltas go green/red on threshold.
  const esCol = L.esDeltaFt >= 150 ? '#3fb950' : L.esDeltaFt <= -150 ? '#f85149' : '#cfe0f5';
  const psCol = L.selfPsFps >= 10 ? '#3fb950' : L.selfPsFps <= -10 ? '#f85149' : '#8fa3bf';
  return [
    ['Speed', `${fmt(L.selfSpdKt)} kt IAS · M ${L.selfMach != null ? L.selfMach.toFixed(2) : '—'}`, corner,
      [['#44aaff', `${fmt(L.selfSpdKt)} kt`], ['#cfe0f5', ` IAS · M ${L.selfMach != null ? L.selfMach.toFixed(2) : '—'}`]]],
    ['Altitude', `${fmt(L.selfAltFt)} ft`, '',
      [['#44aaff', `${fmt(L.selfAltFt)} ft`]]],
    ['Distance', `${fmt(L.rngFt)} ft`, `${sgn(L.closureKt)} kt ${L.closureKt >= 0 ? 'closing' : 'opening'}`],
    ['Turn Rate', `${fmt(L.selfTurnRate, 1)} vs ${fmt(L.oppTurnRate, 1)} °/s`, '',
      [['#44aaff', fmt(L.selfTurnRate, 1)], ['#8fa3bf', ' vs '], ['#ff6666', fmt(L.oppTurnRate, 1)], ['#8fa3bf', ' °/s']]],
    ['Turn Radius', L.selfRadiusFt != null && L.oppRadiusFt != null
      ? `${fmt(L.selfRadiusFt)} vs ${fmt(L.oppRadiusFt)} ft` : '—', 'R = v/ω — tighter wins 1-circle',
      L.selfRadiusFt != null && L.oppRadiusFt != null
        ? [['#44aaff', fmt(L.selfRadiusFt)], ['#8fa3bf', ' vs '], ['#ff6666', fmt(L.oppRadiusFt)], ['#8fa3bf', ' ft']]
        : null],
    ['Load / AoA', `${fmt(L.selfG, 1)} G · ${fmt(L.selfAoaDeg, 1)}° α`, '',
      [['#44aaff', `${fmt(L.selfG, 1)} G · ${fmt(L.selfAoaDeg, 1)}° α`]]],
    ['Energy vs. Bandit', `${sgn(L.esDeltaFt)} ft · ${sgn(L.selfPsFps)} ft/s ${L.selfPsFps >= 0 ? 'gaining' : 'bleeding'}`, '',
      [[esCol, `${sgn(L.esDeltaFt)} ft`], ['#8fa3bf', ' · '], [psCol, `${sgn(L.selfPsFps)} ft/s ${L.selfPsFps >= 0 ? 'gaining' : 'bleeding'}`]]],
    ['Nose / Aspect', `ATA ${fmt(L.ataDeg)}° · Bandit AA ${fmt(L.aaDeg)}°${aaLabel ? ' ' + aaLabel : ''}`, '',
      [['#44aaff', `ATA ${fmt(L.ataDeg)}°`], ['#8fa3bf', ' · '], ['#ff6666', `Bandit AA ${fmt(L.aaDeg)}°`], ['#8fa3bf', aaLabel ? ` ${aaLabel}` : '']]],
  ];
}

// ---------------------------------------------------------------- v8 §3.1 live state
// Playhead telemetry from the raw keyframe tracks — the Coach panel stops freezing
// on segment averages. geometry() (cockpit.js) is the single source for rng/da/oa/
// closure/gLoad/AoA; turn rate/radius/Ps come from central differences.
export function liveState(data, t, seg) {
  const kf = (data && data.keyframes) || {};
  const per = getPerspective();
  const sk = kf[per.self] || [], ok = kf[per.bandit] || [];
  if (!sk.length || !ok.length) return null;
  const g = geometry(data, t);
  if (!g.banditVisible) return null;
  const DEG = 180 / Math.PI, G = 9.81;
  const turnOf = (K, tt) => {
    const h = 0.25;
    const v = lerpKf(K, tt).vel, vp = lerpKf(K, tt + h).vel, vm = lerpKf(K, Math.max(0, tt - h)).vel;
    const vn = Math.hypot(v[0], v[1], v[2]) || 1;
    const ax = (vp[0] - vm[0]) / (2 * h), ay = (vp[1] - vm[1]) / (2 * h), az = (vp[2] - vm[2]) / (2 * h);
    const dpar = (ax * v[0] + ay * v[1] + az * v[2]) / (vn * vn);
    const ap = Math.hypot(ax - dpar * v[0], ay - dpar * v[1], az - dpar * v[2]);
    const rate = ap / vn * DEG;
    return { rate, radius: rate >= 3 ? (vn * vn) / ap * FT : null, spd: vn };
  };
  // v9 §3.1: 1.5 s window [-0.75,+0.75] at 5 sample points — the noisy ±0.25 s
  // 2-frame difference made WINNING/LOSING flicker multiple times per second.
  const TS = [-0.75, -0.375, 0, 0.375, 0.75];
  const sTurn = [], oTurn = [], sRad = [], oRad = [], ps = [], gain = [];
  for (const off of TS) {
    const tt = Math.max(0, t + off);
    const a1 = turnOf(sk, tt), a2 = turnOf(ok, tt);
    sTurn.push(a1.rate); oTurn.push(a2.rate);
    if (a1.radius != null) sRad.push(a1.radius);
    if (a2.radius != null) oRad.push(a2.radius);
    const esAt = (K, u) => { const q = lerpKf(K, u); const v2 = q.vel[0] ** 2 + q.vel[1] ** 2 + q.vel[2] ** 2; return q.pos[1] + v2 / (2 * G); };
    const dts = Math.max(0.01, Math.min(tt + 0.5, t + 1.25) - Math.max(0, tt - 0.5));
    ps.push((esAt(sk, tt + 0.5) - esAt(sk, Math.max(0, tt - 0.5))) * FT / dts);
    const gP = geometry(data, tt + 0.75), gM = geometry(data, Math.max(0, tt - 0.75));
    if (gP.banditVisible && gM.banditVisible)
      gain.push(((gP.oa - gP.da) - (gM.oa - gM.da)) / 1.5);
  }
  const avg = arr => arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null;
  const ST = { rate: avg(sTurn), radius: avg(sRad), spd: turnOf(sk, t).spd };
  const OT = { rate: avg(oTurn), radius: avg(oRad), spd: turnOf(ok, t).spd };
  const selfPsFps = avg(ps) ?? 0;
  const angleGainDegS = avg(gain) ?? 0;
  const oSpd = OT.spd, oAlt = lerpKf(ok, t).pos[1];
  // v16.4 §2: meters/feet ahead of the bandit's 3/9 line (+ = out in front) — the
  // rolling-scissors advantage metric (flat turn radius is wrong inside the egg).
  const oq = lerpKf(ok, t);
  const ofwd = [2*(oq.quat[0]*oq.quat[2]+oq.quat[3]*oq.quat[1]),
                2*(oq.quat[1]*oq.quat[2]-oq.quat[3]*oq.quat[0]),
                1-2*(oq.quat[0]*oq.quat[0]+oq.quat[1]*oq.quat[1])];
  const fwdProjFt = ((g.dave.pos[0]-oq.pos[0])*ofwd[0]
                   + (g.dave.pos[1]-oq.pos[1])*ofwd[1]
                   + (g.dave.pos[2]-oq.pos[2])*ofwd[2]) * FT;
  return {
    // v11 §1: displayed speeds are IAS + Mach (physics/esDelta stay TAS)
    selfSpdKt: tasToIas(ST.spd, g.dave.pos[1]).iasKt, selfMach: tasToIas(ST.spd, g.dave.pos[1]).mach,
    oppSpdKt: tasToIas(oSpd, oAlt).iasKt,
    selfAltFt: g.dave.pos[1] * FT, oppAltFt: oAlt * FT,
    rngFt: g.rng * FT, closureKt: g.closure / KT,
    selfG: g.gLoad, selfAoaDeg: g.alphaDeg,
    selfTurnRate: ST.rate, oppTurnRate: OT.rate,
    selfRadiusFt: ST.radius, oppRadiusFt: OT.radius,
    esDeltaFt: (g.dave.pos[1] + (g.vel[0] ** 2 + g.vel[1] ** 2 + g.vel[2] ** 2) / (2 * G)
               - (oAlt + oSpd * oSpd / (2 * G))) * FT,
    altDeltaFt: (g.dave.pos[1] - oAlt) * FT,
    spdDeltaKt: tasToIas(ST.spd, g.dave.pos[1]).iasKt - tasToIas(oSpd, oAlt).iasKt,
    selfPsFps,
    ataDeg: g.da, banditAtaDeg: g.oa, aaDeg: 180 - g.oa,
    fwdProjFt,
    angleGainDegS,
    peakKt: seg && seg.stats && seg.stats.peak_ms != null ? seg.stats.peak_ms / KT : null,
  };
}

// ---------------------------------------------------------------- v8 §3.2 advantage meter
// Regime-aware "who's winning?" — score in [-1, +1], bold status, plain-English reason.
export function advantageMeter(seg, live) {
  // v9 §3.2: STRICT tactical priority ladder + single unified score/status/color
  // (threshold ±0.18: >= +0.18 green, <= -0.18 red, else amber — it must be
  // impossible for a LOSING/DEFICIT label to render green). A lower-priority
  // metric can never override an immediate gun threat.
  if (!seg || !live) return null;
  const reg = seg.regime || '';
  const clamp = x => Math.max(-1, Math.min(1, x));
  const fmt1 = x => fmt(x, 1);
  const dT = live.selfTurnRate - live.oppTurnRate;
  const dR = (live.oppRadiusFt != null && live.selfRadiusFt != null)
    ? live.oppRadiusFt - live.selfRadiusFt : null;
  // Priority 1 — survival threat (v10 §3.1: nose-aware expansion — three bands)
  if (live.rngFt < 3500 && live.banditAtaDeg < 25 && live.ataDeg > 90)
    return { priority: 1, severity: 'error',
      score: clamp(-0.6 - (25 - live.banditAtaDeg) / 60), status: 'IN HIS GUN CONE',
      reason: `His nose is ${fmt(live.banditAtaDeg)}° off yours at ${fmt(live.rngFt)} ft — break or reverse now.` };
  if (live.rngFt < 4500 && live.banditAtaDeg < 25 &&
      live.ataDeg > live.banditAtaDeg + 15)
    return { priority: 1, severity: 'error',
      score: clamp(-0.55 - (25 - live.banditAtaDeg) / 50), status: 'BANDIT NOSE THREAT',
      reason: `His nose is ${fmt(live.banditAtaDeg)}° off you at ${fmt(live.rngFt)} ft — don't stay predictable in his plane; break or jink out of plane.` };
  if (live.rngFt < 4000 && live.banditAtaDeg < 25 && live.ataDeg <= 25)
    return { priority: 1, severity: 'warn', score: 0, status: 'HEAD-ON SNAPSHOT RISK',
      reason: 'Both noses are converging — don\'t trade head-on shots; offset and commit to your turn.' };
  // Priority 2 — active gun attack / overshoot
  if (live.rngFt < 4000 && live.ataDeg < 40 && live.aaDeg < 115) {  // v16.4 §1: GUN.RANGE_M 1220 m envelope + deflection shots (Gemini: 255's kill burst at 3,460-4,232 ft never triggered the old 3000/35/90 gate)
    if (live.closureKt > 120 && live.rngFt < 2200)
      return { priority: 2, severity: 'warn', score: -0.35, status: 'OVERSHOOT RISK',
        reason: `+${fmt(live.closureKt)} kt closing inside ${fmt(live.rngFt)} ft — you'll fly past his tail into his guns.` };
    return { priority: 2, severity: 'ok', score: 0.75, status: 'GUN SOLUTION LIVE',
      reason: `You're on his tail at ${fmt(live.rngFt)} ft with the solution live — hold and fire.` };
  }
  // v16.4 §1: mid-range offensive press — nose on him beyond gun range while closing
  // (255's t=21-27s: ATA 36->7 deg, OA 115+, closure rising; old ladder said NEUTRAL).
  if (live.rngFt >= 4000 && live.rngFt < 10500 && live.ataDeg < 30
      && live.banditAtaDeg > 65 && live.closureKt > 40)
    return { priority: 2, severity: 'ok', score: 0.60, status: 'OFFENSIVE \u2014 PRESSING IN',
      reason: `Your nose is on him (ATA ${fmt(live.ataDeg)}\u00b0) and closing +${fmt(live.closureKt)} kt \u2014 manage closure to enter gun range cleanly.` };
  // Priority 3 — active contest (rate / radius / scissors / break)
  if (/DEFENSIVE BREAK/.test(reg)) {
    const score = clamp(live.angleGainDegS / 8 - (45 - live.banditAtaDeg) / 50);
    return { priority: 3, severity: score >= 0.18 ? 'ok' : score <= -0.18 ? 'error' : 'warn',
      score, status: score >= 0.18 ? 'SPOILING HIS SHOT' : score <= -0.18 ? 'UNDER PRESSURE' : 'HOLDING HIM OFF',
      reason: score >= 0.18
        ? `His angle is opening (+${fmt1(live.angleGainDegS)}°/s) — keep working him off.`
        : score <= -0.18
          ? `Bandit ATA ${fmt(live.banditAtaDeg)}° and closing the geometry — break hard.`
          : `Bandit ATA ${fmt(live.banditAtaDeg)}° — keep turning; don't let him re-establish.` };
  }
  if (/2-CIRCLE/.test(reg)) {
    // v10 §3.1: angle-aware scoring — nose position (angleAdv) joins the rate delta
    const angleAdv = live.banditAtaDeg - live.ataDeg;
    let score = clamp(dT / 3.0 + live.angleGainDegS * 0.06 + angleAdv / 90);
    // danger cap: his nose creeping onto you caps any "winning" claim
    if (live.banditAtaDeg < 45 && angleAdv < -15) {
      score = Math.min(score, 0.10);
      if (dT > 0.5)
        return { priority: 3, severity: 'warn', score,
          status: 'OUT-RATING \u2014 WATCH HIS NOSE',
          reason: `You're turning slightly faster, but his nose is closer to you (OA ${fmt(live.banditAtaDeg)}° vs your ATA ${fmt(live.ataDeg)}°) — defend his shot line before rating back.` };
    }
    return { priority: 3, severity: score >= 0.18 ? 'ok' : score <= -0.18 ? 'error' : 'warn',
      score, status: score >= 0.18 ? 'WINNING RATE FIGHT' : score <= -0.18 ? 'LOSING RATE FIGHT' : 'RATE FIGHT EVEN',
      reason: score >= 0.18
        ? `You're out-rating him (${fmt1(live.selfTurnRate)} vs ${fmt1(live.oppTurnRate)}°/s) and gaining angles.`
        : score <= -0.18
          ? `Bandit is out-rating you (${fmt1(live.oppTurnRate)} vs ${fmt1(live.selfTurnRate)}°/s) and eating your angles.`
          : `Rates are balanced (${fmt1(live.selfTurnRate)} vs ${fmt1(live.oppTurnRate)}°/s) — angles decide.` };
  }
  // v16.4 §2: rolling scissors is scored on 3/9-line position + angles + energy,
  // NOT flat turn radius (the generic 1-CIRCLE branch below is wrong inside the egg).
  if (/ROLLING SCISSORS/.test(reg)) {
    const behindScore = live.fwdProjFt != null ? clamp(-live.fwdProjFt / 1200) : 0;
    const angScore = (live.banditAtaDeg - live.ataDeg) / 90;
    const esScore = clamp(live.esDeltaFt / 3000) * 0.35;
    const score = clamp(behindScore * 0.65 + angScore * 0.45 + esScore);
    return { priority: 3, severity: score >= 0.18 ? 'ok' : score <= -0.18 ? 'error' : 'warn',
      score,
      status: score >= 0.18 ? 'WINNING SCISSORS \u2014 BEHIND 3/9'
            : score <= -0.18 ? 'OUT IN FRONT \u2014 FORCE OVERSHOOT' : 'ROLLING SCISSORS EVEN',
      reason: score >= 0.18
        ? `Staying behind his 3/9 line (${fmt(Math.max(0, -live.fwdProjFt))} ft aft) \u2014 keep your lift vector just behind his flight path over the apex and wait for the gun window.`
        : score <= -0.18
          ? `You're ${fmt(Math.max(0, live.fwdProjFt))} ft ahead of his 3/9 line \u2014 pull vertical over the apex and check throttle on the downhill to flush him out in front.`
          : 'Fly the apex: roll canopy-to-canopy going up, put your lift vector behind his tail, and don\u2019t over-pull the bottom.' };
  }
  if (/1-CIRCLE|SCISSORS/.test(reg)) {
    const ang = live.banditAtaDeg - live.ataDeg;
    const score = clamp((dR != null ? dR / 900 : 0) + ang / 70);
    const both = dR != null;
    return { priority: 3, severity: score >= 0.18 ? 'ok' : score <= -0.18 ? 'error' : 'warn',
      score, status: score >= 0.18 ? 'WINNING RADIUS' : score <= -0.18 ? 'LOSING RADIUS' : 'TURN FIGHT EVEN',
      reason: both
        ? (dR >= 0 ? `Your circle is tighter (${fmt(live.selfRadiusFt)} vs ${fmt(live.oppRadiusFt)} ft), cutting inside his nose.`
                   : `His circle is tighter (${fmt(live.oppRadiusFt)} vs ${fmt(live.selfRadiusFt)} ft) — slow down and cut inside, or he will.`)
        : `Angles: your ATA ${fmt(live.ataDeg)}° vs his ${fmt(live.banditAtaDeg)}°.` };
  }
  // Priority 4 — energy position (head-on / vertical / transit / oblique):
  // pure Es delta, NOT confounded by dive Ps (v8 mixed selfPsFps into the score)
  const score = clamp(live.esDeltaFt / 2500);
  return { priority: 4, severity: score >= 0.18 ? 'ok' : score <= -0.18 ? 'error' : 'warn',
    score, status: score >= 0.18 ? 'ENERGY ADVANTAGE' : score <= -0.18 ? 'ENERGY DEFICIT' : 'ENERGY EVEN',
    reason: `${live.esDeltaFt >= 0 ? '+' : '-'}${fmt(Math.abs(live.esDeltaFt))} ft Es · ${live.selfPsFps >= 0 ? '+' : '-'}${fmt(Math.abs(live.selfPsFps))} ft/s ${live.selfPsFps >= 0 ? 'gaining' : 'bleeding'}.` };
}

// ---------------------------------------------------------------- v16.4.5 outcome
// Post-kill tail: recordings keep rolling 12-13 s past the lethal kill (228/247
// corpus replays); segmentReplay stops at the kill, so segIndexAt holds the last
// combat segment and the panel would coach a corpse. Announce the outcome instead.
export function outcomeAt(data, t, persp) {
  if (!data || t == null) return null;
  if (data._oneVOne === false) return null; // v16.5: no 1v1 duel outcome in a lobby
  const norm = s => String(s == null ? '' : s).trim().toLowerCase();
  // v16.4.6: rawSideLabels resolves the ACTIVE perspective to real ledger labels.
  // getPerspective() returns track keys ('dave'/'opponent') — comparing those against
  // gun_kills killer/victim only ever matched by callsign coincidence; the
  // anonymized bundle ('Pilot 1'/'Pilot 2') needs the resolved labels.
  const raw = typeof rawSideLabels === 'function' ? rawSideLabels(data) : null;
  const selfLbl = norm(raw && raw.selfLabel) || norm(persp && (persp.selfLabel || persp.self)) || 'dave';
  const banditLbl = norm(raw && raw.banditLabel) || norm(persp && (persp.banditLabel || persp.bandit)) || 'opponent';
  const segs = (data.timeline || {}).segments || [];
  const led = data.ledger || {};
  const gks = (led.gun_kills || []).slice().sort((a, b) => a.t - b.t);
  let k = null;
  for (const g of gks) if (t >= g.t) k = g;
  if (k) {
    const nextSeg = segs.find(s => s.start > k.t + 0.5);
    if (nextSeg && t >= nextSeg.start) return null;   // new round began — resume live coaching
    let selfWon = null;
    if (norm(k.killer) === selfLbl || norm(k.victim) === banditLbl) selfWon = true;
    else if (norm(k.victim) === selfLbl || norm(k.killer) === banditLbl) selfWon = false;
    if (selfWon == null) return null;   // third-party kill — not this duel's outcome
    return { won: selfWon, isFinal: !nextSeg, method: k.method || 'Gun', killT: k.t };
  }
  // CFIT fallback (18 corpus replays: deaths > 0, empty gun_kills): resolve from
  // ledger kills/deaths, then the Alpha/Bravo team string as a last resort.
  if (segs.length && t > segs[segs.length - 1].end + 0.5) {
    const players = led.players || {};
    const plist = Array.isArray(players) ? players : Object.values(players);
    const findP = lbl => plist.find(p => norm(p.name) === lbl);
    const ps = findP(selfLbl), pb = findP(banditLbl);
    let selfWon = null;
    if (ps && pb) {
      if ((ps.kills || 0) !== (pb.kills || 0)) selfWon = (ps.kills || 0) > (pb.kills || 0);
      else if ((ps.deaths || 0) !== (pb.deaths || 0)) selfWon = (ps.deaths || 0) < (pb.deaths || 0);
    }
    if (selfWon == null && (led.winner === 'Alpha' || led.winner === 'Bravo')) {
      const team = led.winner === 'Alpha' ? 0 : 1;
      if (ps && ps.team === team) selfWon = true;
      else if (pb && pb.team === team) selfWon = false;
    }
    if (selfWon == null) return null;
    return { won: selfWon, isFinal: true, method: 'Crash', killT: segs[segs.length - 1].end };
  }
  return null;
}

// ---------------------------------------------------------------- transition prose
export function transitionProse(cause) {
  let s = String(cause || '');
  s = s.replace(/range (closed|opened) ([\d.]+)m/gi, (_, d, v) => `range ${d} ${fmt(parseFloat(v) * FT)} ft`);
  s = s.replace(/speed (gained|bled) ([\d.]+)m\/s/gi, (_, d, v) => `speed ${d} ${fmt(parseFloat(v) / KT)} kt`);
  s = s.replace(/altitude (climbed|descended) ([\d.]+)m/gi, (_, d, v) => `altitude ${d} ${fmt(parseFloat(v) * FT)} ft`);
  s = s.replace(/opp aspect shifted ([+-]?[\d.]+)deg/gi, (_, v) => `bandit aspect shifted ${v} deg`);
  s = s.replace(/opp turn rate ([+-]?[\d.]+)deg\/s/gi, (_, v) => `bandit turn rate ${v} deg/s`);
  return s;
}

// ---------------------------------------------------------------- live closure
// Raw keyframe rows: [t, x, y, z, vx, vy, vz, qw, qx, qy, qz]. Closure = -dot(vO - vD, u), + = closing.
export function closureAt(kfsSelf, kfsBandit, t) {
  if (!kfsSelf || !kfsBandit || !kfsSelf.length || !kfsBandit.length) return null;
  const at = T => { let b = 0, bd = Infinity; for (let k = 0; k < T.length; k++) { const d = Math.abs(T[k][0] - t); if (d < bd) { bd = d; b = k; } } return b; };
  const i = at(kfsSelf), j = at(kfsBandit);
  const D = kfsSelf[i], O = kfsBandit[j];
  const dp = [O[1] - D[1], O[2] - D[2], O[3] - D[3]];
  const rng = Math.hypot(dp[0], dp[1], dp[2]);
  if (rng <= 1) return null;
  const u = [dp[0] / rng, dp[1] / rng, dp[2] / rng];
  return -((O[4] - D[4]) * u[0] + (O[5] - D[5]) * u[1] + (O[6] - D[6]) * u[2]);
}
