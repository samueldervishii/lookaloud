// Touch fallback: one finger drags to rotate, two pinch to zoom, a double tap takes it apart.
// Fed from pointer events. Nothing here uses the browser.

const TAP_MS = 250;
/** Pixels a finger may move and still tap. */
const TAP_MOVE = 12;
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_GAP = 40;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function createTouch() {
  /** @type {Map<number, {x: number, y: number, start: {x: number, y: number}, at: number}>} */
  const pointers = new Map();
  /** Two fingers touched in this gesture, so it isn't a tap. */
  let multi = false;
  let lastTap = null;

  const spread = () => {
    const [a, b] = pointers.values();
    return distance(a, b);
  };

  return {
    down(id, x, y, now) {
      pointers.set(id, { x, y, start: { x, y }, at: now });
      if (pointers.size > 1) multi = true;
    },

    /** @returns {{drag: {x: number, y: number}, zoom: number}} */
    move(id, x, y) {
      const pointer = pointers.get(id);
      const result = { drag: { x: 0, y: 0 }, zoom: 1 };
      if (!pointer) return result;
      if (pointers.size >= 2) {
        const before = spread();
        Object.assign(pointer, { x, y });
        const after = spread();
        if (before > 0 && after > 0) result.zoom = after / before;
      } else {
        result.drag = { x: x - pointer.x, y: y - pointer.y };
        Object.assign(pointer, { x, y });
      }
      return result;
    },

    /** @returns {{toggle: boolean}} true on the second tap of a double tap */
    up(id, x, y, now) {
      const pointer = pointers.get(id);
      pointers.delete(id);
      const wasMulti = multi;
      if (pointers.size === 0) multi = false;
      if (!pointer || wasMulti) return { toggle: false };
      const tapped = now - pointer.at <= TAP_MS && distance(pointer.start, { x, y }) <= TAP_MOVE;
      if (!tapped) return { toggle: false };
      const tap = { x, y, at: now };
      if (lastTap && now - lastTap.at <= DOUBLE_TAP_MS && distance(lastTap, tap) <= DOUBLE_TAP_GAP) {
        lastTap = null;
        return { toggle: true };
      }
      lastTap = tap;
      return { toggle: false };
    },

    cancel(id) {
      pointers.delete(id);
      if (pointers.size === 0) multi = false;
    },
  };
}
