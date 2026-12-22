// Runs MediaPipe's hand tracking away from the page, so a slow frame never delays drawing.
// Served with the same CSP as /lab, which allows WebAssembly.
import { createHandTracker } from "./hand-tracker.js";

const ready = createHandTracker({ inWorker: true });

ready.then(
  (tracker) => postMessage({ type: "ready", delegate: tracker.delegate }),
  (error) => postMessage({ type: "failed", message: `${error.name}: ${error.message}` }),
);

// biome-ignore lint/suspicious/noGlobalAssign: this is how a worker listens.
onmessage = async ({ data: { frame, now } }) => {
  const tracker = await ready;
  const startedAt = performance.now();
  try {
    const hands = tracker.detect(frame, now);
    postMessage({ type: "hands", hands, ms: performance.now() - startedAt, delegate: tracker.delegate });
  } catch (error) {
    postMessage({ type: "hands", error: `${error.name}: ${error.message}`, ms: 0, delegate: tracker.delegate });
  } finally {
    frame.close();
  }
};
