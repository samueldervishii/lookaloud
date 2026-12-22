import { createHistory } from "./history.js";
import { createHud } from "./hud.js";
import { createSentenceSplitter } from "./sentences.js";
import {
  createBrowserSpeechToText,
  createBrowserTextToSpeech,
  createServerTextToSpeech,
  SpeechError,
} from "./speech.js";

const LANGUAGE = "en-US";
/** Modes that ask a fixed question and never touch the microphone. "ask" listens instead. */
const QUESTIONS = {
  look: "What am I looking at?",
  read: "Read out the text in view. If it isn't in English, say which language it is and translate it into English. If it's long, give the main points.",
  friday: "Scan what's in front of me.",
};
const MAX_IMAGE_SIDE = 1024;
const JPEG_QUALITY = 0.8;
const TOKEN_KEY = "glasses-token";
const MODE_KEY = "glasses-mode";

const LABELS = {
  look: "Look",
  read: "Read",
  ask: "Ask",
  friday: "Scan",
  listening: "Listening… tap to send",
  typing: "Cancel",
  thinking: "Thinking… tap to cancel",
  scanning: "Scanning… tap to cancel",
  speaking: "Speaking… tap to stop",
};

/** An error whose message can be shown to the user. */
class AppError extends Error {}

const $ = (id) => document.getElementById(id);
const camera = $("camera");
const button = $("ask");

const hud = createHud($("hud"), camera, () => [$("modes"), ...$("panel").children, button]);

const speechToText = createBrowserSpeechToText(LANGUAGE);
const textToSpeech = createServerTextToSpeech({
  fetchSpeech,
  fallback: createBrowserTextToSpeech(LANGUAGE),
  onProblem: (error) => show("error", `${error.message} Using the phone's voice instead.`),
});

// Reloading the page starts a new conversation.
const history = createHistory();
const sessionId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
  byte.toString(16).padStart(2, "0"),
).join("");

let token = localStorage.getItem(TOKEN_KEY) ?? "";
let mode = localStorage.getItem(MODE_KEY);
if (!["look", "read", "ask", "friday"].includes(mode)) mode = "look";
let state = "idle";
/** The question being handled. Anything belonging to an older one must not touch the screen. */
let current = null;

// ---------- Screen ----------

function setState(next) {
  state = next;
  button.dataset.state = next;
  const scanning = next === "thinking" && mode === "friday";
  button.textContent = LABELS[next === "idle" ? mode : scanning ? "scanning" : next];
  $("modes").disabled = next !== "idle";
  $("type-form").hidden = next !== "typing";
}

function show(id, text) {
  $(id).textContent = text;
  $(id).hidden = !text;
}

function showThumbnail(jpeg) {
  URL.revokeObjectURL($("thumbnail").src);
  $("thumbnail").src = URL.createObjectURL(jpeg);
  $("result").hidden = false;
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
  show("error", known ? error.message : `Something went wrong (${error.name}: ${error.message}).`);
}

// ---------- Camera ----------

const CAMERA_ERRORS = {
  NotAllowedError:
    "Camera access is blocked. Open the menu next to the web address, allow the camera for this site, then tap the button.",
  NotFoundError: "No camera was found on this device.",
  NotReadableError: "The camera is busy. Close other apps that use it, then tap the button.",
};

let cameraStarting = null;

/** iOS mutes the camera instead of ending it when something else takes over. */
function cameraIsLive() {
  const track = camera.srcObject?.getVideoTracks()[0];
  return track?.readyState === "live" && !track.muted;
}

function startCamera() {
  cameraStarting ??= openCamera().finally(() => (cameraStarting = null));
  return cameraStarting;
}

async function openCamera() {
  if (!navigator.mediaDevices) {
    throw new AppError("The camera only works over HTTPS. Open the address that starts with https://.");
  }
  for (const track of camera.srcObject?.getTracks() ?? []) track.stop();
  try {
    // Video only: Look and Read must never ask for the microphone, and holding it here
    // would block speech recognition on Android.
    camera.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
  } catch (error) {
    const reason = CAMERA_ERRORS[error.name] ?? "The camera didn't start.";
    throw new AppError(`${reason} (${error.name}: ${error.message})`);
  }
  await playCamera();
}

