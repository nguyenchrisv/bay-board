// Wall key controls Playwright tests (issue #53)
// Drives the 720x720 wall view against a controllable mock posey client to
// verify angel-island's 4 keys control next-screen / pause / theme / sleep.
// AC2's "45 s" is scaled down by using a 1 s wallRotationMs in the test
// config: 3+ rotation intervals are observed instead of 3+ at 15 s each.

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readFile } from "node:fs/promises";
import { createPoller, resetPoller } from "../src/poller.js";
import { setTestConfig, setTestPoller, setTestPosey, handleRequest } from "../src/server.js";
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
  console.error(
    "WARNING: Playwright not installed - browser tests SKIPPED (false-green risk). " +
    "Install in a dev sandbox only (CI forbids deps): npm install @playwright/test && npx playwright install chromium"
  );
  describe.skip("Wall key controls Playwright (Playwright not available)", () => {
    test("skipped - Playwright not installed", () => {});
  });
}

async function loadFixture(name) {
  const content = await readFile(join(FIXTURE_DIR, name), "utf-8");
  return JSON.parse(content.replace(/^\uFEFF/, ""));
}

// Fake timers for the server-side poller (same pattern as the toggle-tiles
// suite): the poller polls once at start, then only advances when told.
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

  return { setTimeoutImpl, clearTimeoutImpl, advance };
}

// Wall toggles all start OFF so each test drives its own state.
function createKeyToggles() {
  return [
    { name: "key1", label: "Key 1", value: false, since: "2024-01-15T10:00:00Z", source: "physical", flips: 0, pressed: false },
    { name: "key2", label: "Key 2", value: false, since: "2024-01-15T10:05:00Z", source: "physical", flips: 0, pressed: false },
    { name: "key3", label: "Key 3", value: false, since: "2024-01-15T10:10:00Z", source: "physical", flips: 0, pressed: false },
    { name: "key4", label: "Key 4", value: false, since: "2024-01-15T10:15:00Z", source: "physical", flips: 0, pressed: false },
  ];
}

// Mock posey client whose toggles the test can mutate between polls, the way
// angel-island flips keys and posey-tube bumps the version.
function createControllablePosey(toggles) {
  const client = new PoseyClient("http://localhost:9999", "test-token");
  let version = 1;
  const get = (name) => toggles.find((t) => t.name === name);
  client.listToggles = async () => ({ toggles, version });
  // Simulate physical key presses on angel-island: flip counter + version.
  client.physicalFlip = (name, times = 1) => {
    const t = get(name);
    t.flips += times;
    t.source = "physical";
    version += 1;
    return t;
  };
  // Simulate a Bay Board UI tile tap: source becomes "api".
  client.apiFlip = (name) => {
    const t = get(name);
    t.flips += 1;
    t.source = "api";
    version += 1;
    return t;
  };
  client.setValue = (name, value, source = "physical") => {
    const t = get(name);
    t.value = value;
    t.source = source;
    version += 1;
    return t;
  };
  return client;
}

let server;
let baseUrl;
let browser;
let page;

async function startServer() {
  server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  baseUrl = `http://localhost:${port}`;
}

// Per-test setup: keep the shared poller, swap config + posey.
async function setupWallKeys({ rotationMs = 60_000, togglesEnabled = true, posey = null } = {}) {
  const toggles = createKeyToggles();
  const client = posey || createControllablePosey(toggles);
  setTestConfig(async () => ({
    bartApiKey: "TEST_KEY_12345",
    api511Key: "TEST_511_KEY",
    bart: { stations: ["FTVL"] },
    ferry: { operator: "SB", stops: ["7206"] },
    bus: { operator: "AC", stops: ["57727", "57780"], lines: ["O"] },
    budget511PerHour: 55,
    wallRotationMs: rotationMs,
    poseyTubeUrl: "http://localhost:9999",
    poseyTubeToken: "test-token",
    toggles: { enabled: togglesEnabled },
  }));
  setTestPosey(client);
  return { toggles, client };
}

async function gotoWall(page, url) {
  await page.setViewportSize({ width: 720, height: 720 });
  await page.goto(url || `${baseUrl}/?wall=square`);
  await page.waitForSelector('section.board[data-mode="bart"]:not([hidden])', { timeout: 15000 });
  await page.waitForFunction(
    () => window.__bayBoard && typeof window.__bayBoard.advanceWallBoard === "function",
    { timeout: 10000 }
  );
}

function visibleBoard(page) {
  return page.evaluate(() => {
    const main = document.querySelector("main.boards");
    if (main && main.hidden) return "toggles";
    const board = [...document.querySelectorAll("section.board")].find((b) => !b.hidden);
    return board ? board.dataset.mode : null;
  });
}

