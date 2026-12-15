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
| **VFM Replay Debrief** | 3D Tacview-style replay viewer, reconstructed cockpit HUD with dynamic EEGS funnel, and deterministic 46-rule BFM tactical coach for `.vrb` / `.vri` files. | **[Open Replay Debrief](https://Zpbfinglstn.github.io/VFM-Tools/)** |
| **VFM Circle Simulator** | Interactive 2D turn-circle sandbox with measured T-15 / T-16 / T-18 rate curves, live AON &amp; Canopy LOS ladder, Snap Unload, and an optional Red AI pilot *(enhanced by Jambon)*. | **[Open Circle Simulator](https://Zpbfinglstn.github.io/VFM-Tools/circle-sim.html)** |

---

## 1. VFM Replay Debrief

Drop in your `.vrb` / `.vri` replay files (or an entire replay folder) and break down every merge, rate fight, rolling scissors, and gun pass—right in your browser, with zero installs and zero uploads.

> **100% Local & Private:** Built as a single self-contained HTML file with an in-browser LZ4 decompressor and binary `.vrb` parser. Your replays never leave your machine.  
> **Try it immediately:** Open the [live app](https://Zpbfinglstn.github.io/VFM-Tools/) (or [`index.html`](./index.html)) to explore 3 bundled, anonymized demo fights—no replay files required.

### Feature Tour

#### 3D Orbit View, Live Tactical Coach & Specific Energy Graph
![3D Orbit View with live tactical coach, ballistic tracers, and Es energy graph](./assets/orbit-debrief.png)

- **3D Tactical Arena:** Distance-scaled trailing flight ribbons, 3D shaded airframe models (**T-15**, **T-16**, **T-18**), nose/lift vectors, and ballistic gun tracers with impact flashes.
- **Live BFM Coach (`WHO'S WINNING? · LIVE`):** Real-time posture detection (`OFFENSE` / `DEFENSE` / `MUTUAL` / `NEUTRAL`), priority-ranked tactical status bar, and playhead telemetry in strict aviation units (**KIAS**, Mach, feet, degrees, °/s, turn radius, G, α, and E<sub>s</sub> / P<sub>s</sub>).
- **Color-Coded Regime Scrubber:** Automatically segments the entire fight into BFM regimes with severity markers, burst ticks, and damage anchors—plus a live Specific Energy (E<sub>s</sub>) comparison graph.

#### First-Person Cockpit View & Dynamic EEGS Gun Funnel
![First-person cockpit view with dynamic EEGS gun funnel, radar lock, and rate-fight coaching](./assets/cockpit-eegs.png)

- **Reconstructed Fighter HUD:** 3D roll-accurate sky/ground horizon and ground grid, nose-locked pitch ladder, flight path marker, left IAS tape (`G` / `M` / `α`), right altitude tape, and top heading tape.
- **ACM Radar Lock & Level-V EEGS Funnel:** Vertical-scan (`VERT`) and boresight acquisition into target-referenced locked chutes, `+/o/-` maneuver-potential pippers, target range ring, and cockpit ballistic tracers.
- **Canopy Look-Around & Padlock:** Drag to look around the cockpit in body frame, toggle **Padlock**, or adjust FOV zoom (`-` / `+`) while keeping the HUD glass nose-anchored.

#### Automated Flight Card, Key Moments & Perspective Switching
![Lessons overlay with Flight Card summary, impact-ranked Key Moments, and Pilot 2 perspective in rolling scissors](./assets/lessons-flight-card.png)

- **Switch Perspectives Mid-Replay (`View as:`):** Flip between either pilot at any moment—3D colors, cockpit camera, HUD, live advantage meter, Coach cards, and Lessons all recompute instantly from the selected pilot's seat.
- **Match Flight Card:** Summarizes phase split, average 2-circle turn rate vs. bandit, time spent in corner-speed band, exact gunnery counts, positive strengths, and clickable recurring habits.
- **Impact-Ranked Key Moments:** Surfaces the highest-impact events in the fight (hits, deck danger, missed bursts, energy/rate errors) with one-click jump links (`-3s` pre-roll so you see the setup, not just the mistake).

### How the BFM Analysis Engine Works

Every replay is analyzed deterministically from 3D telemetry—no LLM hallucinations or cloud APIs:

- **3D Physics Regime Classifier (12 Regimes):** Computes the 3D turn-rate vector `ω = (v × a⊥) / |v|²`, quaternion body-roll reversals (gimbal-lock free), and rotational-sense alignment between both jets' turn axes to classify **Head-On Merge**, **2-Circle Rate**, **1-Circle Radius**, **Offensive Pursuit**, **Defensive Break**, **Flat Scissors**, **Rolling Scissors**, **Oblique / Transition**, **Vertical / Zoom**, **Gun Tracking**, **Maneuvering**, and **Disengage / Transit**.
- **True IAS Calibration:** Converts raw `.vrb` true airspeed (TAS) via compressible ISA equations to match VFM's in-cockpit IAS readouts, calibrated against airframe corner speeds:
  - **T-15 Excalibur:** `~485 kt IAS`
  - **T-16 Falchion:** `~460 kt IAS`
  - **T-18 Cutlass:** `~445 kt IAS`
- **46 Cited Doctrine Rules:** Grounded in the USAF *AT-38B Phase Manual* and Robert L. Shaw's *Fighter Combat: Tactics and Maneuvering*, covering:
  - **Merge & Rate/Radius Fights:** Slow merge entries, merge lead-turn gains, sustained rate wins/losses, Lufbery stalemates, 1-circle radius traps, and dissimilar matchup traps (T-15 / T-16 / T-18).
  - **Energy & Vertical:** Specific energy (E<sub>s</sub>) deficits, negative-P<sub>s</sub> climbs, and top-of-climb stalls.
  - **Rolling & Flat Scissors:** 3/9-line out-in-front detection, apex lift-vector placement, bottom-of-egg G-bleed, energy-advantaged bail-outs, stall margins, and deck-proximity alerts.
  - **Gunnery & Survival:** Out-of-range bursts, missed tracking shots, out-of-plane-of-motion (POM) bank errors, ballistic deflection lead checks, Rule of 45s overshoot warnings, in-plane break hits, and CFIT vs. combat-hit separation.

### Loading Your Own Replays

1. Open the [hosted Replay Debrief](https://Zpbfinglstn.github.io/VFM-Tools/) (or download `index.html` and open it locally in any modern browser).
2. Click **Open Replay Folder** or **Select Replay Files**, or drag and drop `.vrb` / `.vri` files directly onto the page.
   - Including the matching `.vri` alongside your `.vrb` enables exact airframe identification (**T-15 / T-16 / T-18**), dissimilar matchup coaching, and kill/death ledger attribution.
   - **Note:** Full BFM Coach and Lessons analysis runs on 1v1 engagements; multi-aircraft lobbies load for 3D/cockpit playback with 1v1 coaching suppressed.
3. Optional: enable **anonymize names** under **Visuals** to mask callsigns as `Pilot 1` / `Pilot 2` before recording clips or taking screenshots.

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
| `←` / `→` | Step to previous / next regime segment |
| `↑` / `↓` | Adjust playback speed (`0.25x` – `16x`) |
| `[` / `]` | Previous / next replay |
| `Home` / `End` | Jump to start / end of replay |
| `C` | Toggle Orbit / Cockpit view |
| `E` | Toggle Specific Energy (E<sub>s</sub>) readout near aircraft |
| `G` | Toggle E<sub>s</sub>-vs-time energy graph |
| `D` | Toggle Coach panel |
| `L` | Toggle Lessons & Flight Card overlay |
| `?` | Toggle Controls & BFM Glossary |
| Drag / Wheel / Double-click | Orbit camera (or canopy look in Cockpit) / zoom / reset view |

Works on desktop and mobile (split-screen Coach drawer and touch orbit/scrub support).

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