async function playCamera() {
  try {
    await camera.play();
  } catch (error) {
    throw new AppError(`The camera preview is paused. Tap the button. (${error.name}: ${error.message})`);
  }
}

/** Phones pause or end the camera in the background, and iOS sometimes after listening. */
async function wakeCamera() {
  if (!cameraIsLive()) await startCamera();
  else if (camera.paused) await playCamera();
}

/** Grabs the current frame right away; only the JPEG encoding is asynchronous, as a promise. */
function captureFrame() {
  const { videoWidth, videoHeight } = camera;
  if (!videoWidth) throw new AppError("The camera is still starting. Try again in a second.");

  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(videoWidth, videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(videoWidth * scale);
  canvas.height = Math.round(videoHeight * scale);
  canvas.getContext("2d").drawImage(camera, 0, 0, canvas.width, canvas.height);

  const jpeg = new Promise((resolve, reject) => {
    canvas.toBlob(
      (jpeg) => (jpeg ? resolve(jpeg) : reject(new AppError("The phone couldn't save the photo as a JPEG."))),
      "image/jpeg",
      JPEG_QUALITY,
    );
  });
  return { jpeg, width: canvas.width, height: canvas.height };
}

// ---------- Server ----------

async function callApi(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      headers: {
        ...options.headers,
        authorization: `Bearer ${token}`,
        "x-session-id": sessionId,
        // Without this, ngrok's free plan may answer with its warning page.
        "ngrok-skip-browser-warning": "1",
      },
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new AppError(
      `Can't reach the server. Check your internet connection and that the server is running. (${error.message})`,
    );
  }
  if (response.ok) return response;

  const body = await response.json().catch(() => null);
  const message = body?.error ?? `The server isn't available (error ${response.status}).`;
  if (response.status === 401) openTokenDialog(message);
  throw Object.assign(new AppError(message), { status: response.status });
}

/** Resolves with null if ElevenLabs isn't set up on the server. */
async function fetchSpeech(text, signal) {
  try {
    const response = await callApi("/api/speak", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
      signal,
    });
    return await response.blob();
  } catch (error) {
    if (error.status === 501) return null;
    throw error;
  }
}

/** Yields the answer in pieces. Friday's objects and warnings go to onEvent. */
async function* streamAnswer(jpeg, question, { friday, signal, onEvent }) {
  const form = new FormData();
  if (friday) form.append("mode", "friday");
  form.append("question", question);
  form.append("history", JSON.stringify(history.turns()));
  form.append("voice", "1"); // The server starts on the voice before we ask for it.
  form.append("image", jpeg, "frame.jpg");
  const response = await callApi("/api/ask", { method: "POST", body: form, signal });

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    let chunk;
    try {
      chunk = await reader.read();
    } catch (error) {
      if (signal.aborted) throw error;
      break;
    }
    if (chunk.done) break;

    const lines = (buffer + chunk.value).split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.type === "text") yield event.text;
      else if (event.type === "text_done")
        yield "\n"; // Completes the last sentence.
      else if (event.type === "object" || event.type === "warning") onEvent(event);
      else if (event.type === "error") throw new AppError(event.message);
      else if (event.type === "done") return;
    }
  }
  throw new AppError("The connection dropped before the answer finished. Please try again.");
}

// ---------- One question, start to finish ----------

/** Listens, and falls back to typing. Resolves with null if the user cancels. */
async function getQuestion(timings) {
  let problem;
  try {
    setState("listening");
    const startedAt = performance.now();
    const heard = await speechToText.listen((text) => show("question", text));
    if (heard) {
      timings.speech = performance.now() - startedAt;
      return heard;
    }
    problem = "I didn't hear anything.";
  } catch (error) {
    if (!(error instanceof SpeechError)) throw error;
    problem = error.message;
  }
  show("error", `${problem} You can type your question instead.`);
  const typed = await typeQuestion();
  show("error", "");
  return typed;
}

let finishTyping = null;

function typeQuestion() {
  setState("typing");
  $("typed").value = "";
  $("typed").focus();
  return new Promise((resolve) => (finishTyping = resolve));
}

