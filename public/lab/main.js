// Lab: a hologram over the camera picture, moved with the hands behind the phone.
// Nothing leaves the phone: no frames, no API calls.
import { toScreen } from "./cover.js";
import { fakeHand } from "./fake-hand.js";
import { createGestures } from "./gestures.js";
import { FINGERTIPS, INDEX_TIP, palmCenter, pinchPoint, THUMB_TIP } from "./hand-shape.js";
import { createHandTracks } from "./hands.js";
import { deviceQuaternion, turnedSince } from "./orientation.js";
import { createTouch } from "./touch.js";

const params = new URLSearchParams(location.search);
/** No camera: a dark background and hands that follow the mouse. */
const DEMO = params.get("demo") === "1";
const DEBUG = params.get("debug") === "1";
/** Tracking runs at most this often, apart from drawing. */
const TRACK_MS = 1000 / 30;
const COLLAPSED_KEY = "lab-debug-collapsed";
/** Gestures that last one frame stay on the debug display this long. */
const EVENT_MS = 900;
const HINT_MS = 12_000;
const COLOR = "#5ce1ff";

const $ = (id) => document.getElementById(id);
const video = $("camera");
const sceneCanvas = $("scene");
const handCanvas = $("hands");
const handContext = handCanvas.getContext("2d");

const handTracks = createHandTracks();
const gestures = createGestures();
const touch = createTouch();

let scene = null;
let tracker = null;
let started = false;
/** False while the page is hidden. */
let active = true;
let renderLoop = 0;
let trackTimer = 0;
let lastTrackAt = 0;
/** A frame is on its way to the tracker. One at a time. */
let tracking = false;
/** The camera has a frame the tracker hasn't seen yet. */
let freshFrame = true;
let latest = { hands: [], hold: 0, gesture: "none" };
let shownEvent = { name: "none", at: 0 };
/** Times in milliseconds, averaged. "send" is what tracking costs the page itself. */
const stats = { frames: 0, fps: 0, countedAt: 0, renderMs: 0, sendMs: 0, tracked: 0, trackFps: 0, seen: 0 };
let motion = "off";

function show(id, text) {
  $(id).textContent = text;
  $(id).hidden = !text;
}

function screenSize() {
  return { width: sceneCanvas.clientWidth || innerWidth, height: sceneCanvas.clientHeight || innerHeight };
}

// ---------- Loading ----------

const sceneReady = import("./scene.js")
  .then(({ createScene }) => {
    scene = createScene(sceneCanvas, $("labels"));
    startRendering();
  })
  .catch((error) => {
    console.error(error);
    show("status", "Lab's files are missing on the server. Run npm run lab:setup there, then reload.");
  });

// Loads while the user reads the start screen: 22 MB the first time, then from the cache.
const trackerReady = DEMO
  ? Promise.resolve(null)
  : import("./hand-tracker.js")
      .then(({ startHandTracking }) => startHandTracking())
      .then((loaded) => (tracker = loaded))
      .catch((error) => {
        console.error(error);
        show("status", `Hand tracking didn't load, so only touch works. (${error.name}: ${error.message})`);
      });

// ---------- Start ----------

$("start").addEventListener("click", () => {
  // Both prompts must start inside the tap itself, before anything waits.
  const motionAllowed = askForMotion();
  const cameraOpen = DEMO ? Promise.resolve() : openCamera();
  $("start").disabled = true;
  Promise.all([motionAllowed, cameraOpen])
    .then(([motionAnswer]) => {
      listenToMotion(motionAnswer);
      started = true;
      placedAt = facing;
      scene?.recenter();
      $("recenter").hidden = false;
      $("start-panel").hidden = true;
      $("hint").hidden = false;
      setTimeout(() => ($("hint").hidden = true), HINT_MS);
      startTracking();
      if (!DEMO && !tracker) show("status", "Loading hand tracking…");
      trackerReady.then(() => tracker && show("status", ""));
    })
    .catch((error) => show("status", error.message))
    .finally(() => ($("start").disabled = false));
});

const CAMERA_ERRORS = {
  NotAllowedError: "Camera access is blocked. Allow it for this site in the menu next to the address, then tap Start.",
  NotFoundError: "No camera was found on this device.",
  NotReadableError: "The camera is busy. Close other apps that use it, then tap Start.",
};

