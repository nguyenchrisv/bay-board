// Per-board error handling through the app's real poll() (issue #45).
// /api/board is route-mocked in the browser; each test drives window.__bayBoard.poll().
// AC1: a board with `error` keeps its last good rows (stale badge on), others update.
// AC2: the 3-strikes counter is not reset by an error board; ERROR shows on strike 3.
// AC3: good data after errors clears stale and resets the counter.
// AC4: "No data yet" (server restart) after good data keeps the rows.
// AC5: page loaded while the server only has stale cached rows shows them, stale.
// AC6: wall view (720x720): the visible board keeps its rows on an error board.

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTestConfig, handleRequest } from "../src/server.js";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error("WARNING: Playwright not installed - per-board error browser tests SKIPPED (false-green risk).");
}

const T0 = "2026-12-05T10:00:00Z";
const bartDeps = [
  { line: "Orange", color: "#ff9933", destination: "Richmond", minutes: 4, platform: "1" },
  { line: "Green", color: "#339933", destination: "Berryessa", minutes: 9, platform: "2" },
];
const ferryDeps = [{ line: "SB", color: "#0099cc", destination: "SF Ferry Bldg", minutes: 12, platform: "" }];

const good = (mode, deps, stop) => ({ mode, stop, updatedAt: new Date().toISOString(), stale: false, error: null, departures: deps });
const errored = (board, error, keepRows = true) => ({ ...board, stale: true, error, departures: keepRows ? board.departures : [] });
const unconfigured = (mode) => ({ mode, stop: "", updatedAt: null, stale: false, unconfigured: true, departures: [] });

const suite = chromium ? describe : describe.skip;

