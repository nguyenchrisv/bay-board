import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { decideBoardAction, NO_DATA_YET } from "../public/error-logic.js";

// Issue #45: per-board dispatch for the /api/board aggregate.
const rows = [{ line: "Orange", destination: "Richmond", minutes: 4 }];
const goodBoard = { mode: "bart", stop: "Fruitvale", updatedAt: "2026-12-05T10:00:00Z", stale: false, error: null, departures: rows };

describe("decideBoardAction", () => {
  test("missing board is skipped", () => {
    assert.equal(decideBoardAction(undefined, false), "skip");
    assert.equal(decideBoardAction(null, true), "skip");
  });

  test("board without error renders (success path), even with no departures", () => {
    assert.equal(decideBoardAction(goodBoard, false), "render");
    assert.equal(decideBoardAction({ ...goodBoard, departures: [] }, true), "render");
  });

  test("unconfigured board renders (COMING SOON), never fails", () => {
    assert.equal(decideBoardAction({ mode: "bus", unconfigured: true, departures: [] }, false), "render");
    assert.equal(decideBoardAction({ mode: "bus", unconfigured: true, error: "x", departures: [] }, true), "render");
  });

  test("error board fails once good data is on screen, with or without server rows", () => {
    assert.equal(decideBoardAction({ ...goodBoard, stale: true, error: "511 budget exceeded" }, true), "fail");
    assert.equal(decideBoardAction({ ...goodBoard, stale: true, error: "511 budget exceeded", departures: [] }, true), "fail");
    assert.equal(decideBoardAction({ ...goodBoard, updatedAt: null, error: NO_DATA_YET, departures: [] }, true), "fail");
  });

  test("error board with cached rows and nothing on screen renders stale", () => {
    assert.equal(decideBoardAction({ ...goodBoard, stale: true, error: "511 budget exceeded" }, false), "render-stale");
  });

  test("'No data yet' before any data waits instead of erroring", () => {
    assert.equal(decideBoardAction({ mode: "bart", updatedAt: null, stale: true, error: NO_DATA_YET, departures: [] }, false), "wait");
  });

  test("real error with no rows and no good data fails (shows ERROR)", () => {
    assert.equal(decideBoardAction({ mode: "bart", updatedAt: null, stale: true, error: "fetch failed", departures: [] }, false), "fail");
    assert.equal(decideBoardAction({ ...goodBoard, error: NO_DATA_YET, departures: [] }, false), "fail");
  });
});
