// Terminal look + header title Playwright tests (issue #58)
// AC1: dashboard header button toggles html[data-look=terminal] and persists
//      across reload via localStorage.
// AC2: line-chip colors meet WCAG AA (>= 4.5:1) in every terminal theme
//      (light/dark/retro), verified from the resolved CSS custom properties.
// AC2c: wall view row ink meets WCAG AA at DESKTOP width (1280x800) in
//      every terminal theme (QA scope addition on PR #59 — the wall's
//      row-ink rules must not depend on the ≤720x720 media query).
// AC4: header title is editable in Edit layout mode, case is preserved in
//      storage (uppercase is CSS), and ?title= overrides for RetroDisplay.
// Wall regression (QA CRITICAL 1): the toggle button is hidden AND inert on
//      wall views at 720x720 — a tap must not toggle the look or advance.
// Key3 boot (QA WARNING): a saved-ON look does not resurrect from
//      localStorage when key3 is off at boot; boot follows the value.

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
  describe.skip("Terminal look Playwright (Playwright not available)", () => {
    test("skipped - Playwright not installed", () => {});
  });
}

async function loadFixture(name) {
  const content = await readFile(join(FIXTURE_DIR, name), "utf-8");
  return JSON.parse(content.replace(/^\uFEFF/, ""));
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

  return { setTimeoutImpl, clearTimeoutImpl, advance };
}

// All keys OFF; tests flip key3 through the controllable client.
function createKeyToggles() {
  return [
    { name: "key1", label: "Key 1", value: false, since: "2024-01-15T10:00:00Z", source: "physical", flips: 0, pressed: false },
    { name: "key2", label: "Key 2", value: false, since: "2024-01-15T10:05:00Z", source: "physical", flips: 0, pressed: false },
    { name: "key3", label: "Key 3", value: false, since: "2024-01-15T10:10:00Z", source: "physical", flips: 0, pressed: false },
    { name: "key4", label: "Key 4", value: false, since: "2024-01-15T10:15:00Z", source: "physical", flips: 0, pressed: false },
  ];
}

