// Edit layout mode never covers a tile's controls (issue #52).
// At >= 1024 px the panel is a right sidebar and the page reserves its width;
// at 600-1023 px it docks as a bottom sheet with scroll room under the boards.
// AC1: at 1280, 1440, 1920, 900 and 700 px every visible tile's drag handle and
//      buttons, and the header buttons, are the topmost element at their centre
//      (after scrolling them into the space the panel leaves free).
// AC2: at 1280 px the right-hand Bus tile can be dragged by its handle.

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTestConfig, handleRequest } from "../src/server.js";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error("WARNING: Playwright not installed - edit panel overlap browser tests SKIPPED (false-green risk).");
}

const suite = chromium ? describe : describe.skip;
const EMPTY_BOARD = {
  bart: { mode: "bart", stop: "Fruitvale", updatedAt: new Date().toISOString(), stale: false, error: null, departures: [] },
  ferry: { mode: "ferry", stop: "", updatedAt: null, stale: false, unconfigured: true, departures: [] },
  bus: { mode: "bus", stop: "", updatedAt: null, stale: false, unconfigured: true, departures: [] },
};

suite("Edit panel never covers tile controls (issue #52)", () => {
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

  async function openEditMode(width, height = 900) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/board**", (r) => r.fulfill({ json: EMPTY_BOARD }));
    await page.goto(`${baseUrl}/`);
    await page.evaluate(() => localStorage.removeItem("bayboard:layout"));
    await page.reload();
    await page.locator(".edit-layout-btn").click();
    await page.waitForSelector(".edit-tile-drag-handle");
    return { page, errors };
  }

  for (const width of [1280, 1440, 1920, 900, 700]) {
    test(`AC1: ${width} px: every tile control and header button is clickable in edit mode`, async () => {
      const { page, errors } = await openEditMode(width);
      try {
        const res = await page.evaluate(() => {
          const out = { checked: 0, blocked: [] };
          const panel = document.querySelector("#edit-mode-panel").getBoundingClientRect();
          const freeBottom = panel.left <= 0 ? panel.top : innerHeight; // bottom sheet vs sidebar
          const targets = document.querySelectorAll(
            ".board:not([hidden]) .edit-tile-controls-overlay button, .board:not([hidden]) .edit-tile-drag-handle, .header-actions button:not([hidden])"
          );
          for (const el of targets) {
            let r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            window.scrollBy(0, r.top + r.height / 2 - freeBottom / 2);
            r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            out.checked++;
            if (!hit || !(hit === el || el.contains(hit))) {
              out.blocked.push(`${el.closest(".board")?.dataset.mode || "header"}: ${el.className} under ${hit?.className || hit?.tagName}`);
            }
          }
          return out;
        });
        assert.ok(res.checked >= 15, `checked ${res.checked} controls`);
        assert.deepEqual(res.blocked, [], `covered controls at ${width} px`);
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }

  test("AC2: 1280 px: the right-hand Bus tile can be dragged by its handle", async () => {
    const { page } = await openEditMode(1280);
    try {
      const order = () => page.$$eval(".board:not([hidden])", (els) =>
        els.map((e) => [e.dataset.mode, e.getBoundingClientRect()])
          .sort((a, b) => (a[1].top - b[1].top) || (a[1].left - b[1].left))
          .map((x) => x[0]));
      const before = await order();
      assert.deepEqual(before.slice(0, 3), ["bart", "ferry", "bus"]);
      const h = await page.locator('.board[data-mode="bus"] .edit-tile-drag-handle').boundingBox();
      const t = await page.locator('.board[data-mode="bart"]').boundingBox();
      await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
      await page.mouse.down();
      for (let i = 1; i <= 15; i++) {
        await page.mouse.move(h.x + ((t.x + 20 - h.x) * i) / 15, h.y + ((t.y + t.height / 2 - h.y) * i) / 15);
      }
      await page.mouse.up();
      await page.waitForFunction(() => {
        const els = [...document.querySelectorAll(".board:not([hidden])")];
        const bus = els.find((e) => e.dataset.mode === "bus").getBoundingClientRect();
        const ferry = els.find((e) => e.dataset.mode === "ferry").getBoundingClientRect();
        return bus.left < ferry.left;
      }, undefined, { timeout: 3000 });
      const after = await order();
      assert.ok(after.indexOf("bus") < after.indexOf("ferry"), `bus moved left: ${after}`);
    } finally {
      await page.close();
    }
  });
});
