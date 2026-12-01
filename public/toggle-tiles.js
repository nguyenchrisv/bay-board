// Toggle tiles: 4 key-toggle tiles in split-flap style for wall view
// Polls /api/toggles every 2s while visible, re-renders only on version change

const TOGGLE_POLL_INTERVAL_MS = 2_000;

let toggleTilesContainer = null;
let previousToggleVersion = -1;
let previousToggles = [];
let togglePollTimer = null;
let isVisible = false;

function initToggleTiles() {
  toggleTilesContainer = document.getElementById("toggle-tiles");
  if (!toggleTilesContainer) return;
}

function startTogglePoll() {
  if (togglePollTimer) return;
  isVisible = true;
  pollToggles();
  togglePollTimer = setInterval(pollToggles, TOGGLE_POLL_INTERVAL_MS);
}

function stopTogglePoll() {
  if (togglePollTimer) {
    clearInterval(togglePollTimer);
    togglePollTimer = null;
  }
  isVisible = false;
}

async function pollToggles() {
  if (!isVisible || !toggleTilesContainer) return;

  try {
    const res = await fetch("/api/toggles");
    if (!res.ok) {
      if (res.status === 503) {
        renderOffline();
      }
      return;
    }
    const data = await res.json();
    if (data.enabled === false) {
      // Feature disabled (env vars not set)
      toggleTilesContainer.innerHTML = "";
      toggleTilesContainer.hidden = true;
      return;
    }
    if (data.version !== undefined && data.version !== previousToggleVersion) {
      previousToggleVersion = data.version;
      renderToggles(data.toggles || []);
    }
  } catch (err) {
    console.error("Failed to fetch toggles:", err);
    renderOffline();
  }
}

function renderToggles(toggles) {
  if (!toggleTilesContainer) return;

  toggleTilesContainer.hidden = false;
  toggleTilesContainer.innerHTML = "";

  // Create a row of 4 toggle tiles
  const row = document.createElement("div");
  row.className = "toggle-tiles-row";
  row.setAttribute("role", "list");
  row.setAttribute("aria-label", "Key toggles");

  toggles.forEach((toggle, index) => {
    const tile = createToggleTile(toggle, index);
    row.appendChild(tile);
  });

  toggleTilesContainer.appendChild(row);
  previousToggles = toggles;
}

function createToggleTile(toggle, index) {
  const { name, label, value, since, source } = toggle;
  const isOn = value === true;

  const article = document.createElement("article");
  article.className = "toggle-tile" + (isOn ? " on" : "");
  article.dataset.toggleName = name;
  article.setAttribute("role", "listitem");
  article.setAttribute("tabindex", "0");
  article.setAttribute("aria-label", `${label}: ${isOn ? "ON" : "OFF"}`);
  article.setAttribute("aria-pressed", isOn ? "true" : "false");

  // Label
  const labelEl = document.createElement("div");
  labelEl.className = "toggle-tile-label";
  labelEl.textContent = label;

  // Value display with split-flap animation
  const valueContainer = document.createElement("div");
  valueContainer.className = "toggle-tile-value";

  // Create split-flap container for ON/OFF
  const splitFlapContainer = createSplitFlapValue(isOn);
  valueContainer.appendChild(splitFlapContainer);

  // Meta info (source, since)
  const metaEl = document.createElement("div");
  metaEl.className = "toggle-tile-meta";
  if (source) {
    const sourceEl = document.createElement("span");
    sourceEl.className = "toggle-tile-source";
    sourceEl.textContent = source;
    metaEl.appendChild(sourceEl);
  }
  if (since) {
    const sinceEl = document.createElement("span");
    sinceEl.className = "toggle-tile-since";
    const dt = new Date(since);
    sinceEl.textContent = `since ${dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    metaEl.appendChild(sinceEl);
  }

  article.appendChild(labelEl);
  article.appendChild(valueContainer);
  article.appendChild(metaEl);

  // Click/tap handler to flip
  article.addEventListener("click", () => handleToggleClick(name, !isOn));
  article.addEventListener("keydown", (e) => {
    if (e.code === "Space" || e.code === "Enter") {
      e.preventDefault();
      handleToggleClick(name, !isOn);
    }
  });

  return article;
}

function createSplitFlapValue(isOn) {
  const container = document.createElement("div");
  container.className = "split-flap-container";
  container.style.setProperty("--tiles", "3"); // ON/OFF = 3 chars max

  const text = isOn ? "ON" : "OFF";
  const chars = text.split("");

  chars.forEach((char, index) => {
    const tile = document.createElement("div");
    tile.className = "split-flap-tile";
    tile.style.setProperty("--char-index", index);
    tile.setAttribute("aria-hidden", "true");

    const top = document.createElement("div");
    top.className = "split-flap-half top";
    const topInner = document.createElement("span");
    topInner.className = "char-inner";
    topInner.textContent = char;
    top.appendChild(topInner);

    const bottom = document.createElement("div");
    bottom.className = "split-flap-half bottom";
    const bottomInner = document.createElement("span");
    bottomInner.className = "char-inner";
    bottomInner.textContent = char;
    bottom.appendChild(bottomInner);

    const hinge = document.createElement("div");
    hinge.className = "split-flap-hinge";

    tile.appendChild(top);
    tile.appendChild(hinge);
    tile.appendChild(bottom);

    container.appendChild(tile);
  });

  return container;
}

function renderOffline() {
  if (!toggleTilesContainer) return;
  toggleTilesContainer.hidden = false;
  toggleTilesContainer.innerHTML = "";
  const msg = document.createElement("div");
  msg.className = "toggle-tiles-offline";
  msg.textContent = "OFFLINE";
  toggleTilesContainer.appendChild(msg);
}

async function handleToggleClick(name, newValue) {
  if (!toggleTilesContainer) return;

  // Find the tile and add pending state
  const tile = toggleTilesContainer.querySelector(`[data-toggle-name="${name}"]`);
  if (tile) {
    tile.classList.add("pending");
    tile.setAttribute("aria-busy", "true");
  }

  try {
    const res = await fetch(`/api/toggles/${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: newValue }),
    });

    if (!res.ok) {
      if (res.status === 503) {
        renderOffline();
      }
      // On error, just remove pending state - server returns what actually happened
      if (tile) {
        tile.classList.remove("pending");
        tile.removeAttribute("aria-busy");
      }
      return;
    }

    const data = await res.json();
    // Re-render with the actual server response
    if (data.toggles) {
      renderToggles(data.toggles);
    } else {
      // Single toggle response - update just this one
      if (tile) {
        const isOn = data.value === true;
        tile.classList.toggle("on", isOn);
        tile.setAttribute("aria-label", `${data.label}: ${isOn ? "ON" : "OFF"}`);
        tile.setAttribute("aria-pressed", isOn ? "true" : "false");
        // Update split-flap value
        const valueContainer = tile.querySelector(".toggle-tile-value");
        if (valueContainer) {
          valueContainer.innerHTML = "";
          valueContainer.appendChild(createSplitFlapValue(isOn));
        }
      }
    }
  } catch (err) {
    console.error("Failed to toggle:", err);
  } finally {
    if (tile) {
      tile.classList.remove("pending");
      tile.removeAttribute("aria-busy");
    }
  }
}

// Handle wall view visibility changes
function setToggleTilesVisible(visible) {
  if (visible) {
    startTogglePoll();
  } else {
    stopTogglePoll();
  }
}

// Export for testing
export { initToggleTiles, startTogglePoll, stopTogglePoll, pollToggles, renderToggles, setToggleTilesVisible };