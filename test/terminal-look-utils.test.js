// Unit tests for terminal look / theme / header title state helpers
// (issue #58). All helpers take injectable storage/inputs so they run
// in node without a DOM.

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  TERMINAL_LOOK_KEY,
  TERMINAL_THEME_KEY,
  HEADER_TITLE_KEY,
  DEFAULT_HEADER_TITLE,
  HEADER_TITLE_MAX_LENGTH,
  getSavedTerminalLook,
  saveTerminalLook,
  getSavedTerminalTheme,
  saveTerminalTheme,
  getSavedHeaderTitle,
  saveHeaderTitle,
  getTerminalTheme,
  getHeaderTitle,
  normalizeHeaderTitleInput,
} from "../public/terminal-look-utils.js";

// Minimal localStorage stand-in (no persistence, no throws).
function createMockStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe("Terminal look utils", () => {
  describe("getSavedTerminalLook / saveTerminalLook", () => {
    test("defaults to false with empty storage", () => {
      assert.equal(getSavedTerminalLook(createMockStore()), false);
    });

    test("defaults to false with no storage", () => {
      assert.equal(getSavedTerminalLook(null), false);
    });

    test("reads true after saving true", () => {
      const store = createMockStore();
      saveTerminalLook(true, store);
      assert.equal(getSavedTerminalLook(store), true);
    });

    test("reads false after saving false", () => {
      const store = createMockStore();
      saveTerminalLook(true, store);
      saveTerminalLook(false, store);
      assert.equal(getSavedTerminalLook(store), false);
    });

    test("stores under the expected key with literal string values", () => {
      const store = createMockStore();
      saveTerminalLook(true, store);
      assert.equal(store.getItem(TERMINAL_LOOK_KEY), "true");
      saveTerminalLook(false, store);
      assert.equal(store.getItem(TERMINAL_LOOK_KEY), "false");
    });
  });

  describe("getSavedTerminalTheme / saveTerminalTheme", () => {
    test("defaults to auto", () => {
      assert.equal(getSavedTerminalTheme(createMockStore()), "auto");
    });

    test("reads back a saved theme", () => {
      const store = createMockStore();
      saveTerminalTheme("retro", store);
      assert.equal(getSavedTerminalTheme(store), "retro");
    });

    test("stores under the expected key", () => {
      const store = createMockStore();
      saveTerminalTheme("light", store);
      assert.equal(store.getItem(TERMINAL_THEME_KEY), "light");
    });
  });

  describe("getSavedHeaderTitle / saveHeaderTitle", () => {
    test("defaults to empty string", () => {
      assert.equal(getSavedHeaderTitle(createMockStore()), "");
    });

    test("stores the title under the expected key", () => {
      const store = createMockStore();
      saveHeaderTitle("Caltrain", store);
      assert.equal(store.getItem(HEADER_TITLE_KEY), "Caltrain");
    });

    test("round-trips mixed case exactly as typed", () => {
      const store = createMockStore();
      saveHeaderTitle("SoMa Express", store);
      assert.equal(getSavedHeaderTitle(store), "SoMa Express");
    });
  });

  describe("getTerminalTheme", () => {
    test("?theme=light wins over saved dark", () => {
      assert.equal(
        getTerminalTheme({ search: "?theme=light", savedTheme: "dark", prefersDark: true }),
        "light"
      );
    });

    test("?theme=retro wins over saved auto", () => {
      assert.equal(getTerminalTheme({ search: "?theme=retro" }), "retro");
    });

    test("?theme=auto resolves via prefersDark=false", () => {
      assert.equal(getTerminalTheme({ search: "?theme=auto", prefersDark: false }), "light");
    });

    test("?theme=auto resolves via prefersDark=true", () => {
      assert.equal(getTerminalTheme({ search: "?theme=auto", prefersDark: true }), "dark");
    });

    test("saved theme wins when no URL param", () => {
      assert.equal(getTerminalTheme({ search: "", savedTheme: "retro", prefersDark: false }), "retro");
    });

    test("saved auto resolves via prefersDark", () => {
      assert.equal(getTerminalTheme({ savedTheme: "auto", prefersDark: true }), "dark");
      assert.equal(getTerminalTheme({ savedTheme: "auto", prefersDark: false }), "light");
    });

    test("no inputs at all defaults to light", () => {
      assert.equal(getTerminalTheme({}), "light");
    });

    test("invalid URL theme is ignored (falls back to saved)", () => {
      assert.equal(
        getTerminalTheme({ search: "?theme=neon", savedTheme: "dark", prefersDark: false }),
        "dark"
      );
    });

    test("never returns auto", () => {
      for (const search of ["", "?theme=auto", "?theme=light", "?theme=dark", "?theme=retro"]) {
        for (const savedTheme of ["auto", "light", "dark", "retro", "bogus"]) {
          for (const prefersDark of [false, true]) {
            const resolved = getTerminalTheme({ search, savedTheme, prefersDark });
            assert.ok(resolved === "light" || resolved === "dark" || resolved === "retro");
          }
        }
      }
    });
  });

  describe("getHeaderTitle", () => {
    test("?title= wins over the saved title", () => {
      assert.equal(
        getHeaderTitle({ search: "?title=RetroDisplay", savedTitle: "Caltrain" }),
        "RetroDisplay"
      );
    });

    test("?title= is trimmed", () => {
      assert.equal(getHeaderTitle({ search: "?title=%20Ferry%20" }), "Ferry");
    });

    test("saved title is used when no URL param", () => {
      assert.equal(getHeaderTitle({ search: "", savedTitle: "Caltrain" }), "Caltrain");
    });

    test("empty ?title= returns empty (explicit default)", () => {
      assert.equal(getHeaderTitle({ search: "?title=", savedTitle: "Caltrain" }), "");
    });

    test("no URL param and no saved title returns empty", () => {
      assert.equal(getHeaderTitle({}), "");
    });
  });

  describe("normalizeHeaderTitleInput", () => {
    test("stores mixed case exactly as typed (no toUpperCase)", () => {
      assert.equal(normalizeHeaderTitleInput("SoMa Express"), "SoMa Express");
    });

    test("trims surrounding whitespace", () => {
      assert.equal(normalizeHeaderTitleInput("  Ferry  "), "Ferry");
    });

    test("empty input clears to default (empty string)", () => {
      assert.equal(normalizeHeaderTitleInput(""), "");
      assert.equal(normalizeHeaderTitleInput("   "), "");
      assert.equal(normalizeHeaderTitleInput(undefined), "");
      assert.equal(normalizeHeaderTitleInput(null), "");
    });

    test("default title (any case) clears to default", () => {
      assert.equal(normalizeHeaderTitleInput("DEPARTURES"), "");
      assert.equal(normalizeHeaderTitleInput("departures"), "");
      assert.equal(normalizeHeaderTitleInput("Departures"), "");
    });

    test("caps length at 24 characters", () => {
      assert.equal(HEADER_TITLE_MAX_LENGTH, 24);
      const long = "A".repeat(40);
      assert.equal(normalizeHeaderTitleInput(long).length, HEADER_TITLE_MAX_LENGTH);
    });

    test("preserves case for other custom titles", () => {
      assert.equal(normalizeHeaderTitleInput("Oakland"), "Oakland");
      assert.notEqual(normalizeHeaderTitleInput("Oakland"), "OAKLAND");
    });
  });

  describe("constants", () => {
    test("default title is DEPARTURES", () => {
      assert.equal(DEFAULT_HEADER_TITLE, "DEPARTURES");
    });
  });
});