async function openCamera() {
  if (!navigator.mediaDevices) throw new Error("The camera only works over HTTPS. Open the https:// address.");
  stopCamera();
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
  } catch (error) {
    throw new Error(`${CAMERA_ERRORS[error.name] ?? "The camera didn't start."} (${error.name})`);
  }
  await video.play();
}

function stopCamera() {
  for (const track of video.srcObject?.getTracks() ?? []) track.stop();
  video.srcObject = null;
}

// ---------- Motion ----------

let placedAt = null;
let facing = null;

/** iOS asks first. Everything else just sends events, or none. */
function askForMotion() {
  const ask = window.DeviceOrientationEvent?.requestPermission;
  if (typeof ask !== "function") return Promise.resolve(window.DeviceOrientationEvent ? "granted" : "unavailable");
  return ask.call(DeviceOrientationEvent).catch(() => "denied");
}

function listenToMotion(answer) {
  if (motion === "on" || motion === "waiting") return; // Already listening, from an earlier Start.
  // Without motion the hologram simply stays in the middle of the screen.
  motion = answer === "granted" ? "waiting" : answer;
  if (answer !== "granted") return;
  window.addEventListener("deviceorientation", (event) => {
    if (event.alpha === null && event.beta === null) return;
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    facing = deviceQuaternion(event.alpha ?? 0, event.beta ?? 0, event.gamma ?? 0, angle);
    placedAt ??= facing;
    motion = "on";
  });
}

$("recenter").addEventListener("click", () => {
  placedAt = facing;
  scene?.recenter();
});

// ---------- Tracking, at its own pace ----------

// Drawing starts each round of tracking right after it has drawn a frame. On the page, tracking
// then has the time until the next frame. In the worker it doesn't hold up drawing at all.
function startTracking() {
  stopTracking();
  if (!started || !active) return;
  if (!DEMO && "requestVideoFrameCallback" in video) {
    const mark = () => {
      freshFrame = true;
      if (active) video.requestVideoFrameCallback(mark);
    };
    video.requestVideoFrameCallback(mark);
  }
}

function stopTracking() {
  clearTimeout(trackTimer);
  tracking = false;
}

/** Called after each drawn frame. */
function maybeTrack(now) {
  if (!started || !active || tracking || now - lastTrackAt < TRACK_MS - 4) return;
  if (!DEMO && !(tracker && freshFrame && video.readyState >= 2 && video.videoWidth)) return;
  lastTrackAt = now;
  freshFrame = !("requestVideoFrameCallback" in video);
  tracking = true;
  trackTimer = setTimeout(() => {
    track(performance.now())
      .catch((error) => {
        console.error(error);
        show("status", `Hand tracking stopped, so only touch works. (${error.name}: ${error.message})`);
        tracker = null;
      })
      .finally(() => (tracking = false));
  });
}

async function track(now) {
  let detections;
  if (DEMO) {
    detections = demoHands(now);
  } else {
    const startedAt = performance.now();
    const pending = tracker.track(video, now);
    stats.sendMs += (performance.now() - startedAt - stats.sendMs) * 0.1;
    const frame = { width: video.videoWidth, height: video.videoHeight };
    const screen = screenSize();
    detections = (await pending).map(({ points, score }) => ({ points: toScreen(points, frame, screen), score }));
    if (!active) return;
  }
  stats.seen = detections.length;
  stats.tracked++;

  latest = gestures.update(handTracks.update(detections, now), now);
  const ongoing = ["none", "palm hold", "pinch", "rotate", "zoom", "spread"];
  // Events like "explode" stay up for a moment. Ongoing gestures replace each other at once.
  const going = (name) => ongoing.includes(name) || name.startsWith("palm");
  if (!going(latest.gesture) || going(shownEvent.name) || shownEvent.at + EVENT_MS < now) {
    shownEvent = { name: latest.gesture, at: now };
  }
  if (!scene) return;
  const { width, height } = screenSize();
  scene.rotateBy(latest.drag.x, latest.drag.y, width, height);
  scene.zoomBy(latest.zoom);
  if (latest.explode !== undefined) scene.setExploded(latest.explode);
  if (latest.toggle) scene.toggleExploded();
}

// ---------- Drawing ----------

