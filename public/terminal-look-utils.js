// Terminal look / theme / header title state helpers (issue #58).
// Pure functions with injectable storage + inputs so they can be unit
// tested in node without a DOM.

export const TERMINAL_LOOK_KEY = "bayboard:terminal-look";
export const TERMINAL_THEME_KEY = "bayboard:terminal-theme";
export const HEADER_TITLE_KEY = "bayboard:header-title";

export const TERMINAL_THEMES = ["auto", "light", "dark", "retro"];
export const DEFAULT_HEADER_TITLE = "DEPARTURES";
export const HEADER_TITLE_MAX_LENGTH = 24;

// Resolve the storage lazily: localStorage may be undefined in node.
function defaultStore() {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // Accessing localStorage can itself throw (sandboxed iframes).
  }
  return null;
}

export function getSavedTerminalLook(store = defaultStore()) {
  try {
    return store?.getItem(TERMINAL_LOOK_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveTerminalLook(enabled, store = defaultStore()) {
  try {
    store?.setItem(TERMINAL_LOOK_KEY, enabled ? "true" : "false");
  } catch {}
}

export function getSavedTerminalTheme(store = defaultStore()) {
  try {
    return store?.getItem(TERMINAL_THEME_KEY) || "auto";
  } catch {
    return "auto";
  }
}

export function saveTerminalTheme(theme, store = defaultStore()) {
  try {
    store?.setItem(TERMINAL_THEME_KEY, theme);
  } catch {}
}

export function getSavedHeaderTitle(store = defaultStore()) {
  try {
    return store?.getItem(HEADER_TITLE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveHeaderTitle(title, store = defaultStore()) {
  try {
    store?.setItem(HEADER_TITLE_KEY, title);
  } catch {}
}

// Resolve the effective terminal theme: ?theme= URL param wins over the
// saved preference; "auto" resolves via prefers-color-scheme. Always
// returns a concrete theme ("light" or "dark" or "retro"), never "auto".
export function getTerminalTheme({ search = "", savedTheme = "auto", prefersDark = false } = {}) {
  const params = new URLSearchParams(search);
  const urlTheme = params.get("theme");
  if (urlTheme && TERMINAL_THEMES.includes(urlTheme)) {
    return urlTheme === "auto" ? (prefersDark ? "dark" : "light") : urlTheme;
  }
  if (TERMINAL_THEMES.includes(savedTheme) && savedTheme !== "auto") {
    return savedTheme;
  }
  return prefersDark ? "dark" : "light";
}

// Header title: ?title= URL param wins over the saved value.
export function getHeaderTitle({ search = "", savedTitle = "" } = {}) {
  const params = new URLSearchParams(search);
  const urlTitle = params.get("title");
  if (urlTitle !== null) {
    return urlTitle.trim();
  }
  return savedTitle;
}

// Normalize the edited header title input. Stores the value AS TYPED
// (case preserved — uppercase display is a CSS concern, not storage).
// Empty input or the default title (case-insensitive) → "" (use default).
export function normalizeHeaderTitleInput(rawInput) {
  const value = (rawInput ?? "").trim().slice(0, HEADER_TITLE_MAX_LENGTH);
  if (value === "" || value.toLowerCase() === DEFAULT_HEADER_TITLE.toLowerCase()) {
    return "";
  }
  return value;
}
