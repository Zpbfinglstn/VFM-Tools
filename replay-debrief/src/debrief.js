// Match-level debrief: turns every event of the duel (not just the two shown per segment)
// into at most three things to fix and two things done well. Pure, no DOM.
import { FINDINGS } from './findings.js';
import { EV, TH } from './game-numbers.js';

// Findings that teach the same lesson count as one habit.
const HABIT = {
  hit_no_jink: 'jink', shot_no_jink: 'jink', hit_general: 'jink',
  hit_after_reversal: 'reversal', reversal_early: 'reversal',
  hit_slow: 'slow', slow_near_him: 'slow',
  gun_behind: 'aim', gun_ahead: 'aim', gun_off_plane: 'aim',
};
export const habitOf = id => HABIT[id] || id;
const REPEAT_BONUS = 6, REPEAT_MAX = 3;   // three repeats weigh about as much as one step up
const DECISIVE_BONUS = 25;                // the last hit you took in a duel you lost

function habits(events, decisive) {
  const by = new Map();
  for (const e of events) {
    const key = habitOf(e.id), weight = FINDINGS[e.id].impact + (e === decisive ? DECISIVE_BONUS : 0);
    const h = by.get(key) || { lead: null, weight: -1, times: [] };
    h.times.push(e.t);
    if (weight > h.weight) { h.weight = weight; h.lead = e; }
    by.set(key, h);
  }
  return [...by.values()].map(h => {
    const f = FINDINGS[h.lead.id];
    return { id: h.lead.id, head: f.head, t: h.lead.t, count: h.times.length, times: h.times.slice().sort((a, b) => a - b),
      what: f.what(h.lead.d), drill: f.drill || '', decisive: h.lead === decisive,
      score: h.weight + REPEAT_BONUS * Math.min(REPEAT_MAX, h.times.length - 1) };
  }).sort((a, b) => b.score - a.score || a.t - b.t);
}

export function matchDebrief(timeline, outcome) {
  const events = ((timeline && timeline.events) || []).filter(e => FINDINGS[e.id]);
  const isBad = e => FINDINGS[e.id].sev !== 'ok';
  const taken = events.filter(e => /^hit_|^cfit_/.test(e.id));
  const decisive = outcome && outcome.won === false && taken.length ? taken[taken.length - 1] : null;
  const fix = habits(events.filter(isBad), decisive).slice(0, 3);
  const good = habits(events.filter(e => !isBad(e)), null).slice(0, 2);
  if (!good.length && !events.some(e => HABIT[e.id] === 'slow'))
    good.push({ id: 'kept_speed', head: 'Kept your speed up', t: 0, count: 1, times: [0],
      what: 'He never had you slower than him and below 350 kt for five seconds, unless you already had the better position. ' +
        `In these replays ${EV.slow.pct}% of aimed bursts hit a jet below ${TH.SLOW_KT} kt, against ${EV.notSlow.pct}% above it.`, drill: '' });
  return { fix, good };
}
