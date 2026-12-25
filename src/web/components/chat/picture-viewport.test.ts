import assert from "node:assert/strict";
import test from "node:test";
import { zoomAt } from "./picture-viewport.js";

test("zoom tracks the cursor or center as the viewport expands and recenters", () => {
  for (const [point, left, top] of [
    [undefined, 80, 50],
    [{ clientX: 120, clientY: 90 }, 50, 30],
  ] as const) {
    let bounds = { left: 100, top: 70 };
    const viewport = {
      getBoundingClientRect: () => bounds,
      clientWidth: 100,
      clientHeight: 80,
      scrollLeft: 30,
      scrollTop: 20,
    };
    zoomAt(
      viewport,
      1,
      2,
      (next) => {
        assert.equal(next, 2);
        bounds = { left: 70, top: 40 };
      },
      point,
    );
    assert.deepEqual([viewport.scrollLeft, viewport.scrollTop], [left, top]);
  }
});
