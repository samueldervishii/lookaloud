// Turns tracked hands into what they mean for the hologram. Nothing here uses the browser.
import { HOLD_MS, ONE_HAND, PINCH, SPREAD, TWO_HANDS } from "./config.js";
import { fingersStretched, handSize, indexReachesOut, palmCenter, pinchGap, pinchPoint } from "./hand-shape.js";

export const PINCH_START = PINCH.start;
export const PINCH_RELEASE = PINCH.release;
export { HOLD_MS, SPREAD };
/** An open palm that moves further than this, in hand sizes, starts its second again. */
const HOLD_DRIFT = 0.5;
/** Two-hand zoom changes at most this much per frame, so one bad frame can't throw it. */
const MAX_ZOOM_STEP = 1.25;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * @typedef {object} Gestures what happened in one frame
 * @property {string} gesture for the debug display
 * @property {{x: number, y: number}} drag pixels the pinch moved since the last frame
 * @property {number} zoom how much bigger, as a factor since the last frame
 * @property {boolean | undefined} explode true to take it apart, false to put it together
 * @property {boolean} toggle an open palm was held, so switch between the two
 * @property {number} hold 0 to 1, how long the palm has been held
 * @property {number} [holdId] the hand that holds it
 * @property {{id: number, points: {x: number, y: number}[], stale: boolean, pinched: boolean, open: boolean}[]} hands
 */

/**
 * Seen long enough, confidently enough and in this frame, so it can take part in a two-hand
 * gesture. A hand that's only remembered, or just appeared, might be a mistake of the tracker.
 */
export function isSteady(hand) {
  return !hand.stale && (hand.streak ?? Infinity) >= TWO_HANDS.stableFrames && (hand.score ?? 1) >= TWO_HANDS.minScore;
}

