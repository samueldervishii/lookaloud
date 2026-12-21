import assert from "node:assert/strict";
import { test } from "node:test";
import { createTouch } from "../public/lab/touch.js";

test("one finger drags", () => {
  const touch = createTouch();
  touch.down(1, 100, 100, 0);
  assert.deepEqual(touch.move(1, 130, 90).drag, { x: 30, y: -10 });
  assert.deepEqual(touch.move(1, 140, 90).drag, { x: 10, y: 0 });
  assert.equal(touch.up(1, 140, 90, 400).toggle, false);
});

test("two fingers zoom by how far apart they move, without dragging", () => {
  const touch = createTouch();
  touch.down(1, 100, 300, 0);
  touch.down(2, 200, 300, 10);
  const result = touch.move(2, 300, 300);
  assert.equal(result.zoom, 2);
  assert.deepEqual(result.drag, { x: 0, y: 0 });
  // Lifting one finger goes back to dragging, from where the other one is.
  touch.up(2, 300, 300, 200);
  assert.deepEqual(touch.move(1, 105, 300).drag, { x: 5, y: 0 });
});

test("a quick double tap toggles, slow or moving taps don't", () => {
  const touch = createTouch();
  const tap = (at: number, x = 200) => {
    touch.down(1, x, 400, at);
    return touch.up(1, x, 400, at + 80).toggle;
  };
  assert.equal(tap(0), false);
  assert.equal(tap(200), true);
  assert.equal(tap(1000), false);
  assert.equal(tap(2000), false); // 900 ms later: too slow.
  assert.equal(tap(2200, 400), false); // Too far from the last one.

  touch.down(1, 200, 400, 5000);
  touch.move(1, 260, 400);
  assert.equal(touch.up(1, 260, 400, 5050).toggle, false);
});

test("a two-finger tap isn't half of a double tap", () => {
  const touch = createTouch();
  touch.down(1, 100, 400, 0);
  touch.down(2, 200, 400, 10);
  touch.up(1, 100, 400, 60);
  touch.up(2, 200, 400, 70);
  touch.down(1, 100, 400, 150);
  assert.equal(touch.up(1, 100, 400, 200).toggle, false);
});
