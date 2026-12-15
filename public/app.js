import { createSentenceSplitter } from "./sentences.js";
import { createBrowserSpeechToText, createBrowserTextToSpeech, SpeechError } from "./speech.js";

const LANGUAGE = "en-US";
const DEFAULT_QUESTION = "What am I looking at?";
const MAX_IMAGE_SIDE = 1024;
const JPEG_QUALITY = 0.8;
const TOKEN_KEY = "glasses-token";

const LABELS = {
  idle: "Ask",
  listening: "Listening… tap when done",
  thinking: "Thinking… tap to cancel",
  speaking: "Speaking… tap to stop",
};

/** An error whose message can be shown to the user. */
class AppError extends Error {}

const $ = (id) => document.getElementById(id);
const camera = $("camera");
const button = $("ask");

const speechToText = createBrowserSpeechToText(LANGUAGE);
const textToSpeech = createBrowserTextToSpeech(LANGUAGE);

// Reloading the page starts a new conversation.
const sessionId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
  byte.toString(16).padStart(2, "0"),
).join("");

let token = localStorage.getItem(TOKEN_KEY) ?? "";
let state = "idle";
/** The question being handled. Anything belonging to an older one must not touch the screen. */
let current = null;

// ---------- Screen ----------

function setState(next) {
  state = next;
  button.dataset.state = next;
  button.textContent = LABELS[next];
}

function show(id, text) {
  $(id).textContent = text;
  $(id).hidden = !text;
}

function showTimings({ speech, firstToken, firstAudio }) {
  const parts = [
    ["speech", speech],
    ["first token", firstToken],
    ["first audio", firstAudio],
  ]
    .filter(([, ms]) => ms !== undefined)
    .map(([name, ms]) => `${name} ${(ms / 1000).toFixed(1)}s`);
  show("timings", parts.join(" · "));
}

function showError(error) {
  const known = error instanceof AppError || error instanceof SpeechError;
  if (!known) console.error(error);
  show("error", known ? error.message : "Something went wrong. Please try again.");
}

// ---------- Camera ----------

const CAMERA_ERRORS = {
  NotAllowedError:
    "Camera access is blocked. Tap the icon next to the web address, open Permissions, allow Camera, then tap Ask.",
  NotFoundError: "No camera was found on this device.",
  NotReadableError: "The camera is busy. Close other apps that use it, then tap Ask.",
};

function cameraIsLive() {
  return camera.srcObject?.getVideoTracks()[0]?.readyState === "live";
}

async function startCamera() {
  if (!navigator.mediaDevices) {
    throw new AppError("The camera only works over HTTPS. Open the https:// address from ngrok.");
  }
  try {
    // Video only: holding the microphone here would block speech recognition on Android.
    camera.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    await camera.play();
  } catch (error) {
    throw new AppError(CAMERA_ERRORS[error.name] ?? `The camera didn't start (${error.name}).`);
  }
}

/** Grabs the current frame right away; only the JPEG encoding is asynchronous. */
function captureFrame() {
  const { videoWidth, videoHeight } = camera;
  if (!videoWidth) throw new AppError("The camera is still starting. Try again in a second.");

  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(videoWidth, videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(videoWidth * scale);
  canvas.height = Math.round(videoHeight * scale);
  canvas.getContext("2d").drawImage(camera, 0, 0, canvas.width, canvas.height);

  return new Promise((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY);
  });
}

// ---------- Server ----------

async function callApi(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers: {
        authorization: `Bearer ${token}`,
        "x-session-id": sessionId,
        // Without this, ngrok's free plan may answer with its warning page.
        "ngrok-skip-browser-warning": "1",
      },
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new AppError("Can't reach the server. Check that it and ngrok are running on the laptop.");
  }
  if (response.ok) return response;

  const body = await response.json().catch(() => null);
  const message = body?.error ?? `The server isn't available (error ${response.status}).`;
  if (response.status === 401) openTokenDialog(message);
  throw new AppError(message);
}

