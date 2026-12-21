// Keeps track of which hand is which from frame to frame, smooths their landmarks, and holds
// on to a hand that the tracker misses for a moment. Nothing here uses the browser.
import { TWO_HANDS } from "./config.js";
import { handSize, palmCenter } from "./hand-shape.js";
import { createPointsFilter } from "./one-euro.js";

/** Tracking frames a missing hand stays where it was, about 130 ms at 30 per second. */
const GRACE_FRAMES = 4;
/** Further than this, in hand sizes, from where a hand was, it's a different hand. */
const MAX_JUMP = 2;
/**
 * Tuned for pixels: at rest it cuts off at 1 Hz, at 1000 pixels a second at 8 Hz.
 * That takes out 85% of the shake, and fast moves lag about 20 pixels behind.
 */
const FILTER = { minCutoff: 1, beta: 0.007, derivativeCutoff: 1 };

/**
 * @typedef {object} Hand
 * @property {number} id the same for as long as the hand stays in view
 * @property {{x: number, y: number}[]} points the 21 landmarks, smoothed, in screen pixels
 * @property {boolean} stale it's missing in the latest frame, so these are its last points
 * @property {number} streak frames in a row it has been seen, 0 while stale
 * @property {number} score the tracker's confidence in its latest frame, from 0 to 1
 */

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * The tracker sometimes reports one hand twice. Keeps the more confident of two detections
 * whose palms are closer than TWO_HANDS.duplicate hand sizes.
 */
export function withoutDuplicates(detections) {
  const kept = [];
  for (const detection of [...detections].sort((a, b) => b.score - a.score)) {
    const center = palmCenter(detection.points);
    const size = handSize(detection.points);
    const twin = kept.some(
      (other) =>
        distance(center, palmCenter(other.points)) <
        TWO_HANDS.duplicate * Math.max(size, handSize(other.points)),
    );
    if (!twin) kept.push(detection);
  }
  return kept;
}

export function createHandTracks({ graceFrames = GRACE_FRAMES, maxHands = 2, filter = FILTER } = {}) {
  /** @type {(Hand & {missed: number, filter: ReturnType<typeof createPointsFilter>})[]} */
  let tracks = [];
  let nextId = 1;

  return {
    /**
     * @param {({points: {x: number, y: number}[], score?: number} | {x: number, y: number}[])[]} found
     *   the hands in this frame, in screen pixels, with their confidence if known
     * @param {number} now milliseconds
     * @returns {Hand[]}
     */
    update(found, now) {
      const detections = withoutDuplicates(
        found.map((hand) => (Array.isArray(hand) ? { points: hand, score: 1 } : { score: 1, ...hand })),
      );
      // Nearest pairs first, so two hands close together don't swap.
      const pairs = [];
      detections.forEach(({ points }, detection) => {
        const center = palmCenter(points);
        const size = handSize(points);
        for (const track of tracks) {
          const was = palmCenter(track.points);
          const gap = Math.hypot(center.x - was.x, center.y - was.y);
          if (gap < MAX_JUMP * Math.max(size, handSize(track.points))) pairs.push({ gap, track, detection });
        }
      });
      pairs.sort((a, b) => a.gap - b.gap);

      const matched = new Set();
      const used = new Set();
      for (const { track, detection } of pairs) {
        if (matched.has(track) || used.has(detection)) continue;
        matched.add(track);
        used.add(detection);
        track.points = track.filter.filter(detections[detection].points, now);
        track.score = detections[detection].score;
        track.missed = 0;
        track.streak++;
        track.stale = false;
      }

      for (const track of tracks) {
        if (matched.has(track)) continue;
        track.missed++;
        track.streak = 0;
        track.stale = true;
      }
      tracks = tracks.filter((track) => track.missed <= graceFrames);

      detections.forEach(({ points, score }, detection) => {
        if (used.has(detection)) return;
        const track = {
          id: nextId++,
          missed: 0,
          streak: 1,
          score,
          stale: false,
          filter: createPointsFilter(points.length, filter),
        };
        track.points = track.filter.filter(points, now);
        tracks.push(track);
      });
      // A new hand takes the place of one that's only remembered.
      while (tracks.length > maxHands) {
        const oldest = tracks.reduce((worst, track) => (track.missed > worst.missed ? track : worst));
        tracks = tracks.filter((track) => track !== oldest);
      }

      return tracks.map(({ id, points, stale, streak, score }) => ({ id, points, stale, streak, score }));
    },

    reset() {
      tracks = [];
    },
  };
}
