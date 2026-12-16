import { createTracker } from "./tracker.js";

/** Long side of the tiny frames used for tracking. */
const TRACK_SIZE = 160;
const FRAME_MS = 1000 / 30;
const LOCK_MS = 350;
/** Frames without a match before a box starts to fade, and how many it takes. */
const FADE_AFTER = 12;
const FADE_FRAMES = 24;
const MAX_AGE_MS = 120_000;

const COLOR = "#5ce1ff";
const ALERT = "#ffb454";

/**
 * Draws Jarvis's display over the camera.
 * @param {HTMLCanvasElement} canvas @param {HTMLVideoElement} video
 */
export function createHud(canvas, video) {
  const context = canvas.getContext("2d");
  const small = document.createElement("canvas");
  const smallContext = small.getContext("2d", { willReadFrequently: true });
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  let tracker = null;
  let targets = [];
  let scanning = false;
  let startedAt = 0;
  let lastFrameAt = 0;
  let videoSize = "";
  let loop = 0;

  function grabFrame() {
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
    if (now - lastFrameAt < FRAME_MS - 2) return;
    lastFrameAt = now;
    // Turning the phone changes the picture too much to keep anything.
    if (currentSize() !== videoSize || now - startedAt > MAX_AGE_MS) {
      clear();
      return;
    }
    tracker.update(grabFrame());
    targets = targets.filter(({ track }) => track.lost < FADE_AFTER + FADE_FRAMES);
    if (!scanning && targets.length === 0) {
      clear();
      return;
    }
    draw(now);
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
    for (const target of targets) {
      const { track } = target;
      // Evens out the last bit of jitter.
      const ease = target.shown ? 0.6 : 1;
      target.shown ??= { x: track.x, y: track.y, scale: track.scale };
      for (const key of ["x", "y", "scale"]) {
        target.shown[key] += (track[key] - target.shown[key]) * ease;
      }
      const { shown } = target;
      drawTarget(target, now, {
        x: left + shown.x * zoom,
        y: top + shown.y * zoom,
        width: track.width * shown.scale * zoom,
        height: track.height * shown.scale * zoom,
        screenWidth: width,
      });
    }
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

  function drawTarget(target, now, { x, y, width, height, screenWidth }) {
    const { label, note, track, lockedAt } = target;
    const progress = calm.matches ? 1 : Math.min(1, (now - lockedAt) / LOCK_MS);
    const grow = 1 + (1 - progress) ** 2 * 0.8;
    const fade = 1 - Math.max(0, track.lost - FADE_AFTER) / FADE_FRAMES;
    context.globalAlpha = Math.max(0, fade) * (0.3 + 0.7 * progress);
    const color = track.lost > 3 ? ALERT : COLOR;
    const left = x - (width * grow) / 2;
    const top = y - (height * grow) / 2;
    const right = left + width * grow;
    const bottom = top + height * grow;

    const corner = Math.min(24, width / 3, height / 3);
    context.strokeStyle = color;
    context.lineWidth = 2.5;
    context.shadowColor = color;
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
    if (progress < 1) return;

    context.font = "600 13px ui-monospace, Menlo, monospace";
    const name = label.toUpperCase();
    const nameWidth = context.measureText(name).width;
    context.font = "11px ui-monospace, Menlo, monospace";
    const boxWidth = Math.max(nameWidth, context.measureText(note).width) + 14;
    const boxHeight = note ? 36 : 22;
    const textLeft = Math.max(4, Math.min(screenWidth - boxWidth - 4, left));
    // Above the object, or just inside it near the top of the screen. The gap between the two
    // limits keeps it from jumping back and forth.
    const above = top - boxHeight - 6;
    if (above < 60) target.labelInside = true;
    else if (above > 90) target.labelInside = false;
    const textTop = target.labelInside ? top + 6 : above;
    context.fillStyle = "rgb(0 20 30 / 70%)";
    context.fillRect(textLeft, textTop, boxWidth, boxHeight);
    context.fillStyle = color;
    context.fillRect(textLeft, textTop, 2, boxHeight);
    context.textBaseline = "top";
    context.font = "600 13px ui-monospace, Menlo, monospace";
    context.fillText(name, textLeft + 8, textTop + 5);
    context.fillStyle = "#d7f6ff";
    context.font = "11px ui-monospace, Menlo, monospace";
    if (note) context.fillText(note, textLeft + 8, textTop + 21);
  }

  return {
    /** Call this in the same moment as taking the photo, so both show the same picture. */
    scan() {
      clear();
      const shrink = TRACK_SIZE / Math.max(video.videoWidth, video.videoHeight);
      small.width = Math.round(video.videoWidth * shrink);
      small.height = Math.round(video.videoHeight * shrink);
      videoSize = currentSize();
      tracker = createTracker(grabFrame());
      scanning = true;
      startedAt = lastFrameAt = performance.now();
      loop = requestAnimationFrame(tick);
    },

    /** Adds an object from the photo, with its box in pixels of a photo of this size. */
    lock({ label, note, box }, photo) {
      if (!tracker) return;
      const toFrame = [small.width / photo.width, small.height / photo.height];
      const track = tracker.add(box.map((value, i) => value * toFrame[i % 2]));
      targets.push({ label, note, track, lockedAt: performance.now() });
    },

    /** The boxes stay until they're lost or the next clear(). */
    endScan() {
      scanning = false;
    },

    clear,
  };
}
