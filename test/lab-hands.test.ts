import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeHand } from "../public/lab/fake-hand.js";
import { palmCenter } from "../public/lab/hand-shape.js";
import { createHandTracks } from "../public/lab/hands.js";

const FRAME_MS = 33;

test("keeps each hand's id when the tracker lists them in another order", () => {
  const tracks = createHandTracks();
  const left = (x: number) => fakeHand({ x, y: 500, left: true });
  const right = (x: number) => fakeHand({ x, y: 500 });
  const [a, b] = tracks.update([left(100), right(300)], 0);
  const swapped = tracks.update([right(305), left(95)], FRAME_MS);
  assert.equal(swapped.find((hand) => hand.id === a!.id)!.points[0]!.x < 200, true);
  assert.equal(swapped.find((hand) => hand.id === b!.id)!.points[0]!.x > 200, true);
});

test("holds a hand that's missing for a few frames where it was, then lets it go", () => {
  const tracks = createHandTracks();
  const [hand] = tracks.update([fakeHand({ x: 200, y: 500 })], 0);
  for (let frame = 1; frame <= 4; frame++) {
    const [missing] = tracks.update([], frame * FRAME_MS);
    assert.equal(missing!.id, hand!.id);
    assert.equal(missing!.stale, true);
    assert.deepEqual(missing!.points, hand!.points);
  }
  assert.deepEqual(tracks.update([], 5 * FRAME_MS), []);
});

test("picks a hand up again after a short gap, without starting over", () => {
  const tracks = createHandTracks();
  const [hand] = tracks.update([fakeHand({ x: 200, y: 500 })], 0);
  tracks.update([], FRAME_MS);
  tracks.update([], 2 * FRAME_MS);
  const [again] = tracks.update([fakeHand({ x: 210, y: 500 })], 3 * FRAME_MS);
  assert.equal(again!.id, hand!.id);
  assert.equal(again!.stale, false);
});

test("treats a hand far away as a new one instead of jumping there", () => {
  const tracks = createHandTracks();
  const [hand] = tracks.update([fakeHand({ x: 100, y: 500 })], 0);
  const after = tracks.update([fakeHand({ x: 700, y: 200 })], FRAME_MS);
  const remembered = after.find((each) => each.id === hand!.id)!;
  assert.equal(remembered.stale, true);
  assert.ok(Math.abs(palmCenter(remembered.points).x - palmCenter(hand!.points).x) < 1);
  assert.equal(after.length, 2);
});

test("smooths the landmarks of a shaking hand", () => {
  const tracks = createHandTracks();
  const tip: number[] = [];
  for (let frame = 0; frame < 90; frame++) {
    const [hand] = tracks.update([fakeHand({ x: 200, y: 500, noise: 4 })], frame * FRAME_MS);
    if (frame >= 30) tip.push(hand!.points[8]!.x);
  }
  const shake = tip.slice(1).reduce((sum, x, i) => sum + Math.abs(x - tip[i]!), 0) / (tip.length - 1);
  // Unfiltered, the noise moves it 2.7 pixels a frame on average.
  assert.ok(shake < 1, `${shake}`);
});
