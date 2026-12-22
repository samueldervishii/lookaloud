import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHand } from "../public/lab/fake-hand.js";
import { createGestures, HOLD_MS, PINCH_RELEASE, PINCH_START } from "../public/lab/gestures.js";
import { handSize, INDEX_TIP, THUMB_TIP } from "../public/lab/hand-shape.js";

const FRAME_MS = 33;
type Hand = ReturnType<typeof fakeHand>;

const fresh = (id: number, points: Hand) => ({ id, points, stale: false });

/** A pinching hand whose thumb is `gap` hand sizes away from its index tip. */
function withGap(gap: number, size = 100) {
  const points = fakeHand({ x: 300, y: 600, size, pose: "pinch" });
  const index = points[INDEX_TIP]!;
  points[THUMB_TIP] = { x: index.x - gap * handSize(points), y: index.y, z: 0 };
  return points;
}

/** Runs frames and collects what they did. */
function play(frames: { id: number; points: Hand; stale?: boolean }[][], gestures = createGestures(), start = 0) {
  return frames.map((hands, i) =>
    gestures.update(
      hands.map((hand) => ({ stale: false, ...hand })),
      start + i * FRAME_MS,
    ),
  );
}

test("a pinch starts below one gap and ends only above a wider one", () => {
  const between = (PINCH_START + PINCH_RELEASE) / 2;
  const results = play([
    [fresh(1, withGap(between))], // Not yet.
    [fresh(1, withGap(PINCH_START - 0.05))], // Starts.
    [fresh(1, withGap(between))], // Stays.
    [fresh(1, withGap(PINCH_RELEASE + 0.05))], // Ends.
    [fresh(1, withGap(between))], // Doesn't start again.
  ]);
  assert.deepEqual(
    results.map((result) => result.hands[0]!.pinched),
    [false, true, true, false, false],
  );
});

test("the pinch thresholds grow with the hand, so distance from the camera doesn't matter", () => {
  for (const size of [50, 120, 300]) {
    const [result] = play([[fresh(1, withGap(0.2, size))]]);
    assert.equal(result!.hands[0]!.pinched, true, `size ${size}`);
  }
  // The same 30 pixels are a pinch for a near hand and an open gap for a far one.
  const near = fakeHand({ x: 300, y: 600, size: 300, pose: "pinch" });
  const far = fakeHand({ x: 300, y: 600, size: 60, pose: "pinch" });
  for (const points of [near, far]) points[THUMB_TIP] = { ...points[INDEX_TIP]!, x: points[INDEX_TIP]!.x - 30 };
  assert.equal(play([[fresh(1, near)]])[0]!.hands[0]!.pinched, true);
  assert.equal(play([[fresh(1, far)]])[0]!.hands[0]!.pinched, false);
});

test("a fist isn't a pinch, although the thumb touches the index finger", () => {
  const [result] = play([[fresh(1, fakeHand({ x: 300, y: 600, pose: "fist" }))]]);
  assert.equal(result!.hands[0]!.pinched, false);
  assert.equal(result!.gesture, "none");
});

test("one pinching hand rotates by how far it moves, once it's clearly moving sideways", () => {
  const results = play(
    [0, 10, 25, 50, 60].map((dx) => [fresh(1, fakeHand({ x: 300 + dx, y: 600 - dx / 2, pose: "pinch" }))]),
  );
  // Undecided for the first 35 pixels (0.35 hand sizes), then it rotates for the rest of the pinch.
  assert.deepEqual(
    results.map((result) => result.gesture),
    ["pinch", "pinch", "pinch", "rotate", "rotate"],
  );
  // Nothing is lost while it decides: the whole way counts.
  const total = results.reduce((sum, { drag }) => ({ x: sum.x + drag.x, y: sum.y + drag.y }), { x: 0, y: 0 });
  assert.ok(Math.abs(total.x - 60) < 1e-9 && Math.abs(total.y + 30) < 1e-9, JSON.stringify(total));
  assert.ok(results.every((result) => result.zoom === 1));
});

test("a hand lost for a frame doesn't make the rotation jump", () => {
  const pinch = (x: number) => fakeHand({ x, y: 600, pose: "pinch" });
  const results = play([
    [fresh(1, pinch(300))],
    [fresh(1, pinch(350))],
    [{ id: 1, points: pinch(350), stale: true }],
    [fresh(1, pinch(360))],
  ]);
  assert.deepEqual(
    results.map((result) => result.gesture),
    ["pinch", "rotate", "rotate", "rotate"],
  );
  assert.deepEqual(results[2]!.drag, { x: 0, y: 0 });
  assert.ok(Math.abs(results[3]!.drag.x - 10) < 1e-9);
});

