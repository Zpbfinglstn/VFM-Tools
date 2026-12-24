// The coaching copy: ONE entry per finding. The engine renders it to an annotation string,
// coach.js parses that back into a card, debrief.js ranks it and hands out the drill.
//   sev     error | warning | note | ok          topic  at most one finding per topic per segment
//   impact  ranking weight (being hit > nearly being hit > positional > notes)
//   head    unique headline (also the parse key)
//   what(d) what happened, with this fight's numbers   why / fix   string or (d) => string
//   cite    the manual page that states the PRINCIPLE   ev   the replay evidence for the NUMBER
// Rule: a number never carries a manual page unless the manual prints that number. Findings
// without `ev` are tagged "doctrine only": the replays neither confirm nor contradict them.
import { EV, TH, TURN_BAND, UNLOADED_GAIN, TURN_RADIUS_FT, ROUNDS_PER_EVENT, seen } from './game-numbers.js';

const num = x => Math.round(x).toLocaleString('en-US');
const ft = x => num(Math.abs(x) >= 1000 ? Math.round(x / 100) * 100 : Math.round(x / 10) * 10) + ' ft';
const kt = x => num(Math.round(x / 5) * 5) + ' kt';
const sec = x => (x < 0.95 ? x.toFixed(1) : x < 9.5 ? String(+x.toFixed(1)) : num(x)) + ' s';
const deg = x => num(x) + '°';
const count = (n, one, many = one + 's') => `${num(n)} ${n === 1 ? one : many}`;
const hits = d => (d.hits > 1 ? `took ${num(d.hits)} hits` : 'took a hit');
const slowNote = d => (d.kt < TH.SLOW_KT ? ` You were also down to ${kt(d.kt)}.` : '');

