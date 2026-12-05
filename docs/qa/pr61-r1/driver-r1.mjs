// QA driver: REAL bay-board server (src/server.js) with board states flipped via
// the exported test hook, controlled by /tmp/qa61-state.json written by the probe.
// No page-level route mocks: the app talks to this real HTTP server.
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { setTestConfig, setTestBoardData, handleRequest } from "./src/server.js";

const PORT = 3455;
const stateFile = process.argv[2] || "/tmp/qa61-state.json";
const STATE = (body) => ({ status: 200, body });
const INITIAL = process.env.INITIAL_STATE || "good";

setTestConfig(async () => INITIAL === "none" ? ({
  // Fresh-redeploy shape: stations configured but no API keys => the poller never
  // runs and /api/board builds its own "No data yet" boards from config (zero network).
  bart: { stations: ["FTVL"] },
  ferry: { operator: "SB", stops: ["7206"] },
  budget511PerHour: 55, wallRotationMs: 600_000,
  toggles: { enabled: false },
}) : ({
  bartApiKey: "TEST", api511Key: "TEST511",
  bart: { stations: ["FTVL"] },
  ferry: { operator: "SB", stops: ["7206"] },
  budget511PerHour: 55, wallRotationMs: 600_000,
  toggles: { enabled: false },
}));

// Board fixtures — same shapes/values as the PR's own tests (recorded real envelope shape)
const T0 = "2026-12-05T10:00:00Z";
const bartDeps = [
  { line: "Orange", color: "#ff9933", destination: "Richmond", minutes: 4, platform: "1" },
  { line: "Green", color: "#339933", destination: "Berryessa", minutes: 9, platform: "2" },
];
const ferryDeps = [{ line: "SB", color: "#0099cc", destination: "SF Ferry Bldg", minutes: 12, platform: "" }];
const good = (mode, deps, stop) => ({ mode, stop, updatedAt: new Date().toISOString(), stale: false, error: null, departures: deps });
const errored = (board, error, keepRows = true) => ({ ...board, stale: true, error, departures: keepRows ? board.departures : [] });
const unconfigured = (mode) => ({ mode, stop: "", updatedAt: null, stale: false, unconfigured: true, departures: [] });
const bartGood = () => good("bart", bartDeps, "Fruitvale");
const ferryGood = () => good("ferry", ferryDeps, "Oakland Ferry");
const ferryNew = () => good("ferry", [{ ...ferryDeps[0], destination: "Alameda Main St", minutes: 3 }], "Oakland Ferry");
const restartBoard = { mode: "bart", stop: "FTVL", updatedAt: null, stale: true, error: "No data yet", departures: [] };

const STATES = {
  good: { bart: bartGood(), ferry: ferryGood(), bus: unconfigured("bus") },
  break1: { bart: errored(bartGood(), "511 budget exceeded"), ferry: ferryNew(), bus: unconfigured("bus") },
  break2: { bart: errored(bartGood(), "511 budget exceeded"), ferry: ferryGood(), bus: unconfigured("bus") },
  break3: { bart: errored(bartGood(), "511 budget exceeded"), ferry: ferryGood(), bus: unconfigured("bus") },
  recover: { bart: bartGood(), ferry: ferryGood(), bus: unconfigured("bus") },
  strike1again: { bart: errored(bartGood(), "511 budget exceeded"), ferry: ferryGood(), bus: unconfigured("bus") },
  restart: { bart: restartBoard, ferry: ferryGood(), bus: unconfigured("bus") },
  cachedStale: { bart: errored({ ...bartGood(), updatedAt: T0 }, "511 budget exceeded"), ferry: ferryGood(), bus: unconfigured("bus") },
};

let current = process.env.INITIAL_STATE || "good";
if (current === "none") {
  // Real redeploy simulation: no test aggregate, the real poller serves from its
  // (empty) cache => /api/board returns "No data yet" boards, like a fresh server.
  setTestBoardData(null);
  console.log("[driver] no test aggregate — real poller path (empty cache)");
} else {
  setTestBoardData(STATE(STATES[current]));
}

// Watch the state file (probe writes {"state":"<name>"}) and flip the aggregate.
setInterval(() => {
  try {
    const s = JSON.parse(readFileSync(stateFile, "utf8"));
    if (s.state && s.state !== current && STATES[s.state]) {
      current = s.state;
      setTestBoardData(STATE(STATES[current]));
      console.log(`[driver] state -> ${current}`);
      writeFileSync("/tmp/qa61-driver.log", `state ${current} @ ${new Date().toISOString()}\n`, { flag: "a" });
    }
  } catch { /* not written yet */ }
}, 200);

const server = createServer(handleRequest);
server.listen(PORT, () => {
  console.log(`[driver] real bay-board server on :${PORT}, initial state '${current}'`);
});
process.on("SIGTERM", () => process.exit(0));
