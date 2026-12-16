// Follows objects from frame to frame, so boxes found in one photo stay on the live video.
// Frames are tiny grayscale images: { data, width, height }. Nothing here uses the browser.

/** A match below this isn't the same thing any more. 1 is identical. */
const MIN_MATCH = 0.6;
/** Patches with less contrast than this look the same everywhere. */
const MIN_CONTRAST = 5;
const MAX_POINTS = 400;

/** @param {{data: ArrayLike<number>, width: number, height: number}} reference the photographed frame */
export function createTracker(reference) {
  let previous = reference;
  /** How far the whole picture has moved since the photo. */
  const pan = { x: 0, y: 0 };
  let velocity = { x: 0, y: 0 };
  const targets = [];

  return {
    /** Adds a box, in frame pixels of the reference. Also works when frames have passed since. */
    add([left, top, right, bottom]) {
      const target = {
        x: (left + right) / 2,
        y: (top + bottom) / 2,
        width: right - left,
        height: bottom - top,
        scale: 1,
        /** Frames in a row without a match. */
        lost: 0,
        patch: cutPatch(reference, left, top, right, bottom),
      };
      target.x += pan.x;
      target.y += pan.y;
      follow(target, previous, 8);
      target.lost = 0;
      targets.push(target);
      return target;
    },

    update(frame) {
      const shift = measureShift(previous, frame, velocity);
      velocity = shift;
      pan.x += shift.x;
      pan.y += shift.y;
      for (const target of targets) {
        target.x += shift.x;
        target.y += shift.y;
        // Searches wider the longer it was lost, so it can be found again.
        follow(target, frame, 3 + Math.min(6, Math.floor(target.lost / 5)));
      }
      previous = frame;
    },
  };
}

function isInside(target, { width, height }) {
  return target.x > 0 && target.y > 0 && target.x < width && target.y < height;
}

/** Moves the target to the best match near its expected place. */
function follow(target, frame, radius) {
  const { patch } = target;
  // Without contrast only the movement of the whole picture can tell. Off screen, too.
  if (!patch || !isInside(target, frame)) return;

  const matchAt = (dx, dy, scale = target.scale) =>
    match(patch, frame, target.x + dx, target.y + dy, scale);
  let best = { score: -1, dx: 0, dy: 0 };
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const score = matchAt(dx, dy);
      if (score > best.score) best = { score, dx, dy };
    }
  }
  if (best.score < MIN_MATCH) {
    target.lost++;
    return;
  }
  target.lost = 0;
  const { score, dx, dy } = best;
  const x = dx + peak(matchAt(dx - 1, dy), score, matchAt(dx + 1, dy));
  const y = dy + peak(matchAt(dx, dy - 1), score, matchAt(dx, dy + 1));
  // Walking closer makes things bigger.
  for (const factor of [0.96, 1.04]) {
    const scale = target.scale * factor;
    if (scale > 0.4 && scale < 2.5 && matchAt(dx, dy, scale) > score + 0.005) {
      target.scale = scale;
      break;
    }
  }
  target.x += x;
  target.y += y;
}

/** Where between three neighbouring scores the real maximum lies, from -0.5 to 0.5. */
function peak(before, at, after) {
  const curve = before - 2 * at + after;
  if (curve >= 0) return 0;
  return Math.max(-0.5, Math.min(0.5, (0.5 * (before - after)) / curve));
}

/** Samples the object as points around its centre, or returns null without enough contrast. */
function cutPatch(frame, left, top, right, bottom) {
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  const step = Math.max(1, Math.sqrt(((right - left) * (bottom - top)) / MAX_POINTS));
  const points = [];
  for (let y = top; y <= bottom; y += step) {
    for (let x = left; x <= right; x += step) {
      const value = sample(frame, x, y);
      if (value >= 0) points.push({ dx: x - centerX, dy: y - centerY, value });
    }
  }
  const mean = points.reduce((sum, point) => sum + point.value, 0) / points.length;
  const variance = points.reduce((sum, point) => sum + (point.value - mean) ** 2, 0) / points.length;
  return points.length >= 16 && Math.sqrt(variance) >= MIN_CONTRAST ? points : null;
}

