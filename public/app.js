// Bay Board front-end application
// Polls /api/board and renders split-flap style departures

import {
  getLineNameFromColor,
  formatMinutes,
  getAccessibleLabel,
  diffStrings,
  formatDestination,
  abbreviateDestination,
  createSplitFlapCell,
  createLineChipCell,
} from "./split-flap.js";

import {
  isWallMode,
  isTerminalWallMode,
  getWallModeType,
  getWallModes,
  getNextModeIndex,
  formatWallDestination,
  getRotationInterval,
} from "./wall-view-utils.js";

import { MAX_CONSECUTIVE_FAILURES, shouldShowError, resetConsecutiveFailures, markGoodDataReceived, decideBoardAction } from "./error-logic.js";

import { LayoutModel } from "./layout-model.js";
import { initToggleTiles, setToggleTilesVisible } from "./toggle-tiles.js";
import { initWallKeyControls, setWallSleepOverlay } from "./wall-key-controls.js";

import {
  getSavedTerminalLook,
  saveTerminalLook,
  getSavedTerminalTheme,
  saveTerminalTheme,
  getSavedHeaderTitle,
  saveHeaderTitle,
  getTerminalTheme,
  getHeaderTitle,
  normalizeHeaderTitleInput,
  DEFAULT_HEADER_TITLE,
} from "./terminal-look-utils.js";

// Resolve the effective terminal theme from the live environment
// (URL param, saved preference, OS color-scheme preference).
function currentTerminalTheme() {
  return getTerminalTheme({
    search: window.location.search,
    savedTheme: getSavedTerminalTheme(),
    prefersDark: window.matchMedia("(prefers-color-scheme: dark)").matches,
  });
}

// Resolve the header title from the live environment (?title= wins).
function currentHeaderTitle() {
  return getHeaderTitle({
    search: window.location.search,
    savedTitle: getSavedHeaderTitle(),
  });
}

// Dashboard toggle polling for key3
let dashboardTogglePollTimer = null;
let previousDashboardToggles = [];

function startDashboardTogglePoll() {
  if (dashboardTogglePollTimer) return;
  pollDashboardToggles();
  dashboardTogglePollTimer = setInterval(pollDashboardToggles, 2_000);
}

function stopDashboardTogglePoll() {
  if (dashboardTogglePollTimer) {
    clearInterval(dashboardTogglePollTimer);
    dashboardTogglePollTimer = null;
  }
}

async function pollDashboardToggles() {
  try {
    const res = await fetch("/api/toggles");
    if (!res.ok) return;
    const data = await res.json();
    if (data.enabled === false) return;

    const toggles = data.toggles || [];
    const key3Toggle = toggles.find(t => t.name === "key3");

    if (key3Toggle) {
      const key3On = key3Toggle.value === true;
      const isFirstPoll = previousDashboardToggles.length === 0;

      // Check if key3 state changed since the previous poll
      const prevKey3Toggle = previousDashboardToggles.find(t => t.name === "key3");
      const prevKey3On = prevKey3Toggle ? prevKey3Toggle.value === true : false;

      // Boot follows the value: on the first poll, apply key3's current
      // state even if unchanged, so a saved-ON look doesn't resurrect from
      // localStorage while the physical key is off. After boot, the button
      // owns the look until key3's value next CHANGES (edge-triggered).
      if (key3On !== prevKey3On || isFirstPoll) {
        applyTerminalLook(key3On, true); // fromKey = true
        // Don't save to localStorage - key3 controls it directly
      }
    }

    previousDashboardToggles = toggles;
  } catch (err) {
    console.error("Failed to fetch dashboard toggles:", err);
  }
}

function applyTerminalLook(enabled, fromKey = false) {
  terminalLookEnabled = enabled;
  terminalLookFromKey = fromKey;
  document.documentElement.dataset.look = enabled ? "terminal" : "";
  if (terminalLookBtn) {
    terminalLookBtn.setAttribute("aria-pressed", enabled ? "true" : "false");
    // Button visibility is owned by the mode init: normal mode unhides it,
    // wall mode hides it (initWallMode). Never unhide here — in wall mode
    // the button must stay hidden regardless of look state.
  }
  // Sync terminal theme select
  if (terminalThemeSelect) {
    terminalThemeSelect.value = getSavedTerminalTheme();
  }
  // Handle scanlines overlay
  const currentTheme = document.documentElement.getAttribute("data-term-theme");
  if (enabled && currentTheme === "retro") {
    let scanlinesOverlay = document.querySelector(".wall-scanlines-overlay");
    if (!scanlinesOverlay) {
      scanlinesOverlay = document.createElement("div");
      scanlinesOverlay.className = "wall-scanlines-overlay";
      document.body.appendChild(scanlinesOverlay);
    }
    scanlinesOverlay.hidden = false;
  } else {
    const scanlinesOverlay = document.querySelector(".wall-scanlines-overlay");
    if (scanlinesOverlay) {
      scanlinesOverlay.hidden = true;
    }
  }
}

function applyHeaderTitle(title) {
  headerTitle = title || "";
  if (headerTitleEl) {
    if (headerTitle) {
      // Store/display the title as typed; CSS uppercases it for the
      // split-flap look. JS never rewrites the case.
      headerTitleEl.textContent = headerTitle;
    } else {
      headerTitleEl.textContent = headerTitleEl.dataset.defaultTitle || DEFAULT_HEADER_TITLE;
    }
  }
}

function applyTerminalTheme(theme) {
  // The theme is already resolved (never "auto") by currentTerminalTheme()
  // or by the select handler (which re-resolves saved "auto" below).
  document.documentElement.setAttribute("data-term-theme", theme);
  // Create or update scanlines overlay for retro theme
  let scanlinesOverlay = document.querySelector(".wall-scanlines-overlay");
  if (!scanlinesOverlay && terminalLookEnabled) {
    scanlinesOverlay = document.createElement("div");
    scanlinesOverlay.className = "wall-scanlines-overlay";
    document.body.appendChild(scanlinesOverlay);
  }
  if (scanlinesOverlay) {
    scanlinesOverlay.hidden = theme !== "retro";
  }
  // Select always shows the saved preference (which may be "auto")
  if (terminalThemeSelect) {
    terminalThemeSelect.value = getSavedTerminalTheme();
  }
}

