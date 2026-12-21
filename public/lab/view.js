// How the engine is turned, zoomed and taken apart, and how big it must be to fit the screen.
// Nothing here uses the browser.
import { VIEW, ZOOM } from "./config.js";

const MAX_PITCH = 1.3;
/** How long after the last touch or gesture the engine starts turning by itself again. */
const IDLE_AFTER_MS = 2500;
const IDLE_SPIN = 0.25; // radians per second
const EXPLODE_SECONDS = 0.9;
/** Evens out jumps. Longer is calmer, but lags behind. */
const EASE_MS = 70;

const clampZoom = (zoom) => Math.max(ZOOM.min, Math.min(ZOOM.max, zoom));

export function createView() {
  const home = () => ({ yaw: VIEW.yaw, pitch: VIEW.pitch, zoom: 1, explode: 0 });
  // What the user asked for, and what's shown on the way there.
  const goal = home();
  const shown = home();
  let touchedAt = -Infinity;

  return {
    goal,
    shown,

    /** Pixels dragged on screen. Right turns it right, down tips it towards you. */
    rotateBy(dx, dy, width, height, now) {
      const perPixel = 4 / Math.min(width, height);
      goal.yaw += dx * perPixel;
      goal.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, goal.pitch + dy * perPixel));
      if (dx || dy) touchedAt = now;
    },

    zoomBy(factor, now) {
      if (!(factor > 0) || factor === 1) return;
      goal.zoom = clampZoom(goal.zoom * factor);
      touchedAt = now;
    },

    setExploded(apart, now) {
      goal.explode = apart ? 1 : 0;
      touchedAt = now;
    },

    /** Back to the start: in one piece, at zoom 1, turned as at first. */
    recenter(now) {
      Object.assign(goal, home());
      touchedAt = now;
    },

    step(seconds, now) {
      if (now - touchedAt > IDLE_AFTER_MS) goal.yaw += IDLE_SPIN * seconds;
      const ease = 1 - Math.exp((-seconds * 1000) / EASE_MS);
      shown.yaw += (goal.yaw - shown.yaw) * ease;
      shown.pitch += (goal.pitch - shown.pitch) * ease;
      shown.zoom += (goal.zoom - shown.zoom) * ease;
      // At a steady speed, so taking it apart is something to watch.
      const step = seconds / EXPLODE_SECONDS;
      shown.explode += Math.max(-step, Math.min(step, goal.explode - shown.explode));
    },
  };
}

/**
 * How big the engine must be to fit the screen with VIEW.margin to spare, whichever way it turns
 * around its vertical axis, and how far to lift it so it looks centred.
 * @param {{radius: number, halfHeight: number}} bounds around the engine's centre: `radius` is
 *   the furthest any part reaches from its vertical axis, `halfHeight` up or down
 * @param {{fov: number, aspect: number}} camera vertical field of view in degrees, width / height
 * @param {number} distance from the camera to the engine's centre
 * @returns {{scale: number, lift: number}} `lift` in the same units as `distance`
 */
export function fitView(bounds, camera, distance, pitch = VIEW.pitch, margin = VIEW.margin) {
  const tanY = Math.tan((camera.fov * Math.PI) / 360);
  const tanX = tanY * camera.aspect;
  // Turning, every corner of the engine runs round one of these two circles, tipped by the pitch.
  const rim = [];
  for (let i = 0; i < 360; i++) {
    const angle = (i / 360) * Math.PI * 2;
    for (const y of [-bounds.halfHeight, bounds.halfHeight]) {
      const [x, z] = [bounds.radius * Math.cos(angle), bounds.radius * Math.sin(angle)];
      rim.push([x, y * Math.cos(pitch) - z * Math.sin(pitch), y * Math.sin(pitch) + z * Math.cos(pitch)]);
    }
  }
  /** Where the rim lands on screen, from -1 to 1 on each axis. */
  const extent = (scale, lift) => {
    const box = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
    for (const [x, y, z] of rim) {
      const depth = distance - z * scale;
      if (depth <= 0) return null;
      const [sx, sy] = [(x * scale) / depth / tanX, (y * scale + lift) / depth / tanY];
      Object.assign(box, {
        left: Math.min(box.left, sx),
        right: Math.max(box.right, sx),
        bottom: Math.min(box.bottom, sy),
        top: Math.max(box.top, sy),
      });
    }
    return box;
  };
  /** Near parts look bigger, so tipping it makes it lopsided. This evens out top and bottom. */
  const liftFor = (scale) => {
    let lift = 0;
    for (let i = 0; i < 3; i++) {
      const box = extent(scale, lift);
      if (!box) return 0;
      lift -= ((box.top + box.bottom) / 2) * distance * tanY;
    }
    return lift;
  };
  const fits = (scale) => {
    const box = extent(scale, liftFor(scale));
    return box !== null && Math.max(-box.left, box.right, -box.bottom, box.top) <= 1 - margin;
  };
  // There's no formula for the perspective, so find the biggest that fits by halving.
  let [low, high] = [0, distance / Math.hypot(bounds.radius, bounds.halfHeight)];
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return { scale: low, lift: liftFor(low) };
}