function createControllablePosey(toggles) {
  const client = new PoseyClient("http://localhost:9999", "test-token");
  let version = 1;
  const get = (name) => toggles.find((t) => t.name === name);
  client.listToggles = async () => ({ toggles, version });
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

async function startServer() {
  server = createServer(handleRequest);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  baseUrl = `http://localhost:${port}`;
}

async function setupToggles({ togglesEnabled = true, posey = null } = {}) {
  const toggles = createKeyToggles();
  const client = posey || createControllablePosey(toggles);
  setTestConfig(async () => ({
    bartApiKey: "TEST_KEY_12345",
    api511Key: "TEST_511_KEY",
    bart: { stations: ["FTVL"] },
    ferry: { operator: "SB", stops: ["7206"] },
    bus: { operator: "AC", stops: ["57727", "57780"], lines: ["O"] },
    budget511PerHour: 55,
    wallRotationMs: 60_000,
    poseyTubeUrl: "http://localhost:9999",
    poseyTubeToken: "test-token",
    toggles: { enabled: togglesEnabled },
  }));
  // Mirrors production: toggles disabled ⇔ no posey-tube configured ⇒
  // /api/toggles answers 503 and the dashboard keeps localStorage authority.
  // With a live mock installed, the route hardcodes enabled:true and the
  // first poll would apply key3=false over the saved look.
  setTestPosey(togglesEnabled ? client : null);
  return { toggles, client };
}

// Open the dashboard (no wall param) at desktop size.
async function gotoDashboard(page, { clearStorage = true } = {}) {
  await page.setViewportSize({ width: 1280, height: 800 });
  if (clearStorage) {
    await page.goto(`${baseUrl}/?clear=1`);
    await page.evaluate(() => {
      localStorage.removeItem("bayboard:terminal-look");
      localStorage.removeItem("bayboard:terminal-theme");
      localStorage.removeItem("bayboard:header-title");
    });
  }
  await page.goto(`${baseUrl}/`);
  await page.waitForSelector("h1.header-title", { timeout: 15000 });
  await page.waitForFunction(
    () => window.__bayBoard && typeof window.__bayBoard.poll === "function",
    undefined,
    { timeout: 10000 }
  );
}

// Open a wall view at 720x720.
async function gotoWall(page, mode = "square") {
  await page.setViewportSize({ width: 720, height: 720 });
  await page.goto(`${baseUrl}/?wall=${mode}`);
  await page.waitForSelector('section.board[data-mode="bart"]:not([hidden])', { timeout: 15000 });
  await page.waitForFunction(
    () => window.__bayBoard && typeof window.__bayBoard.advanceWallBoard === "function",
    undefined,
    { timeout: 10000 }
  );
}

// WCAG relative luminance + contrast for two CSS color strings (hex or
// rgb()/rgba()), evaluated in-page. Custom properties return their declared
// value, and style.css declares the theme colors as hex.
const contrastFn = `
  (() => {
    const parse = (s) => {
      s = s.trim();
      if (s.startsWith("#")) {
        let h = s.slice(1);
        if (h.length === 3 || h.length === 4) {
          h = h.slice(0, 3).split("").map((c) => c + c).join("");
        }
        return [
          parseInt(h.slice(0, 2), 16),
          parseInt(h.slice(2, 4), 16),
          parseInt(h.slice(4, 6), 16),
        ];
      }
      const m = s.match(/rgba?\\(([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+)/);
      if (!m) throw new Error("unparsed color: " + s);
      return [Number(m[1]), Number(m[2]), Number(m[3])];
    };
    const lin = (c) => {
      c /= 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    return (a, b) => {
      const [l1, l2] = [lum(parse(a)), lum(parse(b))].sort((x, y) => y - x);
      return (l1 + 0.05) / (l2 + 0.05);
    };
  })()
`;

if (chromium) {
  describe("Terminal look + header title (issue #58)", () => {
    before(async () => {
      resetPoller();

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
      // Toggles disabled for the dashboard/wall regression tests so the
      // localStorage-backed look is authoritative (AC1 reload-persist).
      // The two key3 boot tests below enable toggles with their own setup.
      await setupToggles({ togglesEnabled: false });
      await startServer();
      browser = await chromium.launch();
    });

    after(async () => {
      if (browser) await browser.close();
      if (server) {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
      }
      resetPoller();
    });

    // AC1: the dashboard header button toggles the terminal look and the
    // choice persists across a reload (localStorage).
    test("AC1: dashboard toggle button switches look and persists across reload", async () => {
      const page = await browser.newPage();
      try {
        await gotoDashboard(page);

        const btn = page.locator("button.terminal-look-btn");
        await btn.waitFor({ state: "visible", timeout: 5000 });

        // Off by default (fresh storage)
        assert.equal(
          await page.evaluate(() => document.documentElement.dataset.look),
          ""
        );

        // Click ON: html[data-look=terminal] + localStorage true
        await btn.click();
        await page.waitForFunction(
          () => document.documentElement.dataset.look === "terminal",
          undefined,
          { timeout: 3000 }
        );
        assert.equal(
          await page.evaluate(() => localStorage.getItem("bayboard:terminal-look")),
          "true"
        );

        // Reload: look persists
        await page.reload();
        await page.waitForSelector("h1.header-title", { timeout: 15000 });
        await page.waitForFunction(
          () => document.documentElement.dataset.look === "terminal",
          undefined,
          { timeout: 5000 }
        );

        // Click OFF: look clears + localStorage false
        await page.locator("button.terminal-look-btn").click();
        await page.waitForFunction(
          () => document.documentElement.dataset.look === "",
          undefined,
          { timeout: 3000 }
        );
        assert.equal(
          await page.evaluate(() => localStorage.getItem("bayboard:terminal-look")),
          "false"
        );
      } finally {
        await page.close();
      }
    });

    // AC2: line-chip text/bg pair meets WCAG AA (>= 4.5:1) in every theme.
    // The test enables terminal look and measures the ACTUAL rendered chip
    // (computed color vs backgroundColor), not just the CSS variables.
    test("AC2: line-chip colors meet WCAG AA contrast in every terminal theme", async () => {
      const page = await browser.newPage();
      try {
        for (const theme of ["light", "dark", "retro"]) {
          // Set terminal look in localStorage BEFORE page load so initial render uses terminal mode
          await page.goto(`${baseUrl}/?clear=1`);
          await page.evaluate(() => {
            localStorage.setItem("bayboard:terminal-look", "true");
            localStorage.setItem("bayboard:terminal-theme", "auto");
          });
          await page.goto(`${baseUrl}/?theme=${theme}`);
          await page.waitForSelector("h1.header-title", { timeout: 15000 });
          await page.waitForFunction(
            (t) =>
              document.documentElement.getAttribute("data-term-theme") === t,
            theme,
            { timeout: 5000 }
          );
          // Wait for chips to render
          await page.waitForSelector(".line-chip", { timeout: 5000 });
          const ratio = await page.evaluate(
            ({ contrastSrc, theme }) => {
              const contrast = eval(contrastSrc);
              const chip = document.querySelector(".line-chip");
              if (!chip) throw new Error("no .line-chip found");
              const style = getComputedStyle(chip);
              const fg = style.color;
              const bg = style.backgroundColor;
              if (!bg || bg === "rgba(0, 0, 0, 0)" || bg === "transparent") {
                throw new Error("chip has transparent background: " + bg);
              }
              return contrast(fg, bg);
            },
            { contrastSrc: contrastFn, theme }
          );
          assert.ok(
            ratio >= 4.5,
            `line-chip contrast in ${theme} theme is ${ratio.toFixed(2)}:1, needs >= 4.5:1`
          );
        }
      } finally {
        await page.close();
      }
    });

    // Row-ink contrast (Richard, QA round 2): on the dashboard with the
    // terminal look on, the rendered row text (destination, minutes,
    // platform) must meet WCAG AA against the resolved board background in
    // every theme. body declares color: var(--ink), so this guards the
    // full inheritance chain, not just the declared custom properties.
    test("AC2b: dashboard row text meets WCAG AA contrast in every terminal theme", async () => {
      const page = await browser.newPage();
      try {
        for (const theme of ["light", "dark", "retro"]) {
          await page.goto(`${baseUrl}/?theme=${theme}`);
          await page.evaluate(() =>
            localStorage.setItem("bayboard:terminal-look", "true")
          );
          await page.reload();
          await page.waitForSelector(".departures .destination-cell", {
            timeout: 15000,
          });
          const pairs = await page.evaluate(
            ({ contrastSrc }) => {
              const contrast = eval(contrastSrc);
              const board = document.querySelector(
                ".board[data-active='true']"
              ) || document.querySelector(".board:not([hidden])");
              const bg = getComputedStyle(board).backgroundColor;
              const colors = {};
              for (const [name, sel] of [
                ["destination", ".destination-cell"],
                ["minutes", ".minutes-cell"],
                ["platform", ".platform-cell"],
              ]) {
                const cell = board.querySelector(sel);
                if (cell) colors[name] = getComputedStyle(cell).color;
              }
              const out = {};
              for (const [name, color] of Object.entries(colors)) {
                out[name] = { color, bg, ratio: contrast(color, bg) };
              }
              return out;
            },
            { contrastSrc: contrastFn }
          );
          for (const [cell, { ratio, color, bg }] of Object.entries(pairs)) {
            assert.ok(
              ratio >= 4.5,
              `${cell} contrast in ${theme} theme is ${ratio.toFixed(
                2
              )}:1 (color ${color} on ${bg}), needs >= 4.5:1`
            );
          }
          assert.ok(
            Object.keys(pairs).length >= 2,
            `expected at least destination + minutes cells in ${theme} theme`
          );
        }
      } finally {
        await page.close();
      }
    });

    // AC2c (QA scope addition, PR #59): the WALL view must pass the same
    // row-ink contrast at DESKTOP width. The wall terminal mode sets
    // html[data-look=terminal] too (app.js), so the body-level fg rule from
    // AC2b covers it — but the wall's own row-ink rules live inside the
    // ≤720x720 media query, so this locks the desktop width explicitly.
    test("AC2c: wall row text meets WCAG AA at desktop width in every terminal theme", async () => {
      const page = await browser.newPage();
      try {
        await page.setViewportSize({ width: 1280, height: 800 });
        for (const theme of ["light", "dark", "retro"]) {
          await page.goto(`${baseUrl}/?clear=1`);
          await page.evaluate(() => {
            localStorage.removeItem("bayboard:terminal-look");
            localStorage.removeItem("bayboard:terminal-theme");
          });
          await page.goto(`${baseUrl}/?wall=terminal&theme=${theme}`);
          await page.waitForSelector('section.board[data-mode="bart"]:not([hidden])', { timeout: 15000 });
          await page.waitForFunction(
            (t) => document.documentElement.getAttribute("data-term-theme") === t,
            theme,
            { timeout: 5000 }
          );
          await page.waitForSelector(".departures .destination-cell", { timeout: 15000 });
          const pairs = await page.evaluate(
            ({ contrastSrc }) => {
              const contrast = eval(contrastSrc);
              const board = document.querySelector(
                ".board[data-active='true']"
              ) || document.querySelector(".board:not([hidden])");
              const bg = getComputedStyle(board).backgroundColor;
              const colors = {};
              for (const [name, sel] of [
                ["destination", ".destination-cell"],
                ["minutes", ".minutes-cell"],
              ]) {
                const cell = board.querySelector(sel);
                if (cell) colors[name] = getComputedStyle(cell).color;
              }
              const out = {};
              for (const [name, color] of Object.entries(colors)) {
                out[name] = { color, bg, ratio: contrast(color, bg) };
              }
              return out;
            },
            { contrastSrc: contrastFn }
          );
          for (const [cell, { ratio, color, bg }] of Object.entries(pairs)) {
            assert.ok(
              ratio >= 4.5,
              `wall@1280 ${cell} contrast in ${theme} theme is ${ratio.toFixed(2)}:1 (color ${color} on ${bg}), needs >= 4.5:1`
            );
          }
          assert.ok(
            Object.keys(pairs).length >= 2,
            `expected destination + minutes cells in wall@1280 ${theme} theme`
          );
        }
      } finally {
        await page.close();
      }
    });

    // AC4: header title editable in Edit layout mode; case preserved in
    // storage; display uppercased via CSS; ?title= overrides for RetroDisplay.
    test("AC4: header title edits persist with case preserved, ?title= wins", async () => {
      const page = await browser.newPage();
      try {
        await gotoDashboard(page);

        // Enter edit mode
        await page.evaluate(() => window.__bayBoard.toggleEditMode());
        const input = page.locator("h1.header-title input");
        await input.waitFor({ state: "visible", timeout: 5000 });

        // Type a mixed-case title and leave edit mode (saves on exit)
        await input.fill("SoMa Express");
        await page.evaluate(() => window.__bayBoard.toggleEditMode());

        // Displayed uppercase via CSS, stored as typed
        assert.equal(await page.locator("h1.header-title").textContent(), "SoMa Express");
        assert.equal(
          await page.evaluate(() => localStorage.getItem("bayboard:header-title")),
          "SoMa Express"
        );
        const textTransform = await page.evaluate(
          () => getComputedStyle(document.querySelector("h1.header-title")).textTransform
        );
        assert.equal(textTransform, "uppercase");

        // Reload: custom title persists (CSS uppercases the display)
        await page.reload();
        await page.waitForSelector("h1.header-title", { timeout: 15000 });
        assert.equal(await page.locator("h1.header-title").textContent(), "SoMa Express");

        // ?title= overrides the saved title (RetroDisplay integration)
        await page.goto(`${baseUrl}/?title=RetroDisplay`);
        await page.waitForSelector("h1.header-title", { timeout: 15000 });
        assert.equal(await page.locator("h1.header-title").textContent(), "RetroDisplay");

        // Editing back to the default title clears the custom title
        await page.goto(`${baseUrl}/`);
        await page.waitForSelector("h1.header-title", { timeout: 15000 });
        await page.evaluate(() => window.__bayBoard.toggleEditMode());
        await page.locator("h1.header-title input").fill("");
        await page.evaluate(() => window.__bayBoard.toggleEditMode());
        assert.equal(await page.locator("h1.header-title").textContent(), "DEPARTURES");
        assert.equal(
          await page.evaluate(() => localStorage.getItem("bayboard:header-title")),
          ""
        );
      } finally {
        await page.close();
      }
    });

    // QA CRITICAL 1 regression: the toggle button must be hidden AND inert
    // on wall views at 720x720 — a tap must not toggle the look, write
    // localStorage, or advance the board.
    for (const wallMode of ["square", "terminal"]) {
      test(`wall ${wallMode}: terminal look button is hidden and inert at 720x720`, async () => {
        const page = await browser.newPage();
        try {
          await gotoWall(page, wallMode);

          const state = await page.evaluate(() => {
            const btn = document.querySelector("button.terminal-look-btn");
            if (!btn) return { missing: true };
            const style = getComputedStyle(btn);
            return {
              hiddenAttr: btn.hidden,
              display: style.display,
              visible: style.display !== "none" && btn.offsetParent !== null,
            };
          });

          assert.ok(!state.missing, "button exists in DOM");
          assert.equal(state.hiddenAttr, true, "button has hidden attribute in wall mode");
          assert.equal(state.display, "none", "computed display is none in wall mode");
          assert.equal(state.visible, false, "button is not visible in wall mode");

          // A real tap at the button's box center must not toggle the look
          const lookBefore = await page.evaluate(
            () => document.documentElement.dataset.look || ""
          );
          const box = await page.evaluate(() => {
            const btn = document.querySelector("button.terminal-look-btn");
            const r = btn.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
          });
          if (box.w > 0 && box.h > 0) {
            await page.mouse.click(box.x, box.y);
            await new Promise((resolve) => setTimeout(resolve, 300));
            const lookAfter = await page.evaluate(
              () => document.documentElement.dataset.look || ""
            );
            assert.equal(lookAfter, lookBefore, "tap at button box must not toggle the look");
            assert.equal(
              await page.evaluate(() => localStorage.getItem("bayboard:terminal-look")),
              null,
              "wall tap must not write localStorage"
            );
          }
        } finally {
          await page.close();
        }
      });
    }

    // QA WARNING (key3 boot): with a saved-ON look in localStorage and key3
    // OFF at boot, the first toggle poll must follow the key's value (look
    // goes off) instead of resurrecting the saved-ON state.
    test("key3 off at boot overrides saved-ON look after first toggle poll", async () => {
      const toggles = createKeyToggles();
      const client = createControllablePosey(toggles);
      await setupToggles({ posey: client });

      const page = await browser.newPage();
      try {
        await gotoDashboard(page);
        // Seed a saved-ON look, then reload with key3 OFF
        await page.evaluate(() => localStorage.setItem("bayboard:terminal-look", "true"));
        await page.reload();
        await page.waitForSelector("h1.header-title", { timeout: 15000 });
        await page.waitForFunction(
          () => window.__bayBoard && typeof window.__bayBoard.poll === "function",
          undefined,
          { timeout: 10000 }
        );

        // The saved-ON look must NOT resurrect from localStorage: the first
        // toggle poll runs immediately on boot and follows key3=off, so the
        // final state is look off. (Waiting for a transient ON state here
        // would be a race — the poll fires before the app settles.)
        await page.waitForFunction(
          () => document.documentElement.dataset.look === "",
          undefined,
          { timeout: 5000, polling: 200 }
        );
      } finally {
        await page.close();
      }
    });

    // And the mirror: key3 ON at boot turns the look on even with empty storage.
    test("key3 on at boot turns the look on with empty storage", async () => {
      const toggles = createKeyToggles();
      const client = createControllablePosey(toggles);
      client.setValue("key3", true);
      await setupToggles({ posey: client });

      const page = await browser.newPage();
      try {
        await gotoDashboard(page);
        await page.waitForFunction(
          () => document.documentElement.dataset.look === "terminal",
          undefined,
          { timeout: 5000, polling: 200 }
        );
      } finally {
        await page.close();
      }
    });
  });
}
