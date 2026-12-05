// Phones are not wall displays (issue #65).
// The 720x720 wall styles matched any viewport <= 720x720, so a 375x667 phone
// got the RetroDisplay layout (fixed 720 px page, absolute tiles stacked on top
// of each other). They now need body[data-wall] (set only by ?wall=).
// AC1: 375x667 dashboard: normal flow layout, no 720 px page, page scrolls.
// AC2: 375x667 / 390x844 edit mode: every tile is shown stacked (not only the
//      active tab) and every control is reachable above the bottom sheet.
// AC3: ?wall=square and ?wall=terminal at 720x720 still get the wall layout.

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTestConfig, handleRequest } from "../src/server.js";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error("WARNING: Playwright not installed - phone layout browser tests SKIPPED (false-green risk).");
}

const suite = chromium ? describe : describe.skip;
const BOARD = {
  bart: { mode: "bart", stop: "Fruitvale", updatedAt: new Date().toISOString(), stale: false, error: null,
    departures: [{ line: "Orange", color: "#ff9933", destination: "Richmond", minutes: 4, platform: "1" }] },
  ferry: { mode: "ferry", stop: "", updatedAt: null, stale: false, unconfigured: true, departures: [] },
  bus: { mode: "bus", stop: "", updatedAt: null, stale: false, unconfigured: true, departures: [] },
};

suite("Phone layout is not the wall layout (issue #65)", () => {
  let server, baseUrl, browser;

  before(async () => {
    setTestConfig(async () => ({ bartApiKey: "TEST", bart: { stations: ["FTVL"] }, toggles: { enabled: false } }));
    server = createServer(handleRequest);
    await new Promise((r) => server.listen(0, r));
    baseUrl = `http://localhost:${server.address().port}`;
    browser = await chromium.launch();
  });

  after(async () => {
    if (browser) await browser.close();
    if (server) { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
  });

  async function open(path, width, height) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/board**", (r) => r.fulfill({ json: BOARD }));
    await page.goto(`${baseUrl}${path}`);
    await page.evaluate(() => localStorage.removeItem("bayboard:layout"));
    await page.reload();
    await page.waitForSelector(".board");
    return { page, errors };
  }

  test("AC1: 375x667 dashboard uses the normal phone layout", async () => {
    const { page, errors } = await open("/", 375, 667);
    try {
      const m = await page.evaluate(() => {
        const bart = document.querySelector('.board[data-mode="bart"]');
        const r = bart.getBoundingClientRect();
        return {
          bodyWidth: document.body.getBoundingClientRect().width,
          htmlOverflow: getComputedStyle(document.documentElement).overflowY,
          boardPos: getComputedStyle(bart).position,
          boardRight: r.right,
          headerPos: getComputedStyle(document.querySelector(".header")).position,
          tabsShown: getComputedStyle(document.querySelector(".mode-tabs")).display !== "none",
        };
      });
      assert.equal(m.bodyWidth, 375, "page is the phone width, not 720 px");
      assert.notEqual(m.htmlOverflow, "hidden", "page can scroll");
      assert.notEqual(m.boardPos, "absolute", "tiles are in normal flow");
      assert.ok(m.boardRight <= 375, `BART tile fits the screen (right edge ${m.boardRight})`);
      assert.notEqual(m.headerPos, "fixed");
      assert.ok(m.tabsShown, "mode tabs visible on the phone dashboard");
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  });

  for (const [w, h] of [[375, 667], [390, 844]]) {
    test(`AC2: ${w}x${h} edit mode shows every tile with reachable controls`, async () => {
      const { page, errors } = await open("/", w, h);
      try {
        await page.locator(".edit-layout-btn").click();
        await page.waitForSelector(".edit-tile-drag-handle");
        const res = await page.evaluate(() => {
          const shown = [...document.querySelectorAll(".board:not([hidden])")]
            .filter((e) => e.getBoundingClientRect().height > 0).map((e) => e.dataset.mode);
          const tops = [...document.querySelectorAll(".board:not([hidden])")].map((e) => e.getBoundingClientRect().top + scrollY);
          const sheetTop = document.querySelector("#edit-mode-panel").getBoundingClientRect().top;
          const blocked = []; let checked = 0;
          for (const el of document.querySelectorAll(".board:not([hidden]) .edit-tile-controls-overlay button, .board:not([hidden]) .edit-tile-drag-handle")) {
            let r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            window.scrollBy(0, r.top + r.height / 2 - sheetTop / 2);
            r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            checked++;
            if (!hit || !(hit === el || el.contains(hit))) blocked.push(`${el.closest(".board").dataset.mode}: ${el.className}`);
          }
          return { shown, distinctTops: new Set(tops.map(Math.round)).size, checked, blocked };
        });
        assert.deepEqual(res.shown.sort(), ["bart", "bus", "ferry", "fitness"], "all tiles shown in edit mode");
        assert.equal(res.distinctTops, 4, "tiles are stacked, not on top of each other");
        assert.ok(res.checked >= 15, `checked ${res.checked} controls`);
        assert.deepEqual(res.blocked, []);
        // Reorder with a tile's own button, then Done returns to one tile per tab.
        await page.locator('.board[data-mode="bus"] .edit-tile-move-btn').first().click();
        const order = await page.$$eval(".board:not([hidden])", (els) =>
          els.map((e) => [e.dataset.mode, e.getBoundingClientRect().top]).sort((a, b) => a[1] - b[1]).map((x) => x[0]));
        assert.ok(order.indexOf("bus") < order.indexOf("ferry"), `bus moved up: ${order}`);
        await page.locator(".edit-layout-btn").click(); // header button reads "Done editing"
        const visible = await page.$$eval(".board", (els) => els.filter((e) => e.getBoundingClientRect().height > 0).length);
        assert.equal(visible, 1, "back to one tile per tab after Done");
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }

  for (const wall of ["square", "terminal"]) {
    test(`AC3: ?wall=${wall} at 720x720 still gets the wall layout`, async () => {
      const { page, errors } = await open(`/?wall=${wall}`, 720, 720);
      try {
        const m = await page.evaluate(() => ({
          headerPos: getComputedStyle(document.querySelector(".header")).position,
          htmlOverflow: getComputedStyle(document.documentElement).overflowY,
          boardPos: getComputedStyle(document.querySelector('.board[data-mode="bart"]')).position,
        }));
        assert.equal(m.headerPos, "fixed");
        assert.equal(m.htmlOverflow, "hidden");
        assert.equal(m.boardPos, "absolute");
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }
});
