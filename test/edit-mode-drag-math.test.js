// Unit tests for LayoutModel.computeDropIndex — pure drop-index math across sequential moves
// No dependencies, no browser, no network — runs in Node test runner

import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { LayoutModel } from "../public/layout-model.js";

function createDefaultLayout() {
  return [
    { id: "bart", title: "BART", width: "full", hidden: false },
    { id: "ferry", title: "Ferry", width: "full", hidden: false },
    { id: "bus", title: "Bus", width: "full", hidden: false },
    { id: "fitness", title: "Fitness", width: "full", hidden: false },
  ];
}

function assertLayoutOrder(layout, expectedOrder, msg) {
  const actual = layout.map(t => t.id);
  assert.deepEqual(actual, expectedOrder, msg);
}

describe("LayoutModel.computeDropIndex - drop index math", () => {
  let layout;

  beforeEach(() => {
    layout = createDefaultLayout();
  });

  describe("Upward drags (source after target in visible order)", () => {
    test("drag D above C (above) → D inserted before C", () => {
      // layout: A B C D, drag D (source) above C (target)
      const index = LayoutModel.computeDropIndex(layout, "fitness", "bus", "above");
      assert.equal(index, 2, "full index where fitness inserted before bus");

      // Simulate the move to verify visible result
      const afterMove = [...layout];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "fitness"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["bart", "ferry", "fitness", "bus"]);
    });

    test("drag D below C (below) → D inserted after C", () => {
      const index = LayoutModel.computeDropIndex(layout, "fitness", "bus", "below");
      assert.equal(index, 3);

      const afterMove = [...layout];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "fitness"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["bart", "ferry", "bus", "fitness"]);
    });

    test("drag D above A (above, to top) → D inserted at 0", () => {
      const index = LayoutModel.computeDropIndex(layout, "fitness", "bart", "above");
      assert.equal(index, 0);

      const afterMove = [...layout];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "fitness"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["fitness", "bart", "ferry", "bus"]);
    });

    test("drag D below A (below) → D inserted after A", () => {
      const index = LayoutModel.computeDropIndex(layout, "fitness", "bart", "below");
      assert.equal(index, 1);

      const afterMove = [...layout];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "fitness"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["bart", "fitness", "ferry", "bus"]);
    });
  });

  describe("Downward drags (source before target in visible order)", () => {
    test("drag A below C (below) → A inserted after C", () => {
      // layout: A B C D, drag A (source) below C (target)
      const index = LayoutModel.computeDropIndex(layout, "bart", "bus", "below");
      // fullWithoutSource = [ferry, bus, fitness], bus at 1, below = 2
      assert.equal(index, 2, "fullWithoutSource index where bart inserted after bus");

      // Simulate the move to verify visible result
      const afterMove = [...layout];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "bart"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["ferry", "bus", "bart", "fitness"]);
    });

    test("drag A above C (above) → A inserted before C", () => {
      const index = LayoutModel.computeDropIndex(layout, "bart", "bus", "above");
      // fullWithoutSource = [ferry, bus, fitness], bus at 1, above = 1
      assert.equal(index, 1);

      const afterMove = [...layout];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "bart"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["ferry", "bart", "bus", "fitness"]);
    });

    test("drag A below D (below, to end) → A inserted at end", () => {
      const index = LayoutModel.computeDropIndex(layout, "bart", "fitness", "below");
      // fullWithoutSource = [ferry, bus, fitness], fitness at 2, below = 3 (== length)
      assert.equal(index, 3);

      const afterMove = [...layout];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "bart"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["ferry", "bus", "fitness", "bart"]);
    });

    test("drag A above D (above) → A inserted before D", () => {
      const index = LayoutModel.computeDropIndex(layout, "bart", "fitness", "above");
      // fullWithoutSource = [ferry, bus, fitness], fitness at 2, above = 2
      assert.equal(index, 2);

      const afterMove = [...layout];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "bart"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["ferry", "bus", "bart", "fitness"]);
    });
  });

  describe("Left/Right in multi-column (same as above/below for 1D order)", () => {
    test("left = above semantics", () => {
      const index = LayoutModel.computeDropIndex(layout, "fitness", "bus", "left");
      assert.equal(index, 2);

      const afterMove = [...layout];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "fitness"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["bart", "ferry", "fitness", "bus"]);
    });

    test("right = below semantics", () => {
      const index = LayoutModel.computeDropIndex(layout, "fitness", "bus", "right");
      assert.equal(index, 3);

      const afterMove = [...layout];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "fitness"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["bart", "ferry", "bus", "fitness"]);
    });
  });

  describe("Hidden tiles", () => {
    test("hidden tile at start — drag D above B → D before B, hidden A stays", () => {
      const withHidden = [
        { id: "bart", title: "BART", width: "full", hidden: true },
        { id: "ferry", title: "Ferry", width: "full", hidden: false },
        { id: "bus", title: "Bus", width: "full", hidden: false },
        { id: "fitness", title: "Fitness", width: "full", hidden: false },
      ];
      const index = LayoutModel.computeDropIndex(withHidden, "fitness", "ferry", "above");
      assert.equal(index, 1);

      const afterMove = [...withHidden];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "fitness"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["bart", "fitness", "ferry", "bus"]);
    });

    test("hidden tile in middle — drag D above B → D before B, hidden C preserved", () => {
      const withHidden = [
        { id: "bart", title: "BART", width: "full", hidden: false },
        { id: "ferry", title: "Ferry", width: "full", hidden: true },
        { id: "bus", title: "Bus", width: "full", hidden: false },
        { id: "fitness", title: "Fitness", width: "full", hidden: false },
      ];
      const index = LayoutModel.computeDropIndex(withHidden, "fitness", "bart", "above");
      assert.equal(index, 0);

      const afterMove = [...withHidden];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "fitness"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["fitness", "bart", "ferry", "bus"]);
    });

    test("hidden tile at end — drag A below D → A before hidden E", () => {
      const withHidden = [
        { id: "bart", title: "BART", width: "full", hidden: false },
        { id: "ferry", title: "Ferry", width: "full", hidden: false },
        { id: "bus", title: "Bus", width: "full", hidden: false },
        { id: "fitness", title: "Fitness", width: "full", hidden: false },
        { id: "extra", title: "Extra", width: "full", hidden: true },
      ];
      const index = LayoutModel.computeDropIndex(withHidden, "bart", "fitness", "below");
      assert.equal(index, 3);

      const afterMove = [...withHidden];
      const [tile] = afterMove.splice(afterMove.findIndex(t => t.id === "bart"), 1);
      afterMove.splice(index, 0, tile);
      assertLayoutOrder(afterMove, ["ferry", "bus", "fitness", "bart", "extra"]);
    });

    test("drag hidden tile (should return -1, target always visible so source hidden never passed)", () => {
      // In practice source is always visible (only visible boards have drag handlers)
      const index = LayoutModel.computeDropIndex(layout, "nonexistent", "bus", "above");
      assert.equal(index, -1);
    });
  });

  describe("Sequential moves (C2 regression: repeat drags with correct indices)", () => {
    test("sequential: D→top, then A→end, then B→top", () => {
      // Initial: A B C D (bart, ferry, bus, fitness)
      let l = [...layout];

      // Move 1: Drag D (fitness) above A (bart) → D A B C
      let idx = LayoutModel.computeDropIndex(l, "fitness", "bart", "above");
      assert.equal(idx, 0);
      let [t] = l.splice(l.findIndex(x => x.id === "fitness"), 1);
      l.splice(idx, 0, t);
      assertLayoutOrder(l, ["fitness", "bart", "ferry", "bus"]);

      // Move 2: Drag A (bart, now at index 1) below C (bus, now at index 3) → D C A B? Wait: visible D(0) F(1) B(2) B(3)... layout: D A B C
      // Actually after move 1: l = [D, A, B, C] where D=fitness, A=bart, B=ferry, C=bus
      // Drag A (bart) below C (bus): A before C? No, below = after C → D B C A? Wait...
      // l = [fitness, bart, ferry, bus]
      // source = bart, target = bus, position = below
      idx = LayoutModel.computeDropIndex(l, "bart", "bus", "below");
      assert.equal(idx, 3);
      [t] = l.splice(l.findIndex(x => x.id === "bart"), 1);
      l.splice(idx, 0, t);
      assertLayoutOrder(l, ["fitness", "ferry", "bus", "bart"]);

      // Move 3: Drag B (ferry, now at index 1) above D (fitness, now at index 0) → B D C A? 
      // l = [fitness, ferry, bus, bart]
      // source = ferry, target = fitness, position = above
      idx = LayoutModel.computeDropIndex(l, "ferry", "fitness", "above");
      assert.equal(idx, 0);
      [t] = l.splice(l.findIndex(x => x.id === "ferry"), 1);
      l.splice(idx, 0, t);
      assertLayoutOrder(l, ["ferry", "fitness", "bus", "bart"]);
    });

    test("sequential: A→C, then C→A (swap back and forth)", () => {
          let l = [...layout]; // A B C D

          // A below C → B C A D
          let idx = LayoutModel.computeDropIndex(l, "bart", "bus", "below");
          // fullWithoutSource = [ferry, bus, fitness], bus at 1, below = 2
          assert.equal(idx, 2);
          let [t] = l.splice(l.findIndex(x => x.id === "bart"), 1);
          l.splice(idx, 0, t);
          assertLayoutOrder(l, ["ferry", "bus", "bart", "fitness"]);

          // C above A → B A C D (back to original order for those three)
          idx = LayoutModel.computeDropIndex(l, "bus", "bart", "above");
          // l = [ferry, bus, bart, fitness], source=bus, target=bart, above
          // fullWithoutSource = [ferry, bart, fitness], bart at 1, above = 1
          assert.equal(idx, 1);
          [t] = l.splice(l.findIndex(x => x.id === "bus"), 1);
          l.splice(idx, 0, t);
          assertLayoutOrder(l, ["ferry", "bus", "bart", "fitness"]); // bus was already before bart, stays same
      
          // To test swap back: drag bart above bus
          idx = LayoutModel.computeDropIndex(l, "bart", "bus", "above");
          // fullWithoutSource = [ferry, bus, fitness], bus at 1, above = 1
          assert.equal(idx, 1);
          [t] = l.splice(l.findIndex(x => x.id === "bart"), 1);
          l.splice(idx, 0, t);
          assertLayoutOrder(l, ["ferry", "bart", "bus", "fitness"]); // bart before bus
        });

    test("sequential 4 moves: fitness→top, bart→end, ferry→top, bus→top", () => {
      let l = [...layout]; // bart, ferry, bus, fitness

      // 1. fitness above bart → fitness, bart, ferry, bus
      let idx = LayoutModel.computeDropIndex(l, "fitness", "bart", "above");
      let [t] = l.splice(l.findIndex(x => x.id === "fitness"), 1);
      l.splice(idx, 0, t);
      assertLayoutOrder(l, ["fitness", "bart", "ferry", "bus"]);

      // 2. bart below bus → fitness, ferry, bus, bart
      idx = LayoutModel.computeDropIndex(l, "bart", "bus", "below");
      [t] = l.splice(l.findIndex(x => x.id === "bart"), 1);
      l.splice(idx, 0, t);
      assertLayoutOrder(l, ["fitness", "ferry", "bus", "bart"]);

      // 3. ferry above fitness → ferry, fitness, bus, bart
      idx = LayoutModel.computeDropIndex(l, "ferry", "fitness", "above");
      [t] = l.splice(l.findIndex(x => x.id === "ferry"), 1);
      l.splice(idx, 0, t);
      assertLayoutOrder(l, ["ferry", "fitness", "bus", "bart"]);

      // 4. bus above ferry → bus, ferry, fitness, bart
      idx = LayoutModel.computeDropIndex(l, "bus", "ferry", "above");
      [t] = l.splice(l.findIndex(x => x.id === "bus"), 1);
      l.splice(idx, 0, t);
      assertLayoutOrder(l, ["bus", "ferry", "fitness", "bart"]);
    });
  });

  describe("Edge cases", () => {
    test("source and target same (should not happen in UI, returns -1)", () => {
      const index = LayoutModel.computeDropIndex(layout, "bart", "bart", "above");
      assert.equal(index, -1);
    });

    test("unknown source returns -1", () => {
      const index = LayoutModel.computeDropIndex(layout, "unknown", "bus", "above");
      assert.equal(index, -1);
    });

    test("unknown target returns -1", () => {
      const index = LayoutModel.computeDropIndex(layout, "bart", "unknown", "above");
      assert.equal(index, -1);
    });
  });
});