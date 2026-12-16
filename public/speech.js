// Speech in and out. The app only uses the two interfaces below, so a version that
// calls the server can replace either browser version without touching app.js.

/**
 * @typedef {object} SpeechToText
 * @property {(onPartial: (text: string) => void) => Promise<string>} listen
 *   Resolves with what was said, or "" if nothing was. Rejects with a SpeechError.
 * @property {() => void} finish Stops listening now and uses what was heard so far.
 * @property {() => Promise<void>} released
 *   Resolves once the microphone is free. iPhones speak badly or not at all before that.
 */

/**
 * @typedef {object} TextToSpeech
 * @property {() => void} unlock Call this directly inside a tap handler, before any speak().
 * @property {(text: string, onStart?: () => void) => Promise<void>} speak
 *   Queues text. Resolves when it was spoken or stopped. Rejects with a SpeechError.
 * @property {() => void} stop Silences current and queued speech.
 */

/** An error whose message can be shown to the user. */
export class SpeechError extends Error {}

const NO_SPEECH_MS = 7_000;
const PAUSE_MS = 1_800;
const MAX_LISTEN_MS = 20_000;
/** How long finish() waits for a final result: briefly for the last word, longer if there's nothing yet. */
const LAST_WORD_MS = 300;
const FIRST_WORD_MS = 1_000;
const RELEASE_MS = 1_000;

const LISTEN_ERRORS = {
  "not-allowed": "Microphone or speech recognition access is blocked for this site.",
  "service-not-allowed":
    "Speech recognition is turned off. On iPhone, turn on Dictation in Settings > General > Keyboard. On Android, check that the Google app is enabled.",
  "audio-capture": "No working microphone was found. Another app may be using it.",
  network: "Speech recognition needs an internet connection.",
};

/** @param {string} lang @returns {SpeechToText} */
export function createBrowserSpeechToText(lang) {
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  let finishActive = null;
  let released = Promise.resolve();

  return {
    listen(onPartial) {
      return new Promise((resolve, reject) => {
        if (!Recognition) {
          reject(new SpeechError("This browser has no speech recognition."));
          return;
        }

        const recognition = new Recognition();
        recognition.lang = lang;
        recognition.interimResults = true;
        let heard = "";
        let finishing = false;
        let settled = false;
        let ended = false;
        let quiet; // Runs out when nobody has spoken for a while.
        let limit;
        let lastWait;

        let markReleased;
        released = new Promise((done) => (markReleased = done));

        // Safari may never send a final result or an "end" event, so nothing here relies on them.
        const settle = (failure) => {
          if (settled) return;
          settled = true;
          for (const timer of [quiet, limit, lastWait]) clearTimeout(timer);
          finishActive = null;
          if (!ended) {
            recognition.abort();
            setTimeout(markReleased, RELEASE_MS);
          }
          if (failure) reject(failure);
          else resolve(heard);
        };

        const finish = () => {
          if (finishing || settled) return;
          finishing = true;
          recognition.stop();
          lastWait = setTimeout(() => settle(), heard ? LAST_WORD_MS : FIRST_WORD_MS);
        };

        // Not started earlier, because the permission prompts come first.
        recognition.onstart = () => {
          if (settled || finishing) return;
          quiet = setTimeout(finish, NO_SPEECH_MS);
          limit = setTimeout(finish, MAX_LISTEN_MS);
        };
        recognition.onresult = (event) => {
          if (settled) return;
          const results = Array.from(event.results);
          heard = results
            .map((result) => result[0].transcript.trim())
            .join(" ")
            .trim();
          onPartial(heard);
          if (finishing) {
            if (heard && results.at(-1)?.isFinal) settle();
            return;
          }
          clearTimeout(quiet);
          quiet = setTimeout(finish, PAUSE_MS);
        };
        recognition.onerror = (event) => {
          // Silence isn't a failure, and words that were already heard are still good.
          if (heard || event.error === "no-speech" || event.error === "aborted") settle();
          else {
            const reason = LISTEN_ERRORS[event.error] ?? "Speech recognition failed.";
            settle(new SpeechError(`${reason} (${event.error})`));
          }
        };
        recognition.onend = () => {
          ended = true;
          markReleased();
          settle();
        };

        finishActive = finish;
        try {
          recognition.start();
        } catch (error) {
          settle(new SpeechError(`Speech recognition didn't start (${error.name}: ${error.message}).`));
        }
      });
    },

    finish() {
      finishActive?.();
    },

    released: () => released,
  };
}

