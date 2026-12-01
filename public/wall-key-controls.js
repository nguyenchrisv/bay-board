// Wall key controls (issue #53): angel-island's 4 keys drive the wall view.
//   key1 = next screen (acts on physical flip COUNT, not value)
//   key2 = pause/resume board rotation
//   key3 = square/terminal theme
//   key4 = display sleep/wake (full-screen black overlay)
// Polls /api/toggles about once a second while the wall view is open and
// only re-applies state when the toggles version changes.
// If angel-island is unreachable or toggles are not configured, this module
// silently does nothing: the wall view keeps running exactly as before
// (no error banner, no console errors).

const WALL_KEY_POLL_INTERVAL_MS = 1_000;

// Sources that count as a physical key flip on angel-island. posey-tube
// records "physical" for a real key press; the issue text calls this source
// "key". "api" is a flip made by tapping the tile in the Bay Board UI and
// must never advance the wall view.
const PHYSICAL_SOURCES = new Set(["physical", "key"]);

// Pure: how many wall screens a key1 flip delta should advance.
// prev/next are the key1 toggle objects from two consecutive polls.
function keyFlipSteps(prev, next) {
  if (!next || typeof next.flips !== "number") return 0;
  if (!PHYSICAL_SOURCES.has(next.source)) return 0;
  if (!prev || typeof prev.flips !== "number") return 0; // first poll is the baseline
  const delta = next.flips - prev.flips;
  return delta > 0 ? delta : 0; // counter reset (device reboot) advances nothing
}

// Pure: key2/3/4 values -> wall view state. Missing toggles mean "off".
function mapToggleStates(toggles) {
  const byName = new Map((toggles || []).map((t) => [t.name, t]));
  return {
    paused: byName.get("key2")?.value === true,
    terminal: byName.get("key3")?.value === true,
    asleep: byName.get("key4")?.value === true,
  };
}

let wallKeyPollTimer = null;
let previousKeyVersion = -1; // -1 so a first version of 0 still processes (same fix as PR #50)
let previousKeyToggles = new Map();
let sleepOverlay = null;

function ensureSleepOverlay() {
  if (sleepOverlay) return sleepOverlay;
  sleepOverlay = document.createElement("div");
  sleepOverlay.className = "wall-sleep-overlay";
  sleepOverlay.hidden = true;
  sleepOverlay.setAttribute("aria-hidden", "true");
  document.body.appendChild(sleepOverlay);
  return sleepOverlay;
}

function setWallSleepOverlay(asleep) {
  const overlay = ensureSleepOverlay();
  overlay.hidden = !asleep;
}

async function pollWallKeys(hooks) {
  let data;
  try {
    const res = await fetch("/api/toggles");
    if (!res.ok) return; // device down: keep polling, behave exactly as before
    data = await res.json();
  } catch {
    return; // unreachable device: silent (no console errors, no banner)
  }

  if (!data || data.enabled === false) {
    stopWallKeyPoll(); // not configured: wall view runs as before
    return;
  }
  if (data.version === undefined || data.version === previousKeyVersion) return;
  previousKeyVersion = data.version;

  const nextMap = new Map((data.toggles || []).map((t) => [t.name, t]));

  // key1: advance on the physical flip count delta (two presses = two steps).
  const steps = keyFlipSteps(previousKeyToggles.get("key1"), nextMap.get("key1"));
  if (steps > 0 && hooks.onAdvance) hooks.onAdvance(steps);

  // key2/3/4: follow the value (idempotent, so re-applying is safe).
  const state = mapToggleStates(data.toggles);
  if (hooks.onPause) hooks.onPause(state.paused);
  if (hooks.onTerminal) hooks.onTerminal(state.terminal);
  if (hooks.onAsleep) hooks.onAsleep(state.asleep);

  previousKeyToggles = nextMap;
}

function startWallKeyPoll(hooks) {
  if (wallKeyPollTimer) return;
  pollWallKeys(hooks); // first poll applies current key2/3/4 state (AC 5)
  wallKeyPollTimer = setInterval(() => pollWallKeys(hooks), WALL_KEY_POLL_INTERVAL_MS);
}

function stopWallKeyPoll() {
  if (wallKeyPollTimer) {
    clearInterval(wallKeyPollTimer);
    wallKeyPollTimer = null;
  }
}

function initWallKeyControls(hooks) {
  startWallKeyPoll(hooks);
}

export {
  keyFlipSteps,
  mapToggleStates,
  initWallKeyControls,
  stopWallKeyPoll,
  setWallSleepOverlay,
  WALL_KEY_POLL_INTERVAL_MS,
};
