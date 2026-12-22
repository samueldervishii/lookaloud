// Made-up hand landmarks in MediaPipe's order, for the demo and the tests.
// Nothing here uses the browser.

// Fingers up, wrist at 0, palm length (wrist to middle knuckle) 1. y grows downwards, like on screen.
const BASE = [
  [0, 0], // 0 wrist
  [-0.25, -0.15],
  [-0.45, -0.35],
  [-0.6, -0.55],
  [-0.7, -0.75], // 1-4 thumb
  [-0.3, -0.95],
  [-0.33, -1.35],
  [-0.35, -1.6],
  [-0.36, -1.8], // 5-8 index
  [-0.05, -1],
  [-0.05, -1.45],
  [-0.05, -1.72],
  [-0.05, -1.95], // 9-12 middle
  [0.18, -0.95],
  [0.2, -1.35],
  [0.21, -1.58],
  [0.22, -1.78], // 13-16 ring
  [0.38, -0.85],
  [0.42, -1.15],
  [0.44, -1.32],
  [0.46, -1.48], // 17-20 pinky
];

/** Fingers bent back towards the palm. */
const CURLED = {
  6: [-0.33, -1.3],
  7: [-0.3, -1.12],
  8: [-0.28, -0.98],
  10: [-0.05, -1.4],
  11: [-0.04, -1.2],
  12: [-0.03, -1.05],
  14: [0.2, -1.3],
  15: [0.2, -1.12],
  16: [0.2, -0.98],
  18: [0.42, -1.1],
  19: [0.42, -0.98],
  20: [0.41, -0.88],
};

const POSES = {
  /** All fingers stretched out. */
  open: {},
  /** Thumb and index tips touching, the other fingers loose. */
  pinch: {
    2: [-0.45, -0.4],
    3: [-0.58, -0.8],
    4: [-0.6, -1.21],
    6: [-0.38, -1.32],
    7: [-0.52, -1.33],
    8: [-0.6, -1.25],
  },
  /** Neither open nor pinching. */
  relaxed: { ...CURLED, 4: [-0.62, -0.55] },
  fist: { ...CURLED, 3: [-0.45, -0.75], 4: [-0.25, -0.9] },
};

/**
 * @param {object} hand
 * @param {number} hand.x where the wrist is, in pixels
 * @param {number} hand.y
 * @param {number} [hand.size] palm length in pixels
 * @param {"open" | "pinch" | "relaxed" | "fist"} [hand.pose]
 * @param {boolean} [hand.left] a left hand, which is the right one mirrored
 * @param {number} [hand.angle] radians, clockwise from fingers pointing up
 * @param {number} [hand.noise] random wobble, in pixels
 * @returns {{x: number, y: number, z: number}[]}
 */
export function fakeHand({ x, y, size = 100, pose = "open", left = false, angle = 0, noise = 0 }) {
  const changes = POSES[pose];
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return BASE.map((base, i) => {
    let [px, py] = changes[i] ?? base;
    if (left) px = -px;
    const wobble = () => (Math.random() - 0.5) * 2 * noise;
    return {
      x: x + (px * cos - py * sin) * size + wobble(),
      y: y + (px * sin + py * cos) * size + wobble(),
      z: 0,
    };
  });
}
