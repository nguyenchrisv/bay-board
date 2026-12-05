// Terminal look polish on the dashboard (issue #60).
// AC1: in every terminal theme the page surface and the Edit layout panel use
//      the theme background, and panel text meets WCAG AA (>= 4.5:1).
// AC2: the header title input is readable while editing (>= 4.5:1 on the header).
// AC3: no stray "…" in the LINE column: the chip fits its cell (no overflow).
// AC4: the strike that trips ERROR updates the counter (no stale "2/3" left).
// AC5: the terminal wall view keeps its 48px chips (the dashboard chip fix must
//      not reach the wall; Winston, PR #67 QA).

import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { setTestConfig, handleRequest } from "../src/server.js";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  console.error("WARNING: Playwright not installed - terminal polish browser tests SKIPPED (false-green risk).");
}

const suite = chromium ? describe : describe.skip;
const deps = [
  { line: "Orange", color: "#ff9933", destination: "Richmond", minutes: 4, platform: "1" },
  { line: "Green", color: "#339933", destination: "Berryessa", minutes: 9, platform: "2" },
];
const good = () => ({
  bart: { mode: "bart", stop: "Fruitvale", updatedAt: new Date().toISOString(), stale: false, error: null, departures: deps },
  ferry: { mode: "ferry", stop: "", unconfigured: true, departures: [] },
  bus: { mode: "bus", stop: "", unconfigured: true, departures: [] },
});

// Contrast of fg on bg, both "rgb(...)" strings; runs in the page.
const CONTRAST = `(fg, bg) => {
  const p = (c) => c.match(/[\\d.]+/g).map(Number);
  const l = (c) => { const [r, g, b] = p(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const a = l(fg), b = l(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}`;

suite("Terminal look polish (issue #60)", () => {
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

  async function open({ width = 1280, look = true, theme = "light", board = good } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    let body = board();
    await ctx.route("**/api/board**", (r) => r.fulfill({ json: body }));
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${baseUrl}/`);
    await page.evaluate(([l, t]) => {
      localStorage.removeItem("bayboard:layout");
      if (l) localStorage.setItem("bayboard:terminal-look", "true"); else localStorage.removeItem("bayboard:terminal-look");
      localStorage.setItem("bayboard:terminal-theme", t);
    }, [look, theme]);
    await page.reload();
    await page.waitForFunction(() => window.__bayBoard && typeof window.__bayBoard.poll === "function");
    await page.evaluate(() => window.__bayBoard.poll());
    await page.waitForSelector(".line-chip");
    return { ctx, page, errors, set: (b) => { body = b; } };
  }

  for (const theme of ["light", "dark", "retro"]) {
    test(`AC1/AC2: ${theme}: page surface, edit panel and title input follow the theme`, async () => {
      const { ctx, page, errors } = await open({ theme });
      try {
        await page.locator(".edit-layout-btn").click();
        await page.waitForSelector("#edit-mode-panel:not([hidden])");
        const m = await page.evaluate((src) => {
          const contrast = eval(src);
          const probe = document.createElement("div");
          probe.style.backgroundColor = "var(--term-bg)"; document.body.appendChild(probe);
          const termBg = getComputedStyle(probe).backgroundColor; probe.remove();
          const panel = document.querySelector("#edit-mode-panel");
          const pcs = getComputedStyle(panel);
          const header = getComputedStyle(document.querySelector(".header"));
          const input = document.querySelector("h1.header-title input");
          return {
            termBg,
            bodyBg: getComputedStyle(document.body).backgroundColor,
            panelBg: pcs.backgroundColor,
            panelText: contrast(pcs.color, pcs.backgroundColor),
            panelHeading: contrast(getComputedStyle(panel.querySelector("h2")).color, pcs.backgroundColor),
            titleInput: input ? contrast(getComputedStyle(input).color, header.backgroundColor) : null,
          };
        }, CONTRAST);
        assert.equal(m.bodyBg, m.termBg, "page surface uses the theme background");
        assert.equal(m.panelBg, m.termBg, "edit panel uses the theme background");
        assert.ok(m.panelText >= 4.5, `panel text contrast ${m.panelText.toFixed(2)}`);
        assert.ok(m.panelHeading >= 4.5, `panel heading contrast ${m.panelHeading.toFixed(2)}`);
        assert.ok(m.titleInput >= 4.5, `title input contrast ${m.titleInput?.toFixed(2)}`);
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    });
  }

  for (const width of [1000, 1280, 1440]) {
    test(`AC3: ${width} px terminal: the chip fits the LINE column (no stray ellipsis)`, async () => {
      const { ctx, page } = await open({ width });
      try {
        const cells = await page.$$eval(".line-chip-cell", (tds) =>
          tds.map((td) => ({ scroll: td.scrollWidth, client: td.clientWidth, chipOverflow: td.querySelector(".line-chip").scrollWidth > td.querySelector(".line-chip").clientWidth })));
        assert.ok(cells.length >= 2);
        for (const c of cells) {
          assert.ok(c.scroll <= c.client, `cell overflows (${c.scroll} > ${c.client}) and would draw "…"`);
          assert.equal(c.chipOverflow, false, "chip label not truncated");
        }
      } finally {
        await ctx.close();
      }
    });
  }

  for (const theme of ["light", "retro"]) {
    test(`AC5: ?wall=terminal&theme=${theme}: wall chips keep their 48px width`, async () => {
      const ctx = await browser.newContext({ viewport: { width: 720, height: 720 } });
      await ctx.route("**/api/board**", (r) => r.fulfill({ json: good() }));
      const page = await ctx.newPage();
      try {
        await page.goto(`${baseUrl}/?wall=terminal&theme=${theme}`);
        await page.waitForSelector(".board:not([hidden]) .line-chip");
        const chips = await page.$$eval(".board:not([hidden]) .line-chip", (els) =>
          els.map((e) => ({ minWidth: getComputedStyle(e).minWidth, width: e.getBoundingClientRect().width })));
        assert.ok(chips.length >= 2);
        for (const c of chips) {
          assert.equal(c.minWidth, "48px");
          assert.ok(c.width >= 48, `wall chip width ${c.width}`);
        }
      } finally {
        await ctx.close();
      }
    });
  }

  test("AC4: the strike that trips ERROR updates the counter", async () => {
    const { ctx, page, set } = await open({ look: false });
    try {
      const err = good(); err.bart = { ...err.bart, stale: true, error: "BART API down" };
      set(err);
      for (let i = 0; i < 3; i++) await page.evaluate(() => window.__bayBoard.poll());
      const s = await page.$eval('section.board[data-mode="bart"]', (el) => ({ text: el.innerText, updated: el.querySelector(".updated").textContent }));
      assert.match(s.text, /ERROR/);
      assert.match(s.updated, /error - 3\/3/);
      assert.doesNotMatch(s.updated, /stale - 2\/3/);
    } finally {
      await ctx.close();
    }
  });
});
