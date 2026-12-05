import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { pauseTransition, keyFlipSteps, mapToggleStates, WALL_KEY_POLL_INTERVAL_MS } from "../public/wall-key-controls.js";

describe("Wall key controls - keyFlipSteps (issue #53 AC1)", () => {
  test("advances one step per physical flip", () => {
    const prev = { name: "key1", value: false, source: "physical", flips: 0 };
    const next = { name: "key1", value: true, source: "physical", flips: 1 };
    assert.equal(keyFlipSteps(prev, next), 1);
  });

  test("two flips between polls advance two steps", () => {
    const prev = { name: "key1", value: false, source: "physical", flips: 3 };
    const next = { name: "key1", value: true, source: "physical", flips: 5 };
    assert.equal(keyFlipSteps(prev, next), 2);
  });

  test("acts on the flip count, not the value (value true -> true is 0 flips)", () => {
    const prev = { name: "key1", value: true, source: "physical", flips: 2 };
    const next = { name: "key1", value: true, source: "physical", flips: 2 };
    assert.equal(keyFlipSteps(prev, next), 0);
  });

  test("ignores api flips (Bay Board UI tile taps)", () => {
    const prev = { name: "key1", value: false, source: "physical", flips: 1 };
    const next = { name: "key1", value: true, source: "api", flips: 2 };
    assert.equal(keyFlipSteps(prev, next), 0);
  });

  test("accepts the spec's source name key as a physical flip", () => {
    const prev = { name: "key1", value: false, source: "key", flips: 4 };
    const next = { name: "key1", value: true, source: "key", flips: 5 };
    assert.equal(keyFlipSteps(prev, next), 1);
  });

  test("first poll is the baseline and never advances", () => {
    const next = { name: "key1", value: false, source: "physical", flips: 17 };
    assert.equal(keyFlipSteps(null, next), 0);
    assert.equal(keyFlipSteps(undefined, next), 0);
  });

  test("counter reset (device reboot) advances nothing", () => {
    const prev = { name: "key1", value: false, source: "physical", flips: 50 };
    const next = { name: "key1", value: false, source: "physical", flips: 0 };
    assert.equal(keyFlipSteps(prev, next), 0);
  });

  test("missing or malformed flips advance nothing", () => {
    const prev = { name: "key1", value: false, source: "physical", flips: 1 };
    assert.equal(keyFlipSteps(prev, null), 0);
    assert.equal(keyFlipSteps(prev, { name: "key1", value: true, source: "physical" }), 0);
    assert.equal(keyFlipSteps(prev, { name: "key1", value: true, source: "physical", flips: "x" }), 0);
  });
});

describe("Wall key controls - mapToggleStates (issue #53 AC2/AC3/AC4)", () => {
  test("key2/3/4 map to paused/terminal/asleep", () => {
    const toggles = [
      { name: "key1", value: true, source: "physical", flips: 0 },
      { name: "key2", value: true, source: "physical", flips: 0 },
      { name: "key3", value: false, source: "physical", flips: 0 },
      { name: "key4", value: true, source: "physical", flips: 0 },
    ];
    assert.deepEqual(mapToggleStates(toggles), { paused: true, terminal: false, asleep: true });
  });

  test("missing toggles default to off", () => {
    assert.deepEqual(mapToggleStates([]), { paused: false, terminal: false, asleep: false });
    assert.deepEqual(mapToggleStates(null), { paused: false, terminal: false, asleep: false });
    assert.deepEqual(mapToggleStates(undefined), { paused: false, terminal: false, asleep: false });
  });

  test("key1 value is irrelevant to the state mapping", () => {
    const toggles = [{ name: "key1", value: true, source: "physical", flips: 9 }];
    assert.deepEqual(mapToggleStates(toggles), { paused: false, terminal: false, asleep: false });
  });

  test("extra unknown toggles are ignored", () => {
    const toggles = [
      { name: "key2", value: false, source: "physical", flips: 0 },
      { name: "lamp", value: true, source: "physical", flips: 0 },
    ];
    assert.deepEqual(mapToggleStates(toggles), { paused: false, terminal: false, asleep: false });
  });
});

describe("Wall key controls - poll interval (issue #53 AC6)", () => {
  test("polls about once a second", () => {
    assert.equal(WALL_KEY_POLL_INTERVAL_MS, 1_000);
  });
});


describe("pauseTransition (issue #55)", () => {
  test("first poll applies the state either way", () => {
    assert.equal(pauseTransition(null, false), true);
    assert.equal(pauseTransition(null, true), true);
  });
  test("pause and resume are transitions", () => {
    assert.equal(pauseTransition(false, true), true);
    assert.equal(pauseTransition(true, false), true);
  });
  test("same state on a version bump is not a transition", () => {
    assert.equal(pauseTransition(false, false), false);
    assert.equal(pauseTransition(true, true), false);
  });
});