if (chromium) {
  describe("Wall key controls (issue #53)", () => {
    before(async () => {
      resetPoller();

      // Shared poller with recorded fixtures (config swapped per test below)
      const etdFixture = await loadFixture("bart-normal.json");
      const bsaFixture = await loadFixture("bart-advisory-normal.json");
      const sf511Fixture = await loadFixture("sf511-stopmonitoring-recorded.json");

      const mkConfig = () => ({
        bartApiKey: "TEST_KEY_12345",
        api511Key: "TEST_511_KEY",
        bart: { stations: ["FTVL"] },
        ferry: { operator: "SB", stops: ["7206"] },
        bus: { operator: "AC", stops: ["57727", "57780"], lines: ["O"] },
        budget511PerHour: 55,
        wallRotationMs: 60_000,
        poseyTubeUrl: "http://localhost:9999",
        poseyTubeToken: "test-token",
        toggles: { enabled: true },
      });

      const testPoller = createPoller({
        fetchImpl: async (url) => {
          if (url.includes("/api/etd.aspx")) {
            return { ok: true, text: async () => JSON.stringify(etdFixture) };
          }
          if (url.includes("/api/bsa.aspx")) {
            return { ok: true, text: async () => JSON.stringify(bsaFixture) };
          }
          if (url.includes("/transit/StopMonitoring")) {
            return {
              ok: true,
              arrayBuffer: async () => {
                const text = JSON.stringify(sf511Fixture);
                return new TextEncoder().encode(text).buffer;
              },
            };
          }
          return { ok: false, status: 404 };
        },
        ...createFakeTimers(),
        nowImpl: () => new Date("2026-11-20T10:00:00Z"),
        getConfig: mkConfig,
      });
      await testPoller.start();
      await new Promise((resolve) => setTimeout(resolve, 10));

      setTestPoller(testPoller);
      await setupWallKeys();

      await startServer();
      browser = await chromium.launch();
      page = await browser.newPage({ viewport: { width: 720, height: 720 } });
    });

    after(async () => {
      if (browser) await browser.close();
      if (server) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
      resetPoller();
    });

    // AC1: key1 flips advance the wall view; two flips between polls = two
    // steps; api flips (Bay Board UI taps) never advance. Runs with a 60 s
    // rotation so the board only moves when key1 says so.
    test("AC1: key1 flips advance the wall view, api flips do not", async () => {
      const { client } = await setupWallKeys({ rotationMs: 60_000 });
      await gotoWall(page);

      // First poll is the baseline: no step from existing flips.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(await visibleBoard(page), "bart");

      // One physical flip -> next screen
      client.physicalFlip("key1");
      await page.waitForFunction(
        () => {
          const main = document.querySelector("main.boards");
          if (main && main.hidden) return true;
          const board = [...document.querySelectorAll("section.board")].find((b) => !b.hidden);
          return board && board.dataset.mode === "ferry";
        },
        { timeout: 5000, polling: 200 }
      );
      assert.equal(await visibleBoard(page), "ferry");

      // Two flips between polls -> two steps (ferry -> bus -> toggles)
      client.physicalFlip("key1", 2);
      await page.waitForFunction(
        () => {
          const main = document.querySelector("main.boards");
          if (main && main.hidden) return true;
          const board = [...document.querySelectorAll("section.board")].find((b) => !b.hidden);
          return board && board.dataset.mode === "bus";
        },
        { timeout: 5000, polling: 200 }
      );
      await page.waitForSelector("#toggle-tiles:not([hidden])", { timeout: 5000 });
      assert.equal(await visibleBoard(page), "toggles");

      // An api flip (Bay Board UI tap) must NOT advance
      client.apiFlip("key1");
      await new Promise((resolve) => setTimeout(resolve, 2500));
      assert.equal(await visibleBoard(page), "toggles");
    });

    // AC2: key2 stops the rotation; key1 still steps while paused; key2 off
    // resumes rotation from zero. 1 s rotation = 3 intervals in ~3.5 s
    // (scaled from 3 intervals at 15 s = 45 s).
    test("AC2: key2 pauses rotation, key1 still steps, resume restarts timer", async () => {
      const { client } = await setupWallKeys({ rotationMs: 1_000 });
      await gotoWall(page);

      // Pause takes effect within one poll (~1 s)
      client.setValue("key2", true);
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const pausedAt = await visibleBoard(page);

      // >= 3 rotation intervals with key2 on: nothing moves
      await new Promise((resolve) => setTimeout(resolve, 3500));
      assert.equal(await visibleBoard(page), pausedAt);

      // key1 still advances while paused
      client.physicalFlip("key1");
      await page.waitForFunction(
        (was) => {
          const main = document.querySelector("main.boards");
          const mode = main && main.hidden ? "toggles"
            : ([...document.querySelectorAll("section.board")].find((b) => !b.hidden) || {}).dataset?.mode;
          return mode !== null && mode !== was;
        },
        pausedAt,
        { timeout: 5000, polling: 200 }
      );
      const afterStep = await visibleBoard(page);
      assert.notEqual(afterStep, pausedAt);

      // key2 off -> rotation resumes (next tick within ~2 s)
      client.setValue("key2", false);
      await new Promise((resolve) => setTimeout(resolve, 2500));
      assert.notEqual(await visibleBoard(page), afterStep);
    });

    // AC7 (issue #55): other key activity bumps the toggles version every poll;
    // with key2 off the whole time, rotation must still advance on schedule.
    // Before the fix each bump re-applied "not paused" and restarted the timer.
    test("AC7: version bumps without a pause change do not defer rotation", async () => {
      const { client } = await setupWallKeys({ rotationMs: 2_500 });
      await gotoWall(page);
      await new Promise((resolve) => setTimeout(resolve, 1200)); // first key poll applied
      const seen = new Set([await visibleBoard(page)]);
      // Bump the version every 400 ms (api flips: no advance, no pause change) for 7 s.
      const bumper = setInterval(() => client.apiFlip("key4"), 400);
      try {
        const end = Date.now() + 7000;
        while (Date.now() < end) {
          seen.add(await visibleBoard(page));
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      } finally {
        clearInterval(bumper);
      }
      assert.ok(seen.size >= 2, `rotation advanced under key activity (boards seen: ${[...seen]})`);
    });

    // AC3: key3 switches square/terminal look without a reload.
    test("AC3: key3 switches square/terminal theme without reload", async () => {
      const { client } = await setupWallKeys({ rotationMs: 60_000 });
      await gotoWall(page);
      await page.evaluate(() => {
        window.__ac3Marker = "no-reload";
      });

      client.setValue("key3", true);
      await page.waitForFunction(
        () => document.body.dataset.wall === "terminal",
        { timeout: 5000, polling: 200 }
      );
      assert.equal(await page.evaluate(() => document.body.dataset.wall), "terminal");
      assert.equal(await page.evaluate(() => window.__ac3Marker), "no-reload");

      client.setValue("key3", false);
      await page.waitForFunction(
        () => document.body.dataset.wall === "square",
        { timeout: 5000, polling: 200 }
      );
      assert.equal(await page.evaluate(() => window.__ac3Marker), "no-reload");
    });

    // AC4: key4 blanks the display (black overlay) within ~1.5 s of the poll
    // and key4 off restores it.
    test("AC4: key4 sleeps and wakes the display", async () => {
      const { client } = await setupWallKeys({ rotationMs: 60_000 });
      await gotoWall(page);

      client.setValue("key4", true);
      await page.waitForSelector(".wall-sleep-overlay", { state: "visible", timeout: 3000 });

      client.setValue("key4", false);
      await page.waitForSelector(".wall-sleep-overlay", { state: "hidden", timeout: 3000 });
    });

    // AC5: reload with key2/3/4 on comes up paused, terminal, asleep.
    test("AC5: reload applies current key2/3/4 state", async () => {
      const toggles = createKeyToggles();
      toggles.find((t) => t.name === "key2").value = true;
      toggles.find((t) => t.name === "key3").value = true;
      toggles.find((t) => t.name === "key4").value = true;
      const client = createControllablePosey(toggles);
      await setupWallKeys({ rotationMs: 1_000, posey: client });

      await gotoWall(page);

      // First poll applies state immediately; give it a moment
      await page.waitForFunction(
        () => document.body.dataset.wall === "terminal",
        { timeout: 5000, polling: 200 }
      );
      await page.waitForSelector(".wall-sleep-overlay", { state: "visible", timeout: 3000 });

      // Paused: board unchanged across >= 2 rotation intervals
      const initial = await visibleBoard(page);
      await new Promise((resolve) => setTimeout(resolve, 2500));
      assert.equal(await visibleBoard(page), initial);
    });

    // AC6: device down -> wall behaves exactly as today (rotation runs, no
    // error banner, no app console errors). Also covers toggles disabled.
    test("AC6: unreachable device leaves the wall view running, silently", async () => {
      const failingPosey = new PoseyClient("http://localhost:9999", "test-token");
      failingPosey.listToggles = async () => {
        const err = new Error("posey-tube offline");
        err.status = 503;
        throw err;
      };
      await setupWallKeys({ rotationMs: 1_000, posey: failingPosey });

      const consoleErrors = [];
      const pageErrors = [];
      const onConsole = (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      };
      const onPageError = (err) => pageErrors.push(String(err));
      page.on("console", onConsole);
      page.on("pageerror", onPageError);

      try {
        await gotoWall(page);
        const first = await visibleBoard(page);
        await new Promise((resolve) => setTimeout(resolve, 3500));
        assert.notEqual(await visibleBoard(page), first); // rotation still runs

        // No JS errors. Network noise from the 503 responses is expected
        // browser logging, not an app error.
        const appErrors = consoleErrors.filter((t) => !t.startsWith("Failed to load resource"));
        assert.deepEqual(appErrors, []);
        assert.deepEqual(pageErrors, []);
      } finally {
        page.off("console", onConsole);
        page.off("pageerror", onPageError);
      }

      // Variant: toggles not configured (enabled: false) - same behavior.
      await setupWallKeys({ rotationMs: 1_000, togglesEnabled: false });
      await gotoWall(page);
      const first2 = await visibleBoard(page);
      await new Promise((resolve) => setTimeout(resolve, 3500));
      assert.notEqual(await visibleBoard(page), first2);
    });
  });
}