/** @param {string} lang @returns {TextToSpeech} */
export function createBrowserTextToSpeech(lang) {
  const synth = window.speechSynthesis;
  // Chrome can drop the events of an utterance that nothing refers to any more.
  const queued = new Set();
  synth?.getVoices(); // Starts loading the voices, so the first answer isn't delayed.
  let unlocked = false;
  let unlocking = null;

  return {
    unlock() {
      if (!synth) return;
      synth.resume(); // iOS can leave speech paused after the app was in the background.
      if (unlocked) return;
      unlocked = true;
      // iOS ignores speech until some was started by a tap. A silent space is enough.
      unlocking = new SpeechSynthesisUtterance(" ");
      unlocking.volume = 0;
      unlocking.onend = unlocking.onerror = () => (unlocking = null);
      synth.speak(unlocking);
    },

    speak(text, onStart) {
      return new Promise((resolve, reject) => {
        if (!synth) {
          reject(new SpeechError("This browser can't speak. The answer is on screen."));
          return;
        }

        if (unlocking) {
          // It should have ended long ago. Don't let it hold up the answer.
          unlocking = null;
          synth.cancel();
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
              reject(new SpeechError(`The phone couldn't speak the answer (${event.error}).`)),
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

/** 50 ms of silence, as a WAV file. */
const SILENCE =
  "data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACA" +
  "gICA".repeat(133);

/**
 * Plays audio made by the server, and uses another voice whenever that fails.
 * @param {{
 *   fetchSpeech: (text: string, signal: AbortSignal) => Promise<Blob | null>,
 *   fallback: TextToSpeech,
 *   onProblem: (error: Error) => void,
 * }} options fetchSpeech resolves with null if the server has no voice.
 * @returns {TextToSpeech}
 */
export function createServerTextToSpeech({ fetchSpeech, fallback, onProblem }) {
  // One element for everything: iOS only lets an element play by itself after a tap started it.
  const audio = new Audio();
  let unlocked = false;
  let useFallback = false;
  let serverHasVoice = true;
  let queue = Promise.resolve();
  let batch = new AbortController();
  let endCurrent = null;

  async function play(mp3, onStart) {
    const url = URL.createObjectURL(mp3);
    try {
      await new Promise((resolve, reject) => {
        endCurrent = resolve;
        audio.onplaying = () => onStart?.();
        audio.onended = resolve;
        audio.onerror = () => reject(new Error(audio.error?.message || "The audio can't be played."));
        audio.src = url;
        audio.play().catch(reject);
      });
    } finally {
      audio.onplaying = audio.onended = audio.onerror = endCurrent = null;
      URL.revokeObjectURL(url);
    }
  }

  return {
    unlock() {
      fallback.unlock();
      useFallback = false; // A new answer gets a new chance.
      if (unlocked) return;
      audio.src = SILENCE;
      audio.play().then(
        () => (unlocked = true),
        () => {}, // Tried again on the next tap.
      );
    },

    speak(text, onStart) {
      const { signal } = batch;
      // Fetched right away, so the next sentence is ready when this one ends.
      const fetching = serverHasVoice && !useFallback ? fetchSpeech(text, signal) : null;
      fetching?.catch(() => {}); // Handled below, when it's this sentence's turn.

      const turn = queue.then(async () => {
        if (signal.aborted) return;
        if (fetching && !useFallback) {
          try {
            const mp3 = await fetching;
            if (signal.aborted) return;
            if (mp3) {
              await play(mp3, onStart);
              return;
            }
            serverHasVoice = false;
          } catch (error) {
            if (signal.aborted) return;
            useFallback = true; // Keeps one voice for the rest of the answer.
            onProblem(error);
          }
        }
        await fallback.speak(text, onStart);
      });
      queue = turn.catch(() => {});
      return turn;
    },

    stop() {
      batch.abort();
      batch = new AbortController();
      queue = Promise.resolve();
      audio.pause();
      endCurrent?.();
      fallback.stop();
    },
  };
}
