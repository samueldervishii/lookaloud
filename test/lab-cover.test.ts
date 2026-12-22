import assert from "node:assert/strict";
import { test } from "node:test";
import { toScreen, visibleFov } from "../public/lab/cover.js";

// An iPhone 16 Pro screen and its camera's 1080p video, which turns with the phone.
const PORTRAIT = { screen: { width: 402, height: 874 }, video: { width: 1080, height: 1920 } };
const LANDSCAPE = { screen: { width: 874, height: 402 }, video: { width: 1920, height: 1080 } };

const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 0.01, `${actual} isn't ${expected}`);

test("in portrait the video is cut at the sides, like object-fit: cover", () => {
  const { video, screen } = PORTRAIT;
  const [center, topLeft, quarter] = toScreen(
    [
      { x: 0.5, y: 0.5 },
      { x: 0, y: 0 },
      { x: 0.25, y: 1 },
    ],
    video,
    screen,
  );
  near(center!.x, 201);
  near(center!.y, 437);
  // 874 / 1920 scales the video to 491.6 pixels wide, so 44.8 are cut on each side.
  const width = (1080 * 874) / 1920;
  const cut = (width - 402) / 2;
  near(topLeft!.x, -cut);
  near(topLeft!.y, 0);
  near(quarter!.x, -cut + 0.25 * width);
  near(quarter!.y, 874);
});

test("in landscape the video is cut at the top and bottom", () => {
  const { video, screen } = LANDSCAPE;
  const [topLeft, bottomRight] = toScreen(
    [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
    video,
    screen,
  );
  const cut = ((1080 * 874) / 1920 - 402) / 2;
  near(topLeft!.x, 0);
  near(topLeft!.y, -cut);
  near(bottomRight!.x, 874);
  near(bottomRight!.y, 402 + cut);
});

test("doesn't mirror the rear camera: right in the picture is right on screen", () => {
  for (const { video, screen } of [PORTRAIT, LANDSCAPE]) {
    const [left, right] = toScreen(
      [
        { x: 0.4, y: 0.5 },
        { x: 0.6, y: 0.5 },
      ],
      video,
      screen,
    );
    assert.ok(right!.x > left!.x);
    near(left!.x + right!.x, screen.width);
  }
});

test("the 3D camera sees what the screen shows of the video", () => {
  // In portrait the whole height of the video is visible.
  near(visibleFov(PORTRAIT.video, PORTRAIT.screen, 70), 70);
  // In landscape only the middle part of its height.
  const fov = visibleFov(LANDSCAPE.video, LANDSCAPE.screen, 70);
  assert.ok(fov > 30 && fov < 40, `${fov}`);
});
