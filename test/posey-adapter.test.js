// Tests for posey adapter normalization
// Accept both response shapes: bare array and {pins: [...]}

import { test, describe, beforeEach, it } from "node:test";
import assert from "node:assert/strict";
import { PoseyClient } from "../src/services/posey.js";

describe("PoseyClient", () => {
  let client;

  beforeEach(() => {
    client = new PoseyClient("http://localhost:5000", "test-token");
  });

  describe("listPins normalization", () => {
    it("accepts bare array response", async () => {
      const mockResponse = [
        { name: "relay1", on: false, direction: "out", label: "Relay 1" },
        { name: "relay2", on: true, direction: "out", label: "Relay 2" },
      ];
      // Mock fetch
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => mockResponse,
      });

      try {
        const pins = await client.listPins();
        assert.deepEqual(pins, mockResponse);
        assert.ok(Array.isArray(pins));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("accepts {pins: [...]} response shape", async () => {
      const mockPins = [
        { name: "relay1", on: false, direction: "out", label: "Relay 1" },
        { name: "relay2", on: true, direction: "out", label: "Relay 2" },
      ];
      const mockResponse = { pins: mockPins };
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => mockResponse,
      });

      try {
        const pins = await client.listPins();
        assert.deepEqual(pins, mockPins);
        assert.ok(Array.isArray(pins));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("accepts empty {pins: []} response", async () => {
      const mockResponse = { pins: [] };
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => mockResponse,
      });

      try {
        const pins = await client.listPins();
        assert.deepEqual(pins, []);
        assert.ok(Array.isArray(pins));
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe("getPin", () => {
    it("finds pin by name in normalized response", async () => {
      const mockPins = [
        { name: "relay1", on: false, direction: "out", label: "Relay 1" },
        { name: "relay2", on: true, direction: "out", label: "Relay 2" },
      ];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({ pins: mockPins }), // wrapped shape
      });

      try {
        const pin = await client.getPin("relay1");
        assert.equal(pin.name, "relay1");
        assert.equal(pin.on, false);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    it("returns null for unknown pin", async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => ({
        ok: true,
        json: async () => [{ name: "relay1", on: false }], // bare array
      });

      try {
        const pin = await client.getPin("unknown");
        assert.equal(pin, null);
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });
});