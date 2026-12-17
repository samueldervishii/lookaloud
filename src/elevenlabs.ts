/** Turns text into a stream of MP3 bytes. */
export type Speak = (text: string, signal: AbortSignal) => Promise<ReadableStream<Uint8Array>>;

/** An error whose message is safe and useful to show to the user. */
export class SpeakError extends Error {}

export interface ElevenLabsOptions {
  apiKey: string;
  voiceId: string;
  model: string;
  /** Only used by tests. */
  baseURL?: string;
}

const HINTS: Record<number, string> = {
  401: "ElevenLabs rejected the API key or the account is out of credits.",
  402: "ElevenLabs needs a paid plan for this voice.",
  404: "ElevenLabs doesn't know that voice. Check ELEVENLABS_VOICE_ID on the server.",
  429: "ElevenLabs is getting too many requests.",
};

export function createElevenLabs(options: ElevenLabsOptions): Speak {
  const { apiKey, voiceId, model, baseURL = "https://api.elevenlabs.io" } = options;
  const url = `${baseURL}/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_64`;

  return async function speak(text, signal) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "content-type": "application/json" },
        body: JSON.stringify({ text, model_id: model }),
        signal,
      });
    } catch (error) {
      const reason = signal.aborted ? "it took too long" : String((error as Error).message);
      throw new SpeakError(`The server can't reach ElevenLabs (${reason}).`);
    }
    if (!response.ok || !response.body) {
      const hint = HINTS[response.status] ?? "ElevenLabs couldn't speak the answer.";
      throw new SpeakError(`${hint} (${response.status}: ${await readReason(response)})`);
    }
    return response.body;
  };
}

/** "detail" is a string, an object with a message, or a list of validation errors. */
async function readReason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
  const detail = Array.isArray(body?.detail) ? body.detail[0] : body?.detail;
  if (typeof detail === "string") return detail;
  return detail?.message ?? detail?.msg ?? (response.statusText || "no reason given");
}
