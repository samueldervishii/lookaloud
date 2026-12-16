// Decides which objects the display shows and where their labels go. Nothing here uses the
// browser. Rectangles are { left, top, right, bottom } in screen pixels.

const MAX_SHOWN = 4;
/** Space between a label and everything else. */
const GAP = 6;
/** Room for the line between a label and its box. */
const LINE = 14;

/**
 * Where a label can go, from its box and its size. A lower cost is better.
 * @type {{cost: number, at: (box: any, label: any) => number[]}[]}
 */
const PLACES = [0, 1, 2].flatMap((step) => {
  const distance = LINE + step * 42;
  return [
    { cost: step * 1.5, at: (box, label) => [box.left, box.top - distance - label.height] },
    { cost: step * 1.5 + 0.3, at: (box, label) => [box.right - label.width, box.top - distance - label.height] },
    { cost: step * 1.5 + 0.6, at: (box) => [box.left, box.bottom + distance] },
    { cost: step * 1.5 + 0.9, at: (box, label) => [box.right - label.width, box.bottom + distance] },
    { cost: step * 1.5 + 1.2, at: (box) => [box.right + distance, box.top] },
    { cost: step * 1.5 + 1.2, at: (box, label) => [box.left - distance - label.width, box.top] },
  ];
});
PLACES.push(
  { cost: 1, at: (box) => [box.left + GAP, box.top + GAP] },
  { cost: 1.3, at: (box, label) => [box.left + GAP, box.bottom - GAP - label.height] },
);

/**
 * Picks the objects to show and sets `labelAt` on each: a rectangle, or null without room.
 * Keeps notes on the items, so nothing flickers from one frame to the next.
 * @param items most relevant first, each with its `box` and its `label` size
 * @param covers what lies on top of the display, such as the answer
 * @param screen its `width` and `height`
 */
export function arrange(items, covers, screen) {
  const whole = { left: 0, top: 0, right: screen.width, bottom: screen.height };
  const shown = [];
  for (const item of items) {
    const size = overlap(item.box, whole);
    const covered = covers.reduce((sum, cover) => sum + overlap(item.box, clip(cover, whole)), 0);
    item.hidden = size === 0 || covered / size > (item.hidden ? 0.4 : 0.5);
    if (!item.hidden && shown.length < MAX_SHOWN) shown.push(item);
  }

  // The most relevant label chooses first, so the least relevant one is left out.
  const taken = [...covers];
  for (const item of shown) {
    item.labelAt = placeLabel(item, shown, taken, screen);
    if (item.labelAt) taken.push(item.labelAt);
  }
  return shown;
}

function placeLabel(item, shown, taken, screen) {
  const rectangleAt = ({ at }) => {
    const { width, height } = item.label;
    const [x, top] = at(item.box, item.label);
    const left = Math.max(4, Math.min(screen.width - width - 4, x));
    return { left, top, right: left + width, bottom: top + height };
  };
  const isFree = ({ left, top, right, bottom }, gap) =>
    top >= gap &&
    bottom <= screen.height - gap &&
    !taken.some(
      (other) =>
        left < other.right + gap &&
        right > other.left - gap &&
        top < other.bottom + gap &&
        bottom > other.top - gap,
    );

  // Stays where it is for as long as it can. A new place needs more room than the current one,
  // which keeps labels from jumping back and forth.
  if (item.place) {
    const current = rectangleAt(item.place);
    if (isFree(current, 0)) return current;
  }
  let best = null;
  for (const place of PLACES) {
    const rectangle = rectangleAt(place);
    if (!isFree(rectangle, GAP)) continue;
    // Better not on top of objects, least of all on somebody else's.
    let cost = place.cost;
    for (const other of shown) {
      const part = overlap(rectangle, other.box) / (item.label.width * item.label.height);
      cost += part * (other === item ? 3 : 8);
    }
    if (!best || cost < best.cost) best = { cost, place, rectangle };
  }
  item.place = best?.place;
  return best?.rectangle ?? null;
}

/** The shortest line from a label to a corner of its box, or of the part that's on screen. */
export function connect(label, box, screen) {
  const seen = clip(box, { left: 0, top: 0, right: screen.width, bottom: screen.height });
  let best = null;
  for (const toX of [seen.left, seen.right]) {
    for (const toY of [seen.top, seen.bottom]) {
      const fromX = Math.max(label.left, Math.min(label.right, toX));
      const fromY = Math.max(label.top, Math.min(label.bottom, toY));
      const length = Math.hypot(toX - fromX, toY - fromY);
      if (!best || length < best.length) best = { fromX, fromY, toX, toY, length };
    }
  }
  return best;
}

function clip(a, b) {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

/** The area two rectangles share. */
function overlap(a, b) {
  const { left, top, right, bottom } = clip(a, b);
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}
