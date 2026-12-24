// The state every UI module shares: the open replay, the playhead and the camera. A leaf
// module, so nothing has to import a VALUE from app.js (the bundler only allows functions to
// cross an import cycle, see tools/build_standalone.py).
export const state = {
  replayName: null, data: null, t: 0, indexEntries: [],
  cam: { yaw: -0.6, pitch: 0.36, dist: 2000, target: [0, 0, 0], zoom: 1.0 },
  viewMode: 'orbit', // 'orbit' | 'cockpit' — Phase A; ?view=cockpit or 'c' key
  viewOffset: { yaw: 0, pitch: 0 }, // E4 step 3: look-around — scene only, HUD locked
  cockpitPadlock: false, // v9 §1.3: auto-track the bandit inside neck limits
  cockpitFov: 50,        // v10 §2.1: cockpit vertical FOV (deg), zoomable 25-75
};
// Hooks that modules assign: onReplayLoaded pauses playback (controls.js),
// provide(name): data for replays opened from files (upload.js); order(name): prev/next order
// (libview.js); home(): start screen; onReplayReady fires at END of loadReplay
export const replayHooks = { onReplayLoaded: null, onReplayReady: null, provide: null, order: null, home: null };

export function endT() { return state.data.timeline.header.end_t; }
export function segments() { return state.data.timeline.segments; }
