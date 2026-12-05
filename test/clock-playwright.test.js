// Header clock shows the current local time in every view (issue #57).
// The wall views used to return from init() before starting the clock, so
// `.clock` kept its 00:00 placeholder; this locks the fix from #59 in place.

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTestConfig, handleRequest } from "../src/server.js";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error("WARNING: Playwright not installed - clock browser tests SKIPPED (false-green risk).");
}

const suite = chromium ? describe : describe.skip;

suite("Header clock in every view (issue #57)", () => {
  let server, baseUrl, browser;

  before(async () => {
    setTestConfig(async () => ({
      bartApiKey: "TEST", bart: { stations: ["FTVL"] },
      wallRotationMs: 600_000, toggles: { enabled: false },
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

  const views = [
    ["dashboard", "/", { width: 1280, height: 800 }],
    ["wall square", "/?wall=square", { width: 720, height: 720 }],
    ["wall terminal", "/?wall=terminal", { width: 720, height: 720 }],
  ];

  for (const [name, path, viewport] of views) {
    test(`${name}: clock matches local HH:MM within 1 s of load and ticks`, async () => {
      // A non-UTC zone catches a clock that formats UTC instead of local time.
      const ctx = await browser.newContext({ viewport, timezoneId: "America/Los_Angeles" });
      await ctx.route("**/api/board**", (r) => r.fulfill({ json: { bart: { departures: [] }, ferry: { unconfigured: true, departures: [] }, bus: { unconfigured: true, departures: [] } } }));
      const page = await ctx.newPage();
      // Freeze at a known minute boundary so the tick is checked without waiting a minute.
      await page.clock.install({ time: new Date("2026-12-05T21:59:58Z") }); // 13:59:58 PST
      try {
        await page.goto(baseUrl + path);
        await page.clock.runFor(1000);
        assert.equal(await page.textContent(".clock"), "13:59");
        await page.clock.runFor(2000);
        assert.equal(await page.textContent(".clock"), "14:00", "clock ticks over the minute");
      } finally {
        await ctx.close();
      }
    });
  }
});