function startRendering() {
  cancelAnimationFrame(renderLoop);
  if (!active || !scene) return;
  const draw = (now) => {
    renderLoop = requestAnimationFrame(draw);
    const { width, height } = screenSize();
    scene.resize(width, height, video.videoWidth ? { width: video.videoWidth, height: video.videoHeight } : null);
    scene.setTurn(motion === "on" && placedAt ? turnedSince(placedAt, facing) : null);
    const startedAt = performance.now();
    scene.render(now);
    drawHands(width, height);
    stats.renderMs += (performance.now() - startedAt - stats.renderMs) * 0.1;
    countFrame(now);
    maybeTrack(now);
  };
  renderLoop = requestAnimationFrame(draw);
}

/** A glowing dot, drawn once. Blurring every dot each frame is slow on iPhone. */
const GLOW_DOT = (() => {
  const dot = document.createElement("canvas");
  dot.width = dot.height = 64;
  const context = dot.getContext("2d");
  const glow = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  glow.addColorStop(0, "rgb(255 255 255 / 100%)");
  glow.addColorStop(0.18, "rgb(191 243 255 / 100%)");
  glow.addColorStop(0.3, "rgb(92 225 255 / 55%)");
  glow.addColorStop(1, "rgb(92 225 255 / 0%)");
  context.fillStyle = glow;
  context.fillRect(0, 0, 64, 64);
  return dot;
})();

function drawHands(width, height) {
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  if (handCanvas.width !== Math.round(width * ratio) || handCanvas.height !== Math.round(height * ratio)) {
    handCanvas.width = Math.round(width * ratio);
    handCanvas.height = Math.round(height * ratio);
  }
  const context = handContext;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  for (const hand of latest.hands) {
    context.globalAlpha = hand.stale ? 0.35 : 1;
    for (const i of FINGERTIPS) {
      const point = hand.points[i];
      // The dot's centre is exactly on the fingertip.
      const size = hand.pinched && (i === THUMB_TIP || i === INDEX_TIP) ? 40 : 28;
      context.drawImage(GLOW_DOT, point.x - size / 2, point.y - size / 2, size, size);
    }
    if (hand.pinched) {
      const { x, y } = pinchPoint(hand.points);
      context.strokeStyle = COLOR;
      context.lineWidth = 2;
      context.beginPath();
      context.arc(x, y, 16, 0, Math.PI * 2);
      context.stroke();
    }
    // Fills up while an open palm is held.
    if (latest.hold > 0 && hand.id === latest.holdId) {
      const { x, y } = palmCenter(hand.points);
      context.strokeStyle = COLOR;
      context.lineWidth = 4;
      context.beginPath();
      context.arc(x, y, 34, -Math.PI / 2, -Math.PI / 2 + latest.hold * Math.PI * 2);
      context.stroke();
    }
  }
  context.globalAlpha = 1;
}

function countFrame(now) {
  stats.frames++;
  if (now - stats.countedAt < 500) return;
  const seconds = (now - stats.countedAt) / 1000;
  stats.fps = stats.frames / seconds;
  stats.trackFps = stats.tracked / seconds;
  stats.frames = stats.tracked = 0;
  stats.countedAt = now;
  if (DEBUG) showDebug();
}

function showDebug() {
  const hands = latest.hands.filter((hand) => !hand.stale).length;
  const zoom = scene ? scene.zoom.toFixed(2) : "–";
  if ($("debug").classList.contains("collapsed")) {
    $("debug").textContent = `${stats.fps.toFixed(0)} fps · ${hands} hands · zoom ${zoom}`;
    return;
  }
  const where = DEMO ? "demo" : tracker ? `${tracker.where} ${tracker.delegate}` : "loading";
  const trackMs = DEMO || !tracker ? "–" : tracker.ms.toFixed(1);
  const states = latest.hands
    .map((hand) => `${hand.pinched ? "pinch" : hand.open ? "open" : "–"}${hand.stale ? "?" : ""}`)
    .join(" ");
  $("debug").textContent = [
    `${stats.fps.toFixed(0)} fps · draw ${stats.renderMs.toFixed(1)} ms`,
    `track ${where} ${trackMs} ms · ${stats.trackFps.toFixed(0)}/s · page ${stats.sendMs.toFixed(1)} ms`,
    `${shownEvent.name} · zoom ${zoom}`,
    `${hands} hands (seen ${stats.seen})${states ? ` ${states}` : ""}`,
    `motion ${motion} · video ${video.videoWidth || "–"}×${video.videoHeight || "–"}`,
  ].join("\n");
}

// ---------- Touch ----------