suite("Per-board error handling (issue #45)", () => {
  let server, baseUrl, browser;

  before(async () => {
    setTestConfig(async () => ({
      bartApiKey: "TEST", api511Key: "TEST511",
      bart: { stations: ["FTVL"] },
      ferry: { operator: "SB", stops: ["7206"] },
      budget511PerHour: 55, wallRotationMs: 600_000,
      toggles: { enabled: false },
    }));
    server = createServer(handleRequest);
    await new Promise((r) => server.listen(0, r));
    baseUrl = `http://localhost:${server.address().port}`;
    browser = await chromium.launch();
  });

  after(async () => {
    if (browser) await browser.close();
    if (server) { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
  });

  // Opens the page with a mutable /api/board response; returns { page, set, poll, rows, state }.
  async function open(initial, { wall = null, viewport = { width: 1280, height: 800 } } = {}) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let body = initial;
    await page.route("**/api/board**", (route) => route.fulfill({ json: body }));
    await page.goto(`${baseUrl}/${wall ? `?wall=${wall}` : ""}`);
    await page.waitForFunction(() => window.__bayBoard && typeof window.__bayBoard.poll === "function", undefined, { timeout: 10000 });
    const sel = (mode) => `section.board[data-mode="${mode}"]`;
    return {
      page, errors,
      set: (b) => { body = b; },
      poll: () => page.evaluate(() => window.__bayBoard.poll()),
      rows: (mode) => page.$$eval(`${sel(mode)} .departures tbody tr`, (trs) => trs.map((tr) => tr.innerText.replace(/\s+/g, " ").trim())),
      state: (mode) => page.$eval(sel(mode), (el) => ({
        stale: !(el.querySelector(".badge.stale")?.hidden ?? true),
        updated: el.querySelector(".updated")?.textContent || "",
        text: el.innerText,
      })),
    };
  }

  const aggregate = (bart, ferry) => ({ bart, ferry, bus: unconfigured("bus") });
  const bartGood = () => good("bart", bartDeps, "Fruitvale");
  const ferryGood = () => good("ferry", ferryDeps, "Oakland Ferry");

  test("AC1: error board keeps last good rows with stale badge; other boards still update", async () => {
    const b = await open(aggregate(bartGood(), ferryGood()));
    try {
      await b.poll();
      const before = await b.rows("bart");
      assert.ok(before.some((r) => r.includes("Richmond")), `BART rendered: ${before}`);
      const newFerry = good("ferry", [{ ...ferryDeps[0], destination: "Alameda Main St", minutes: 3 }], "Oakland Ferry");
      b.set(aggregate(errored(bartGood(), "511 budget exceeded", false), newFerry));
      await b.poll();
      const after = await b.rows("bart");
      assert.deepEqual(after, before, "BART rows unchanged on per-board error");
      const st = await b.state("bart");
      assert.equal(st.stale, true, "stale badge shown");
      assert.match(st.updated, /stale - 1\/3/);
      assert.ok(!/No departures/i.test(st.text));
      assert.ok((await b.rows("ferry")).some((r) => r.includes("Alameda Main St")), "ferry updated in the same poll");
      assert.deepEqual(b.errors, []);
    } finally { await b.page.close(); }
  });

  test("AC2/AC3: counter is not reset by error boards; ERROR on strike 3; good data recovers", async () => {
    const b = await open(aggregate(bartGood(), ferryGood()));
    try {
      await b.poll();
      b.set(aggregate(errored(bartGood(), "BART API down"), ferryGood()));
      await b.poll();
      await b.poll();
      let st = await b.state("bart");
      assert.match(st.updated, /stale - 2\/3/);
      assert.ok(!/ERROR/.test(st.text), "no ERROR before strike 3");
      await b.poll();
      st = await b.state("bart");
      assert.match(st.text, /ERROR/i, "ERROR after 3 consecutive per-board errors");
      b.set(aggregate(bartGood(), ferryGood()));
      await b.poll();
      st = await b.state("bart");
      assert.equal(st.stale, false, "stale cleared on good data");
      assert.ok(!/ERROR/.test(st.text));
      assert.ok((await b.rows("bart")).some((r) => r.includes("Richmond")));
      // Counter reset: one new error is strike 1 again, not 4.
      b.set(aggregate(errored(bartGood(), "BART API down"), ferryGood()));
      await b.poll();
      assert.match((await b.state("bart")).updated, /stale - 1\/3/);
    } finally { await b.page.close(); }
  });

  test("AC4: 'No data yet' after a server restart keeps the rows", async () => {
    const b = await open(aggregate(bartGood(), ferryGood()));
    try {
      await b.poll();
      const before = await b.rows("bart");
      const restart = { mode: "bart", stop: "FTVL", updatedAt: null, stale: true, error: "No data yet", departures: [] };
      b.set(aggregate(restart, ferryGood()));
      await b.poll();
      assert.deepEqual(await b.rows("bart"), before);
      assert.equal((await b.state("bart")).stale, true);
    } finally { await b.page.close(); }
  });

  test("AC5: fresh page while the server holds only stale cached rows shows them, stale", async () => {
    const cached = errored({ ...bartGood(), updatedAt: T0 }, "511 budget exceeded");
    const b = await open(aggregate(cached, ferryGood()));
    try {
      await b.poll();
      const rows = await b.rows("bart");
      assert.ok(rows.some((r) => r.includes("Richmond")), `cached rows shown: ${rows}`);
      const st = await b.state("bart");
      assert.equal(st.stale, true);
      assert.ok(!/ERROR/.test(st.text));
    } finally { await b.page.close(); }
  });

  test("AC6: wall view keeps the visible board's rows on an error board", async () => {
    const b = await open(aggregate(bartGood(), ferryGood()), { wall: "terminal", viewport: { width: 720, height: 720 } });
    try {
      await b.poll();
      const before = await b.rows("bart");
      assert.ok(before.some((r) => /Richmond/i.test(r)), `wall rendered: ${before}`);
      b.set(aggregate(errored(bartGood(), "BART API down", false), ferryGood()));
      await b.poll();
      assert.deepEqual(await b.rows("bart"), before);
      assert.deepEqual(b.errors, []);
    } finally { await b.page.close(); }
  });
});
