import assert from "node:assert/strict";
import { test } from "node:test";
import { createTracker } from "../public/tracker.js";

const WIDTH = 90;
const HEIGHT = 160;

/** Smooth random texture, the same for the same seed. */
function texture(seed: number) {
  const hash = (x: number, y: number) => {
    const value = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
    return value - Math.floor(value);
  };
  return (x: number, y: number) => {
    const [left, top] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - left, y - top];
    return (
      (hash(left, top) * (1 - fx) + hash(left + 1, top) * fx) * (1 - fy) +
      (hash(left, top + 1) * (1 - fx) + hash(left + 1, top + 1) * fx) * fy
    );
  };
}

const background = texture(1);
const toy = texture(2);

interface View {
  /** How far the picture has moved. */
  x?: number;
  y?: number;
  zoom?: number;
  light?: number;
  hideToy?: boolean;
  /** Without any texture. */
  plainToy?: boolean;
  /** How far the toy itself has moved. */
  toyX?: number;
}

/** A desk with a 24 x 24 toy at (45, 80), seen by a camera with some noise. */
function look({ x = 0, y = 0, zoom = 1, light = 0, hideToy = false, plainToy = false, toyX = 0 }: View = {}) {
  const data = new Float32Array(WIDTH * HEIGHT);
  for (let row = 0; row < HEIGHT; row++) {
    for (let column = 0; column < WIDTH; column++) {
      const worldX = (column - x - 45) / zoom;
      const worldY = (row - y - 80) / zoom;
      const onToy = !hideToy && Math.abs(worldX - toyX) < 12 && Math.abs(worldY) < 12;
      const value = onToy
        ? plainToy
          ? 120
          : 40 + 180 * toy((worldX - toyX) / 4, worldY / 4)
        : 60 + 90 * background(worldX / 9, worldY / 9);
      data[row * WIDTH + column] = value + light + (Math.random() - 0.5) * 6;
    }
  }
  return { data, width: WIDTH, height: HEIGHT };
}

const TOY_BOX: [number, number, number, number] = [33, 68, 57, 92];

function assertNear(target: { x: number; y: number; lost: number }, x: number, y: number) {
  const error = Math.hypot(target.x - x, target.y - y);
  assert.ok(error < 1.2, `${error.toFixed(2)} pixels off`);
  assert.equal(target.lost, 0);
}

test("finds an object again although the camera moved while Claude was looking", () => {
  const tracker = createTracker(look());
  let x = 0;
  for (let frame = 0; frame < 40; frame++) {
    x += 0.7;
    tracker.update(look({ x, y: -x / 2 }));
  }
  assertNear(tracker.add(TOY_BOX), 45 + x, 80 - x / 2);
});

test("finds an object again that moved differently from the rest of the picture", () => {
  const tracker = createTracker(look());
  for (let frame = 1; frame <= 25; frame++) tracker.update(look({ x: -frame / 2, toyX: frame }));
  assertNear(tracker.add(TOY_BOX), 45 + 12.5, 80);
});

test("stays locked on a shaky, moving camera with changing light", () => {
  const tracker = createTracker(look());
  const target = tracker.add(TOY_BOX);
  for (let frame = 1; frame <= 150; frame++) {
    const x = 20 * Math.sin(frame / 12) + Math.sin(frame * 2);
    const y = 30 * Math.sin(frame / 17) + Math.cos(frame * 3);
    tracker.update(look({ x, y, light: 25 * Math.sin(frame / 30) }));
    assertNear(target, 45 + x, 80 + y);
  }
});

test("grows the box when walking closer", () => {
  const tracker = createTracker(look());
  const target = tracker.add(TOY_BOX);
  for (let frame = 1; frame <= 60; frame++) tracker.update(look({ zoom: 1 + frame / 100 }));
  assertNear(target, 45, 80);
  assert.ok(Math.abs(target.scale - 1.6) < 0.15, `scale ${target.scale}`);
});

test("follows an object that moves by itself", () => {
  const tracker = createTracker(look());
  const target = tracker.add(TOY_BOX);
  for (let frame = 1; frame <= 25; frame++) tracker.update(look({ toyX: frame }));
  assertNear(target, 70, 80);
});

test("notices when the object is gone, and finds it when it's back", () => {
  const tracker = createTracker(look());
  const target = tracker.add(TOY_BOX);
  for (let frame = 0; frame < 20; frame++) tracker.update(look({ hideToy: true }));
  assert.ok(target.lost >= 15, `lost ${target.lost}`);
  for (let frame = 0; frame < 5; frame++) tracker.update(look());
  assertNear(target, 45, 80);
});

test("picks an object up again after it was out of view", () => {
  const tracker = createTracker(look());
  const target = tracker.add(TOY_BOX);
  for (let frame = 1; frame <= 120; frame++) {
    tracker.update(look({ x: 80 * Math.sin((Math.PI * frame) / 120) }));
  }
  assertNear(target, 45, 80);
});

test("gives up when the view changed too much, also for objects without contrast", () => {
  const tracker = createTracker(look({ plainToy: true }));
  const target = tracker.add([38, 73, 52, 87]);
  for (let frame = 1; frame <= 10; frame++) tracker.update(look({ plainToy: true, x: frame }));
  assertNear(target, 55, 80);
  for (let frame = 1; frame <= 12; frame++) tracker.update(look({ x: 3000 }));
  assert.ok(target.lost >= 11, `lost ${target.lost}`);
});
