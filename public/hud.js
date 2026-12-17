import { arrange, connect } from "./layout.js";
import { createTracker } from "./tracker.js";

/** Long side of the tiny frames used for tracking. */
const TRACK_SIZE = 160;
/** Compares the live view this often. Drawing in between keeps the movement smooth. */
const TRACK_MS = 1000 / 15;
const LOCK_MS = 350;
/** Comparisons without a match before a box starts to fade, and how many that takes. */
const FADE_AFTER = 3;
const FADE_STEPS = 8;
const MAX_AGE_MS = 120_000;
/** Evens out jitter. Longer is calmer, but lags behind. */
const EASE_MS = 30;

const COLOR = "#5ce1ff";
const ALERT = "#ffb454";
const NAME_FONT = "600 13px ui-monospace, Menlo, monospace";
const NOTE_FONT = "11px ui-monospace, Menlo, monospace";

/**
 * Draws Friday's display over the camera.
 * @param {HTMLCanvasElement} canvas @param {HTMLVideoElement} video
 * @param {() => HTMLElement[]} covers what lies on top of the display, such as the answer
 */
export function createHud(canvas, video, covers) {
  const context = canvas.getContext("2d");
  const small = document.createElement("canvas");
  const smallContext = small.getContext("2d", { willReadFrequently: true });
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let tracker = null;
  let targets = [];
  let scanning = false;
  let startedAt = 0;
  let trackedAt = 0;
  let drawnAt = 0;
  let videoSize = "";
  let photoSize = null;
  let loop = 0;

  /** A small grayscale copy of the live picture. */
  function shrink() {
    smallContext.drawImage(video, 0, 0, small.width, small.height);
    const { data } = smallContext.getImageData(0, 0, small.width, small.height);
    const gray = new Float32Array(small.width * small.height);
    for (let i = 0; i < gray.length; i++) {
      gray[i] = 0.3 * data[4 * i] + 0.59 * data[4 * i + 1] + 0.11 * data[4 * i + 2];
    }
    return { data: gray, width: small.width, height: small.height };
  }

  const currentSize = () => `${video.videoWidth}x${video.videoHeight}`;

  function clear() {
    cancelAnimationFrame(loop);
    tracker = null;
    targets = [];
    scanning = false;
    context.clearRect(0, 0, canvas.width, canvas.height);
  }

  function tick(now) {
    loop = requestAnimationFrame(tick);
    // Turning the phone changes the picture too much to keep anything.
    if (currentSize() !== videoSize || now - startedAt > MAX_AGE_MS) {
      clear();
      return;
    }
    if (now - trackedAt >= TRACK_MS - 4) {
      trackedAt = now;
      tracker.update(shrink());
      targets.forEach(noteMovement);
      targets = targets.filter(({ track }) => track.lost < FADE_AFTER + FADE_STEPS);
    }
    if (!scanning && targets.length === 0) {
      clear();
      return;
    }
    draw(now);
    drawnAt = now;
  }

  function noteMovement(target) {
    const { x, y, scale, lost } = target.track;
    const { last } = target;
    target.speed = last && lost === 0 ? { x: x - last.x, y: y - last.y } : { x: 0, y: 0 };
    target.last = { x, y };
    if (lost > 0) return;
    // Until it's found in the live picture, nobody knows where it is.
    target.shown ??= { x, y, scale };
  }

  /** Where the object is right now, between two comparisons. */
  function moveShown({ track, speed, shown }, now) {
    const ahead = Math.min(1, (now - trackedAt) / TRACK_MS);
    const goal = { x: track.x + speed.x * ahead, y: track.y + speed.y * ahead, scale: track.scale };
    const ease = 1 - Math.exp(-(now - drawnAt) / EASE_MS);
    for (const key of ["x", "y", "scale"]) shown[key] += (goal[key] - shown[key]) * ease;
  }

  function draw(now) {
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    const { clientWidth: width, clientHeight: height } = canvas;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.globalAlpha = 1;
    if (scanning) drawScan(now, width, height);

    // The same placement as object-fit: cover gives the video.
    const zoom = Math.max(width / small.width, height / small.height);
    const left = (width - small.width * zoom) / 2;
    const top = (height - small.height * zoom) / 2;
    const found = targets.filter((target) => target.shown);
    for (const target of found) {
      moveShown(target, now);
      const { track, shown } = target;
      const halfWidth = (track.width * shown.scale) / 2;
      const halfHeight = (track.height * shown.scale) / 2;
      target.box = {
        left: left + (shown.x - halfWidth) * zoom,
        top: top + (shown.y - halfHeight) * zoom,
        right: left + (shown.x + halfWidth) * zoom,
        bottom: top + (shown.y + halfHeight) * zoom,
      };
    }
    const inTheWay = covers()
      .map((cover) => cover.getBoundingClientRect())
      .filter((rectangle) => rectangle.height > 0);
    const visible = arrange(found, inTheWay, { width, height });
    for (const target of visible) drawBrackets(target, now);
    // Lines before labels, so none of them runs through a label.
    for (const target of visible) drawLine(target, { width, height });
    for (const target of visible) drawLabel(target);
  }

  function drawScan(now, width, height) {
    context.strokeStyle = COLOR;
    context.lineWidth = 2;
    const turn = calm.matches ? 0 : now / 700;
    for (const [radius, direction] of [
      [54, 1],
      [66, -0.6],
    ]) {
      for (let arc = 0; arc < 3; arc++) {
        const start = turn * direction + (arc * Math.PI * 2) / 3;
        context.beginPath();
        context.arc(width / 2, height * 0.4, radius, start, start + 1.3);
        context.stroke();
      }
    }
    if (calm.matches) return;
    const y = ((Math.sin((now - startedAt) / 450 - Math.PI / 2) + 1) / 2) * height;
    const glow = context.createLinearGradient(0, y - 60, 0, y + 60);
    glow.addColorStop(0, "rgb(92 225 255 / 0%)");
    glow.addColorStop(0.5, "rgb(92 225 255 / 35%)");
    glow.addColorStop(1, "rgb(92 225 255 / 0%)");
    context.fillStyle = glow;
    context.fillRect(0, y - 60, width, 120);
  }

  function drawBrackets(target, now) {
    const { track, box } = target;
    target.lockedAt ??= now;
    const progress = calm.matches ? 1 : Math.min(1, (now - target.lockedAt) / LOCK_MS);
    const fade = 1 - Math.max(0, track.lost - FADE_AFTER) / FADE_STEPS;
    target.alpha = Math.max(0, fade) * (0.3 + 0.7 * progress);
    target.color = track.lost > 1 ? ALERT : COLOR;
    target.locked = progress === 1;
    context.globalAlpha = target.alpha;
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    const grow = (1 - progress) ** 2 * 0.4;
    const left = box.left - width * grow;
    const top = box.top - height * grow;
    const right = box.right + width * grow;
    const bottom = box.bottom + height * grow;

    const corner = Math.min(24, width / 3, height / 3);
    context.strokeStyle = target.color;
    context.lineWidth = 2.5;
    context.shadowColor = target.color;
    context.shadowBlur = 8;
    context.beginPath();
    for (const [cornerX, cornerY, inX, inY] of [
      [left, top, 1, 1],
      [right, top, -1, 1],
      [right, bottom, -1, -1],
      [left, bottom, 1, -1],
    ]) {
      context.moveTo(cornerX + inX * corner, cornerY);
      context.lineTo(cornerX, cornerY);
      context.lineTo(cornerX, cornerY + inY * corner);
    }
    context.stroke();
    context.shadowBlur = 0;
  }

  function drawLine({ box, labelAt, locked, alpha, color }, screen) {
    if (!labelAt || !locked) return;
    const { fromX, fromY, toX, toY } = connect(labelAt, box, screen);
    context.globalAlpha = alpha;
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(fromX, fromY);
    context.lineTo(toX, toY);
    context.stroke();
  }

  function drawLabel({ name, note, label, labelAt, locked, alpha, color }) {
    if (!labelAt || !locked) return;
    const { left, top } = labelAt;
    context.globalAlpha = alpha;
    context.fillStyle = "rgb(0 20 30 / 70%)";
    context.fillRect(left, top, label.width, label.height);
    context.fillStyle = color;
    context.fillRect(left, top, 2, label.height);
    context.textBaseline = "top";
    context.font = NAME_FONT;
    context.fillText(name, left + 8, top + 5);
    context.fillStyle = "#d7f6ff";
    context.font = NOTE_FONT;
    if (note) context.fillText(note, left + 8, top + 21);
  }

  function measureLabel(name, note) {
    context.font = NAME_FONT;
    const nameWidth = context.measureText(name).width;
    context.font = NOTE_FONT;
    return {
      width: Math.max(nameWidth, context.measureText(note).width) + 14,
      height: note ? 36 : 22,
    };
  }

  return {
    /**
     * Starts following the live picture at once, so boxes are in the right place when they come.
     * Call this in the same moment as taking the photo, so both show the same picture.
     * @param {{width: number, height: number}} photo its size
     */
    scan(photo) {
      clear();
      const factor = TRACK_SIZE / Math.max(video.videoWidth, video.videoHeight);
      small.width = Math.round(video.videoWidth * factor);
      small.height = Math.round(video.videoHeight * factor);
      photoSize = photo;
      videoSize = currentSize();
      // From the video and not from the photo: shrinking in two steps moves edges a little.
      tracker = createTracker(shrink());
      scanning = true;
      startedAt = trackedAt = drawnAt = performance.now();
      loop = requestAnimationFrame(tick);
    },

    /** Adds an object, with its box in pixels of the photo. The most relevant one comes first. */
    lock({ label, note, box }) {
      if (!tracker) return;
      const toSmall = [small.width / photoSize.width, small.height / photoSize.height];
      const track = tracker.add(box.map((value, i) => value * toSmall[i % 2]));
      const name = label.toUpperCase();
      const target = { name, note, track, label: measureLabel(name, note) };
      noteMovement(target);
      targets.push(target);
    },

    /** The boxes stay until they're lost or the next clear(). */
    endScan() {
      scanning = false;
      tracker?.endAdding();
    },

    clear,
  };
}
