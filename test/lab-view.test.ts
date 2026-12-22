import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { VIEW, ZOOM } from "../public/lab/config.js";
import { visibleFov } from "../public/lab/cover.js";
import { fakeHand } from "../public/lab/fake-hand.js";
import { createGestures } from "../public/lab/gestures.js";
import { createHandTracks } from "../public/lab/hands.js";
import { createView, fitView } from "../public/lab/view.js";

const FRAME_MS = 33;
const DISTANCE = 0.55;
const SCREENS = {
  portrait: { screen: { width: 402, height: 874 }, video: { width: 1080, height: 1920 } },
  landscape: { screen: { width: 874, height: 402 }, video: { width: 1920, height: 1080 } },
};

/** The engine's measured size in metres, put together. Rounded up from measure() in engine.js. */
let bounds = { radius: 0.138, halfHeight: 0.105, halfWidth: 0.128, halfDepth: 0.058 };
const vendor = new URL("../public/lab/vendor/three/three.module.js", import.meta.url);
if (existsSync(vendor)) {
  const { createEngine, measure } = await import("../public/lab/engine.js");
  const engine = createEngine();
  // Three.js has no types here, so tell TypeScript what's used.
  (engine.root as unknown as { scale: { setScalar(value: number): void } }).scale.setScalar(0.05);
  bounds = measure(engine);
}

/** Where the corners of the engine's box land on screen, from -1 to 1, as it turns all the way round. */
function cornersOnScreen(
  { scale, lift }: { scale: number; lift: number },
  camera: { fov: number; aspect: number },
  pitch = VIEW.pitch,
) {
  const tanY = Math.tan((camera.fov * Math.PI) / 360);
  const tanX = tanY * camera.aspect;
  const half = { x: bounds.halfWidth, y: bounds.halfHeight, z: bounds.halfDepth };
  const points: { x: number; y: number }[] = [];
  for (let yaw = 0; yaw < Math.PI * 2; yaw += Math.PI / 36) {
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          // Turned like the model: yaw about its own vertical, then pitch about the viewer's x.
          let [x, y, z] = [sx * half.x, sy * half.y, sz * half.z];
          [x, z] = [x * Math.cos(yaw) + z * Math.sin(yaw), -x * Math.sin(yaw) + z * Math.cos(yaw)];
          [y, z] = [y * Math.cos(pitch) - z * Math.sin(pitch), y * Math.sin(pitch) + z * Math.cos(pitch)];
          const depth = DISTANCE - z * scale;
          points.push({ x: (x * scale) / depth / tanX, y: (y * scale + lift) / depth / tanY });
        }
  }
  return points;
}

for (const [name, { screen, video }] of Object.entries(SCREENS)) {
  test(`after Start the whole engine is centred and fits with a margin, in ${name}`, () => {
    const camera = { fov: visibleFov(video, screen, 70), aspect: screen.width / screen.height };
    const points = cornersOnScreen(fitView(bounds, camera, DISTANCE), camera);
    const reach = (axis: "x" | "y") => Math.max(...points.map((point) => Math.abs(point[axis])));
    // Never closer to an edge than the margin, whichever way it has turned…
    assert.ok(reach("x") <= 1 - VIEW.margin + 1e-3, `x reaches ${reach("x")}`);
    assert.ok(reach("y") <= 1 - VIEW.margin + 1e-3, `y reaches ${reach("y")}`);
    // …but as big as that allows, along one of the two.
    assert.ok(Math.max(reach("x"), reach("y")) > 1 - VIEW.margin - 0.05, `reaches only ${reach("x")}, ${reach("y")}`);
    // Centred: as far to the left as to the right, and up as down.
    for (const axis of ["x", "y"] as const) {
      const values = points.map((point) => point[axis]);
      const middle = (Math.max(...values) + Math.min(...values)) / 2;
      assert.ok(Math.abs(middle) < 0.02, `${axis} is off by ${middle}`);
    }
  });
}

test("Recenter undoes zoom, rotation and explode made with the hands", () => {
  const view = createView();
  const tracks = createHandTracks();
  const gestures = createGestures();
  let now = 0;
  const frame = (detections: ReturnType<typeof fakeHand>[]) => {
    const result = gestures.update(tracks.update(detections, now), now);
    view.rotateBy(result.drag.x, result.drag.y, 402, 874, now);
    view.zoomBy(result.zoom, now);
    if (result.explode !== undefined) view.setExploded(result.explode, now);
    if (result.toggle) view.setExploded(view.goal.explode < 0.5, now);
    view.step(FRAME_MS / 1000, now);
    now += FRAME_MS;
  };
  // Rotate with one pinch, zoom by pulling it away from the phone, then hold a palm to explode.
  for (let x = 200; x <= 320; x += 8) frame([fakeHand({ x, y: 600, size: 120, pose: "pinch" })]);
  for (let i = 0; i < 10; i++) frame([fakeHand({ x: 200, y: 600, size: 120, pose: "relaxed" })]);
  for (let size = 120; size >= 85; size -= 3) frame([fakeHand({ x: 200, y: 600, size, pose: "pinch" })]);
  for (let i = 0; i < 40; i++) frame([fakeHand({ x: 200, y: 600, size: 85 })]);
  assert.notEqual(view.goal.yaw, VIEW.yaw);
  assert.ok(view.goal.zoom > 1.5, `zoom ${view.goal.zoom}`);
  assert.equal(view.goal.explode, 1);

  view.recenter(now);
  assert.deepEqual(view.goal, { yaw: VIEW.yaw, pitch: VIEW.pitch, zoom: 1, explode: 0 });
  for (let i = 0; i < 60; i++) view.step(FRAME_MS / 1000, (now += FRAME_MS));
  assert.ok(Math.abs(view.shown.zoom - 1) < 1e-3 && view.shown.explode === 0);
  assert.ok(Math.abs(view.shown.pitch - VIEW.pitch) < 1e-3);
});

test("zoom stops at its limits, from any number of steps", () => {
  const view = createView();
  for (let i = 0; i < 50; i++) view.zoomBy(1.3, i);
  assert.equal(view.goal.zoom, ZOOM.max);
  for (let i = 0; i < 50; i++) view.zoomBy(0.7, i);
  assert.equal(view.goal.zoom, ZOOM.min);
});