const POLL_INTERVAL_MS = 30_000;
const STALE_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes

const boards = {
  bart: document.querySelector('section.board[data-mode="bart"]'),
  ferry: document.querySelector('section.board[data-mode="ferry"]'),
  bus: document.querySelector('section.board[data-mode="bus"]'),
  fitness: document.querySelector('section.board[data-mode="fitness"]'),
};

const tabs = document.querySelectorAll(".mode-tabs [role=\"tab\"]");
const clockEl = document.querySelector(".clock");
const editLayoutBtn = document.querySelector(".edit-layout-btn");
const editModePanel = document.querySelector("#edit-mode-panel");
const editModeHiddenEl = document.querySelector(".edit-mode-hidden");
const resetLayoutBtn = document.querySelector(".reset-layout-btn");
const doneEditBtn = document.querySelector(".done-edit-btn");
const terminalLookBtn = document.querySelector(".terminal-look-btn");
const headerTitleEl = document.querySelector(".header-title");
const terminalThemeSelect = document.querySelector("#terminal-theme-select");

// Store previous departures for character diffing
const previousDepartures = {
  bart: [],
  ferry: [],
  bus: [],
  fitness: [],
};

// Track previous departures for terminal typing animation
const previousTerminalDepartures = {
  bart: [],
  ferry: [],
  bus: [],
  fitness: [],
};

// Track consecutive failures per board (for issue #39)
const consecutiveFailures = {
  bart: 0,
  ferry: 0,
  bus: 0,
  fitness: 0,
};

// Track whether we have ever received good data for each board
const hasGoodData = {
  bart: false,
  ferry: false,
  bus: false,
  fitness: false,
};

// Destination tile cap per mode
const DEST_CAP_THRESHOLD_PX = 155;
const destCaps = { bart: 12, ferry: 12, bus: 12 };

// Track configured modes to avoid stale badge on unconfigured
const configuredModes = new Set(Object.keys(boards).filter((mode) => {
  const board = boards[mode];
  return board && !board.dataset.unconfigured;
}));

// Wall view state
let wallModeActive = false;
let wallModeType = null; // "square" or "terminal"
let terminalTheme = "light";
let wallModes = [];
let currentWallModeIndex = 0;
let wallRotationTimer = null;
let wallRotationInterval = 15_000;

// Terminal look state (dashboard)
let terminalLookEnabled = false;
let headerTitle = ""; // empty = use default
let terminalLookFromKey = false; // true when set by key3, false when set by header button

// Layout model
const DEFAULT_TILES = [
  { id: "bart", title: "BART", width: "half" },
  { id: "ferry", title: "Ferry", width: "half" },
  { id: "bus", title: "Bus", width: "half" },
  { id: "fitness", title: "Fitness", width: "full" },
];

let layoutModel;
let editModeActive = false;
let dragState = null; // { sourceEl, sourceMode, ghostEl, startX, startY }

// Toggle tiles state
let toggleTilesInitialized = false;

function updateClock() {
  const now = new Date();
  clockEl.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function showMode(mode) {
  // Update board visibility (for mobile <600px)
  for (const [key, board] of Object.entries(boards)) {
    if (board) {
      board.dataset.active = key === mode;
    }
  }
  // Update tab aria-selected
  for (const tab of tabs) {
    tab.setAttribute("aria-selected", tab.dataset.mode === mode);
  }
}

async function fetchBoard() {
  try {
    const res = await fetch("/api/board");
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      return { error: true, status: res.status, message: errorData.error || `HTTP ${res.status}` };
    }
    return await res.json();
  } catch (err) {
    console.error("Failed to fetch board:", err);
    return { error: true, status: 0, message: err.message };
  }
}

function measureDestCap(boardEl) {
  const cell = boardEl.querySelector(".departures td.destination-cell");
  if (!cell) return null;
  const style = window.getComputedStyle(cell);
  const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  const width = cell.clientWidth - pad;
  if (!Number.isFinite(width) || width <= 0) return null;
  return width >= DEST_CAP_THRESHOLD_PX ? 12 : 10;
}

