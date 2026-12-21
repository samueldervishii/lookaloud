// Measures a hand from its 21 landmarks, in screen pixels. Nothing here uses the browser.

export const WRIST = 0;
export const THUMB_TIP = 4;
export const INDEX_KNUCKLE = 5;
export const INDEX_TIP = 8;
export const MIDDLE_KNUCKLE = 9;
export const PINKY_KNUCKLE = 17;
export const FINGERTIPS = [4, 8, 12, 16, 20];
/** Knuckle, middle joint and tip of the four fingers. */
const FINGERS = [
  [5, 6, 8],
  [9, 10, 12],
  [13, 14, 16],
  [17, 18, 20],
];

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * About the palm's length. Takes the larger of two measures, so it stays right
 * when the hand tilts away along one of them.
 */
export function handSize(points) {
  return Math.max(
    distance(points[WRIST], points[MIDDLE_KNUCKLE]),
    1.3 * distance(points[INDEX_KNUCKLE], points[PINKY_KNUCKLE]),
  );
}

export function palmCenter(points) {
  const ids = [0, 5, 9, 13, 17];
  return {
    x: ids.reduce((sum, i) => sum + points[i].x, 0) / ids.length,
    y: ids.reduce((sum, i) => sum + points[i].y, 0) / ids.length,
  };
}

/** Thumb to index tip, in hand sizes, so it doesn't matter how far away the hand is. */
export function pinchGap(points) {
  return distance(points[THUMB_TIP], points[INDEX_TIP]) / handSize(points);
}

/**
 * A fist also brings the thumb near the index tip, but there the index finger is folded
 * into the palm. In a pinch it reaches out.
 */
export function indexReachesOut(points) {
  return distance(points[INDEX_KNUCKLE], points[INDEX_TIP]) > 0.3 * handSize(points);
}

export function pinchPoint(points) {
  const thumb = points[THUMB_TIP];
  const index = points[INDEX_TIP];
  return { x: (thumb.x + index.x) / 2, y: (thumb.y + index.y) / 2 };
}

/** All four fingers stretched: each tip clearly further from the wrist than its middle joint. */
export function fingersStretched(points) {
  const wrist = points[WRIST];
  return FINGERS.every(
    ([knuckle, joint, tip]) =>
      distance(wrist, points[tip]) > 1.1 * distance(wrist, points[joint]) &&
      distance(points[knuckle], points[tip]) > 0.45 * handSize(points),
  );
}
