// Toggle API tests - for bay-board #35
// Tests GET /api/toggles and POST /api/toggles/{name}

import { test, describe, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

import { setTestConfig, setTestPosey, clearTestOverrides, handleRequest, resetConfigCache } from "../src/server.js";
import { PoseyClient, authorizeControl, isPoseyEnabled } from "../src/services/posey.js";

// Shared test infrastructure
let fakePoseyServer = null;
let fakePoseyPort = 0;
let fakePoseyToggles = [];
let testServer = null;
let testPort = 0;
let originalEnv = {};

function createFakePoseyServer(toggles) {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      const auth = req.headers.authorization;
      if (auth !== "Bearer test-token") {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }

      const url = new URL(req.url, `http://localhost`);
      const path = url.pathname;

      // GET /toggles
      if (req.method === "GET" && path === "/toggles") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ version: 42, toggles }));
        return;
      }

      // GET /toggles/{name}
      if (req.method === "GET" && path.startsWith("/toggles/")) {
        const name = path.split("/toggles/")[1];
        const toggle = toggles.find((t) => t.name === name);
        if (toggle) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(toggle));
        } else {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Toggle not found" }));
        }
        return;
      }

      // POST /toggles/{name}
      if (req.method === "POST" && path.startsWith("/toggles/")) {
        const name = path.split("/toggles/")[1];
        let body = "";
        for await (const chunk of req) {
          body += chunk;
        }
        const data = JSON.parse(body);

        const idx = toggles.findIndex((t) => t.name === name);
        if (idx === -1) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Toggle not found" }));
          return;
        }

        if (data.flip === true) {
          toggles[idx].value = !toggles[idx].value;
          toggles[idx].flips += 1;
          toggles[idx].source = "api";
          toggles[idx].since = new Date().toISOString();
        } else if (typeof data.value === "boolean") {
          toggles[idx].value = data.value;
          toggles[idx].source = "api";
          toggles[idx].since = new Date().toISOString();
        } else {
          res.writeHead(422, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Provide exactly one of: flip (bool) or value (bool)" }));
          return;
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(toggles[idx]));
        return;
      }

      res.writeHead(404);
      res.end();
    });

    server.listen(0, () => {
      fakePoseyPort = server.address().port;
      fakePoseyServer = server;
      resolve(server);
    });
  });
}

function createTestServer() {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      await handleRequest(req, res);
    });

    server.listen(0, () => {
      testPort = server.address().port;
      testServer = server;
      resolve(server);
    });
  });
}

// Top-level setup
before(async () => {
  originalEnv = { ...process.env };

  // Initial toggle state matching posey-tube firmware contract (4 key toggles)
  fakePoseyToggles = [
    { name: "key1", label: "Key 1", value: false, since: "2026-11-28T00:00:00Z", flips: 0, source: "key", pressed: false },
    { name: "key2", label: "Key 2", value: false, since: "2026-11-28T00:00:00Z", flips: 0, source: "key", pressed: false },
    { name: "key3", label: "Key 3", value: true, since: "2026-11-28T00:00:00Z", flips: 1, source: "key", pressed: true },
    { name: "key4", label: "Key 4", value: false, since: "2026-11-28T00:00:00Z", flips: 0, source: "key", pressed: false },
  ];

  await createFakePoseyServer(fakePoseyToggles);
  await createTestServer();
});

after(() => {
  if (testServer) testServer.close();
  if (fakePoseyServer) fakePoseyServer.close();
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("POSEY_")) delete process.env[key];
  }
  for (const [key, value] of Object.entries(originalEnv)) {
    process.env[key] = value;
  }
  clearTestOverrides();
  resetConfigCache();
});

beforeEach(() => {
  // Reset toggles to initial state - mutate in place so fake server sees changes
  fakePoseyToggles.length = 0;
  fakePoseyToggles.push(
    { name: "key1", label: "Key 1", value: false, since: "2026-11-28T00:00:00Z", flips: 0, source: "key", pressed: false },
    { name: "key2", label: "Key 2", value: false, since: "2026-11-28T00:00:00Z", flips: 0, source: "key", pressed: false },
    { name: "key3", label: "Key 3", value: true, since: "2026-11-28T00:00:00Z", flips: 1, source: "key", pressed: true },
    { name: "key4", label: "Key 4", value: false, since: "2026-11-28T00:00:00Z", flips: 0, source: "key", pressed: false },
  );
  clearTestOverrides();
  resetConfigCache();
  process.env.POSEY_TUBE_URL = `http://localhost:${fakePoseyPort}`;
  process.env.POSEY_TUBE_TOKEN = "test-token";
});

afterEach(() => {
  clearTestOverrides();
  resetConfigCache();
});