function renderDepartures(boardEl, data, mode, capOverride, isWall = false, isTerminal = false) {
  const tbody = boardEl.querySelector(".departures tbody");
  if (!tbody) return;

  if (!data || !data.departures?.length) {
    tbody.innerHTML = "";
    const tr = document.createElement("tr");
    tr.className = "empty-row";
    const td = document.createElement("td");
    td.setAttribute("colspan", "4");
    td.textContent = isWall ? "NO DEPARTURES" : "No departures";
    tr.appendChild(td);
    tbody.appendChild(tr);
    previousDepartures[mode] = [];
    if (isTerminal) previousTerminalDepartures[mode] = [];
    return;
  }

  const cap = capOverride ?? destCaps[mode] ?? 12;
  const newDepartures = data.departures;
  const oldDepartures = isTerminal ? previousTerminalDepartures[mode] : (previousDepartures[mode] || []);

  tbody.innerHTML = "";
  const maxRows = (isWall || isTerminal) ? 5 : newDepartures.length;
  for (let i = 0; i < Math.min(newDepartures.length, maxRows); i++) {
    const dep = newDepartures[i];
    const oldDep = oldDepartures[i] || {};

    const tr = document.createElement("tr");

    // Line chip cell with visually hidden accessible label
    const lineChipCell = createLineChipCell(dep, isTerminal);
    const accessibleLabel = getAccessibleLabel(dep);
    const srSpan = document.createElement("span");
    srSpan.className = "visually-hidden";
    srSpan.textContent = accessibleLabel;
    lineChipCell.prepend(srSpan);
    tr.appendChild(lineChipCell);

    // Destination - capped to the current tile cap (12, or 10 on narrow
    // cells) so long names never overflow into the MIN column (issue #6).
    // For wall view, use larger cap (16 tiles) and wall destination formatting.
    // For terminal mode, no split-flap tiles — text renders directly with typing animation.
    const isBart = mode === "bart";
    let oldDest, newDest;
    if (isWall || isTerminal) {
      oldDest = formatWallDestination(
        isBart ? oldDep.destination : abbreviateDestination(oldDep.destination),
        16
      );
      newDest = formatWallDestination(
        isBart ? dep.destination : abbreviateDestination(dep.destination),
        16
      );
    } else {
      oldDest = formatDestination(
        isBart ? oldDep.destination : abbreviateDestination(oldDep.destination),
        cap
      );
      newDest = formatDestination(
        isBart ? dep.destination : abbreviateDestination(dep.destination),
        cap
      );
    }
    const destChanges = diffStrings(oldDest, newDest);
    const destTileCount = (isWall || isTerminal) ? 16 : cap;

    if (isTerminal) {
      // Terminal mode: render text with typing animation
      const destTd = document.createElement("td");
      destTd.className = "destination-cell";
      const typingSpan = document.createElement("span");
      typingSpan.className = "term-typing";
      typingSpan.textContent = newDest;
      destTd.appendChild(typingSpan);
      // Add cursor after typing completes
      setTimeout(() => {
        const cursor = document.createElement("span");
        cursor.className = "term-cursor";
        cursor.setAttribute("aria-hidden", "true");
        destTd.appendChild(cursor);
      }, 300);
      tr.appendChild(destTd);
    } else {
      // Normal/square wall mode: use split-flap
      tr.appendChild(createSplitFlapCell(newDest, destChanges, "destination-cell", destTileCount));
    }

    // Minutes - use split-flap if changed (or plain text for terminal)
    const oldMin = formatMinutes(oldDep.minutes);
    const newMin = formatMinutes(dep.minutes);
    const minChanges = diffStrings(oldMin, newMin);

    if (isTerminal) {
      const minTd = document.createElement("td");
      minTd.className = "minutes-cell";
      const typingSpan = document.createElement("span");
      typingSpan.className = "term-typing";
      typingSpan.textContent = newMin;
      minTd.appendChild(typingSpan);
      if (newMin === "NOW") {
        minTd.classList.add("boarding");
      }
      setTimeout(() => {
        const cursor = document.createElement("span");
        cursor.className = "term-cursor";
        cursor.setAttribute("aria-hidden", "true");
        minTd.appendChild(cursor);
      }, 300);
      tr.appendChild(minTd);
    } else {
      const minCell = createSplitFlapCell(newMin, minChanges, "minutes-cell");
      if (newMin === "NOW") {
        minCell.classList.add("boarding");
      }
      tr.appendChild(minCell);
    }

    // Platform - use split-flap if changed (or plain text for terminal)
    const oldPlat = oldDep.platform || oldDep.remarks || "";
    const newPlat = dep.platform || dep.remarks || "";
    const platChanges = diffStrings(oldPlat, newPlat);

    if (isTerminal) {
      const platTd = document.createElement("td");
      platTd.className = "platform-cell";
      const typingSpan = document.createElement("span");
      typingSpan.className = "term-typing";
      typingSpan.textContent = newPlat;
      platTd.appendChild(typingSpan);
      setTimeout(() => {
        const cursor = document.createElement("span");
        cursor.className = "term-cursor";
        cursor.setAttribute("aria-hidden", "true");
        platTd.appendChild(cursor);
      }, 300);
      tr.appendChild(platTd);
    } else {
      tr.appendChild(createSplitFlapCell(newPlat, platChanges, "platform-cell"));
    }

    tbody.appendChild(tr);
  }

  // After rendering, sync the cap with the real cell width: if the
  // measured cap differs from the one used, re-render once with it. The
  // override guard keeps this to a single extra pass.
  if (capOverride === undefined && !isWall && !isTerminal) {
    const measured = measureDestCap(boardEl);
    if (measured && measured !== cap) {
      destCaps[mode] = measured;
      renderDepartures(boardEl, data, mode, measured);
      return;
    }
  }
  destCaps[mode] = cap;

  // Update previous departures for next diff
  if (isTerminal) {
    previousTerminalDepartures[mode] = newDepartures.map((d) => ({
      destination: d.destination || "",
      minutes: d.minutes,
      platform: d.platform || d.remarks || "",
    }));
  } else {
    previousDepartures[mode] = newDepartures.map((d) => ({
      destination: d.destination || "",
      minutes: d.minutes,
      platform: d.platform || d.remarks || "",
    }));
  }
}