sceneCanvas.addEventListener("pointerdown", (event) => {
  // In the demo the mouse moves the pretend hands instead.
  if (DEMO && event.pointerType === "mouse") return;
  sceneCanvas.setPointerCapture(event.pointerId);
  touch.down(event.pointerId, event.clientX, event.clientY, event.timeStamp);
});

sceneCanvas.addEventListener("pointermove", (event) => {
  if (DEMO && event.pointerType === "mouse") return;
  const { drag, zoom } = touch.move(event.pointerId, event.clientX, event.clientY);
  if (!scene) return;
  const { width, height } = screenSize();
  scene.rotateBy(drag.x, drag.y, width, height);
  scene.zoomBy(zoom);
});

sceneCanvas.addEventListener("pointerup", (event) => {
  if (DEMO && event.pointerType === "mouse") return;
  if (touch.up(event.pointerId, event.clientX, event.clientY, event.timeStamp).toggle) scene?.toggleExploded();
});

sceneCanvas.addEventListener("pointercancel", (event) => touch.cancel(event.pointerId));
// Safari's own pinch zoom of the page.
document.addEventListener("gesturestart", (event) => event.preventDefault());
document.addEventListener("dblclick", (event) => event.preventDefault());

// ---------- Demo ----------
// The mouse and keys move pretend hands. They go through the same mapping, tracking and
// gestures as the camera's hands, so the demo tests the real thing.

const mouse = { x: 0, y: 0, inside: false, down: false };
const keys = new Set();
const demo = {
  /** The hands' size: 1 is normal. The wheel changes it, like moving a hand nearer or further. */
  scale: 1,
  scaleGoal: 1,
  /** The wheel pinches until this time, so the change in size zooms. */
  wheelUntil: 0,
  /** The size waits until the pinch has been seen, as a hand pinches before it moves. */
  resizeFrom: 0,
  two: false,
  /** How far apart two hands' palms are, in hand sizes. W and S change it. */
  apart: 2.5,
  lastAt: 0,
};
let dropFrames = false;
const WHEEL_PINCH_MS = 500;
const WHEEL_WAIT_MS = 200;
/** One wheel notch makes the hand this much smaller or bigger, enough to choose zoom. */
const WHEEL_STEP = Math.exp(0.15);
const SCALE_LIMITS = [0.6, 1.7];
/** Hand sizes per second that W and S move the hands. */
const APART_SPEED = 4;
const APART_LIMITS = [2, 8];

function demoHands(now) {
  const seconds = Math.min(0.1, (now - (demo.lastAt || now)) / 1000);
  demo.lastAt = now;
  // Eased, as a real hand doesn't jump in size.
  if (now >= demo.resizeFrom) demo.scale += (demo.scaleGoal - demo.scale) * Math.min(1, seconds / 0.08);
  if (!mouse.inside || (dropFrames && Math.random() < 0.3)) return [];
  const { width, height } = screenSize();
  // The wheel's size is for one hand. Two hands stay normal size, so they have room to move apart.
  const size = Math.min(width, height) * 0.12 * (demo.two ? 1 : demo.scale);
  const noise = 1.5;
  let hands;
  if (demo.two) {
    const direction = (keys.has("KeyW") ? 1 : 0) - (keys.has("KeyS") ? 1 : 0);
    const widest = Math.max(APART_LIMITS[0], (width - 1.6 * size) / size);
    demo.apart = Math.min(
      widest,
      APART_LIMITS[1],
      Math.max(APART_LIMITS[0], demo.apart + direction * APART_SPEED * seconds),
    );
    const pose = keys.has("KeyP") ? "pinch" : "open";
    const half = (demo.apart * size) / 2;
    // Palms either side of the pointer, but both on screen.
    const middle = Math.min(width - half - 0.8 * size, Math.max(half + 0.8 * size, mouse.x));
    hands = [
      palmAt(fakeHand({ x: 0, y: 0, size, pose, angle: 0.15, left: true, noise }), middle - half, mouse.y),
      palmAt(fakeHand({ x: 0, y: 0, size, pose, angle: -0.15, noise }), middle + half, mouse.y),
    ];
  } else {
    const pose = mouse.down || now < demo.wheelUntil ? "pinch" : keys.has("Space") ? "open" : "relaxed";
    // The pinch lands about where the pointer is.
    hands = [fakeHand({ x: mouse.x + 0.55 * size, y: mouse.y + 1.2 * size, size, pose, angle: -0.15, noise })];
  }
  // Through the same mapping as the camera's landmarks, with a video the size of the screen.
  const frame = { width, height };
  return hands.map((points) => ({
    points: toScreen(
      points.map(({ x, y }) => ({ x: x / width, y: y / height })),
      frame,
      frame,
    ),
    score: 0.95,
  }));
}

