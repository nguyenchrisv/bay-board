import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readFile } from "node:fs/promises";
import { createPoller, resetPoller } from "../src/poller.js";
import { setTestConfig, setTestPoller, clearTestOverrides, setTestPosey, handleRequest } from "../src/server.js";
import { PoseyClient } from "../src/services/posey.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const FIXTURE_DIR = join(__dirname, "fixtures");

// Dynamically import Playwright; skip entire suite if not available
let chromium;
try {
  const playwright = await import("playwright");
  chromium = playwright.chromium;
} catch {
  // Playwright not installed - skip all tests in this suite, LOUDLY
  console.error(
    "WARNING: Playwright not installed - browser tests SKIPPED (false-green risk). " +
    "Install in a dev sandbox only (CI forbids deps): npm install @playwright/test && npx playwright install chromium"
  );
  describe.skip("Toggle tiles Playwright screenshots (Playwright not available)", () => {
    test("skipped - Playwright not installed", () => {});
  });
  // Exit early if Playwright not available
  if (!chromium) {
    // Don't run the rest of this module
  }
}

async function loadFixture(name) {
  const content = await readFile(join(FIXTURE_DIR, name), "utf-8");
  return JSON.parse(content.replace(/^\uFEFF/, ""));
}

function createTestConfig() {
  return async () => ({
    bartApiKey: "TEST_KEY_12345",
    api511Key: "TEST_511_KEY",
    bart: { stations: ["FTVL"] },
    ferry: { operator: "SB", stops: ["7206"] },
    bus: { operator: "AC", stops: ["57727", "57780"], lines: ["O"] },
    budget511PerHour: 55,
    wallRotationMs: 15_000,
    poseyTubeUrl: "http://localhost:9999", // Not used in tests (we use testPosey)
    poseyTubeToken: "test-token",
    toggles: { enabled: true },
  });
}

function createMockFetch(fixtures) {
  return async (url) => {
    if (url.includes("/api/etd.aspx")) {
      return {
        ok: true,
        text: async () => JSON.stringify(fixtures.etd),
      };
    }
    if (url.includes("/api/bsa.aspx")) {
      return {
        ok: true,
        text: async () => JSON.stringify(fixtures.bsa),
      };
    }
    if (url.includes("/transit/StopMonitoring")) {
      return {
        ok: true,
        arrayBuffer: async () => {
          const text = JSON.stringify(fixtures.sf511);
          return new TextEncoder().encode(text).buffer;
        },
      };
    }
    return { ok: false, status: 404 };
  };
}

function createFakeTimers() {
  const timers = [];
  let currentTime = 0;

  const setTimeoutImpl = (fn, delay) => {
    const id = { fn, delay, scheduledAt: currentTime };
    timers.push(id);
    return id;
  };

  const clearTimeoutImpl = (id) => {
    const idx = timers.indexOf(id);
    if (idx >= 0) timers.splice(idx, 1);
  };

  const advance = async (ms) => {
    currentTime += ms;
    const due = timers.filter((t) => currentTime - t.scheduledAt >= t.delay);
    for (const timer of due) {
      const idx = timers.indexOf(timer);
      if (idx >= 0) timers.splice(idx, 1);
      const result = timer.fn();
      if (result && typeof result.then === "function") {
        await result;
      }
    }
  };

  return { setTimeoutImpl, clearTimeoutImpl, advance, getTimers: () => timers };
}

let server;
let baseUrl;
let mockTimers;
let browser;
let page;

async function startServer() {
  const mod = await import("../src/server.js");
  server = createServer(mod.handleRequest);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  baseUrl = `http://localhost:${port}`;
}

async function stopServer() {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function startBrowser() {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 720, height: 720 } });
}

async function stopBrowser() {
  if (browser) {
    await browser.close();
  }
}

function createTestToggles() {
  return [
    { name: "key1", label: "Key 1", value: false, since: "2024-01-15T10:00:00Z", source: "physical", flips: 0, pressed: false },
    { name: "key2", label: "Key 2", value: true, since: "2024-01-15T10:05:00Z", source: "physical", flips: 5, pressed: false },
    { name: "key3", label: "Key 3", value: false, since: "2024-01-15T10:10:00Z", source: "api", flips: 2, pressed: false },
    { name: "key4", label: "Key 4", value: true, since: "2024-01-15T10:15:00Z", source: "physical", flips: 10, pressed: false },
  ];
}

function createTestPosey(toggles) {
  const client = new PoseyClient("http://localhost:9999", "test-token");
  client.listToggles = async () => ({ toggles, version: 1 });
  client.setToggle = async (name, body) => {
    const idx = toggles.findIndex((t) => t.name === name);
    if (idx === -1) {
      const err = new Error("Toggle not found");
      err.status = 404;
      throw err;
    }
    if (body.flip === true) {
      toggles[idx].value = !toggles[idx].value;
    } else if (body.value !== undefined) {
      toggles[idx].value = body.value;
    }
    toggles[idx].version = 2;
    return toggles[idx];
  };
  return client;
}

