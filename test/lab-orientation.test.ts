import assert from "node:assert/strict";
import { test } from "node:test";
import { deviceQuaternion, turnedSince } from "../public/lab/orientation.js";

function assertQuaternion(actual: number[], expected: number[]) {
  // q and -q are the same rotation.
  const sign = Math.sign(actual.reduce((sum, value, i) => sum + value * expected[i]!, 0)) || 1;
  actual.forEach((value, i) => assert.ok(Math.abs(value * sign - expected[i]!) < 1e-9, `${actual} isn't ${expected}`));
}

const about = (axis: number[], degrees: number) => {
  const half = (degrees * Math.PI) / 360;
  return [...axis.map((value) => value * Math.sin(half)), Math.cos(half)];
};

test("an upright phone in portrait looks straight ahead", () => {
  assertQuaternion(deviceQuaternion(0, 90, 0, 0), [0, 0, 0, 1]);
});

test("turning the phone to the left turns the camera to the left", () => {
  const start = deviceQuaternion(10, 90, 0, 0);
  // alpha grows counterclockwise seen from above, which is a turn to the left.
  assertQuaternion(turnedSince(start, deviceQuaternion(40, 90, 0, 0)), about([0, 1, 0], 30));
});

test("tilting the phone up looks up", () => {
  const start = deviceQuaternion(0, 90, 0, 0);
  assertQuaternion(turnedSince(start, deviceQuaternion(0, 110, 0, 0)), about([1, 0, 0], 20));
});

test("a phone turned to landscape rolls the camera with the screen", () => {
  assertQuaternion(deviceQuaternion(0, 90, 0, 90), about([0, 0, 1], -90));
});

test("hasn't turned at all right after placing", () => {
  const placed = deviceQuaternion(123, 70, -15, 90);
  assertQuaternion(turnedSince(placed, placed), [0, 0, 0, 1]);
});