function updateBoard(boardEl, data, mode, isWall = false, isTerminal = false) {
  if (!data) return;

  const updatedEl = boardEl.querySelector(".updated");
  const staleBadge = boardEl.querySelector(".badge.stale");
  const stopNameEl = boardEl.querySelector(".stop-name");

  if (!updatedEl || !staleBadge || !stopNameEl) {
    console.error(`Missing required elements in board for mode ${mode}`);
    return;
  }

  if (data.stop) stopNameEl.textContent = data.stop;

  // Handle unconfigured boards (ferry/bus) - show COMING SOON, no stale badge.
  if (data.unconfigured) {
    stopNameEl.textContent = mode === "ferry" ? "FERRY" : "BUS";
    const comingSoon = mode === "ferry" ? "FERRY \u00B7 COMING SOON" : "BUS \u00B7 COMING SOON";
    const tbody = boardEl.querySelector(".departures tbody");
    if (tbody) {
      tbody.innerHTML = "";
      const tr = document.createElement("tr");
      tr.className = "empty-row";
      const td = document.createElement("td");
      td.setAttribute("colspan", "4");
      td.textContent = (isWall || isTerminal) ? comingSoon : comingSoon;
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
    // No stale badge for unconfigured
    staleBadge.hidden = true;
    updatedEl.textContent = "";
    return;
  }

  if (data.updatedAt) {
    const dt = new Date(data.updatedAt);
    updatedEl.textContent = `UPDATED ${dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}`;

    // Check if data is stale (older than 2 minutes) - only for configured modes
    const isStale = data.stale || Date.now() - dt.getTime() > STALE_THRESHOLD_MS;
    staleBadge.hidden = !isStale;
  } else {
    staleBadge.hidden = false;
  }

  renderDepartures(boardEl, data, mode, undefined, isWall, isTerminal);
}

async function poll() {
  const data = await fetchBoard();
  if (data) {
    if (data.error) {
      // Error response from API - handle per board
      if (wallModeActive) {
        // In wall mode, only handle the currently visible board
        const currentMode = wallModes[currentWallModeIndex];
        const boardEl = boards[currentMode];
        if (boardEl) {
          handleBoardFailure(boardEl, currentMode, data.message, true, wallModeType === "terminal");
        }
      } else {
        // Normal mode: on HTTP failure, fetchBoard() returns a top-level
        // error object with NO per-mode keys. Handle failure for all
        // configured boards with the same message.
        for (const [mode, boardEl] of Object.entries(boards)) {
          if (boardEl && configuredModes.has(mode)) {
            handleBoardFailure(boardEl, mode, data.message, false, terminalLookEnabled);
          }
        }
      }
      return;
    }
    // Endpoint OK: dispatch each board on its own state (issue #45). A board with
    // an error field is a per-board failure and must not wipe the last good rows.
    if (wallModeActive) {
      // In wall mode, only update the currently visible board
      const currentMode = wallModes[currentWallModeIndex];
      const boardEl = boards[currentMode];
      if (boardEl) {
        dispatchBoard(boardEl, currentMode, data[currentMode], true, wallModeType === "terminal");
      }
    } else {
      for (const [mode, boardEl] of Object.entries(boards)) {
        if (boardEl) {
          dispatchBoard(boardEl, mode, data[mode], false, terminalLookEnabled);
        }
      }
    }
  }
}

function dispatchBoard(boardEl, mode, board, isWall, isTerminal) {
  switch (decideBoardAction(board, hasGoodData[mode])) {
    case "render":
      handleBoardSuccess(boardEl, mode, board, isWall, isTerminal);
      break;
    case "render-stale":
      // The server still holds rows from before this page loaded: show them (the
      // board is stale, so updateBoard shows the badge) and count the failure.
      hasGoodData[mode] = true;
      updateBoard(boardEl, board, mode, isWall, isTerminal);
      handleBoardFailure(boardEl, mode, board.error, isWall, isTerminal);
      break;
    case "fail":
      handleBoardFailure(boardEl, mode, board.error, isWall, isTerminal);
      break;
    case "wait": {
      // Server just started: replace the static placeholder (Loading…/COMING SOON
      // on a configured board) with an honest waiting row; keep any real rows.
      const placeholder = boardEl.querySelector(".departures tbody tr.loading-row td");
      if (placeholder) placeholder.textContent = "Waiting for data…";
      break;
    }
    default: // skip
      break;
  }
}

function handleBoardSuccess(boardEl, mode, data, isWall = false, isTerminal = false) {
  // Reset failure count on success
  consecutiveFailures[mode] = 0;
  hasGoodData[mode] = true;
  updateBoard(boardEl, data, mode, isWall, isTerminal);
}

function handleBoardFailure(boardEl, mode, message, isWall = false, isTerminal = false) {
  // Increment failure count
  consecutiveFailures[mode]++;

  // Only show ERROR if:
  // 1. We have never received good data for this board, OR
  // 2. We've hit MAX_CONSECUTIVE_FAILURES consecutive failures
  const shouldShow = shouldShowError(hasGoodData[mode], consecutiveFailures[mode]);

  if (shouldShow) {
    if (isWall || isTerminal) {
      showWallBoardError(boardEl, message, isTerminal);
    } else {
      showBoardError(boardEl, message);
      // Issue #60: the strike that trips ERROR must not leave "stale - 2/3" behind.
      const updatedEl = boardEl.querySelector(".updated");
      if (updatedEl && updatedEl.textContent) {
        updatedEl.textContent = `UPDATED (error - ${consecutiveFailures[mode]}/${MAX_CONSECUTIVE_FAILURES} failures)`;
      }
    }
  } else {
    // We have good data and haven't hit max failures yet
    // Mark the board as stale but keep showing the last good data
    const staleBadge = boardEl.querySelector(".badge.stale");
    if (staleBadge) {
      staleBadge.hidden = false;
    }
    const updatedEl = boardEl.querySelector(".updated");
    if (updatedEl && updatedEl.textContent) {
      // Update the updated text to show it's stale
      updatedEl.textContent = `UPDATED (stale - ${consecutiveFailures[mode]}/${MAX_CONSECUTIVE_FAILURES} failures)`;
    }
  }
}

// Wall view functions
function initWallMode(config) {
  wallModeActive = true;
  wallModeType = getWallModeType(); // "square" or "terminal"
  terminalTheme = wallModeType === "terminal" ? currentTerminalTheme() : null;
  wallModes = getWallModes(config);
  currentWallModeIndex = 0;
  wallRotationInterval = getRotationInterval(config);

  // Apply terminal theme to document root
  if (wallModeType === "terminal" && terminalTheme) {
    document.documentElement.setAttribute("data-term-theme", terminalTheme);
    document.documentElement.dataset.look = "terminal"; // for CSS
    document.body.setAttribute("data-wall", "terminal");
    // Create scanlines overlay for terminal mode (retro theme)
    if (!document.querySelector(".wall-scanlines-overlay")) {
      const scanlinesOverlay = document.createElement("div");
      scanlinesOverlay.className = "wall-scanlines-overlay";
      scanlinesOverlay.hidden = terminalTheme !== "retro";
      document.body.appendChild(scanlinesOverlay);
    }
  } else if (wallModeType === "square") {
    document.body.setAttribute("data-wall", "square");
  }

  // Hide mode tabs
  const modeTabs = document.querySelector(".mode-tabs");
  if (modeTabs) modeTabs.hidden = true;

  // Hide edit layout button in wall mode
  if (editLayoutBtn) editLayoutBtn.hidden = true;

  // Hide terminal look button in wall mode
  if (terminalLookBtn) terminalLookBtn.hidden = true;

  // Hide all boards initially
  for (const board of Object.values(boards)) {
    if (board) board.hidden = true;
  }

  // Show first board
  showWallBoard(currentWallModeIndex);

  // Initialize clock for wall mode (fixes issue #57)
  updateClock();
  setInterval(updateClock, 1000);

  // Initial poll to populate boards
  poll();

  // Start rotation timer
  startWallRotation();

  // Add tap/click handler to advance to next board
  document.body.addEventListener("click", handleWallTap);
  document.body.addEventListener("keydown", handleWallKeydown);

  // Wall key controls (issue #53): angel-island's 4 keys drive the wall view.
  // Only when toggles are configured; otherwise the wall view runs exactly as before.
  if (config.toggles?.enabled) {
    initWallKeyControls({
      onAdvance: (steps) => {
        for (let i = 0; i < steps; i++) advanceWallBoard();
        poll();
      },
      onPause: (paused) => {
        if (paused) {
          stopWallRotation();
        } else {
          startWallRotation(); // resume restarts the rotation timer from zero
        }
      },
      onTerminal: (terminal) => {
        // Don't clobber URL-driven terminal mode (e.g., ?wall=terminal).
        // If the URL explicitly requested terminal, let it win; key3 only
        // controls when there's no explicit wall param.
        const urlWallType = getWallModeType();
        if (urlWallType === "terminal") {
          // URL explicitly asked for terminal — ignore key3=false.
          // But still honor key3=true in case it toggles on.
          if (!terminal) return;
        }
        document.body.dataset.wall = terminal ? "terminal" : "square";
        // Also update html[data-look] for CSS
        document.documentElement.dataset.look = terminal ? "terminal" : "";
        // Update terminal theme (re-reads URL/localStorage/OS preference,
        // e.g., ?theme=retro) with proper "auto" resolution
        if (terminal) {
          applyTerminalTheme(currentTerminalTheme());
        } else {
          document.documentElement.removeAttribute("data-term-theme");
          // Hide scanlines overlay when leaving terminal mode
          const scanlinesOverlay = document.querySelector(".wall-scanlines-overlay");
          if (scanlinesOverlay) scanlinesOverlay.hidden = true;
        }
      },
      onAsleep: (asleep) => setWallSleepOverlay(asleep),
    });
  }
}

function showBoardError(boardEl, message) {
  const tbody = boardEl.querySelector(".departures tbody");
  if (!tbody) return;
  tbody.innerHTML = "";
  const tr = document.createElement("tr");
  tr.className = "error-row";
  const td = document.createElement("td");
  td.setAttribute("colspan", "4");
  td.textContent = `ERROR: ${message}`;
  tr.appendChild(td);
  tbody.appendChild(tr);
}

function showWallBoardError(boardEl, message, isTerminal = false) {
  showBoardError(boardEl, message);
  // Also update header to show error
  const stopNameEl = boardEl.querySelector(".stop-name");
  if (stopNameEl) {
    stopNameEl.textContent = "ERROR";
  }
  const updatedEl = boardEl.querySelector(".updated");
  if (updatedEl) {
    updatedEl.textContent = "";
  }
}

function showWallBoard(index) {
  // Hide all boards
  for (const board of Object.values(boards)) {
    if (board) {
      board.hidden = true;
      delete board.dataset.active;
    }
  }

  // Hide toggle tiles container
  const toggleTilesContainer = document.getElementById("toggle-tiles");
  if (toggleTilesContainer) toggleTilesContainer.hidden = true;

  // Show current board
  const mode = wallModes[index];
  const boardEl = boards[mode];
  if (boardEl) {
    boardEl.hidden = false;
    boardEl.dataset.active = "true";
  }

  // Wall mode shows one panel at a time: boards main OR toggle tiles
  const boardsMain = document.querySelector("main.boards");
  if (boardsMain) boardsMain.hidden = mode === "toggles";

  // Handle toggle tiles visibility
  if (mode === "toggles" && toggleTilesContainer) {
    if (!toggleTilesInitialized) {
      initToggleTiles();
      toggleTilesInitialized = true;
    }
    toggleTilesContainer.hidden = false;
    setToggleTilesVisible(true);
  } else {
    setToggleTilesVisible(false);
  }
}

function advanceWallBoard() {
  currentWallModeIndex = getNextModeIndex(currentWallModeIndex, wallModes);
  showWallBoard(currentWallModeIndex);
}

function startWallRotation() {
  if (wallRotationTimer) {
    clearInterval(wallRotationTimer);
  }
  wallRotationTimer = setInterval(() => {
    advanceWallBoard();
    // Trigger a poll to update the new board
    poll();
  }, wallRotationInterval);
}

function stopWallRotation() {
  if (wallRotationTimer) {
    clearInterval(wallRotationTimer);
    wallRotationTimer = null;
  }
}

function handleWallTap(event) {
  // Ignore clicks on interactive elements (tabs, etc.)
  if (event.target.closest("button, a, input, select")) return;
  advanceWallBoard();
  poll();
}

function handleWallKeydown(event) {
  // Space or Enter to advance
  if (event.code === "Space" || event.code === "Enter") {
    event.preventDefault();
    advanceWallBoard();
    poll();
  }
}

// Layout model initialization
function initLayoutModel() {
  layoutModel = new LayoutModel({ defaultTiles: DEFAULT_TILES });

  // Apply saved layout to boards
  applyLayoutToBoards();

  // Show/hide edit layout button based on whether there are multiple tiles
  const layout = layoutModel.getLayout();
  if (editLayoutBtn && layout.length > 1) {
    editLayoutBtn.hidden = false;
  }

  // Attach drag handlers at initialization (not only in edit mode)
  addInPlaceDragHandlers();
}

function applyLayoutToBoards() {
  const layout = layoutModel.getLayout();

  // Apply order, width, and hidden state to each board
  layout.forEach((tile, index) => {
    const boardEl = boards[tile.id];
    if (!boardEl) return;

    // Set order via CSS order property
    boardEl.style.order = index;

    // Set width
    boardEl.dataset.width = tile.width;

    // Set hidden state
    boardEl.hidden = tile.hidden;

    // Update mobile tab visibility
    const tab = document.querySelector(`.mode-tabs [data-mode="${tile.id}"]`);
    if (tab) {
      tab.hidden = tile.hidden;
    }
  });

  // Update mobile tab order to match layout order
  updateMobileTabsOrder();

  // Re-render edit mode panel if active
  if (editModeActive) {
    renderEditModePanel();
  }
}

function updateMobileTabsOrder() {
  const modeTabsEl = document.querySelector(".mode-tabs");
  if (!modeTabsEl) return;

  const layout = layoutModel.getLayout();
  const visibleTabs = layout.filter(t => !t.hidden).map(t => t.id);

  // Reorder tabs in DOM to match layout order
  visibleTabs.forEach((modeId, index) => {
    const tab = document.querySelector(`.mode-tabs [data-mode="${modeId}"]`);
    if (tab) {
      tab.style.order = index;
    }
  });
}

function renderEditModePanel() {
  const layout = layoutModel.getLayout();

  // Render hidden tiles list only (visible tiles are edited in-place)
  const hiddenTiles = layout.filter(t => t.hidden);
  editModeHiddenEl.innerHTML = "";
  if (hiddenTiles.length === 0) {
    editModeHiddenEl.innerHTML = '<p class="empty-message">No hidden tiles</p>';
  } else {
    const h3 = document.createElement("h3");
    h3.textContent = "Hidden tiles (click to show)";
    editModeHiddenEl.appendChild(h3);

    hiddenTiles.forEach((tile) => {
      const tileEl = createHiddenTileElement(tile);
      editModeHiddenEl.appendChild(tileEl);
    });
  }

  // Add drag handlers for in-place tile dragging
  addInPlaceDragHandlers();
}

function createHiddenTileElement(tile) {
  const div = document.createElement("div");
  div.className = "edit-tile hidden-tile";
  div.dataset.tileId = tile.id;

  // Title
  const titleSpan = document.createElement("span");
  titleSpan.className = "edit-tile-title";
  titleSpan.textContent = tile.title;

  // Show button
  const showBtn = document.createElement("button");
  showBtn.type = "button";
  showBtn.className = "edit-tile-visibility-btn show-btn";
  showBtn.textContent = "SHOW";
  showBtn.setAttribute("aria-label", `Show ${tile.title} tile`);
  showBtn.addEventListener("click", () => {
    layoutModel.setHidden(tile.id, false);
    applyLayoutToBoards();
  });

  div.appendChild(titleSpan);
  div.appendChild(showBtn);

  return div;
}

function addInPlaceDragHandlers() {
  const tiles = document.querySelectorAll(".transit-boards .board:not([hidden])");
  tiles.forEach(tile => {
    // Only add if not already added
    if (!tile.dataset.dragHandlersAdded) {
      tile.addEventListener("pointerdown", handleInPlaceDragStart);
      tile.dataset.dragHandlersAdded = "true";
    }
  });
}

function handleInPlaceDragStart(e) {
  if (e.button !== 0 && e.pointerType !== "touch") return; // Only left click or touch
  // Don't start drag if clicking on interactive elements
  if (e.target.closest(".board-header button, .board-header a, .fitness-tabs button, input, select, .edit-tile-controls button")) return;

  const tile = e.currentTarget;
  const mode = tile.dataset.mode;

  // Get index from layout model (full layout, including hidden tiles)
  const layout = layoutModel.getLayout();
  const index = layout.findIndex(t => t.id === mode);

  // Create ghost element for visual feedback
  const ghost = tile.cloneNode(true);
  ghost.classList.add("dragging");
  ghost.style.position = "fixed";
  ghost.style.pointerEvents = "none";
  ghost.style.zIndex = "1000";
  ghost.style.opacity = "0.8";
  // Hide the edit controls in the ghost
  const ghostControls = ghost.querySelector(".edit-tile-controls-overlay");
  if (ghostControls) ghostControls.style.display = "none";
  document.body.appendChild(ghost);

  dragState = {
    sourceEl: tile,
    sourceMode: mode,
    ghostEl: ghost,
    startX: e.clientX,
    startY: e.clientY,
    currentIndex: index,
    dropTarget: null, // Track the current drop target
  };

  tile.classList.add("dragging");
  document.body.classList.add("dragging");

  // Position ghost at cursor
  updateGhostPosition(e);

  // Add global pointer events
  document.addEventListener("pointermove", handleInPlaceDragMove);
  document.addEventListener("pointerup", handleInPlaceDragEnd);
  document.addEventListener("pointercancel", handleInPlaceDragEnd);
}

function updateGhostPosition(e) {
  if (!dragState || !dragState.ghostEl) return;
  dragState.ghostEl.style.left = `${e.clientX - 100}px`;
  dragState.ghostEl.style.top = `${e.clientY - 80}px`;
}

function handleInPlaceDragMove(e) {
  if (!dragState) return;
  e.preventDefault();
  updateGhostPosition(e);

  // Find drop target among visible boards
  const container = document.querySelector(".transit-boards");
  if (!container) return;

  const boards = container.querySelectorAll(".board:not([hidden]):not(.dragging)");

  // Clear indicators on all boards up front; only boards under the pointer get one
  for (const board of boards) {
    board.classList.remove("drag-over-above", "drag-over-below", "drag-over-left", "drag-over-right");
  }

  // Detect if we're in multi-column grid layout (desktop >= 900px)
  const isMultiColumn = window.innerWidth >= 900;

  let foundTarget = false;

  for (const board of boards) {
    const rect = board.getBoundingClientRect();

    // Only consider boards that actually contain the pointer
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
      continue;
    }

    const midY = rect.top + rect.height / 2;
    const midX = rect.left + rect.width / 2;

    if (isMultiColumn) {
      // In multi-column grid, check both X and Y for 2D drop targeting
      const isLeftHalf = e.clientX < midX;
      const isTopHalf = e.clientY < midY;

      if (isTopHalf && isLeftHalf) {
        board.classList.add("drag-over-above");
        dragState.dropTarget = { board, position: "above" };
      } else if (isTopHalf && !isLeftHalf) {
        board.classList.add("drag-over-left");
        dragState.dropTarget = { board, position: "left" };
      } else if (!isTopHalf && isLeftHalf) {
        board.classList.add("drag-over-right");
        dragState.dropTarget = { board, position: "right" };
      } else {
        board.classList.add("drag-over-below");
        dragState.dropTarget = { board, position: "below" };
      }
    } else {
      // Single column (mobile/tablet): Y-only targeting
      if (e.clientY < midY) {
        board.classList.add("drag-over-above");
        dragState.dropTarget = { board, position: "above" };
      } else {
        board.classList.add("drag-over-below");
        dragState.dropTarget = { board, position: "below" };
      }
    }
    foundTarget = true;
    break; // pointer is inside exactly one board (rects don't overlap in a grid)
  }

  // If no target found (dragging below all / in a gap), target is after last
  if (!foundTarget) {
    const lastBoard = boards[boards.length - 1];
    if (lastBoard) {
      dragState.dropTarget = { board: lastBoard, position: "below" };
    } else {
      dragState.dropTarget = null;
    }
  }
}