/** Moves a hand so its palm is at x, y. */
function palmAt(points, x, y) {
  const palm = palmCenter(points);
  return points.map((point) => ({ ...point, x: point.x - palm.x + x, y: point.y - palm.y + y }));
}

if (DEMO) {
  document.body.classList.add("demo");
  $("start").textContent = "Start demo";
  $("start-text").textContent = "No camera here. Move the mouse to move a hand.";
  // The same list as the ? panel.
  $("demo-help").append(...[...document.querySelectorAll("#hint .demo-only")].map((item) => item.cloneNode(true)));
  $("demo-help").hidden = false;
  addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    Object.assign(mouse, { x: event.clientX, y: event.clientY, inside: true });
  });
  document.documentElement.addEventListener("mouseleave", () => (mouse.inside = false));
  addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.target === sceneCanvas) mouse.down = true;
  });
  addEventListener("pointerup", () => (mouse.down = false));
  addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey || demo.two) return;
      event.preventDefault();
      // Scrolling up zooms in: the hand moves away from the phone, so it looks smaller.
      // A mouse wheel's notch is 50 to 120 pixels depending on the screen, or lines in Firefox: one
      // step each. A touchpad sends many small ones, which add up.
      const notch = event.deltaMode !== 0 || Math.abs(event.deltaY) >= 40;
      const notches = notch ? Math.sign(event.deltaY) : event.deltaY / 100;
      const [smallest, biggest] = SCALE_LIMITS;
      demo.scaleGoal = Math.min(biggest, Math.max(smallest, demo.scaleGoal * WHEEL_STEP ** notches));
      const now = performance.now();
      if (now > demo.wheelUntil) demo.resizeFrom = now + WHEEL_WAIT_MS;
      demo.wheelUntil = now + WHEEL_PINCH_MS;
    },
    { passive: false },
  );
  const CONTROLS = ["Space", "KeyH", "KeyW", "KeyS", "KeyP", "KeyR", "KeyL"];
  addEventListener("keydown", (event) => {
    // Leave the browser's own shortcuts alone, like Ctrl R.
    if (event.ctrlKey || event.metaKey || event.altKey || !CONTROLS.includes(event.code)) return;
    // Space would also press a focused button.
    event.preventDefault();
    keys.add(event.code);
    if (event.repeat) return;
    if (event.code === "KeyH") demo.two = !demo.two;
    if (event.code === "KeyR" && started) $("recenter").click();
    if (event.code === "KeyL") dropFrames = !dropFrames;
  });
  addEventListener("keyup", (event) => {
    if (event.code === "Space") event.preventDefault();
    keys.delete(event.code);
  });
  addEventListener("blur", () => keys.clear());
}

// ---------- Hidden page ----------

function pause() {
  active = false;
  cancelAnimationFrame(renderLoop);
  stopTracking();
  stopCamera();
  handTracks.reset();
  latest = { hands: [], hold: 0, gesture: "none" };
}

async function resume() {
  if (active) return;
  active = true;
  startRendering();
  if (!started) return;
  if (!DEMO) {
    try {
      await openCamera();
    } catch (error) {
      // Safari may want a tap again.
      started = false;
      $("start-panel").hidden = false;
      show("status", `Tap Start to turn the camera back on. (${error.message})`);
      return;
    }
  }
  startTracking();
}

document.addEventListener("visibilitychange", () => (document.hidden ? pause() : resume()));
addEventListener("pagehide", pause);
addEventListener("pageshow", (event) => event.persisted && resume());

$("help-button").addEventListener("click", () => ($("hint").hidden = !$("hint").hidden));
// Tapping the debug box folds it to one line, and the phone remembers.
$("debug").hidden = !DEBUG;
$("debug").classList.toggle("collapsed", localStorage.getItem(COLLAPSED_KEY) === "1");
$("debug").addEventListener("click", () => {
  const collapsed = $("debug").classList.toggle("collapsed");
  localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
  showDebug();
});