export const FINDINGS = {
  // ------------------------------------------------------------------ survival
  hit_after_reversal: { sev: 'error', topic: 'survival', impact: 105,
    head: 'Reversed your turn with him still behind you, and got hit',
    what: d => `You flipped your turn direction and ${hits(d)} ${sec(Math.max(0.1, d.after))} later, from ${ft(d.rngFt)}.`,
    why: `He had not flown past you, so the reversal put you back in front of his nose. Pilots who reversed with the bandit behind them were hit within 9 seconds ${EV.reversed.pct}% of the time, against ${EV.keptTurning.pct}% for those who kept turning.`,
    fix: 'keep the turn going until you see him cross behind your tail and slide outside your turn. If you are not sure he has overshot, do not reverse.',
    cite: 'AT-38B 5-5, 5-7', ev: EV.reversed,
    drill: 'Reversal discipline: have a friend start 3,000 ft behind you and attack. Hold one hard turn and call "overshoot" out loud before you are allowed to reverse. Five runs; every reversal without a call is a loss.' },
  hit_no_jink: { sev: 'error', topic: 'survival', impact: 100,
    head: 'Hit while holding the same turn',
    what: d => `He fired from ${ft(d.rngFt)} and you ${hits(d)}. Your turn plane moved only ${deg(d.plane)} around his shot.${slowNote(d)}`,
    why: `Pulling harder in the same plane keeps you on the line he is already aiming along. Pilots who changed plane by ${TH.JINK_DEG}° or more were hit by ${EV.jink.pct}% of aimed bursts, against ${EV.noJink.pct}% for those who did not.`,
    fix: 'when his nose comes onto you inside 5,000 ft, roll about 90° and pull hard for a second or two, then change plane again as he re-aims.',
    cite: 'Shaw p.26; AT-38B 5-12, 5-13', ev: { n: EV.noJink.n + EV.jink.n },
    drill: 'Jink timing: a friend sits 3,000 ft behind and points at you. The moment his nose comes on, roll 90° and pull for two seconds; repeat in a new direction each time he re-aims. Goal: never more than one second in the same plane.' },
  hit_slow: { sev: 'error', topic: 'survival', impact: 98,
    head: 'Hit while too slow to get out of the way',
    what: d => `You did change plane, but at ${kt(d.kt)} the jet did not move far enough and you ${hits(d)} from ${ft(d.rngFt)}.`,
    why: `Below ${TH.SLOW_KT} kt, ${EV.slow.pct}% of aimed bursts hit the defender, against ${EV.notSlow.pct}% above it.`,
    fix: 'when his nose is off you, unload and let the jet accelerate instead of holding the pull; keep 350 kt in hand for the next jink.',
    cite: 'AT-38B 5-4, 5-13', ev: { n: EV.slow.n + EV.notSlow.n },
    drill: 'Speed floor: fly three defensive rounds where 350 kt is a hard floor. Each time his nose comes off you, unload until you see 400 kt before you pull again.' },
  hit_headon: { sev: 'error', topic: 'survival', impact: 96,
    head: 'Hit in a nose-to-nose pass',
    what: d => `You were pointing at each other at ${ft(d.rngFt)} and you ${hits(d)}.`,
    why: `Head-on shots are not wasted in this game: ${EV.headOn.pct}% of bursts at a jet pointing back at the shooter hit.`,
    fix: 'if your nose is on him, fire a short burst first; if it is not, make one or two quick jinks out of plane before the pass, then start your turn.',
    cite: 'Shaw pp.29, 112', ev: EV.headOn,
    drill: 'Head-on routine: fly ten straight-in merges. Each time do the same three things: one-second burst inside 5,000 ft, one hard jink, then your turn.' },
  hit_general: { sev: 'error', topic: 'survival', impact: 92,
    head: 'Hit despite changing plane',
    what: d => `He fired from ${ft(d.rngFt)}; you moved your turn plane ${deg(d.plane)} but still ${hits(d)} over a ${sec(Math.max(0.1, d.secs))} burst.`,
    why: `One jink only spoils one aim: after a plane change of ${TH.JINK_DEG}° or more, ${EV.jink.pct}% of aimed bursts still hit.`,
    fix: 'jink again as soon as his nose follows you, each time at about 90° to the last one, and work to drag him out in front or out of range.',
    cite: 'Shaw p.28; AT-38B 5-13', ev: EV.jink,
    drill: 'Chain jinks: as in the jink-timing drill, but do not stop until you have made three plane changes in a row.' },
  shot_no_jink: { sev: 'warning', topic: 'survival', impact: 72,
    head: 'Shot at without jinking',
    what: d => `He fired at you from ${ft(d.rngFt)} and missed. Your turn plane moved only ${deg(d.plane)}, so you gave him an easy line to aim along.${slowNote(d)}`,
    why: `Flying like this was hit by ${EV.noJink.pct}% of aimed bursts; with a plane change of ${TH.JINK_DEG}° or more it was ${EV.jink.pct}%.`,
    fix: 'treat his nose coming onto you as the cue: roll about 90°, pull hard, and do not wait to see tracers.',
    cite: 'Shaw p.26; AT-38B 5-13', ev: { n: EV.noJink.n + EV.jink.n },
    drill: 'Jink timing: a friend sits 3,000 ft behind and points at you. The moment his nose comes on, roll 90° and pull for two seconds; repeat in a new direction each time he re-aims.' },
  reversal_early: { sev: 'warning', topic: 'survival', impact: 78,
    head: 'Reversed your turn while he was still behind you',
    what: d => `You flipped your turn direction with him ${ft(d.rngFt)} behind and not flying past.`,
    why: `In these replays ${EV.reversed.pct}% were hit within 9 seconds of doing this, against ${EV.keptTurning.pct}% of those who kept turning. In the ${EV.moreReversalsWon.n} duels where one pilot did it more, that pilot won only ${EV.moreReversalsWon.pct}%.`,
    fix: 'hold the turn. Reverse only when he has clearly crossed your flight path and is sliding forward past your wing line.',
    cite: 'AT-38B 5-5, 5-7', ev: EV.reversed,
    drill: 'Reversal discipline: have a friend start 3,000 ft behind you and attack. Hold one hard turn and call "overshoot" out loud before you are allowed to reverse.' },
  jink_worked: { sev: 'ok', topic: 'survival', impact: 45,
    head: 'Good jink: he fired and missed',
    what: d => `He shot from ${ft(d.rngFt)}; you moved your turn plane ${deg(d.plane)} and took nothing.`,
    why: `Changing plane pays: ${EV.jink.pct}% of aimed bursts hit a pilot who jinked, ${EV.noJink.pct}% one who did not.`,
    fix: 'keep jinking until his nose drops behind you, then use the gap to accelerate or turn into him.',
    cite: 'Shaw p.26; AT-38B 5-13', ev: { n: EV.noJink.n + EV.jink.n } },
  he_overshot: { sev: 'ok', topic: 'survival', impact: 50,
    head: 'You made him overshoot',
    what: d => `He came into your rear quarter from ${ft(d.rngFt)} and flew out past your wing line.`,
    why: 'That is the moment a reversal is right: he is in front of you and cannot shoot.',
    fix: 'reverse at once and pull for a spot behind his tail, not straight at him.',
    cite: 'AT-38B 5-5, 5-6' },
  slow_near_him: { sev: 'warning', topic: 'energy', impact: 58,
    head: 'Too slow with him close by',
    what: d => `You spent ${sec(d.secs)} below ${TH.SLOW_KT} kt inside a mile of him, down to ${kt(d.kt)} while he averaged ${kt(d.okt)}.`,
    why: `A slow jet is an easier target: ${EV.slow.pct}% of aimed bursts hit a defender below ${TH.SLOW_KT} kt, against ${EV.notSlow.pct}% above it.`,
    fix: 'ease the pull and lower the nose whenever his nose is off you, and get back above 400 kt before the next pass.',
    cite: 'AT-38B 5-4; Shaw p.100', ev: { n: EV.slow.n + EV.notSlow.n },
    drill: 'Speed floor: fly three rounds where 350 kt is a hard floor. Each time his nose comes off you, unload until you see 400 kt before you pull again.' },
  cfit_deck: { sev: 'error', topic: 'survival', impact: 100,
    head: 'Flew into the ground',
    what: () => 'You reached the ground without being shot down.',
    why: 'A nose-low pull needs height to finish. It is the one loss he does not have to earn.',
    fix: 'check your altitude before you commit the nose down, and level off early if you cannot see the bottom of the turn.',
    cite: 'AT-38B 8-1',
    drill: 'Hard deck: fly three rounds with 2,000 ft as the ground. Going below it is a loss.' },

  // ------------------------------------------------------------------ gunnery
  gun_hits: { sev: 'ok', topic: 'gun', impact: 60,
    head: 'Gun hits landed',
    what: d => `${count(d.hits, 'hit')} from ${ft(d.rngFt)} with a ${sec(Math.max(0.1, d.secs))} burst.`,
    why: `The closer you open fire, the better it works: ${EV.rangeClose.pct}% of bursts hit from under 2,000 ft, ${EV.rangeMid.pct}% from 2,000-5,000 ft and ${EV.rangeFar.pct}% from further out.`,
    fix: 'stay on him until he is down, and leave yourself room to turn away before you fly through him.',
    cite: 'Shaw p.15', ev: { n: EV.inRange.n + EV.rangeFar.n } },
  gun_too_far: { sev: 'warning', topic: 'gun', impact: 52,
    head: 'Fired from too far away',
    what: d => `You opened up at ${ft(d.rngFt)} and missed with ${count(d.rounds * ROUNDS_PER_EVENT, 'round')}.`,
    why: `Only ${EV.rangeFar.pct}% of bursts opened beyond 5,000 ft hit, against ${EV.inRange.pct}% of those opened closer in.`,
    fix: 'hold fire and keep closing with your nose in front of him; start shooting inside 5,000 ft, better inside 2,000 ft.',
    cite: 'Shaw p.15; AT-38B 8-4', ev: { n: EV.rangeFar.n + EV.inRange.n },
    drill: 'Range calls: before every burst say the distance out loud. In the replay, check each burst against the Distance readout until your calls are within 500 ft.' },
  gun_snap: { sev: 'note', topic: 'gun', impact: 48,
    head: 'Tapped the trigger instead of holding a burst',
    what: d => `A ${sec(Math.max(0.1, d.secs))} tap (${count(d.rounds * ROUNDS_PER_EVENT, 'round')}) from ${ft(d.rngFt)}, closest round ${ft(d.missFt)} off.`,
    why: `Taps under a quarter of a second hit ${EV.burstSnap.pct}% of the time in range; bursts of a second or more hit ${EV.burstLong.pct}%. Part of that is that good set-ups allow longer bursts.`,
    fix: 'once your nose is in front of him, hold the trigger for about one second and let him fly through the stream.',
    cite: 'Shaw pp.17, 22-23', ev: { n: EV.burstSnap.n + EV.burstLong.n },
    drill: 'One-second bursts: for a whole session, never release the trigger before you have counted "one thousand".' },
  gun_behind: { sev: 'note', topic: 'gun', impact: 50,
    head: 'Shot behind him',
    what: d => `${count(d.rounds * ROUNDS_PER_EVENT, 'round')} from ${ft(d.rngFt)}${d.missFt ? `; the closest passed ${ft(d.missFt)} away, behind him` : ' trailed behind him'}.`,
    why: 'You did not aim far enough ahead, so he had already moved on when the rounds arrived.',
    fix: 'pull your nose further in front of him early, then relax and let him fly into the stream rather than chasing him with the pipper.',
    cite: 'Shaw p.19; AT-38B 4-12',
    drill: 'Lead check: replay each miss and look at which side of him the rounds pass. Next session, deliberately start every burst with a little too much lead.' },
  gun_ahead: { sev: 'note', topic: 'gun', impact: 50,
    head: 'Shot in front of him',
    what: d => `${count(d.rounds * ROUNDS_PER_EVENT, 'round')} from ${ft(d.rngFt)}${d.missFt ? `; the closest passed ${ft(d.missFt)} away, ahead of him` : ' went ahead of him'}.`,
    why: 'You aimed too far ahead, or stopped firing before he reached the stream.',
    fix: 'keep the trigger down while he flies up into the stream, or ease the pull slightly so he drifts back to your aim point.',
    cite: 'Shaw pp.19, 21',
    drill: 'Lead check: replay each miss and look at which side of him the rounds pass. Next session, keep firing until he has crossed your aim point.' },
  gun_off_plane: { sev: 'note', topic: 'gun', impact: 50,
    head: 'Shot over or under his flight path',
    what: d => `${count(d.rounds * ROUNDS_PER_EVENT, 'round')} from ${ft(d.rngFt)}${d.missFt ? `; the closest passed ${ft(d.missFt)} to the side of his path` : ' passed beside his path'}.`,
    why: 'Your lead was about right; the error was across his flight path. That happens when you are not banked the way he is, so the stream crosses his path instead of running along it.',
    fix: 'match his bank angle first, then pull lead. In his plane he flies through the whole stream.',
    cite: 'Shaw pp.17, 20; AT-38B 4-11',
    drill: 'Bank matching: follow a turning friend for a minute without shooting, copying his bank angle. Add the trigger only when your wings stay parallel to his.' },
  gun_held_fire: { sev: 'warning', topic: 'gun', impact: 55,
    head: 'Had a shot and did not take it',
    what: d => `Your nose was on the aim point for ${sec(d.secs)} at ${ft(d.rngFt)} and you did not fire.`,
    why: `When pilots fire from that position they hit ${EV.shotTaken.pct}% of the time. (Too few pilots held fire to say whether it costs duels.)`,
    fix: 'fire whenever he sits in the funnel inside 5,000 ft, even for a second, then keep manoeuvring.',
    cite: 'AT-38B 8-3', ev: EV.shotTaken,
    drill: 'Trigger discipline: fly a session where every pass inside 5,000 ft must end with a one-second burst.' },

  // ------------------------------------------------------------------ position
  overshoot: { sev: 'warning', topic: 'position', impact: 74,
    head: 'Flew out in front of him',
    what: d => `You were in his rear quarter at ${ft(d.rngFt)}${d.kt > 15 ? `, ${kt(d.kt)} faster than him,` : ''} and slid past his wing line.`,
    why: `You gave away the best position in the fight. With more than ${TH.OVERTAKE_KT} kt of extra speed in his rear quarter, pilots flew past within ${TH.OVERSHOOT_S} seconds ${EV.overtake.pct}% of the time, against ${EV.noOvertake.pct}% with less.`,
    fix: 'fix it early: as you close, point behind his tail or pull up out of his turn (a high yo-yo), then come back down when the closing stops.',
    cite: 'AT-38B 4-5, 4-6; Shaw pp.67, 71', ev: { n: EV.overtake.n + EV.noOvertake.n },
    drill: 'Stay behind: start 4,000 ft behind a friend, 80 kt faster, and get to 1,500 ft without passing his wing line. No shooting until you can do it five times in a row.' },
  angles_held: { sev: 'ok', topic: 'position', impact: 42,
    head: 'Held the better nose position',
    what: d => `For ${sec(d.secs)} your nose was about ${deg(d.angles)} closer to him than his was to you.`,
    why: `Angles lead to hits: after five seconds with a 30° lead or more, the next gun hit went to that pilot ${EV.anglesHeld.pct}% of the time.`,
    fix: 'keep the pressure on with small corrections, and take the shot as soon as he comes inside 5,000 ft.',
    cite: 'AT-38B 6-2', ev: EV.anglesHeld },
  merge_won: { sev: 'ok', topic: 'position', impact: 46,
    head: 'Won the merge',
    what: d => `Four seconds after the pass your nose was ${deg(d.angles)} better placed than his${d.lead >= TH.LEAD_TURN_DPS ? ', and you were already turning harder than him before the pass' : ''}.`,
    why: `After a pass, the next gun hit went to the pilot with a 30° lead or more ${EV.mergeAngles.pct}% of the time.`,
    fix: 'keep turning the same way and press; do not reverse and hand the angles back.',
    cite: 'AT-38B 6-7; Shaw pp.74-76', ev: EV.mergeAngles },
  merge_lost: { sev: 'warning', topic: 'position', impact: 64,
    head: 'Lost the merge',
    what: d => `Four seconds after the pass his nose was ${deg(d.angles)} better placed than yours${d.lead <= -TH.LEAD_TURN_DPS ? '. He was turning harder than you before the pass' : ''}.`,
    why: `The next gun hit went to the pilot who came out 30° or more ahead ${EV.mergeAngles.pct}% of the time. In ${EV.leadTurn.n} passes where one jet was clearly turning harder beforehand, that jet got those angles ${EV.leadTurn.pct}% of the time.`,
    fix: 'pass with some room beside you and start your turn just before he goes by. If he turns first, turn into him to take that room away.',
    cite: 'AT-38B 6-7; Shaw pp.74-76', ev: EV.mergeAngles,
    drill: 'Lead turns: fly ten merges offset by about 1,000 ft and start your turn half a second earlier each time. When the turn takes you across his nose you have gone too far: go back one step.' },
  one_circle_fast: { sev: 'warning', topic: 'position', impact: 62,
    head: 'Too fast for a one-circle fight',
    what: d => `You turned nose-to-nose while ${kt(d.gap)} faster than him (${kt(d.kt)} average), and lost ${deg(d.lost)} of nose position.`,
    why: `Nose-to-nose, the smaller turning circle has the edge. With 30 kt or more between them, the slower jet gained angles ${EV.oneCircle.pct}% of the time.`,
    fix: 'when you have the speed, turn the other way at the pass, across his tail, for a two-circle fight; or pull up to trade the extra speed for height.',
    cite: 'Shaw pp.78-80; AT-38B 6-8', ev: EV.oneCircle,
    drill: 'Pick your circle: before each merge call "faster" or "slower". Faster: turn across his tail. Slower: turn nose-to-nose. Check the call in the replay.' },
  rate_losing: { sev: 'warning', topic: 'position', impact: 60,
    head: 'Losing the two-circle fight',
    what: d => `He turned at ${d.oturn.toFixed(1)}°/s against your ${d.turn.toFixed(1)}°/s for ${sec(d.secs)}, at ${kt(d.kt)} average.`,
    why: d => 'Nose-to-tail, the faster turn has the edge: ' + `the jet turning faster gained angles ${EV.rate.pct}% of the time. ` + rateCause(d),
    fix: d => rateFix(d),
    cite: 'Shaw p.80; AT-38B 6-10', ev: EV.rate,
    drill: 'Turn-rate laps: fly two full circles against a friend and watch only speed and G. Stay inside your jet\'s best speed range the whole way round.' },
  rate_winning: { sev: 'ok', topic: 'position', impact: 40,
    head: 'Winning the two-circle fight',
    what: d => `You out-turned him, ${d.turn.toFixed(1)}°/s against ${d.oturn.toFixed(1)}°/s for ${sec(d.secs)}, at ${kt(d.kt)} average.`,
    why: `Nose-to-tail, the jet turning faster gained angles ${EV.rate.pct}% of the time.`,
    fix: 'keep the same speed and pull, and start your next turn just before you pass him.',
    cite: 'Shaw p.80; AT-38B 6-10', ev: EV.rate },
  lufbery: { sev: 'note', topic: 'position', impact: 34,
    head: 'Stuck in an even circle',
    what: d => `${sec(d.secs)} of turning and neither of you gained anything.`,
    why: 'An even nose-to-tail circle (a Lufbery) stays even until somebody changes something.',
    fix: 'dip the nose to cut across the circle (a low yo-yo) and come back up with your nose ahead of him, or leave while he is on the far side.',
    cite: 'Shaw pp.73, 109; AT-38B A-1-4',
    drill: 'Break the circle: start in an even circle with a friend. You have two turns to gain 30° with small low yo-yos.' },

  // ------------------------------------------------------------------ energy
  energy_up: { sev: 'ok', topic: 'energy', impact: 38,
    head: 'Big energy advantage',
    what: d => `You had about ${ft(d.ft)} more energy than him (height plus speed) with the noses even.`,
    why: `With a lead of 4,000 ft or more, the next gun hit went to the jet with more energy ${EV.energy.pct}% of the time. Smaller gaps showed no clear effect.`,
    fix: `use it vertically: climb above him and come down on his tail. You need roughly one turn radius of height, about ${num(TURN_RADIUS_FT)} ft in these jets.`,
    cite: 'Shaw p.150', ev: EV.energy },
  energy_down: { sev: 'note', topic: 'energy', impact: 44,
    head: 'Well behind on energy',
    what: d => `He had about ${ft(d.ft)} more energy than you (height plus speed) with the noses even.`,
    why: `With a gap of 4,000 ft or more, the next gun hit went to the jet with more energy ${EV.energy.pct}% of the time. Smaller gaps showed no clear effect.`,
    fix: 'do not follow him up. Meet him nose-on each time he comes down, and unload to accelerate while he is climbing.',
    cite: 'Shaw pp.147-148', ev: EV.energy,
    drill: 'Energy recovery: start 3,000 ft below a friend. Survive two minutes without climbing after him, and end at the same height.' },
};

