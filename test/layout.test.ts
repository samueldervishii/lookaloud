import assert from "node:assert/strict";
import { test } from "node:test";
import { arrange, connect } from "../public/layout.js";

const SCREEN = { width: 400, height: 700 };
const TABS = { left: 60, top: 10, right: 340, bottom: 60 };
const ANSWER = { left: 16, top: 480, right: 384, bottom: 600 };
const BUTTON = { left: 16, top: 610, right: 384, bottom: 680 };
const COVERS = [TABS, ANSWER, BUTTON];

interface Rectangle {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function item(left: number, top: number, width: number, height: number, labelWidth = 170): any {
  return {
    box: { left, top, right: left + width, bottom: top + height },
    label: { width: labelWidth, height: 36 },
  };
}

const touch = (a: Rectangle, b: Rectangle) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

function assertClear(shown: any[], covers: Rectangle[]) {
  const labels: Rectangle[] = shown.map(({ labelAt }) => labelAt).filter(Boolean);
  labels.forEach((label, i) => {
    assert.ok(label.left >= 0 && label.right <= SCREEN.width, "off the screen");
    assert.ok(label.top >= 0 && label.bottom <= SCREEN.height, "off the screen");
    for (const other of [...labels.slice(i + 1), ...covers]) assert.ok(!touch(label, other));
  });
}

test("labels never overlap each other or the answer, also while everything moves", () => {
  let seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let scene = 0; scene < 300; scene++) {
    const items = Array.from({ length: 6 }, () =>
      item(random() * 350 - 40, random() * 600 - 40, 30 + random() * 200, 30 + random() * 200, 80 + random() * 180),
    );
    const [dx, dy] = [random() * 8 - 4, random() * 8 - 4];
    for (let frame = 0; frame < 30; frame++) {
      for (const { box } of items) {
        box.left += dx;
        box.right += dx;
        box.top += dy;
        box.bottom += dy;
      }
      // The answer grows while it arrives.
      const covers = [TABS, { ...ANSWER, top: 580 - frame * 5 }, BUTTON];
      const shown = arrange(items, covers, SCREEN);
      assert.ok(shown.length <= 4);
      assertClear(shown, covers);
    }
  }
});

test("shows the 4 most relevant objects that aren't mostly hidden", () => {
  const behindAnswer = item(100, 470, 100, 100);
  const half = item(250, 400, 100, 130);
  const offScreen = item(-200, 100, 100, 100);
  const others = [item(20, 100, 60, 60), item(200, 100, 60, 60), item(20, 300, 60, 60), item(200, 300, 60, 60)];
  const shown = arrange([behindAnswer, half, offScreen, ...others], COVERS, SCREEN);
  assert.deepEqual(shown, [half, ...others.slice(0, 3)]);
});

test("leaves out the least relevant label when there's no room", () => {
  const low = { width: 400, height: 130 };
  const items = [
    item(100, 20, 100, 90, 300),
    item(110, 25, 100, 90, 300),
    item(120, 30, 100, 90, 300),
    item(130, 35, 90, 80, 300),
  ];
  const shown = arrange(items, [], low);
  assert.equal(shown.length, 4);
  assert.ok(shown[0].labelAt);
  assert.equal(shown[3].labelAt, null);
});

test("a label stays in its place while the picture shakes", () => {
  const shaky = item(100, 111, 80, 80);
  const places = new Set();
  for (let frame = 0; frame < 60; frame++) {
    const shake = Math.sin(frame) * 2;
    shaky.box.top = 111 + shake;
    shaky.box.bottom = 191 + shake;
    const [{ labelAt }] = arrange([shaky], COVERS, SCREEN);
    places.add(Math.round(labelAt.top - shaky.box.top));
  }
  assert.ok(places.size <= 2, [...places].join());
});

test("the line runs from the label to its box", () => {
  const [shown] = arrange([item(100, 200, 80, 80)], COVERS, SCREEN);
  const line = connect(shown.labelAt, shown.box, SCREEN)!;
  assert.deepEqual([line.fromX, line.fromY], [100, shown.labelAt.bottom]);
  assert.deepEqual([line.toX, line.toY], [100, 200]);
});
