// MediaPipe's hand tracking, loaded from this server. Everything runs on the phone.
// It runs in a worker when it can, so it never holds up drawing, and on the page otherwise.
import { TRACKING_SIZE } from "./config.js";
import { FilesetResolver, HandLandmarker } from "./vendor/mediapipe/vision_bundle.mjs";

const MODEL = new URL("./vendor/hand_landmarker.task", import.meta.url).href;
const WASM = new URL("./vendor/mediapipe/wasm", import.meta.url).href;
/** A worker that doesn't report back by then is taken as broken. */
const WORKER_TIMEOUT_MS = 30_000;

/**
 * @typedef {{points: {x: number, y: number, z: number}[], score: number}} Detection
 *   a hand's 21 landmarks, 0 to 1 across the frame, and MediaPipe's confidence
 */

/**
 * Tries the GPU first, and the CPU if the GPU doesn't work on this phone.
 * @param {{inWorker?: boolean}} [options] a module worker needs MediaPipe's module build
 */
export async function createHandTracker({ inWorker = false } = {}) {
  const files = await FilesetResolver.forVisionTasks(WASM, inWorker);
  const open = (delegate) =>
    HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: MODEL, delegate },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

  let delegate = "GPU";
  let landmarker;
  try {
    landmarker = await open("GPU");
  } catch (error) {
    console.warn("The GPU delegate didn't start, so hand tracking uses the CPU.", error);
    delegate = "CPU";
    landmarker = await open("CPU");
  }

  let lastTime = 0;
  let switching = null;
  let failure = null;

  return {
    get delegate() {
      return switching ? "switching to CPU" : delegate;
    },

    /**
     * @param {TexImageSource} frame a video, canvas or ImageBitmap
     * @returns {Detection[]}
     */
    detect(frame, now) {
      if (failure) throw failure;
      if (switching) return [];
      // MediaPipe needs a later time for every frame.
      lastTime = Math.max(now, lastTime + 1);
      try {
        const { landmarks, handedness } = landmarker.detectForVideo(frame, lastTime);
        return landmarks.map((points, i) => ({ points, score: handedness[i]?.[0]?.score ?? 1 }));
      } catch (error) {
        if (delegate !== "GPU") throw error;
        // Some GPUs start fine and fail on the first frame.
        console.warn("The GPU delegate failed, so hand tracking switches to the CPU.", error);
        landmarker.close();
        switching = open("CPU")
          .then((cpu) => {
            landmarker = cpu;
            delegate = "CPU";
          })
          .catch((cpuError) => (failure = cpuError))
          .finally(() => (switching = null));
        return [];
      }
    },
  };
}

/**
 * Hand tracking for the page. Takes a small copy of each video frame, which costs well under a
 * millisecond, and hands it to a worker. Without a worker it tracks on the page.
 * @returns {Promise<{where: string, delegate: string, ms: number, track(video: HTMLVideoElement, now: number): Promise<Detection[]>}>}
 */
export async function startHandTracking() {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  /** The video, shrunk to TRACKING_SIZE on its long side. Landmarks are relative, so they still fit it. */
  function shrink(video) {
    const scale = Math.min(1, TRACKING_SIZE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.round(video.videoWidth * scale);
    const height = Math.round(video.videoHeight * scale);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    context.drawImage(video, 0, 0, width, height);
    return canvas;
  }

  try {
    return await inWorker(shrink);
  } catch (error) {
    console.warn("Hand tracking can't run in a worker here, so it runs on the page.", error);
  }
  const tracker = await createHandTracker();
  const state = { where: "page", delegate: "", ms: 0 };
  return Object.assign(state, {
    async track(video, now) {
      const startedAt = performance.now();
      const hands = tracker.detect(shrink(video), now);
      state.ms = performance.now() - startedAt;
      state.delegate = tracker.delegate;
      return hands;
    },
  });
}

async function inWorker(shrink) {
  const worker = new Worker(new URL("./tracker-worker.js", import.meta.url), { type: "module" });
  const state = { where: "worker", delegate: "", ms: 0 };
  let answer = null;

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The worker didn't start in time.")), WORKER_TIMEOUT_MS);
    worker.onerror = (event) => reject(new Error(event.message || "The worker failed to load."));
    worker.onmessage = ({ data }) => {
      clearTimeout(timer);
      if (data.type === "ready") resolve();
      else reject(new Error(data.message));
    };
  }).catch((error) => {
    worker.terminate();
    throw error;
  });

  worker.onmessage = ({ data }) => {
    state.ms = data.ms;
    state.delegate = data.delegate;
    if (data.error) answer?.reject(new Error(data.error));
    else answer?.resolve(data.hands);
    answer = null;
  };
  worker.onerror = (event) => {
    answer?.reject(new Error(event.message || "The worker stopped."));
    answer = null;
  };

  return Object.assign(state, {
    /** One frame at a time: call again once the last one is answered. */
    async track(video, now) {
      const frame = await createImageBitmap(shrink(video));
      return new Promise((resolve, reject) => {
        answer = { resolve, reject };
        worker.postMessage({ frame, now }, [frame]);
      });
    },
  });
}