test("two pinching hands zoom by how much further apart they get", () => {
  const frame = (gap: number) => [
    fresh(1, fakeHand({ x: 400 - gap / 2, y: 600, pose: "pinch", left: true })),
    fresh(2, fakeHand({ x: 400 + gap / 2, y: 600, pose: "pinch" })),
  ];
  const results = play([300, 330, 360, 330].map(frame));
  assert.ok(results.every((result) => result.gesture === "zoom"));
  // Each pinch point sits 60 pixels inwards of its wrist, so the points are 120 closer.
  const expected = [1, 210 / 180, 240 / 210, 210 / 240];
  results.forEach((result, i) => assert.ok(Math.abs(result.zoom - expected[i]!) < 1e-9, `${result.zoom}`));
});

test("two open hands moving apart take it apart, and moving together put it back", () => {
  const frame = (gap: number) => [
    fresh(1, fakeHand({ x: 400 - gap / 2, y: 600, left: true })),
    fresh(2, fakeHand({ x: 400 + gap / 2, y: 600 })),
  ];
  const step = 1.2 * 100; // SPREAD hand sizes of 100 pixels
  const gaps = [200, 230, 260, 200 + step + 10, 200 + step + 20, 200 + step + 10, 190];
  const results = play(gaps.map(frame));
  assert.deepEqual(
    results.map((result) => result.explode),
    [undefined, undefined, undefined, true, undefined, undefined, false],
  );
  assert.equal(results[3]!.gesture, "explode");
  assert.equal(results[6]!.gesture, "reassemble");
});

test("small movements of two open hands do nothing", () => {
  const frame = (gap: number) => [
    fresh(1, fakeHand({ x: 400 - gap / 2, y: 600, left: true, noise: 3 })),
    fresh(2, fakeHand({ x: 400 + gap / 2, y: 600, noise: 3 })),
  ];
  const results = play([300, 330, 280, 350, 260].map(frame));
  assert.ok(results.every((result) => result.explode === undefined && !result.toggle));
});

test("an open palm held still for a second toggles once", () => {
  const gestures = createGestures();
  const palm = () => [fresh(1, fakeHand({ x: 300, y: 600, noise: 2 }))];
  const frames = Math.ceil(HOLD_MS / FRAME_MS) + 30;
  const results = play(Array.from({ length: frames }, palm), gestures);
  const toggles = results.flatMap((result, i) => (result.toggle ? [i * FRAME_MS] : []));
  assert.equal(toggles.length, 1);
  assert.ok(toggles[0]! >= HOLD_MS && toggles[0]! < HOLD_MS + 2 * FRAME_MS, `${toggles}`);
  assert.ok(results[15]!.hold > 0.4 && results[15]!.hold < 0.6);

  // Closing the hand and opening it again allows the next one.
  const start = frames * FRAME_MS;
  play([[fresh(1, fakeHand({ x: 300, y: 600, pose: "fist" }))]], gestures, start);
  const again = play(Array.from({ length: frames }, palm), gestures, start + FRAME_MS);
  assert.equal(again.filter((result) => result.toggle).length, 1);
});

test("a palm that keeps moving doesn't toggle", () => {
  const results = play(Array.from({ length: 60 }, (_, i) => [fresh(1, fakeHand({ x: 100 + i * 8, y: 600 }))]));
  assert.ok(results.every((result) => !result.toggle));
});

test("two open palms held still don't toggle", () => {
  const results = play(
    Array.from({ length: 60 }, () => [
      fresh(1, fakeHand({ x: 200, y: 600, left: true })),
      fresh(2, fakeHand({ x: 500, y: 600 })),
    ]),
  );
  assert.ok(results.every((result) => !result.toggle && result.explode === undefined));
});

test("switching from one pinch to two doesn't zoom or rotate with a jump", () => {
  const right = (x: number) => fresh(2, fakeHand({ x, y: 600, pose: "pinch" }));
  const left = fresh(1, fakeHand({ x: 100, y: 600, pose: "pinch", left: true }));
  const results = play([[right(400)], [right(450)], [left, right(450)], [left, right(450)], [right(460)]]);
  assert.deepEqual(
    results.map((result) => result.gesture),
    ["pinch", "rotate", "zoom", "zoom", "pinch"],
  );
  assert.equal(results[2]!.zoom, 1);
  // Back to one hand starts a new pinch, which decides again.
  assert.deepEqual(results[4]!.drag, { x: 0, y: 0 });
});
