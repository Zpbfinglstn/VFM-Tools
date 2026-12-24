// Trends across duels: runs the ordinary match debrief (debrief.js) on every 1v1 replay of one
// pilot and counts how often each item comes up. It adds no coaching of its own: an entry here
// is an entry in that replay's Lessons tab, at the same time. Pure, no DOM.
import { buildTimeline } from './doctrine-engine.js';
import { outcomeAt } from './coach.js';
import { matchDebrief, habitOf } from './debrief.js';
import { norm } from './library.js';

// data: the in-memory replay (toCacheShape). Returns null when that pilot has no seat in it.
export function analyseDuel(data, pilot) {
  if (!data || data._oneVOne === false) return null;
  const hdr = (data.timeline || {}).header || {}, labels = { dave: hdr.dave_label, opponent: hdr.opp_label };
  const self = norm(labels.dave) === norm(pilot) ? 'dave' : norm(labels.opponent) === norm(pilot) ? 'opponent' : null;
  if (!self) return null;
  const bandit = self === 'dave' ? 'opponent' : 'dave';
  const tl = buildTimeline(data, { self, bandit }), segs = tl.segments;
  if (!segs.length) return null;
  const view = Object.assign({}, data, { timeline: Object.assign({}, data.timeline, tl) });
  const out = outcomeAt(view, Math.max(hdr.end_t || 0, segs[segs.length - 1].end + 1), { selfLabel: labels[self], banditLabel: labels[bandit] });
  const deb = matchDebrief(tl, out);
  const slim = x => ({ habit: habitOf(x.id), id: x.id, head: x.head, t: x.t, count: x.count });
  return { won: out ? out.won : null, fix: deb.fix.map(slim), good: deb.good.map(slim) };
}

// rows: [{entry, res}]. One line per habit, by the number of duels it came up in. The headline
// is the variant seen most; examples are newest first.
export function aggregate(rows) {
  const count = side => {
    const by = new Map();
    for (const { entry, res } of rows) for (const x of res[side]) {
      const o = by.get(x.habit) || { habit: x.habit, duels: 0, times: 0, heads: new Map(), examples: [] };
      o.duels++; o.times += x.count;
      o.heads.set(x.head, (o.heads.get(x.head) || 0) + 1);
      o.examples.push({ entry, t: x.t, head: x.head });
      by.set(x.habit, o);
    }
    return [...by.values()].map(o => {
      const head = [...o.heads].sort((a, b) => b[1] - a[1])[0][0];
      const date = e => (e.entry.meta && e.entry.meta.date) || 0;
      const examples = o.examples.sort((a, b) => (b.head === head) - (a.head === head) || date(b) - date(a));
      return { habit: o.habit, head, variants: o.heads.size, duels: o.duels, times: o.times, examples };
    }).sort((a, b) => b.duels - a.duels || b.times - a.times);
  };
  return { n: rows.length, fix: count('fix'), good: count('good') };
}