describe("PoseyClient - toggles methods", () => {
  test("getToggles returns normalized response from posey-tube", async () => {
    const client = await PoseyClient.create();
    assert.ok(client);

    const result = await client.getToggles();
    assert.ok(result);
    assert.equal(result.version, 42);
    assert.ok(Array.isArray(result.toggles));
    assert.equal(result.toggles.length, 4);
    assert.equal(result.toggles[0].name, "key1");
    assert.equal(result.toggles[2].value, true);
  });

  test("getToggles returns empty when posey-tube unavailable", async () => {
    delete process.env.POSEY_TUBE_URL;
    delete process.env.POSEY_TUBE_TOKEN;

    const client = await PoseyClient.create();
    assert.equal(client, null);

    // Re-set for other tests
    process.env.POSEY_TUBE_URL = `http://localhost:${fakePoseyPort}`;
    process.env.POSEY_TUBE_TOKEN = "test-token";
  });

  test("flipToggle sends POST with flip=true", async () => {
    const client = await PoseyClient.create();
    assert.ok(client);

    const result = await client.flipToggle("key1");
    assert.equal(result.name, "key1");
    assert.equal(result.value, true); // was false, now flipped
    assert.equal(result.flips, 1);
    assert.equal(result.source, "api");
  });

  test("setToggleValue sends POST with value", async () => {
    const client = await PoseyClient.create();
    assert.ok(client);

    const result = await client.setToggleValue("key1", false);
    assert.equal(result.name, "key1");
    assert.equal(result.value, false);
    assert.equal(result.source, "api");
  });

  test("flipToggle throws on 404 for unknown toggle", async () => {
    const client = await PoseyClient.create();
    assert.ok(client);

    try {
      await client.flipToggle("nonexistent");
      assert.fail("Should have thrown");
    } catch (err) {
      assert.equal(err.status, 404);
    }
  });

  test("flipToggle returns 503 when posey-tube down", async () => {
    delete process.env.POSEY_TUBE_URL;
    delete process.env.POSEY_TUBE_TOKEN;
    process.env.POSEY_TUBE_URL = "http://localhost:9999";
    process.env.POSEY_TUBE_TOKEN = "test-token";

    const client = await PoseyClient.create();
    assert.ok(client);

    try {
      await client.flipToggle("key1");
      assert.fail("Should have thrown");
    } catch (err) {
      assert.equal(err.status, 503);
    }

    process.env.POSEY_TUBE_URL = `http://localhost:${fakePoseyPort}`;
  });
});

describe("Toggle API endpoints", () => {
  function setupWorkingPosey() {
    setTestConfig(async () => ({
      poseyTubeUrl: `http://localhost:${fakePoseyPort}`,
      poseyTubeToken: "test-token",
    }));
    const testPosey = new PoseyClient(`http://localhost:${fakePoseyPort}`, "test-token");
    setTestPosey(testPosey);
  }

  function setupFailingPosey() {
    setTestConfig(async () => ({
      poseyTubeUrl: "http://localhost:9999",
      poseyTubeToken: "test-token",
    }));
    const testPosey = new PoseyClient("http://localhost:9999", "test-token");
    setTestPosey(testPosey);
  }

  test("GET /api/toggles returns enabled: false when env vars missing", async () => {
    clearTestOverrides();
    delete process.env.POSEY_TUBE_URL;
    delete process.env.POSEY_TUBE_TOKEN;

    const res = await fetch(`http://localhost:${testPort}/api/toggles`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.enabled, false);
  });

  test("GET /api/toggles returns normalized toggles when posey-tube configured", async () => {
    setupWorkingPosey();

    const res = await fetch(`http://localhost:${testPort}/api/toggles`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.enabled, true);
    assert.ok(data.version);
    assert.ok(Array.isArray(data.toggles));
    assert.equal(data.toggles.length, 4);
    assert.equal(data.toggles[0].name, "key1");
    assert.equal(data.toggles[2].value, true);
  });

  test("GET /api/toggles returns 503 when posey-tube unreachable", async () => {
    setupFailingPosey();

    const res = await fetch(`http://localhost:${testPort}/api/toggles`);
    const data = await res.json();
    assert.equal(res.status, 503);
    assert.equal(data.error, "posey-tube offline");
  });

  test("POST /api/toggles/{name} with flip=true", async () => {
    setupWorkingPosey();

    const res = await fetch(`http://localhost:${testPort}/api/toggles/key1`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flip: true }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.name, "key1");
    assert.equal(data.value, true); // flipped from false
    assert.equal(data.flips, 1);
    assert.equal(data.source, "api");
  });

  test("POST /api/toggles/{name} with value=false", async () => {
    setupWorkingPosey();

    const res = await fetch(`http://localhost:${testPort}/api/toggles/key3`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: false }),
    });
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.name, "key3");
    assert.equal(data.value, false);
    assert.equal(data.source, "api");
  });

  test("POST /api/toggles/{name} rejects invalid body (both flip and value)", async () => {
    setupWorkingPosey();

    const res = await fetch(`http://localhost:${testPort}/api/toggles/key1`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flip: true, value: false }),
    });
    const data = await res.json();
    assert.equal(res.status, 422);
    assert.ok(data.error.includes("exactly one"));
  });

  test("POST /api/toggles/{name} rejects invalid body (neither flip nor value)", async () => {
    setupWorkingPosey();

    const res = await fetch(`http://localhost:${testPort}/api/toggles/key1`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    assert.equal(res.status, 422);
  });

  test("POST /api/toggles/{name} rejects unknown toggle", async () => {
    setupWorkingPosey();

    const res = await fetch(`http://localhost:${testPort}/api/toggles/nonexistent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flip: true }),
    });
    const data = await res.json();
    assert.equal(res.status, 404);
  });

  test("POST /api/toggles/{name} returns 503 when posey-tube down", async () => {
    setupFailingPosey();

    const res = await fetch(`http://localhost:${testPort}/api/toggles/key1`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flip: true }),
    });
    const data = await res.json();
    assert.equal(res.status, 503);
    assert.equal(data.error, "posey-tube offline");
  });

  test("POST /api/toggles/{name} passes through posey-tube 404", async () => {
    setupWorkingPosey();

    const res = await fetch(`http://localhost:${testPort}/api/toggles/nonexistent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flip: true }),
    });
    const data = await res.json();
    assert.equal(res.status, 404);
  });
});