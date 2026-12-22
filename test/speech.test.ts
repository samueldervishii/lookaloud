import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

/** A SpeechRecognition that does nothing by itself, like Safari on a bad day. */
class FakeRecognition {
  static last: FakeRecognition;
  calls: string[] = [];
  onstart?: () => void;
  onresult?: (event: unknown) => void;
  onerror?: (event: unknown) => void;
  onend?: () => void;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.calls.push("start");
  }
  stop() {
    this.calls.push("stop");
  }
  abort() {
    this.calls.push("abort");
  }
  hear(transcript: string, isFinal = false) {
    this.onresult?.({ results: [Object.assign([{ transcript }], { isFinal })] });
  }
}

const fakeWindow: Record<string, unknown> = {};
Object.assign(globalThis, { window: fakeWindow });
const { createBrowserSpeechToText, createBrowserTextToSpeech } = await import("../public/speech.js");

beforeEach((t) => {
  for (const key of Object.keys(fakeWindow)) delete fakeWindow[key];
  fakeWindow.webkitSpeechRecognition = FakeRecognition;
  (t as any).mock.timers.enable({ apis: ["setTimeout"] });
});

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("a second tap sends the partial text when no final result or end event comes", async (t) => {
  const stt = createBrowserSpeechToText("en-US");
  const heard = stt.listen(() => {});
  const recognition = FakeRecognition.last;
  recognition.onstart!();
  recognition.hear("what is this");
  stt.finish();
  t.mock.timers.tick(300);
  assert.equal(await heard, "what is this");
  assert.deepEqual(recognition.calls, ["start", "stop", "abort"]);
});

test("a final result after the second tap sends at once, with the last word", async () => {
  const stt = createBrowserSpeechToText("en-US");
  const heard = stt.listen(() => {});
  FakeRecognition.last.onstart!();
  FakeRecognition.last.hear("what is");
  stt.finish();
  FakeRecognition.last.hear("what is this", true);
  assert.equal(await heard, "what is this");
});

test("stops by itself after a pause, even if the browser doesn't", async (t) => {
  const stt = createBrowserSpeechToText("en-US");
  const heard = stt.listen(() => {});
  FakeRecognition.last.onstart!();
  FakeRecognition.last.hear("read the sign");
  t.mock.timers.tick(1_800);
  t.mock.timers.tick(300);
  assert.equal(await heard, "read the sign");
});

test("waiting for the permission prompt doesn't count as silence", async (t) => {
  const stt = createBrowserSpeechToText("en-US");
  const heard = stt.listen(() => {});
  t.mock.timers.tick(60_000);
  assert.deepEqual(FakeRecognition.last.calls, ["start"]);
  FakeRecognition.last.onstart!();
  t.mock.timers.tick(7_000);
  t.mock.timers.tick(1_000);
  assert.equal(await heard, "");
});

test("the microphone counts as released on end, or after a second without one", async (t) => {
  const stt = createBrowserSpeechToText("en-US");
  for (const sendsEnd of [true, false]) {
    const heard = stt.listen(() => {});
    FakeRecognition.last.hear("hi");
    stt.finish();
    t.mock.timers.tick(300);
    await heard;
    let free = false;
    stt.released().then(() => (free = true));
    await flush();
    assert.equal(free, false);
    if (sendsEnd) FakeRecognition.last.onend!();
    else t.mock.timers.tick(1_000);
    await flush();
    assert.equal(free, true);
  }
});

test("reports a blocked microphone and a missing recogniser", async () => {
  const heard = createBrowserSpeechToText("en-US").listen(() => {});
  FakeRecognition.last.onerror!({ error: "not-allowed" });
  await assert.rejects(heard, /blocked.*\(not-allowed\)/);

  delete fakeWindow.webkitSpeechRecognition;
  await assert.rejects(
    createBrowserSpeechToText("en-US").listen(() => {}),
    /no speech recognition/,
  );
});

test("unlock starts one silent utterance, and never holds up the answer", () => {
  const log: string[] = [];
  Object.assign(globalThis, {
    SpeechSynthesisUtterance: class {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    },
  });
  fakeWindow.speechSynthesis = {
    getVoices: () => [],
    resume: () => {},
    cancel: () => log.push("cancel"),
    speak: (utterance: { text: string }) => log.push(utterance.text),
  };
  const tts = createBrowserTextToSpeech("en-US");
  tts.unlock();
  tts.unlock();
  tts.speak("A mug.");
  tts.speak("It's red.");
  assert.deepEqual(log, [" ", "cancel", "A mug.", "It's red."]);
});