function handleInPlaceDragEnd(e) {
  if (!dragState) return;

  const sourceMode = dragState.sourceMode;
  let newIndex = dragState.currentIndex;

  if (dragState.dropTarget) {
    const container = document.querySelector(".transit-boards");
    if (container) {
      const layout = layoutModel.getLayout();
      const targetMode = dragState.dropTarget.board.dataset.mode;
      const position = dragState.dropTarget.position;

      // Use the pure helper to compute the correct full-layout insertion index
      const computedIndex = LayoutModel.computeDropIndex(layout, sourceMode, targetMode, position);
      if (computedIndex !== -1) {
        newIndex = computedIndex;
      }
    }
  }

  // Clean up drop indicators
  const container = document.querySelector(".transit-boards");
  if (container) {
    const boards = container.querySelectorAll(".board:not([hidden]):not(.dragging)");
    boards.forEach(b => {
      b.classList.remove("drag-over-above", "drag-over-below", "drag-over-left", "drag-over-right");
    });
  }

  // Perform the move if index changed
  if (newIndex !== dragState.currentIndex) {
    layoutModel.moveTile(sourceMode, newIndex);
    applyLayoutToBoards();
    announcePositionChange(sourceMode, newIndex);
  }

  // Clean up
  dragState.sourceEl.classList.remove("dragging");
  dragState.ghostEl.remove();
  document.body.classList.remove("dragging");
  dragState = null;

  document.removeEventListener("pointermove", handleInPlaceDragMove);
  document.removeEventListener("pointerup", handleInPlaceDragEnd);
  document.removeEventListener("pointercancel", handleInPlaceDragEnd);
}

