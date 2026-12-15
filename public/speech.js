// Speech in and out. The app only uses the two interfaces below, so a version that
// calls the server can replace either browser version without touching app.js.

/**
 * @typedef {object} SpeechToText
 * @property {(onPartial: (text: string) => void) => Promise<string>} listen
 *   Resolves with what was said, or "" if nothing was. Rejects with a SpeechError.
 * @property {() => void} finish Stops listening now and uses what was heard so far.
 */

/**
 * @typedef {object} TextToSpeech
 * @property {(text: string, onStart?: () => void) => Promise<void>} speak
 *   Queues text. Resolves when it was spoken or stopped. Rejects with a SpeechError.
 * @property {() => void} stop Silences current and queued speech.
 */

/** An error whose message can be shown to the user. */
export class SpeechError extends Error {}

const NO_SPEECH_MS = 7_000;
const MAX_LISTEN_MS = 20_000;

const LISTEN_ERRORS = {
  "not-allowed":
    "Microphone access is blocked. Tap the icon next to the web address, open Permissions, allow Microphone, then try again.",
  "service-not-allowed":
    "Speech recognition is turned off on this phone. Check that the Google app is enabled and may use the microphone.",
  "audio-capture": "No working microphone was found. Another app may be using it.",
  network: "Speech recognition needs an internet connection. Check the phone's connection.",
};

/** @param {string} lang @returns {SpeechToText} */
export function createBrowserSpeechToText(lang) {
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  let active = null;

  return {
    listen(onPartial) {
      return new Promise((resolve, reject) => {
        if (!Recognition) {
          reject(new SpeechError("This browser can't recognise speech. Please use Chrome."));
          return;
        }

        const recognition = new Recognition();
        recognition.lang = lang;
        recognition.interimResults = true;
        let heard = "";
        let failure = null;

        const silence = setTimeout(() => recognition.stop(), NO_SPEECH_MS);
        const limit = setTimeout(() => recognition.stop(), MAX_LISTEN_MS);

        recognition.onresult = (event) => {
          clearTimeout(silence);
          heard = Array.from(event.results, (result) => result[0].transcript).join(" ").trim();
          onPartial(heard);
        };
        recognition.onerror = (event) => {
          // Silence is fine: the app falls back to a default question.
          if (event.error === "no-speech" || event.error === "aborted") return;
          failure = new SpeechError(
            LISTEN_ERRORS[event.error] ?? `Speech recognition failed (${event.error}).`,
          );
        };
        // Always fires last, after a result, an error or stop().
        recognition.onend = () => {
          clearTimeout(silence);
          clearTimeout(limit);
          active = null;
          if (failure) reject(failure);
          else resolve(heard);
        };

        active = recognition;
        recognition.start();
      });
    },

    finish() {
      active?.stop();
    },
  };
}

/** @param {string} lang @returns {TextToSpeech} */
export function createBrowserTextToSpeech(lang) {
  const synth = window.speechSynthesis;
  // Chrome can drop the events of an utterance that nothing refers to any more.
  const queued = new Set();
  synth?.getVoices(); // Starts loading the voices, so the first answer isn't delayed.

  return {
    speak(text, onStart) {
      return new Promise((resolve, reject) => {
        if (!synth) {
          reject(new SpeechError("This browser can't speak. The answer is on screen."));
          return;
        }

        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = lang;
        const settle = (finish) => {
          queued.delete(entry);
          finish();
        };
        const entry = { utterance, stop: () => settle(resolve) };

        utterance.onstart = () => onStart?.();
        utterance.onend = () => settle(resolve);
        utterance.onerror = (event) => {
          if (event.error === "canceled" || event.error === "interrupted") settle(resolve);
          else {
            settle(() =>
              reject(new SpeechError("The phone couldn't speak the answer. Check its text-to-speech settings.")),
            );
          }
        };

        queued.add(entry);
        synth.speak(utterance);
      });
    },

    stop() {
      synth?.cancel();
      // Don't rely on cancel() firing an event for every utterance.
      for (const entry of [...queued]) entry.stop();
    },
  };
}
