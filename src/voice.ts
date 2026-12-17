import { type Speak, SpeakError } from "./elevenlabs.ts";
import type { Limit } from "./limits.ts";

/** ElevenLabs normally replies within half a second. After this, the phone's own voice is faster. */
const REPLY_TIMEOUT_MS = 3_000;
const TOTAL_TIMEOUT_MS = 10_000;
const KEEP_PREPARED_MS = 30_000;

/** Makes MP3s, and can start on a sentence before the client asks for it. */
export class Voice {
  #speak: Speak;
  #dailyCharacters: Limit;
  #prepared = new Map<string, Promise<Buffer>>();

  constructor(speak: Speak, dailyCharacters: Limit) {
    this.#speak = speak;
    this.#dailyCharacters = dailyCharacters;
  }

  /** Starts making the MP3 now, so get() has a head start. */
  prepare(sessionId: string, text: string): void {
    const key = keyFor(sessionId, text);
    if (this.#prepared.has(key)) return;
    const mp3 = this.#make(text);
    mp3.catch(() => {}); // Reported by get(), if the client wants it.
    this.#prepared.set(key, mp3);
    setTimeout(() => {
      if (this.#prepared.get(key) === mp3) this.#prepared.delete(key);
    }, KEEP_PREPARED_MS).unref();
  }

  /** Rejects with a SpeakError. */
  get(sessionId: string, text: string): Promise<Buffer> {
    const key = keyFor(sessionId, text);
    const mp3 = this.#prepared.get(key) ?? this.#make(text);
    this.#prepared.delete(key); // Used once, so a failure isn't repeated in the next answer.
    return mp3;
  }

  async #make(text: string): Promise<Buffer> {
    let allowed: boolean;
    try {
      allowed = await this.#dailyCharacters.take(text.length);
    } catch (error) {
      throw new SpeakError((error as Error).message, { cause: error });
    }
    if (!allowed) throw new SpeakError("Today's limit for the ElevenLabs voice is used up.");

    const noReply = new AbortController();
    const timer = setTimeout(() => noReply.abort(), REPLY_TIMEOUT_MS);
    const signal = AbortSignal.any([noReply.signal, AbortSignal.timeout(TOTAL_TIMEOUT_MS)]);
    try {
      const mp3 = await this.#speak(text, signal);
      clearTimeout(timer);
      return Buffer.from(await new Response(mp3).arrayBuffer());
    } catch (error) {
      if (error instanceof SpeakError) throw error;
      throw new SpeakError(`The voice from ElevenLabs was cut off (${(error as Error).message}).`);
    } finally {
      clearTimeout(timer);
    }
  }
}

const keyFor = (sessionId: string, text: string) => JSON.stringify([sessionId, text]);
