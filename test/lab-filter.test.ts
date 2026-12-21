import assert from "node:assert/strict";
import { test } from "node:test";
import { createOneEuro } from "../public/lab/one-euro.js";

/** The same wobble on every run. */
function wobble(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
}

/** How far it moves from one frame to the next, on average. What the eye sees as shake. */
const shake = (values: number[]) =>
  values.slice(1).reduce((sum, value, i) => sum + Math.abs(value - values[i]!), 0) / (values.length - 1);

test("calms a hand that holds still", () => {
  const filter = createOneEuro();
  const random = wobble(7);
  const raw: number[] = [];
  const smooth: number[] = [];
  for (let frame = 0; frame < 120; frame++) {
    const value = 300 + 8 * random();
    raw.push(value);
    smooth.push(filter.filter(value, frame * 33));
  }
  // After it has settled.
  const ratio = shake(smooth.slice(30)) / shake(raw.slice(30));
  assert.ok(ratio < 0.25, `${ratio}`);
});

test("keeps up with a fast move", () => {
  const filter = createOneEuro();
  let value = 0;
  for (let frame = 0; frame < 20; frame++) value = filter.filter(frame * 40, frame * 33); // 1200 px/s
  assert.ok(Math.abs(value - 19 * 40) < 30, `${value}`);
});

test("starts at the first value and survives repeated timestamps", () => {
  const filter = createOneEuro();
  assert.equal(filter.filter(5, 100), 5);
  assert.equal(filter.filter(50, 100), 5);
  assert.ok(Number.isFinite(filter.filter(50, 133)));
  filter.reset();
  assert.equal(filter.filter(80, 200), 80);
});