function announcePositionChange(tileId, newVisibleIndex) {
  const layout = layoutModel.getLayout();
  const tile = layout.find(t => t.id === tileId);
  if (!tile) return;

  const visibleTiles = layout.filter(t => !t.hidden);
  const position = newVisibleIndex + 1;
  const total = visibleTiles.length;

  // Create aria-live announcement
  const announcement = document.createElement("div");
  announcement.setAttribute("role", "status");
  announcement.setAttribute("aria-live", "polite");
  announcement.className = "visually-hidden";
  announcement.textContent = `${tile.title} moved to position ${position} of ${total}`;
  document.body.appendChild(announcement);

  // Remove after announcement
  setTimeout(() => announcement.remove(), 1000);
}

// Edit mode toggle
function toggleEditMode() {
  editModeActive = !editModeActive;
  document.body.classList.toggle("edit-mode", editModeActive);
  editModePanel.hidden = !editModeActive;
  editLayoutBtn.setAttribute("aria-expanded", editModeActive);

  if (editModeActive) {
    editLayoutBtn.textContent = "Done editing";
    renderEditModePanel();
    // Make header title editable
    makeHeaderTitleEditable();
    // Show edit controls on each board
    addInPlaceEditControls();
    // Hide mode tabs on mobile during edit mode
    const modeTabs = document.querySelector(".mode-tabs");
    if (modeTabs && window.innerWidth < 600) {
      modeTabs.hidden = true;
    }
    // Sync terminal theme select
    if (terminalThemeSelect) {
      terminalThemeSelect.value = getSavedTerminalTheme();
    }
  } else {
    editLayoutBtn.textContent = "Edit layout";
    // Restore mode tabs on mobile
    const modeTabs = document.querySelector(".mode-tabs");
    if (modeTabs && window.innerWidth < 600) {
      modeTabs.hidden = false;
    }
    // Save header title from edit input
    saveHeaderTitleFromInput();
    // Remove edit controls from boards
    removeInPlaceEditControls();
  }
}

