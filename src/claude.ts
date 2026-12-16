import Anthropic from "@anthropic-ai/sdk";

export interface Turn {
  question: string;
  answer: string;
}

export interface AskInput {
  jpeg: Buffer;
  question: string;
  history: Turn[];
  signal: AbortSignal;
}

/** Streams the answer as text chunks. */
export type Ask = (input: AskInput) => AsyncIterable<string>;

/** An error whose message is safe and useful to show to the user. */
export class AskError extends Error {}

export interface ClaudeOptions {
  apiKey: string;
  model: string;
  /** Empty string leaves the setting out, for models that don't support it. */
  effort: string;
  /** Only used by tests. */
  baseURL?: string;
}

const SYSTEM_PROMPT = `You are the voice of a pair of smart glasses. The photo shows what the user is looking at right now, and your reply is read aloud to them.

Answer in 1-2 short, natural spoken sentences, ideally under 25 words in total. Give the main thing the user wants to know and leave out minor details; they can ask a follow-up for more. If they ask you to read something or want more detail, you can go a little longer.
Use plain text only: no markdown, lists, emoji or symbols that sound odd when read aloud.
If the photo is too dark, blurry or cropped to answer reliably, say so instead of guessing.

Only the newest message includes a photo. Earlier turns are kept as text, and their photos are gone. The user may have moved or turned since then, so describe only what is visible in the newest photo. Use earlier turns to understand follow-up questions, never as evidence of what is in view now.`;

export function createClaude(options: ClaudeOptions): Ask {
  const client = new Anthropic({ apiKey: options.apiKey, baseURL: options.baseURL });

  return async function* ask({ jpeg, question, history, signal }) {
    const messages: Anthropic.MessageParam[] = history.flatMap((turn): Anthropic.MessageParam[] => [
      { role: "user", content: turn.question },
      { role: "assistant", content: turn.answer },
    ]);
    messages.push({
      role: "user",
      content: [
        {
          type: "image",
          source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") },
        },
        { type: "text", text: question },
      ],
    });

    const stream = client.messages.stream(
      {
        model: options.model,
        // The answer is short, but the model's thinking counts towards this too.
        max_tokens: 2048,
        system: SYSTEM_PROMPT,
        messages,
        ...(options.effort && {
          output_config: { effort: options.effort as Anthropic.OutputConfig["effort"] },
        }),
      },
      { signal },
    );

    let gotText = false;
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        gotText = true;
        yield event.delta.text;
      }
    }

    const { stop_reason } = await stream.finalMessage();
    if (stop_reason === "refusal") throw new AskError("Claude declined to answer that one.");
    if (!gotText) throw new AskError("Claude sent back an empty answer. Please try again.");
  };
}

/** Turns any failure into a message for the user, who is always someone with the access token. */
export function describeError(error: unknown): string {
  if (error instanceof AskError) return error.message;
  if (error instanceof Anthropic.APIConnectionError) {
    return `The server can't reach Claude. Check its internet connection. (${error.message})`;
  }
  if (error instanceof Anthropic.APIError) {
    const body = error.error as { error?: { message?: string } } | undefined;
    const reason = body?.error?.message ?? error.message;
    return `${hint(error)} (${error.status ? `${error.status}: ` : ""}${reason})`;
  }
  return `Something went wrong on the server: ${error instanceof Error ? error.message : error}`;
}

function hint(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) {
    return "Claude rejected the API key. Check ANTHROPIC_API_KEY in .env and restart the server.";
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return "This API key isn't allowed to use that model.";
  }
  if (error instanceof Anthropic.NotFoundError) {
    return "Claude doesn't know that model. Check MODEL in .env.";
  }
  if (error instanceof Anthropic.RateLimitError) {
    return "Claude's rate limit was reached. Wait a moment and try again.";
  }
  if (error instanceof Anthropic.BadRequestError) return "Claude rejected the request.";
  return "Claude is having trouble right now. Please try again.";
}