async function askQuestion() {
  const run = { abort: new AbortController(), silenced: false };
  current = run;
  const isCurrent = () => current === run;
  const timings = {};

  for (const id of ["error", "question", "answer", "timings"]) show(id, "");
  $("result").hidden = true;
  $("thumbnail").hidden = mode === "friday";
  $("answer").classList.remove("small");
  hud.clear();

  try {
    if (!cameraIsLive()) {
      await startCamera();
      return; // Let the user aim first; the next tap asks.
    }
    if (camera.paused) await playCamera();

    const photo = captureFrame();
    const friday = mode === "friday";
    if (friday) hud.scan(photo); // Marks the objects in the live picture, so no thumbnail.
    // Handled here too, so a failure while listening isn't an unhandled rejection.
    photo.jpeg.then((jpeg) => isCurrent() && !friday && showThumbnail(jpeg)).catch(() => {});

    let question = QUESTIONS[mode];
    let micReleased = Promise.resolve();
    if (mode === "ask") {
      question = await getQuestion(timings);
      micReleased = speechToText.released();
      if (!question) {
        $("result").hidden = true;
        return;
      }
      show("question", question);
    }
    const askedAt = performance.now();
    showTimings(timings);
    setState("thinking");

    const splitter = createSentenceSplitter();
    const speaking = [];
    const speak = (sentence) => {
      if (run.silenced || !isCurrent()) return;
      setState("speaking");
      const spoken = micReleased.then(() => {
        if (run.silenced || !isCurrent()) return;
        return textToSpeech.speak(sentence, () => {
          if (timings.firstAudio !== undefined || !isCurrent()) return;
          timings.firstAudio = performance.now() - askedAt;
          showTimings(timings);
        });
      });
      // A voice problem shouldn't hide the answer, so report it and carry on.
      speaking.push(spoken.catch((error) => isCurrent() && showError(error)));
    };

    const onEvent = (event) => {
      if (!isCurrent()) return;
      if (event.type === "object") hud.lock(event);
      else show("error", event.message);
    };

    let answer = "";
    try {
      const { signal } = run.abort;
      for await (const text of streamAnswer(await photo.jpeg, question, { friday, signal, onEvent })) {
        answer += text;
        if (!isCurrent()) continue; // Keep reading, to remember the whole turn.
        if (timings.firstToken === undefined) {
          timings.firstToken = performance.now() - askedAt;
          showTimings(timings);
        }
        $("result").hidden = false;
        show("answer", answer);
        splitter.push(text).forEach(speak);
      }
      splitter.flush().forEach(speak);
      history.add(question, answer);
    } catch (error) {
      if (isCurrent()) hud.clear();
      if (isCurrent() && !run.abort.signal.aborted) showError(error);
    }
    if (isCurrent()) hud.endScan();
    await Promise.all(speaking);
  } catch (error) {
    if (isCurrent()) showError(error);
  } finally {
    if (isCurrent()) {
      setState("idle");
      // Gives the display its room back.
      if (mode === "friday") $("answer").classList.add("small");
      if (camera.srcObject && camera.paused) camera.play().catch(() => {});
    }
  }
}

button.addEventListener("click", () => {
  if (state === "idle") {
    // Must come first and without waiting: iOS only allows this inside the tap itself.
    textToSpeech.unlock();
    askQuestion();
  } else if (state === "listening") {
    speechToText.finish();
  } else if (state === "typing") {
    finishTyping(null);
  } else if (state === "thinking") {
    current.abort.abort();
  } else if (state === "speaking") {
    // Only the audio stops. The rest of the text still arrives on screen.
    current.silenced = true;
    textToSpeech.stop();
    setState("idle");
  }
});

$("answer").addEventListener("click", () => {
  if (mode === "friday" && state === "idle") $("answer").classList.toggle("small");
});

$("type-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const typed = $("typed").value.trim();
  if (!typed) return;
  $("typed").blur(); // Closes the keyboard.
  finishTyping(typed);
});

$("modes").addEventListener("change", (event) => {
  mode = event.target.value;
  localStorage.setItem(MODE_KEY, mode);
  document.body.dataset.mode = mode;
  $("answer").classList.remove("small");
  hud.clear();
  setState("idle");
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

document.querySelector(`#modes input[value="${mode}"]`).checked = true;
document.body.dataset.mode = mode;
setState("idle");

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && camera.srcObject) wakeCamera().catch(showError);
});

if (token) {
  startCamera()
    .then(() => callApi("/api/check"))
    .catch(showError);
} else {
  openTokenDialog();
}