export function createGestures() {
  /** Whether each hand pinches, by its id. Remembered for the hysteresis. */
  const pinching = new Map();
  /** Which gesture with which hands ran in the last frame, so a new one starts from zero. */
  let running = "";
  let lastDistance = 0;
  let spreadFrom = 0;
  let holdStart = 0;
  let holdAt = null;
  let holdDone = false;
  /** The one-hand pinch in progress: rotate or zoom, decided at its start and kept until release. */
  let pinch = null;

  function isPinching({ id, points, stale }) {
    const was = pinching.get(id) ?? false;
    // A remembered hand keeps what it was doing.
    if (stale) return was;
    const gap = pinchGap(points);
    const now = indexReachesOut(points) && (was ? gap <= PINCH.release : gap < PINCH.start);
    pinching.set(id, now);
    return now;
  }

  /** Two hands doing the same thing: the pair already at it, or two steady hands clearly apart. */
  function pairFor(kind, hands, doing) {
    const [, a, b] = running.split(" ");
    if (running.startsWith(`${kind} `)) {
      const pair = [a, b].map((id) => hands.find((hand) => String(hand.id) === id));
      if (pair.every((hand) => hand && doing(hand))) return pair;
    }
    const ready = hands.filter((hand) => isSteady(hand) && doing(hand));
    if (ready.length < 2) return null;
    const [first, second] = ready;
    const apart = distance(palmCenter(first.points), palmCenter(second.points));
    const size = (handSize(first.points) + handSize(second.points)) / 2;
    return apart >= TWO_HANDS.minApart * size ? [first, second] : null;
  }

  return {
    /**
     * @param {{id: number, points: {x: number, y: number}[], stale: boolean, streak?: number, score?: number}[]} tracked
     * @param {number} now milliseconds
     * @returns {Gestures}
     */
    update(tracked, now) {
      for (const id of pinching.keys()) {
        if (!tracked.some((hand) => hand.id === id)) pinching.delete(id);
      }
      const hands = tracked.map((hand) => {
        const pinched = isPinching(hand);
        const open = !pinched && fingersStretched(hand.points) && pinchGap(hand.points) > PINCH.release;
        return { ...hand, pinched, open };
      });

      const result = {
        gesture: "none",
        drag: { x: 0, y: 0 },
        zoom: 1,
        explode: undefined,
        toggle: false,
        hold: 0,
        hands,
      };
      let gesture = "";
      const zoomPair = pairFor("zoom", hands, (hand) => hand.pinched);
      const spreadPair = !zoomPair && pairFor("spread", hands, (hand) => hand.open);

      if (zoomPair) {
        const [a, b] = zoomPair;
        gesture = `zoom ${a.id} ${b.id}`;
        result.gesture = "zoom";
        pinch = null;
        // A remembered hand doesn't move, so it would only make up a change.
        if (!a.stale && !b.stale) {
          const gap = distance(pinchPoint(a.points), pinchPoint(b.points));
          if (gesture === running && lastDistance > 0 && gap > 0) {
            result.zoom = Math.max(1 / MAX_ZOOM_STEP, Math.min(MAX_ZOOM_STEP, gap / lastDistance));
          }
          lastDistance = gap;
        }
      } else if (spreadPair) {
        const [a, b] = spreadPair;
        gesture = `spread ${a.id} ${b.id}`;
        result.gesture = "spread";
        pinch = null;
        if (!a.stale && !b.stale) {
          const gap = distance(palmCenter(a.points), palmCenter(b.points));
          const step = SPREAD * ((handSize(a.points) + handSize(b.points)) / 2);
          if (gesture !== running) {
            spreadFrom = gap;
          } else if (gap - spreadFrom > step) {
            result.explode = true;
            result.gesture = "explode";
            spreadFrom = gap;
          } else if (spreadFrom - gap > step) {
            result.explode = false;
            result.gesture = "reassemble";
            spreadFrom = gap;
          }
        }
      } else {
        // One hand at a time: the one already pinching, else the most trustworthy.
        const trusted = [...hands].sort(
          (a, b) => Number(a.stale) - Number(b.stale) || Number(isSteady(b)) - Number(isSteady(a)) || a.id - b.id,
        );
        const hand =
          hands.find((each) => each.id === pinch?.id && each.pinched) ??
          trusted.find((each) => each.pinched) ??
          trusted[0];
        const others = hands.filter((each) => each !== hand && isSteady(each));

        if (hand?.pinched) {
          gesture = `pinch ${hand.id}`;
          onePinch(hand, result);
        } else {
          pinch = null;
          if (hand?.open && others.length === 0) {
            gesture = `hold ${hand.id}`;
            palmHold(hand, gesture, now, result);
          }
        }
      }
      running = gesture;
      return result;
    },
  };

  /** Rotates or zooms, whichever the hand does first, until the pinch ends. */
  function onePinch(hand, result) {
    if (pinch?.id !== hand.id) {
      const point = pinchPoint(hand.points);
      const size = handSize(hand.points);
      pinch = { id: hand.id, mode: "deciding", start: point, startSize: size, last: point, lastSize: size };
    }
    result.gesture = pinch.mode === "deciding" ? "pinch" : pinch.mode;
    if (hand.stale) return;
    const point = pinchPoint(hand.points);
    const size = handSize(hand.points);

    if (pinch.mode === "deciding") {
      const moved = distance(point, pinch.start) / pinch.startSize / ONE_HAND.move;
      const resized = Math.abs(Math.log(size / pinch.startSize)) / ONE_HAND.size;
      // What happened so far still counts, so nothing is lost while it decides.
      if (resized >= 1 && resized >= moved) {
        pinch.mode = "zoom";
        // Further away, the hand looks smaller, and the engine grows.
        result.zoom = (pinch.startSize / size) ** ONE_HAND.zoomPower;
      } else if (moved >= 1) {
        pinch.mode = "rotate";
        result.drag = { x: point.x - pinch.start.x, y: point.y - pinch.start.y };
      }
      if (pinch.mode !== "deciding") result.gesture = pinch.mode;
    } else if (pinch.mode === "rotate") {
      result.drag = { x: point.x - pinch.last.x, y: point.y - pinch.last.y };
    } else {
      result.zoom = (pinch.lastSize / size) ** ONE_HAND.zoomPower;
    }
    pinch.last = point;
    pinch.lastSize = size;
  }

  function palmHold(hand, gesture, now, result) {
    const center = palmCenter(hand.points);
    if (gesture !== running) {
      holdDone = false;
      holdStart = now;
      holdAt = center;
    } else if (!holdDone && distance(center, holdAt) > HOLD_DRIFT * handSize(hand.points)) {
      holdStart = now;
      holdAt = center;
    }
    result.holdId = hand.id;
    result.gesture = holdDone ? "palm (close it to hold again)" : "palm hold";
    if (holdDone) return;
    result.hold = Math.min(1, (now - holdStart) / HOLD_MS);
    if (result.hold >= 1) {
      // Once per hold. The hand must close or leave first.
      holdDone = true;
      result.toggle = true;
      result.gesture = "toggle";
    }
  }
}
