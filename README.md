<p align="center">
  <img src="./assets/banner.jpeg" alt="VFM-Tools — 3D Tacview Replay, Cockpit HUD, Automated BFM Coach &amp; Circle Simulator" width="100%">
</p>

<h1 align="center">VFM-Tools</h1>

<p align="center">
  <strong>Browser-based BFM analysis and geometry tools for <em>Virtual Fighter Maneuvers</em> (VFM) — 100% client-side, zero installs, zero uploads.</strong>
</p>

<p align="center">
  <a href="https://Zpbfinglstn.github.io/VFM-Tools/"><strong>Launch Replay Debrief</strong></a> ·
  <a href="https://Zpbfinglstn.github.io/VFM-Tools/circle-sim.html"><strong>Launch Circle Simulator</strong></a> ·
  <a href="#1-vfm-replay-debrief">Replay Debrief</a> ·
  <a href="#2-vfm-circle-simulator">Circle Simulator</a> ·
  <a href="#controls--shortcuts">Controls</a>
</p>

---

| Tool | What It Does | Launch |
|---|---|---|
| **VFM Replay Debrief** | 3D Tacview-style replay viewer, reconstructed cockpit HUD with dynamic EEGS funnel, a coach that explains what to fix, and a library with trends across all your fights, for `.vrb` / `.vri` files. | **[Open Replay Debrief](https://Zpbfinglstn.github.io/VFM-Tools/)** |
| **VFM Circle Simulator** | Interactive 2D turn-circle sandbox with measured T-15 / T-16 / T-18 rate curves, live AON &amp; Canopy LOS ladder, Snap Unload, and an optional Red AI pilot *(enhanced by Jambon)*. | **[Open Circle Simulator](https://Zpbfinglstn.github.io/VFM-Tools/circle-sim.html)** |

---

## What's new in v17

- **A better coach:** fewer, clearer findings, a "fix this first" list with drills, and numbers measured from VFM duels.
- **A HUD closer to the game**, with earlier radar lock and new T-15, T-16 and T-18 models.
- **Replay library and trends:** load a whole folder and see which mistakes keep coming up.
- **Redesigned for PC and phone.**

Full [patch notes](./CHANGELOG.md).

---

## 1. VFM Replay Debrief

Drop in your `.vrb` / `.vri` replay files (or an entire replay folder) and break down every merge, rate fight, rolling scissors, and gun pass—right in your browser, with zero installs and zero uploads.

> **100% Local & Private:** Built as a single self-contained HTML file with an in-browser LZ4 decompressor and binary `.vrb` parser. Your replays never leave your machine.  
> **Try it immediately:** Open the [live app](https://Zpbfinglstn.github.io/VFM-Tools/) (or [`index.html`](./index.html)) to explore six bundled, anonymized demo fights—no replay files required.

### Feature Tour

#### 3D Orbit View, Live Tactical Coach & Specific Energy Graph
![Orbit view with the docked Coach panel, phase timeline and energy graph](./assets/orbit-debrief.png)

- **3D Tactical Arena:** Distance-scaled trailing flight ribbons, 3D shaded airframe models (**T-15**, **T-16**, **T-18**), nose/lift vectors, and ballistic gun tracers with impact flashes.
- **Live BFM Coach ("Who's winning?"):** Real-time posture detection (`OFFENSE` / `DEFENSE` / `MUTUAL` / `NEUTRAL`), priority-ranked tactical status bar, and playhead telemetry in strict aviation units (**KIAS**, Mach, feet, degrees, °/s, turn radius, G, α, and E<sub>s</sub> / P<sub>s</sub>).
- **Phase Timeline:** The fight is cut into named phases. Below them, dots mark findings (red mistake, yellow warning, grey note, green done well) and ticks mark gunfire and hits. **Next finding** (`N`) steps through them, landing 3 seconds early so you see the set-up.

#### First-Person Cockpit View & Dynamic EEGS Gun Funnel
![First-person cockpit view with dynamic EEGS gun funnel, radar lock, and rate-fight coaching](./assets/cockpit-eegs.png)

- **Reconstructed Fighter HUD:** 3D roll-accurate sky/ground horizon and ground grid, nose-locked pitch ladder, flight path marker, and the game's own HUD face measured from v1.2.9 footage: round airspeed and altitude dials with rate arcs, `G` over turn rate, `M` / `α` / `LOCK`-`VERT` / `GUN` rounds, heading, and the lock circle with its 12,000 ft range clock and aspect caret. Range, closure and aspect sit in a separate strip bottom-left because the game does not show them.
- **ACM Radar Lock & Level-V EEGS Funnel:** Vertical-scan (`VERT`) and boresight acquisition from 10,000 ft, a lock that holds while the target is off the glass, target-referenced locked chutes, `+/o/-` maneuver-potential pippers, and cockpit ballistic tracers. The `.vrb` stores no radar state, rounds remaining or stick input, so those three are reconstructed.
- **Canopy Look-Around & Padlock:** Drag to look around the cockpit in body frame, toggle **Padlock**, or adjust FOV zoom (`-` / `+`) while keeping the HUD glass nose-anchored.

#### Match Debrief, Flight Card & Perspective Switching
![Lessons tab with the match debrief: what to fix first, with drills and jump buttons](./assets/lessons-flight-card.png)

- **Switch Perspectives Mid-Replay (`View as:`):** Flip between either pilot at any moment—3D colors, cockpit camera, HUD, live advantage meter, Coach cards, and Lessons all recompute instantly from the selected pilot's seat.
- **Match Debrief:** At most three things to fix, each with a drill, and up to two things done well. Repeats of the same habit count as one item. Every entry has a **Watch** button.
- **Flight Card & Phase by Phase:** Result, gunnery, hits taken, average two-circle turn rate against the bandit, where the time went, and then every phase with its findings.

#### Replay Library & Trends

- **Library (`R`):** Load a whole folder and search by callsign, jet or date; filter by result, your jet, opponent jet and 1v1 or multi-aircraft; sort by date, length or result. Previous and next (`[` / `]`) follow the filtered list. The list is read from the small `.vri` files, so a few hundred replays appear at once; a replay is only parsed when you open it.
- **Trends:** For one pilot (by default the callsign in the most replays): wins and losses by jet matchup, and the things to fix and things done well that come up in the most duels, each with example replays that open at the right moment. The counts are the match debriefs added up, with the sample size shown; nothing extra is claimed.

### How the BFM Analysis Engine Works

Every replay is analyzed deterministically from 3D telemetry, with no cloud API and no language model:

- **3D Physics Regime Classifier (12 Regimes):** Computes the 3D turn-rate vector `ω = (v × a⊥) / |v|²`, quaternion body-roll reversals (gimbal-lock free), and rotational-sense alignment between both jets' turn axes to classify **Head-On Merge**, **2-Circle Rate**, **1-Circle Radius**, **Offensive Pursuit**, **Defensive Break**, **Flat Scissors**, **Rolling Scissors**, **Oblique / Transition**, **Vertical / Zoom**, **Gun Tracking**, **Maneuvering**, and **Disengage / Transit**.
- **True IAS:** Converts raw `.vrb` true airspeed (TAS) with compressible ISA equations so speeds match VFM's in-cockpit IAS readout.
- **28 Findings, Each With Its Evidence:** The manuals (USAF *AT-38B Phase Manual*; Robert L. Shaw, *Fighter Combat: Tactics and Maneuvering*) supply the principles; the numbers come from the game itself, measured over 243 recorded duels and 1,084 gun bursts ([`game-numbers.js`](./replay-debrief/src/game-numbers.js), checked by [`measure_numbers.mjs`](./replay-debrief/tools/measure_numbers.mjs)). Each finding names the manual page behind the principle and either the replay sample behind the number or the tag *doctrine only*.
  - **Survival:** jinking or not when shot at, reversing with him still behind you, being too slow to dodge, nose-to-nose hits, flying into the ground.
  - **Gunnery:** range, burst length, lead (behind, ahead, off his flight path), and shots not taken. Effective gun range in VFM is about 5,000 ft.
  - **Position:** merges won and lost, overshoots, one-circle and two-circle fights, even circles.
  - **Energy:** only gaps of 4,000 ft or more, because smaller ones showed no clear effect.
- **Best-Turn Ranges, Not a Single "Corner Speed":** The measured turn curves are broad: about 240-520 kt for the **T-15**, 380-500 kt for the **T-16** and 260-480 kt for the **T-18** (IAS). Below 350 kt you still turn, but aimed shots hit you about twice as often.
- **At Most Two Findings per Phase**, and the same warning or note is not repeated within 30 seconds.

### Loading Your Own Replays

1. Open the [hosted Replay Debrief](https://Zpbfinglstn.github.io/VFM-Tools/) (or download `index.html` and open it locally in any modern browser).
2. Click **Open replay folder** or **Choose files**, or drop files or a folder anywhere on the page. More than one replay opens the library.
   - VFM saves two files per fight with the same name. The `.vrb` holds the flying; the `.vri` holds pilots, jets, score and date. Load both: without the `.vri`, jets, results and dates are missing.
   - **From a Meta Quest 3:**
     1. Connect the headset to your PC with a USB cable.
     2. Put the headset on and select **Allow** when it asks for access to data. No prompt? Check the headset's notifications.
     3. On the PC, open File Explorer, then **Quest 3 → Internal shared storage → Android**. Find the VFM folder (usually inside `data`), then open **Replays**.
     4. Copy the **Replays** folder to your PC.
     5. In the app, click **Open replay folder** and choose your copy.
   - **Playing on PC?** Search your computer for files ending in `.vrb`.
   - **Note:** Full BFM Coach and Lessons analysis runs on 1v1 engagements; multi-aircraft lobbies load for 3D/cockpit playback with 1v1 coaching suppressed.
3. Optional: turn on **Hide callsigns** under **Display** before recording clips or taking screenshots.

### Development & Tests

The test suite and the export tooling read the replay corpus from `Replays/` at the repo root — set **`VFM_REPLAYS`** to point them at a different folder (and `VFM_CACHE` for the exported JSON). Corpus tests skip when the folder is missing; `replay-debrief/tools/export.py` exits with a one-line message when it is not. Commands and details: [`replay-debrief/README.md`](./replay-debrief/README.md#development).

---

## 2. VFM Circle Simulator

**[Launch Circle Simulator →](https://Zpbfinglstn.github.io/VFM-Tools/circle-sim.html)** *(single-file [`circle-sim.html`](./circle-sim.html))*

An interactive 2D BFM turn-circle and merge-geometry sandbox for visualizing how speed, turn rate, turn radius, and circle offset play out across dissimilar **T-15 / T-16 / T-18** matchups—originally built by Dave and expanded with tactical overlays, presets, and an optional AI opponent by **Jambon** (VFM Discord).

<!-- TIP: In GitHub's web editor for README.md, drag and drop your demo .mp4 right here to embed an inline player -->

### Core Simulator
- **Measured VFM Turn Curves (100–905 kts):** 5 kt-step sustained turn-rate curves for the **T-15** (17.0°/s peak), **T-16** (18.0°/s peak), and **T-18** (17.0°/s peak), with live readouts for current turn rate, turn radius (ft), peak rate, and optimal rate band.
- **Interactive Merge Geometry:** Adjust initial range (0–12,000 ft), lateral offset (0–8,000 ft), and orbital circle positions (0°–360°), or drag either jet along its arc and drag turn-circle centers (`X`) directly on the canvas.
- **Mid-Fight Reversals & Visuals:** Flip either jet between 2-circle and 1-circle turns mid-fight, toggle turn circles, 3,500 ft dashed forward prediction arcs, nose (gun) vectors, adjustable trail length, and scrub frame-by-frame at `0.25x`–`4x` speed.

### Enhancements by Jambon (Discord)
Huge thanks to **Jambon** for building these tactical and visual upgrades on top of the original simulator:
- **Line-of-Sight (LOS) & Guns Angle (AON):** Dashed sightline between Blue and Red displaying live slant range (ft) and each jet's exact angle-off-nose (`0°–180° L/R`) from the forward gun line on both the canvas and sidebar.
- **Canopy Look-Up Ladder (Right Dock):** Vertical `0°` (Nose HUD) → `90°` (Overhead) → `135°` (High 6 / Blind limit) scale with live moving `*` markers showing how the bandit tracks across each pilot's canopy.
- **Quick Tactical Presets & Snap Unload:** One-click starting scenarios (**2-Circle Rate Win**, **Offset Circles**, **1-Circle Slow Radius Cut-In**), `-5` / `+5` kt speed nudge buttons for Blue, and a **Snap Unload** button to briefly relax G and slide offset turn circles into alignment.
- **Optional Red AI Pilot:** Autonomous Red pilot toggle that manages corner speed, turns into the bandit, snap-unloads to center offset circles, reverses into a 1-circle defense if out-rated, and tracks for guns.
- **Auto-Follow Edge Zoom:** Smooth, toggleable camera glide that gently zooms out when jets or trails approach the viewport edges.

---

## Controls & Shortcuts

### VFM Replay Debrief

| Input | Action |
|---|---|
| `Space` | Play / pause |
| `N` / `Shift+N` | Next / previous finding |
| `←` / `→` | Previous / next phase of the fight |
| `↑` / `↓` | Adjust playback speed (`0.25x` – `16x`) |
| `R` | Replay library and trends |
| `[` / `]` | Previous / next replay (in the library's filtered order) |
| `Home` / `End` | Jump to start / end of replay |
| `C` | Toggle Orbit / Cockpit view |
| `E` | Toggle Specific Energy (E<sub>s</sub>) readout near aircraft |
| `G` | Toggle E<sub>s</sub>-vs-time energy graph |
| `D` | Coach tab |
| `L` | Lessons tab (match debrief) |
| `?` | Shortcuts, timeline key and glossary |
| `Esc` | Close what is open |
| Drag / Wheel / Double-click | Orbit camera (or canopy look in Cockpit) / zoom / reset view |

Works on desktop and phones, upright or on their side. On a phone the panel is a sheet at the bottom that folds away. Display options, panel width, playback speed and the chosen pilot are remembered in your browser.

### VFM Circle Simulator

| Input | Action |
|---|---|
| Drag jet (at `0.0s`) | Slide jet along its turn circle arc |
| Drag circle center (`X`) | Shift merge range & lateral offset directly |
| Drag background / Scroll | Pan camera / zoom |
| Timeline slider & speed bar | Scrub frame-by-frame or run at `0.25x` – `4x` |

---

## Credits & References

- **BFM Doctrine:** Robert L. Shaw, *Fighter Combat: Tactics and Maneuvering*; USAF *AT-38B Phase Manual*.
- **Replay Format:** `.vrb` binary parsing based on the community reverse-engineered Boundless Dynamics replay specification (`VTReplayConverter` by LSantos2003), paired with a zero-dependency in-browser LZ4 block decompressor.
- **VFM Circle Simulator:** Original physics engine, flight curves, and simulator UI by Dave; LOS/AON overlay, Canopy Look-Up Ladder, tactical presets, Snap Unload, Red AI Pilot, and auto-follow camera contributed by **Jambon** (Discord).