async function* streamAnswer(jpeg, question, signal) {
  const form = new FormData();
  form.append("question", question);
  form.append("image", jpeg, "frame.jpg");
  const response = await callApi("/api/ask", { method: "POST", body: form, signal });

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    let chunk;
    try {
      chunk = await reader.read();
    } catch (error) {
      if (error.name === "AbortError") throw error;
      break;
    }
    if (chunk.done) break;

    const lines = (buffer + chunk.value).split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.type === "text") yield event.text;
      else if (event.type === "error") throw new AppError(event.message);
      else if (event.type === "done") return;
    }
  }
  throw new AppError("The connection dropped before the answer finished. Please try again.");
}

// ---------- One question, start to finish ----------

async function askQuestion() {
  const run = { abort: new AbortController(), silenced: false };
  current = run;
  const isCurrent = () => current === run;
  const timings = {};

  for (const id of ["error", "question", "answer", "timings"]) show(id, "");

  try {
    if (!cameraIsLive()) {
      await startCamera();
      return; // Let the user aim first; the next tap asks.
    }

    const frame = captureFrame();
    setState("listening");
    const tappedAt = performance.now();
    const heard = await speechToText.listen((text) => show("question", text));
    const askedAt = performance.now();
    timings.speech = askedAt - tappedAt;
    showTimings(timings);

    show("question", heard || `I didn't hear anything, so I asked: ${DEFAULT_QUESTION}`);
    setState("thinking");

    const splitter = createSentenceSplitter();
    const speaking = [];
    const speak = (sentence) => {
      if (run.silenced || !isCurrent()) return;
      setState("speaking");
      const spoken = textToSpeech.speak(sentence, () => {
        if (timings.firstAudio !== undefined || !isCurrent()) return;
        timings.firstAudio = performance.now() - askedAt;
        showTimings(timings);
      });
      // A voice problem shouldn't hide the answer, so report it and carry on.
      speaking.push(spoken.catch((error) => isCurrent() && showError(error)));
    };

    let answer = "";
    try {
      for await (const text of streamAnswer(await frame, heard || DEFAULT_QUESTION, run.abort.signal)) {
        if (!isCurrent()) continue; // Keep reading, so the server remembers the whole turn.
        if (timings.firstToken === undefined) {
          timings.firstToken = performance.now() - askedAt;
          showTimings(timings);
        }
        answer += text;
        show("answer", answer);
        splitter.push(text).forEach(speak);
      }
      splitter.flush().forEach(speak);
    } catch (error) {
      if (isCurrent() && error.name !== "AbortError") showError(error);
    }
    await Promise.all(speaking);
  } catch (error) {
    if (isCurrent()) showError(error);
  } finally {
    if (isCurrent()) setState("idle");
  }
}

button.addEventListener("click", () => {
  if (state === "idle") {
    askQuestion();
  } else if (state === "listening") {
    speechToText.finish();
  } else if (state === "thinking") {
    current.abort.abort();
  } else if (state === "speaking") {
    // Only the audio stops. The rest of the text still arrives on screen.
    current.silenced = true;
    textToSpeech.stop();
    setState("idle");
  }
});

// ---------- Access token ----------

function openTokenDialog(message = "") {
  show("token-error", message);
  if (!$("token-dialog").open) $("token-dialog").showModal();
}

// The app can't do anything without a token, so don't let the back button close this.
$("token-dialog").addEventListener("cancel", (event) => event.preventDefault());

$("token-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  token = $("token").value.trim();
  try {
    await callApi("/api/check");
  } catch (error) {
    show("token-error", error instanceof AppError ? error.message : "That token can't be used.");
    return;
  }
  localStorage.setItem(TOKEN_KEY, token);
  $("token").value = "";
  $("token-dialog").close();
  show("error", "");
  if (!cameraIsLive()) startCamera().catch(showError);
});

// ---------- Start ----------

// Android may end the camera while the app is in the background.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && camera.srcObject && !cameraIsLive()) {
    startCamera().catch(showError);
  }
});

if (token) {
  startCamera()
    .then(() => callApi("/api/check"))
    .catch(showError);
} else {
  openTokenDialog();
}