function makeHeaderTitleEditable() {
  if (!headerTitleEl) return;
  const currentTitle = headerTitleEl.textContent.trim();
  const defaultTitle = headerTitleEl.dataset.defaultTitle || "DEPARTURES";
  const isDefault = currentTitle === defaultTitle && !headerTitle;
  
  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 24;
  input.value = isDefault ? "" : currentTitle;
  input.placeholder = defaultTitle;
  input.setAttribute("aria-label", "Header title");
  headerTitleEl.innerHTML = "";
  headerTitleEl.appendChild(input);
  input.focus();
}

function saveHeaderTitleFromInput() {
  if (!headerTitleEl) return;
  const input = headerTitleEl.querySelector("input");
  if (!input) return;

  // Store the title as typed (case preserved); empty or the default title
  // (case-insensitive) clears back to the default. Display uppercase is CSS.
  const newTitle = normalizeHeaderTitleInput(input.value);
  const defaultTitle = headerTitleEl.dataset.defaultTitle || DEFAULT_HEADER_TITLE;

  headerTitle = newTitle;
  saveHeaderTitle(newTitle);
  headerTitleEl.textContent = newTitle || defaultTitle;
}

function addInPlaceEditControls() {
  const layout = layoutModel.getLayout();
  const visibleTiles = layout.filter(t => !t.hidden);

  visibleTiles.forEach((tile, index) => {
    const boardEl = boards[tile.id];
    if (!boardEl) return;

    // Add edit controls overlay if not already present
    if (!boardEl.querySelector(".edit-tile-controls-overlay")) {
      const controls = createInPlaceEditControls(tile, index, visibleTiles.length);
      boardEl.insertBefore(controls, boardEl.firstChild);
    }
  });
}

