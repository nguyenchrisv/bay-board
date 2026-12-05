// S7: REAL server restart with the page open (Richard's redeploy scenario).
// Phase A: driver with good data -> page loads rows. Kill the server (SIGTERM).
// Phase B: fresh driver process, real poller, empty cache ("No data yet").
// The open page must keep its rows and not blank.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { writeFileSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
const BASE = "http://localhost:3455";
const setState = (s) => writeFileSync("/tmp/qa61-state.json", JSON.stringify({ state: s }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const prog = (m) => writeFileSync("/tmp/qa61/progress.log", `${m} @ ${new Date().toISOString()}\n`, { flag: "a" });

prog("launching");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(e.message));

prog("launched");
// Phase A: good data on the CURRENT driver
await setState("good");
await sleep(400);
prog("goto");
await page.goto(BASE + "/", { waitUntil: "load" });
prog("waiting-app");
await page.waitForFunction(() => window.__bayBoard && typeof window.__bayBoard.poll === "function", undefined, { timeout: 10000 });
prog("app-ready");
await page.evaluate(() => window.__bayBoard.poll());
await sleep(200);
const rowsBefore = await page.$$eval('section.board[data-mode="bart"] .departures tbody tr', (trs) => trs.map((t) => t.innerText.replace(/\s+/g, " ").trim()));
prog("phaseA-poll-done");
console.log("A_rows_before_restart:", JSON.stringify(rowsBefore));
const ferryBefore = await page.$$eval('section.board[data-mode="ferry"] .departures tbody tr', (trs) => trs.length);
console.log("A_ferry_rows:", ferryBefore);
await page.screenshot({ path: "shots/s7a-before-restart.png" });

// Kill the driver (real process death), page stays open — discover the real node pid via /proc
const findDriverPids = () => {
  const pids = [];
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const cmd = readFileSync(`/proc/${d}/cmdline`, "utf8");
      const cwd = readlinkSync(`/proc/${d}/cwd`);
      if (cmd.includes("driver-r1.mjs") && cwd === "/tmp/qa61") pids.push(Number(d));
    } catch { /* gone */ }
  }
  return pids;
};
prog("killing-driver");
const pids = findDriverPids();
console.log("driver_pids:", JSON.stringify(pids));
if (!pids.length) throw new Error("no driver pid found");
for (const pid of pids) { try { process.kill(pid, "SIGTERM"); } catch {} }
let down = false;
for (let i = 0; i < 20; i++) {
  await sleep(250);
  try { await fetch(BASE + "/api/board", { signal: AbortSignal.timeout(500) }); } catch { down = true; break; }
}
prog("driver-dead");
console.log("server_down:", down);
if (!down) throw new Error("driver did not die");

// Phase B: fresh driver, real poller, empty cache
// Isolated state file: the phase-B watcher must never see phase-A's "good".
writeFileSync("/tmp/qa61-state-b.json", JSON.stringify({ state: "none" }));
const child = spawn("node", ["driver-r1.mjs", "/tmp/qa61-state-b.json"], { cwd: "/tmp/qa61", env: { ...process.env, INITIAL_STATE: "none" }, stdio: "ignore", detached: true });
writeFileSync("/tmp/qa61-driver.pid", String(child.pid));
let up = false;
for (let i = 0; i < 60; i++) {
  await sleep(500);
  try {
    const r = await fetch(BASE + "/api/board", { signal: AbortSignal.timeout(1000) });
    if (r.ok) { up = true; break; }
  } catch { /* not up yet */ }
}
prog("phaseB-up-wait-done");
console.log("fresh_server_up:", up);
const agg = await (await fetch(BASE + "/api/board", { signal: AbortSignal.timeout(2000) })).json();
console.log("B_aggregate_bart:", JSON.stringify({ stale: agg.bart.stale, error: agg.bart.error, rows: agg.bart.departures.length }));

// The open page polls against the fresh server — rows must persist
for (let i = 0; i < 5 && !(await page.$("section.board[data-mode=\"bart\"] .departures tbody tr")); i++) await sleep(200);
await page.evaluate(() => window.__bayBoard.poll());
await sleep(300);
const rowsAfter = await page.$$eval('section.board[data-mode="bart"] .departures tbody tr', (trs) => trs.map((t) => t.innerText.replace(/\s+/g, " ").trim()));
const bartText = await page.$eval('section.board[data-mode="bart"]', (el) => el.innerText.replace(/\s+/g, " "));
console.log("B_rows_after_restart:", JSON.stringify(rowsAfter));
prog("phaseB-poll-done");
console.log("B_rows_persisted:", JSON.stringify(rowsAfter) === JSON.stringify(rowsBefore));
console.log("B_no_departures_blank:", /No departures/i.test(bartText));
console.log("B_stale_badge:", await page.$eval('section.board[data-mode="bart"] .badge.stale', (el) => !el.hidden).catch(() => false));
console.log("B_updated_line:", (bartText.match(/UPDATED[^S]*?(STALE[^)]*\))/) || [""])[0] || bartText.slice(0, 150));
await page.screenshot({ path: "shots/s7b-after-restart.png" });

// Recovery: the redeployed server has data again
setState("good");
await sleep(400);
await page.evaluate(() => window.__bayBoard.poll());
await sleep(200);
const bartAfterRecover = await page.$eval('section.board[data-mode="bart"]', (el) => el.innerText.replace(/\s+/g, " "));
console.log("C_recovered_stale_badge:", await page.$eval('section.board[data-mode="bart"] .badge.stale', (el) => !el.hidden).catch(() => false));
console.log("C_recovered_rows:", JSON.stringify(await page.$$eval('section.board[data-mode="bart"] .departures tbody tr', (trs) => trs.length)));
console.log("C_text:", bartAfterRecover.slice(0, 160));

prog("recovery-done");
console.log("pageErrors:", JSON.stringify(pageErrors));
await browser.close();
console.log("RESTART_PROBE_DONE");