if (chromium) {
  describe("Toggle tiles Playwright screenshots", () => {
    before(async () => {
      resetPoller();
      clearTestOverrides();

      setTestConfig(createTestConfig());

      const etdFixture = await loadFixture("bart-normal.json");
      const bsaFixture = await loadFixture("bart-advisory-normal.json");
      const sf511Fixture = await loadFixture("sf511-stopmonitoring-recorded.json");
      mockTimers = createFakeTimers();

      const testPoller = createPoller({
        fetchImpl: createMockFetch({ etd: etdFixture, bsa: bsaFixture, sf511: sf511Fixture }),
        setTimeoutImpl: mockTimers.setTimeoutImpl,
        clearTimeoutImpl: mockTimers.clearTimeoutImpl,
        nowImpl: () => new Date("2026-11-20T10:00:00Z"),
        getConfig: createTestConfig(),
      });

      await testPoller.start();
      await new Promise((resolve) => setTimeout(resolve, 10));

      setTestPoller(testPoller);
      setTestPosey(createTestPosey(createTestToggles()));

      await startServer();
      await startBrowser();
    });

    after(async () => {
      await stopBrowser();
      await stopServer();
      resetPoller();
      clearTestOverrides();
    });

    test("normal view toggle tiles render at desktop 1280px", async () => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${baseUrl}/`);

      // Wait for toggle tiles to load
      await page.waitForSelector("#toggle-tiles:not([hidden])", { timeout: 10000 });
      await page.waitForSelector(".toggle-tile", { timeout: 5000 });

      // Take screenshot
      const screenshot = await page.screenshot({ path: "test-results/toggle-tiles-desktop-1280.png" });
      assert.ok(screenshot.length > 0);

      // Verify 4 toggle tiles are present
      const tiles = await page.$$(".toggle-tile");
      assert.equal(tiles.length, 4);

      // Verify first tile is OFF (key1)
      const tile1 = await page.$('.toggle-tile[data-toggle-name="key1"]');
      assert.ok(tile1);
      const classes1 = await tile1.getAttribute("class");
      assert.ok(!classes1.includes("on"));

      // Verify second tile is ON (key2)
      const tile2 = await page.$('.toggle-tile[data-toggle-name="key2"]');
      assert.ok(tile2);
      const classes2 = await tile2.getAttribute("class");
      assert.ok(classes2.includes("on"));

      // Verify labels are present
      const labels = await page.$$(".toggle-tile-label");
      assert.equal(labels.length, 4);

      // Verify split-flap value containers
      const values = await page.$$(".toggle-tile-value .split-flap-container");
      assert.equal(values.length, 4);
    });

    test("normal view toggle tiles render at mobile 375px", async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(`${baseUrl}/`);

      // Wait for toggle tiles to load
      await page.waitForSelector("#toggle-tiles:not([hidden])", { timeout: 10000 });
      await page.waitForSelector(".toggle-tile", { timeout: 5000 });

      // Take screenshot
      const screenshot = await page.screenshot({ path: "test-results/toggle-tiles-mobile-375.png" });
      assert.ok(screenshot.length > 0);

      // Verify 4 toggle tiles are present (stacked vertically on mobile)
      const tiles = await page.$$(".toggle-tile");
      assert.equal(tiles.length, 4);

      // Verify grid is single column on mobile
      // getComputedStyle returns used pixel values (e.g., "327px"), not the authored "1fr"
      const gridStyle = await page.evaluate(() => {
        const row = document.querySelector(".toggle-tiles-row");
        return window.getComputedStyle(row).gridTemplateColumns;
      });
      // Single column = one track in the computed value
      const columnCount = gridStyle.trim() ? gridStyle.split(/\s+/).length : 0;
      assert.equal(columnCount, 1);
    });

    test("wall view square 720x720 toggle tiles render", async () => {
      await page.setViewportSize({ width: 720, height: 720 });
      await page.goto(`${baseUrl}/?wall=square`);

      // Wait for initial board to load (BART)
      await page.waitForSelector('.split-flap-tile', { timeout: 10000 });
      await page.waitForSelector('section.board[data-mode="bart"]:not([hidden])', { timeout: 5000 });

      // Advance deterministically via the test hook until the toggles panel
      // un-hides - blind timed clicks race the 15s rotation timer and assume
      // a fixed mode count.
      await page.waitForFunction(
        () => window.__bayBoard && typeof window.__bayBoard.advanceWallBoard === "function",
        { timeout: 10000 }
      );
      await page.waitForFunction(
        () => {
          const hook = window.__bayBoard;
          if (document.getElementById("toggle-tiles") && !document.getElementById("toggle-tiles").hidden) return true;
          hook.advanceWallBoard();
          return false;
        },
        { timeout: 15000, polling: 100 }
      );
      await page.waitForSelector("#toggle-tiles:not([hidden])", { timeout: 10000 });
      await page.waitForSelector(".toggle-tile", { timeout: 5000 });

      // body[data-wall] must be set - wall-mode CSS (terminal tiles, layout) keys off it
      const bodyWall = await page.evaluate(() => document.body.dataset.wall);
      assert.equal(bodyWall, "square");

      // Toggle tiles must be INSIDE the 720x720 viewport (not clipped below the fold)
      const tilesVisible = await page.evaluate(() => {
        const container = document.getElementById("toggle-tiles");
        if (!container || container.hidden) return false;
        const rect = container.getBoundingClientRect();
        const first = container.querySelector(".toggle-tile");
        const firstRect = first ? first.getBoundingClientRect() : null;
        return {
          container: rect.top >= 0 && rect.top < 720 && rect.height > 0 && rect.width > 0,
          containerRect: { top: rect.top, bottom: rect.bottom },
          firstTile: firstRect ? { top: firstRect.top, bottom: firstRect.bottom, visible: firstRect.top >= 0 && firstRect.bottom <= 720 } : null,
        };
      });
      assert.ok(tilesVisible.container, `toggle-tiles container out of viewport: ${JSON.stringify(tilesVisible.containerRect)}`);
      assert.ok(tilesVisible.firstTile && tilesVisible.firstTile.visible, `first tile clipped below fold: ${JSON.stringify(tilesVisible.firstTile)}`);

      // Take screenshot
      const screenshot = await page.screenshot({ path: "test-results/toggle-tiles-wall-720.png" });
      assert.ok(screenshot.length > 0);

      // Verify no scrollbars
      const hasScroll = await page.evaluate(() => {
        return document.documentElement.scrollWidth > document.documentElement.clientWidth ||
               document.documentElement.scrollHeight > document.documentElement.clientHeight;
      });
      assert.equal(hasScroll, false);

      // Verify 4 toggle tiles are present (stacked vertically in wall view)
      const tiles = await page.$$(".toggle-tile");
      assert.equal(tiles.length, 4);

      // Verify labels are present
      const labels = await page.$$(".toggle-tile-label");
      assert.equal(labels.length, 4);

      // Verify split-flap values
      const values = await page.$$(".toggle-tile-value .split-flap-container");
      assert.equal(values.length, 4);
    });

    test("wall view toggle tile flip interaction", async () => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${baseUrl}/`);

      // Wait for toggle tiles to load
      await page.waitForSelector("#toggle-tiles:not([hidden])", { timeout: 10000 });
      await page.waitForSelector('.toggle-tile[data-toggle-name="key1"]', { timeout: 5000 });

      // Click on key1 (currently OFF) to flip it
      await page.click('.toggle-tile[data-toggle-name="key1"]');

      // Wait for the flip to complete (animation + server response)
      await page.waitForTimeout(1000);

      // Verify the tile now shows ON
      const tile1 = await page.$('.toggle-tile[data-toggle-name="key1"]');
      const classes1 = await tile1.getAttribute("class");
      assert.ok(classes1.includes("on"));

      // Verify the split-flap shows ON
      const valueText = await page.evaluate(() => {
        const tile = document.querySelector('.toggle-tile[data-toggle-name="key1"] .split-flap-container');
        return tile ? tile.textContent.trim() : "";
      });
      assert.ok(valueText.includes("ON"));
    });

    test("wall view toggle tile offline state", async () => {
      // Use test override to simulate posey-tube offline
      const { setTestPosey } = await import("../src/server.js");
      const { clearTestOverrides } = await import("../src/server.js");

      clearTestOverrides();
      setTestConfig(async () => ({
        bartApiKey: "TEST_KEY_12345",
        api511Key: "TEST_511_KEY",
        bart: { stations: ["FTVL"] },
        ferry: { operator: "SB", stops: ["7206"] },
        bus: { operator: "AC", stops: ["57727", "57780"], lines: ["O"] },
        budget511PerHour: 55,
        wallRotationMs: 15_000,
        poseyTubeUrl: "http://localhost:9999",
        poseyTubeToken: "test-token",
      }));

      // Create a failing posey client
      const failingPosey = new PoseyClient("http://localhost:9999", "test-token");
      failingPosey.listToggles = async () => {
        const err = new Error("posey-tube offline");
        err.status = 503;
        throw err;
      };
      setTestPosey(failingPosey);

      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${baseUrl}/`);

      // Wait for offline state to render
      await page.waitForSelector(".toggle-tiles-offline", { timeout: 10000 });

      // Take screenshot
      const screenshot = await page.screenshot({ path: "test-results/toggle-tiles-offline.png" });
      assert.ok(screenshot.length > 0);

      // Verify offline message
      const offlineEl = await page.$(".toggle-tiles-offline");
      assert.ok(offlineEl);
      const text = await offlineEl.textContent();
      assert.ok(text.includes("OFFLINE"));
    });
  });
}