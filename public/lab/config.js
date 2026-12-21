// Lab's settings in one place. Distances "in hand sizes" are relative to the palm's length on
// screen, so they work the same near the camera and far from it.

/** How the hologram glows. Overlapping lines don't add up: the brightest one wins. */
export const GLOW = {
  /** The sharp line: width in screen pixels, and opacity. */
  core: { width: 1.3, opacity: 0.85 },
  /** The soft halo around it. Wider or stronger looks more blurry. */
  halo: { width: 4, opacity: 0.12 },
  /** The faint faces, strongest at their outline. */
  faces: 0.12,
  /** How bright the back of the engine is compared with the front, from 0 to 1. */
  backDim: 0.35,
};

/** Where the engine sits after Start and Recenter. */
export const VIEW = {
  /** Free space around the engine, as a share of the screen's half width or height. */
  margin: 0.15,
  /** Starting angles in radians: turned a little to the left and tipped towards you. */
  yaw: -0.6,
  pitch: 0.3,
};

/** Zoom, where 1 is the size it has after Start and Recenter. */
export const ZOOM = { min: 0.5, max: 2.5 };

/** Pinch: thumb tip to index tip, in hand sizes. Starts below `start`, ends above `release`. */
export const PINCH = { start: 0.28, release: 0.42 };

/**
 * One pinching hand either rotates or zooms. The first to pass its threshold decides, until the
 * pinch ends: moving `move` hand sizes rotates, the hand looking `size` bigger or smaller zooms.
 */
export const ONE_HAND = {
  move: 0.35,
  size: 0.12,
  /** Zoom per change in hand size. 2: the hand looking 20% smaller zooms in 1.56 times. */
  zoomPower: 2,
};

/** What a second hand needs before two-hand gestures start. */
export const TWO_HANDS = {
  /** Frames in a row it must have been seen. At 30 per second, 6 is 0.2 s. */
  stableFrames: 6,
  /** MediaPipe's confidence, from 0 to 1. */
  minScore: 0.6,
  /** How far apart the two palms must be, in hand sizes. */
  minApart: 1.5,
  /** Two detections closer than this, in hand sizes, are one hand seen twice. */
  duplicate: 0.6,
};

/** Two open hands moving this far apart or together, in hand sizes, explode or reassemble. */
export const SPREAD = 1.2;

/** An open palm held this long toggles explode. */
export const HOLD_MS = 1000;

/** The frame given to the hand tracker: its long side, in pixels. Fingertips stay within a pixel. */
export const TRACKING_SIZE = 640;