function createInPlaceEditControls(tile, index, totalVisible) {
  const overlay = document.createElement("div");
  overlay.className = "edit-tile-controls-overlay";
  overlay.dataset.tileId = tile.id;

  // Drag handle
  const dragHandle = document.createElement("button");
  dragHandle.type = "button";
  dragHandle.className = "edit-tile-drag-handle";
  dragHandle.setAttribute("aria-label", `Drag ${tile.title} to reorder`);
  dragHandle.innerHTML = "\u22EE\u22EE";
  dragHandle.tabIndex = 0;

  // Width toggle
  const widthBtn = document.createElement("button");
  widthBtn.type = "button";
  widthBtn.className = `edit-tile-width-btn${tile.width === "full" ? " full-width" : ""}`;
  widthBtn.textContent = tile.width === "full" ? "FULL" : "1/3";
  widthBtn.setAttribute("aria-label", `${tile.title}: switch to ${tile.width === "full" ? "1/3" : "full"} width`);
  widthBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    layoutModel.toggleWidth(tile.id);
    applyLayoutToBoards();
  });

  // Hide button
  const hideBtn = document.createElement("button");
  hideBtn.type = "button";
  hideBtn.className = "edit-tile-visibility-btn hide-btn";
  hideBtn.textContent = "HIDE";
  hideBtn.setAttribute("aria-label", `Hide ${tile.title} tile`);
  hideBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    layoutModel.setHidden(tile.id, true);
    applyLayoutToBoards();
  });

  // Move earlier button
  if (index > 0) {
    const moveUpBtn = document.createElement("button");
    moveUpBtn.type = "button";
    moveUpBtn.className = "edit-tile-move-btn";
    moveUpBtn.textContent = "\u2191";
    moveUpBtn.setAttribute("aria-label", `Move ${tile.title} earlier`);
    moveUpBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      layoutModel.moveTile(tile.id, index - 1);
      applyLayoutToBoards();
      announcePositionChange(tile.id, index - 1);
    });
    overlay.appendChild(moveUpBtn);
  }

  // Move later button
  if (index < totalVisible - 1) {
    const moveDownBtn = document.createElement("button");
    moveDownBtn.type = "button";
    moveDownBtn.className = "edit-tile-move-btn";
    moveDownBtn.textContent = "\u2193";
    moveDownBtn.setAttribute("aria-label", `Move ${tile.title} later`);
    moveDownBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      layoutModel.moveTile(tile.id, index + 1);
      applyLayoutToBoards();
      announcePositionChange(tile.id, index + 1);
    });
    overlay.appendChild(moveDownBtn);
  }

  overlay.appendChild(dragHandle);
  overlay.appendChild(widthBtn);
  overlay.appendChild(hideBtn);

  return overlay;
}

function removeInPlaceEditControls() {
  document.querySelectorAll(".edit-tile-controls-overlay").forEach(el => el.remove());
}

function resetLayout() {
  layoutModel.reset();
  applyLayoutToBoards();
  // Reset header title to default
  headerTitle = "";
  saveHeaderTitle("");
  if (headerTitleEl) {
    headerTitleEl.textContent = headerTitleEl.dataset.defaultTitle || "DEPARTURES";
  }
  // If in edit mode, update the input
  if (editModeActive) {
    const input = headerTitleEl.querySelector("input");
    if (input) {
      input.value = "";
    }
  }
}

// Initialize
function init() {
  // Initialize terminal look and header title for all modes
  const savedTerminalLook = getSavedTerminalLook();
  const urlParams = new URLSearchParams(window.location.search);
  const urlWall = urlParams.get("wall");

  // Apply terminal theme for both wall and dashboard
  applyTerminalTheme(currentTerminalTheme());

  // Apply header title from URL or localStorage
  applyHeaderTitle(currentHeaderTitle());

  // Check for wall mode (square or terminal)
  if (isWallMode()) {
    // For wall mode, terminal look is controlled by ?wall=terminal
    if (urlWall === "terminal") {
      applyTerminalLook(true, true); // fromKey = true for wall mode
    }
    // Fetch config to determine which modes are available
    fetch("/api/config")
      .then((res) => res.json())
      .then((config) => {
        initWallMode(config);
      })
      .catch((err) => {
        console.error("Failed to load config for wall mode:", err);
        // Fallback: assume all modes
        initWallMode({
          bart: { stations: ["FTVL"] },
          ferry: { stops: ["7206"] },
          bus: { stops: ["57727"] },
        });
      });
    return;
  }

  // Normal mode initialization
  initLayoutModel();
  showMode("bart");
  updateClock();
  setInterval(updateClock, 1000);
  poll();
  setInterval(poll, POLL_INTERVAL_MS);

  // Initialize terminal look from localStorage (dashboard)
  applyTerminalLook(savedTerminalLook, false);
  // Normal mode owns the button: make it visible (wall mode keeps it hidden).
  if (terminalLookBtn) terminalLookBtn.hidden = false;

  // Initialize toggle tiles in normal mode
  if (!toggleTilesInitialized) {
    initToggleTiles();
    toggleTilesInitialized = true;
  }
  // Start toggle tiles polling in normal mode (always visible)
  setToggleTilesVisible(true);

  // Start dashboard toggle polling for key3 (if toggles enabled)
  startDashboardTogglePoll();

  // Terminal look button handler (normal mode only — this code is never
  // reached in wall mode, but stopPropagation keeps the click from ever
  // bubbling into any body-level tap handler).
  if (terminalLookBtn) {
    terminalLookBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (wallModeActive) return; // safety: never toggle from a wall view
      const newLook = !terminalLookEnabled;
      applyTerminalLook(newLook, false);
      saveTerminalLook(newLook);
      // Trigger immediate re-render so chips update to terminal/normal styles
      poll();
    });
  }

  // Terminal theme select handler
  if (terminalThemeSelect) {
    terminalThemeSelect.addEventListener("change", (e) => {
      const theme = e.target.value;
      saveTerminalTheme(theme);
      // Resolve "auto" via the live environment before applying.
      applyTerminalTheme(currentTerminalTheme());
    });
  }

  // Tab switching
  for (const tab of tabs) {
    tab.addEventListener("click", () => showMode(tab.dataset.mode));
  }

  // Edit layout button
  if (editLayoutBtn) {
    editLayoutBtn.addEventListener("click", toggleEditMode);
  }

  // Edit mode panel buttons
  if (resetLayoutBtn) {
    resetLayoutBtn.addEventListener("click", resetLayout);
  }
  if (doneEditBtn) {
    doneEditBtn.addEventListener("click", toggleEditMode);
  }

  // Close edit mode on Escape key
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && editModeActive) {
      toggleEditMode();
    }
  });

  // Handle window resize for mobile tab visibility
  window.addEventListener("resize", () => {
    const modeTabs = document.querySelector(".mode-tabs");
    if (modeTabs && editModeActive && window.innerWidth < 600) {
      modeTabs.hidden = true;
    } else if (modeTabs && !editModeActive && window.innerWidth < 600) {
      modeTabs.hidden = false;
    }
  });
}

// Run initialization
init();

// Export for testing
window.__bayBoard = {
  poll,
  updateBoard,
  renderDepartures,
  showMode,
  initWallMode,
  advanceWallBoard,
  layoutModel,
  getLayout: () => layoutModel?.getLayout(),
  toggleEditMode,
};