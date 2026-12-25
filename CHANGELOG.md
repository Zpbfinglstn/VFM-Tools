# Patch notes

## v17: Replay Debrief overhaul

The Circle Simulator is unchanged.

### Coach and Lessons
- Fewer, clearer findings: at most two per phase of a fight. Each says what happened, why it matters and what to do next.
- Principles come from the AT-38B manual and Shaw's *Fighter Combat*. The numbers are measured from recorded VFM duels, not from real-world aircraft.
- New and reworked checks: defending against guns, early reversals, where your missed rounds went (behind, ahead or off the flight path), shots not taken, overshoots and merges.
- Lessons now lists what to fix first, with a drill and a jump-to button, and what you did well.
- Fixed one-circle / two-circle turn advice that was backwards.
- Fixed gunfire sometimes being credited to the wrong jet.
- Fixed some fights showing the wrong winner, including draws.

### Cockpit
- HUD rebuilt from in-game footage: round airspeed and altitude dials, G over turn rate, lock circle.
- Radar lock is picked up earlier and drops less often.
- The large box around the enemy is gone.
- The gun counter now reflects two rounds per recorded shot.

### 3D view
- New solid models for the T-15, T-16 and T-18.
- Sky, horizon, ground grid and altitude markers.
- Trails now default to 20,000 ft.
- The full-match trail shows only where the jets have been, with an option to draw the path ahead as a dashed line.
- Height lines down to the ground can be turned off.

### Interface
- Redesigned for PC and phone.
- Six demo fights to watch: one-circle, two-circle, a dynamic fight and a 3v2.
- Replay library: load a whole folder, then search, filter and sort.
- Trends across your fights: results by jet matchup and the mistakes that keep coming up.
- Next-finding button and keyboard shortcuts.
- Instructions for getting replays off a Meta Quest 3.

### Good to know
- The statistics come from a limited set of recorded duels. Read them as strong hints, not game rules.
- Lock behaviour and the gun load are reconstructed, because replays do not record them. If something differs from what you see in game, please report it.

### For developers
- Fresh clones now work: see [`replay-debrief/README.md`](./replay-debrief/README.md#development).
- `replay-debrief/tools/measure_numbers.mjs` re-checks every number the coach quotes against your own replays.
