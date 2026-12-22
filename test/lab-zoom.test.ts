import assert from "node:assert/strict";
import { test } from "node:test";
import { ONE_HAND, TWO_HANDS } from "../public/lab/config.js";
import { fakeHand } from "../public/lab/fake-hand.js";
import { createGestures } from "../public/lab/gestures.js";
import { createHandTracks } from "../public/lab/hands.js";

const FRAME_MS = 33;
type Detection = { points: ReturnType<typeof fakeHand>; score: number };

/** The same random numbers on every run. */
function random(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

/** Feeds detections through tracking and gestures, as the page does. */
function run(frames: Detection[][]) {
  const tracks = createHandTracks();
  const gestures = createGestures();
  let zoom = 1;
  const names: string[] = [];
  const counts: number[] = [];
  frames.forEach((detections, i) => {
    const hands = tracks.update(detections, i * FRAME_MS);
    const result = gestures.update(hands, i * FRAME_MS);
    zoom *= result.zoom;
    names.push(result.gesture);
    counts.push(hands.length);
  });
  return { zoom, names, counts };
}

const hand = (
  x: number,
  y: number,
  extra: Parameters<typeof fakeHand>[0] extends infer T ? Partial<T> : never = {},
  score = 0.95,
) => ({ points: fakeHand({ x, y, size: 140, pose: "pinch", noise: 1.5, ...extra }), score });

// ---------- 3: a false or duplicate second hand ----------

test("one hand reported twice is one hand, and never zooms", () => {
  const rand = random(1);
  const frames = Array.from({ length: 120 }, (_, i) => {
    const x = 400 + 150 * Math.sin(i / 15);
    // The twin wanders around the real hand, a little off, as a duplicate detection does.
    return [hand(x, 1200), hand(x + 25 * Math.sin(i / 3), 1200 + 20 * rand(), { noise: 6 }, 0.8)];
  });
  const { zoom, names, counts } = run(frames);
  assert.equal(zoom, 1);
  assert.ok(!names.includes("zoom"));
  assert.ok(counts.every((count) => count === 1));
});

test("short-lived false hands next to a pinching hand don't zoom", () => {
  // Before the fix, the same frames zoomed anywhere from 0.1 to 10 times.
  const rand = random(3);
  let phantom: { dx: number; dy: number; life: number } | null = null;
  let x = 540;
  let y = 1200;
  const frames = Array.from({ length: 600 }, () => {
    x = Math.max(200, Math.min(880, x + (rand() - 0.5) * 30));
    y = Math.max(600, Math.min(1600, y + (rand() - 0.5) * 30));
    if (!phantom && rand() < 0.05) {
      phantom = {
        dx: (rand() < 0.5 ? -1 : 1) * (150 + rand() * 150),
        dy: (rand() - 0.5) * 200,
        life: 2 + Math.floor(rand() * 4),
      };
    }
    const detections = [hand(x, y)];
    if (phantom) {
      detections.push(hand(x + phantom.dx, y + phantom.dy, { size: 120, noise: 8 }, 0.7));
      if (--phantom.life === 0) phantom = null;
    }
    return detections;
  });
  const { zoom, names } = run(frames);
  assert.equal(zoom, 1);
  assert.ok(!names.includes("zoom"));
});

test("a second hand the tracker isn't sure of doesn't zoom", () => {
  const frames = Array.from({ length: 90 }, (_, i) => [
    hand(300 + i * 2, 1200),
    hand(800, 1200, { left: true }, TWO_HANDS.minScore - 0.2),
  ]);
  assert.equal(run(frames).zoom, 1);
});

test("two hands too close together don't zoom", () => {
  // 1 hand size apart: likely one hand and a mistake, or fingers of the same hand.
  const frames = Array.from({ length: 60 }, (_, i) => [hand(500, 1200), hand(500 - 140 - i, 1200, { left: true })]);
  assert.ok(!run(frames).names.includes("zoom"));
});

test("a fast hand found again after a gap in tracking doesn't count as two", () => {
  // Before the fix: its remembered copy and the hand found again zoomed it 1.9 times.
  let x = 200;
  let direction = 1;
  const frames = Array.from({ length: 300 }, (_, i) => {
    x += direction * 80;
    if (x > 900 || x < 180) direction = -direction;
    const lost = i % 25 >= 12 && i % 25 < 14;
    return lost ? [] : [hand(x, 1200)];
  });
  const { zoom, names } = run(frames);
  assert.equal(zoom, 1);
  assert.ok(!names.includes("zoom"));
});

test("two real hands still zoom, once both have been steady for a few frames", () => {
  const frames = Array.from({ length: 30 }, (_, i) => [
    hand(300 - i * 4, 1200, { left: true }),
    hand(700 + i * 4, 1200),
  ]);
  const { zoom, names } = run(frames);
  const firstZoom = names.indexOf("zoom");
  assert.equal(firstZoom, TWO_HANDS.stableFrames - 1);
  // From then on it follows the hands. The wrists are 400 + 8 per frame apart, and each pinch
  // point sits 0.6 hand sizes (84 pixels) inwards. The smoothing lags a little at first.
  const from = 400 - 168 + 8 * firstZoom;
  const to = 400 - 168 + 8 * 29;
  assert.ok(Math.abs(zoom / (to / from) - 1) < 0.05, `${zoom} isn't ${to / from}`);
});

// ---------- 4: one-hand zoom ----------

/** One pinching hand that changes size (distance from the phone) and position. */
function pinchFrames(steps: { size: number; x?: number }[]) {
  return steps.map(({ size, x = 400 }) => [{ points: fakeHand({ x, y: 1200, size, pose: "pinch" }), score: 0.95 }]);
}

test("pinching and moving the hand away from the phone zooms in, bringing it closer zooms out", () => {
  const away = run(pinchFrames(Array.from({ length: 30 }, (_, i) => ({ size: Math.max(100, 140 - i * 3) }))));
  assert.ok(away.names.includes("zoom") && !away.names.includes("rotate"));
  // The hand looks 140 / 100 times smaller. The filter is still catching up a little.
  const expected = (140 / 100) ** ONE_HAND.zoomPower;
  assert.ok(Math.abs(away.zoom / expected - 1) < 0.05, `${away.zoom} isn't ${expected}`);

  const closer = run(pinchFrames(Array.from({ length: 30 }, (_, i) => ({ size: Math.min(180, 140 + i * 3) }))));
  assert.ok(closer.zoom < 0.65, `${closer.zoom}`);
});

test("a pinch that started zooming never rotates, and one that started rotating never zooms", () => {
  const tracks = createHandTracks();
  const gestures = createGestures();
  let now = 0;
  const step = (size: number, x: number, pose: "pinch" | "relaxed" = "pinch") => {
    const result = gestures.update(
      tracks.update([{ points: fakeHand({ x, y: 1200, size, pose }), score: 0.95 }], now),
      now,
    );
    now += FRAME_MS;
    return result;
  };
  // Zoom first, then move sideways a lot.
  const zooming = [
    ...Array.from({ length: 12 }, (_, i) => step(140 - i * 3, 400)),
    ...Array.from({ length: 20 }, (_, i) => step(104, 400 + i * 15)),
  ];
  assert.ok(zooming.every((result) => result.drag.x === 0 && result.drag.y === 0));
  // Let go, then rotate first and change size while rotating.
  for (let i = 0; i < 5; i++) step(104, 700, "relaxed");
  const rotating = [
    ...Array.from({ length: 12 }, (_, i) => step(104, 700 - i * 15)),
    ...Array.from({ length: 20 }, (_, i) => step(104 + i * 3, 520)),
  ];
  assert.ok(rotating.some((result) => result.gesture === "rotate"));
  assert.ok(rotating.every((result) => result.zoom === 1));
});

test("holding a pinch still does neither", () => {
  const { zoom, names } = run(pinchFrames(Array.from({ length: 60 }, () => ({ size: 140 }))));
  assert.equal(zoom, 1);
  assert.ok(names.every((name) => name === "pinch"));
});