function rateCause(d) {
  const b = TURN_BAND[d.veh];
  if (b && d.kt < b.band[0]) return `Your ${b.name} turns best anywhere from ${b.band[0]} to ${b.band[1]} kt; you were below that.`;
  if (b && d.kt > b.band[1]) return `Your ${b.name} turns best anywhere from ${b.band[0]} to ${b.band[1]} kt; you were above that.`;
  if (d.g != null && d.og - d.g >= 0.7) return `Your speed was fine for turning. He was simply pulling harder: ${d.og.toFixed(1)} G against your ${d.g.toFixed(1)} G.`;
  return 'Your speed was fine for turning, so more of the same will not fix it.';
}
function rateFix(d) {
  const b = TURN_BAND[d.veh], mine = UNLOADED_GAIN[d.veh], his = UNLOADED_GAIN[d.oveh];
  if (b && d.kt < b.band[0]) return `ease the pull and lower the nose until you are back above ${Math.max(b.band[0], TH.SLOW_KT)} kt, then pull again.`;
  if (b && d.kt > b.band[1]) return `pull harder or climb to come back under ${b.band[1]} kt; above it your circle only gets bigger.`;
  if (mine && his && mine > his * 1.15) return `use what your ${b.name} does better: it gains energy faster than his jet when you stop pulling. Unload, get height, and come back down on him.`;
  if (d.g != null && d.og - d.g >= 0.7) return 'pull to the same G he does, nose slightly low so the speed holds.';
  return 'change the fight: turn nose-to-nose at the next pass if you are the slower jet, or start your turn before he passes.';
}

const PREFIX = { error: 'ERROR', warning: 'WARNING', note: 'NOTE', ok: 'OK' };
const text = (v, d) => (typeof v === 'function' ? v(d) : v);
export function renderFinding(id, d) {
  const f = FINDINGS[id];
  return `${PREFIX[f.sev]}: ${f.head} — ${f.what(d)} ${text(f.why, d)} Next time: ${text(f.fix, d)} [${f.cite}] [${f.ev ? seen(f.ev) : 'doctrine only'}]`;
}