/** Normalised correlation, from -1 to 1. Ignores changes in brightness and contrast. */
function match(points, frame, x, y, scale) {
  let n = 0;
  let sumA = 0;
  let sumB = 0;
  let sumAA = 0;
  let sumBB = 0;
  let sumAB = 0;
  for (const { dx, dy, value } of points) {
    const now = sample(frame, x + dx * scale, y + dy * scale);
    if (now < 0) continue;
    n++;
    sumA += value;
    sumB += now;
    sumAA += value * value;
    sumBB += now * now;
    sumAB += value * now;
  }
  if (n < points.length / 2) return -1;
  const spread = (n * sumAA - sumA * sumA) * (n * sumBB - sumB * sumB);
  return spread > 0 ? (n * sumAB - sumA * sumB) / Math.sqrt(spread) : -1;
}

/** Blends the four nearest pixels. Returns -1 outside the frame. */
function sample({ data, width, height }, x, y) {
  if (!(x >= 0 && y >= 0 && x <= width - 1 && y <= height - 1)) return -1;
  const left = Math.min(width - 2, Math.floor(x));
  const top = Math.min(height - 2, Math.floor(y));
  const fx = x - left;
  const fy = y - top;
  const i = top * width + left;
  return (
    (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) +
    (data[i + width] * (1 - fx) + data[i + width + 1] * fx) * fy
  );
}

/** How far the whole picture moved between two frames: roughly at half size, then exactly. */
function measureShift(from, to, guess) {
  const rough = bestShift(halve(from), halve(to), guess.x / 2, guess.y / 2, 7);
  return bestShift(from, to, rough.x * 2, rough.y * 2, 2);
}

function bestShift(from, to, guessX, guessY, radius) {
  const startX = Math.round(guessX);
  const startY = Math.round(guessY);
  // Takes out a change in exposure.
  const light = average(to) - average(from);
  const errorAt = (x, y) => difference(from, to, x, y, light);
  let best = { error: errorAt(0, 0), x: 0, y: 0 };
  for (let y = startY - radius; y <= startY + radius; y++) {
    for (let x = startX - radius; x <= startX + radius; x++) {
      const error = errorAt(x, y);
      if (error < best.error) best = { error, x, y };
    }
  }
  const { error, x, y } = best;
  return {
    x: x + peak(-errorAt(x - 1, y), -error, -errorAt(x + 1, y)),
    y: y + peak(-errorAt(x, y - 1), -error, -errorAt(x, y + 1)),
  };
}

/** Average difference between the overlapping parts if `to` is shifted by whole pixels. */
function difference(from, to, shiftX, shiftY, light) {
  const { width, height } = from;
  const left = Math.max(0, -shiftX);
  const right = Math.min(width, width - shiftX);
  const top = Math.max(0, -shiftY);
  const bottom = Math.min(height, height - shiftY);
  if (right - left < width / 2 || bottom - top < height / 2) return Infinity;
  let sum = 0;
  let n = 0;
  for (let y = top; y < bottom; y += 2) {
    for (let x = left + (y % 4 ? 1 : 0); x < right; x += 2) {
      sum += Math.abs(to.data[(y + shiftY) * width + x + shiftX] - from.data[y * width + x] - light);
      n++;
    }
  }
  return sum / n;
}

function average({ data }) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return sum / data.length;
}

const halves = new WeakMap();

function halve(frame) {
  let half = halves.get(frame);
  if (half) return half;
  const width = frame.width >> 1;
  const height = frame.height >> 1;
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 2 * y * frame.width + 2 * x;
      data[y * width + x] =
        (frame.data[i] + frame.data[i + 1] + frame.data[i + frame.width] + frame.data[i + frame.width + 1]) / 4;
    }
  }
  half = { data, width, height };
  halves.set(frame, half);
  return half;
}
