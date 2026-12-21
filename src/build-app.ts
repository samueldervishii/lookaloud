import { createHash, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyError, type FastifyRequest } from "fastify";
import { type Ask, describeError, type Turn } from "./claude.ts";
import { type Speak, SpeakError } from "./elevenlabs.ts";
import { History } from "./history.ts";
import type { Locate, SeenObject } from "./locate.ts";
import { DailyLimit, type Limit, SharedDailyLimit, sharedRateLimitStore, visitorKey } from "./limits.ts";
import { type Redis, RedisError } from "./redis.ts";
import { Voice } from "./voice.ts";
import { MAX_ANSWER_CHARS, MAX_TURNS } from "../public/history.js";
import { createSentenceSplitter } from "../public/sentences.js";

const DEFAULT_QUESTION = "What am I looking at?";
/** The app's photos stay under 0.7 MB. 200 a day of this size fit in Vercel's free 10 GB a month. */
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_QUESTION_CHARS = 500;
/** Room for the earlier turns, also in scripts that need 3 bytes per character. */
const MAX_FIELD_BYTES = 80 * 1024;
const ANSWER_TIMEOUT_MS = 45_000;
const MAX_SPEECH_CHARS = 1000;
/** Most answers are about 150 characters, so this leaves room for longer ones. */
const SPEECH_CHARS_PER_QUESTION = 300;
/** Answers are spoken one sentence at a time, so speech needs more requests than questions. */
const SPEECH_REQUESTS_PER_QUESTION = 4;

/**
 * The page may only load its own files and talk to its own server.
 * vercel.json repeats these for anything Vercel answers without this server. A test compares them.
 */
export const SECURITY_HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
    "img-src 'self' blob: data:; media-src 'self' blob: data:; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "permissions-policy": "camera=(self), microphone=(self), geolocation=()",
  "referrer-policy": "no-referrer",
  "strict-transport-security": "max-age=31536000",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  // Also stops Safari from holding back the first bytes of an answer to guess its type.
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
};

/**
 * Lab mode runs MediaPipe's hand tracking, which is WebAssembly, so its page may compile that.
 * Only this page: the other modes don't need it.
 */
export const LAB_WORKER = "/lab/tracker-worker.js";
export const LAB_CSP = SECURITY_HEADERS["content-security-policy"].replace(
  "script-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
);

export interface AppOptions {
  accessToken: string;
  ask: Ask;
  /** Marks objects in Friday mode. */
  locate?: Locate;
  /** Leave out to let clients use their own voice. */
  speak?: Speak;
  /** Called when a question starts to arrive, to open connections before they're needed. */
  warmUp?: () => void;
  /** Keeps the limits, for when several copies of the server run. Left out, memory does. */
  redis?: Redis;
  /** Believes Vercel about who the visitor is. */
  onVercel?: boolean;
  requestsPerMinute?: number;
  /** For all visitors together. */
  questionsPerDay?: number;
  logger?: boolean;
}

/** One line of the /api/ask response. */
type AskEvent =
  | { type: "text"; text: string }
  | { type: "text_done" }
  | ({ type: "object" } & SeenObject)
  | { type: "warning"; message: string }
  | { type: "done" }
  | { type: "error"; message: string };

export async function buildApp(options: AppOptions) {
  const { accessToken, ask, locate, speak, warmUp, redis, onVercel = false, logger = false } = options;
  const { requestsPerMinute = 20, questionsPerDay = 200 } = options;
  const history = new History();
  const dailyLimit = (name: string, max: number): Limit =>
    redis ? new SharedDailyLimit(redis, name, max) : new DailyLimit(max);
  const dailyQuestions = dailyLimit("questions", questionsPerDay);
  const voice =
    speak && new Voice(speak, dailyLimit("voice", questionsPerDay * SPEECH_CHARS_PER_QUESTION));

  // The rate limit must count each real visitor separately, so it needs X-Forwarded-For.
  // ngrok connects from this machine. Vercel replaces any header that a visitor made up.
  const app = Fastify({ logger, trustProxy: onVercel || "loopback" });

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    const safe = status < 500 || error instanceof RedisError;
    const message = safe ? error.message : "Something went wrong on the server.";
    return reply.code(status).send({ error: message });
  });

  app.addHook("onRequest", async (_request, reply) => {
    reply.headers(SECURITY_HEADERS);
  });

  await app.register(fastifyStatic, {
    root: fileURLToPath(new URL("../public", import.meta.url)),
  });

  // The hologram. Everything it does happens on the phone, so it needs no token.
  app.get("/lab", async (_request, reply) => {
    return reply.header("content-security-policy", LAB_CSP).sendFile("lab/index.html");
  });
  // A worker follows the CSP of its own script, and this one runs the hand tracking's WebAssembly.
  app.get(LAB_WORKER, async (_request, reply) => {
    return reply.header("content-security-policy", LAB_CSP).sendFile("lab/tracker-worker.js");
  });

  await app.register(
    async (api) => {
      // The rate limit runs in onRequest, before the token check, so wrong guesses count too.
      await api.register(rateLimit, {
        max: requestsPerMinute,
        timeWindow: "1 minute",
        keyGenerator: (request) => visitorKey(request.ip),
        ...(redis && { store: sharedRateLimitStore(redis) }),
      });
      await api.register(multipart, {
        limits: { files: 1, fileSize: MAX_IMAGE_BYTES, fields: 5, fieldSize: MAX_FIELD_BYTES },
      });

      // preParsing runs before the body is read, so strangers can't make us buffer uploads.
      api.addHook("preParsing", async (request) => {
        if (!hasToken(request, accessToken)) throw httpError(401, "Wrong or missing access token.");
        if (request.routeOptions.url === "/api/ask") warmUp?.();
      });

      /** Lets a client test its token. */
      api.get("/check", async (_request, reply) => reply.code(204).send());

      api.post("/ask", async (request, reply) => {
        const { jpeg, question, turns, wantsVoice, friday } = await readQuestion(request);
        const sessionId = sessionOf(request);
        // A Friday scan asks Claude twice: for the words and for the objects.
        if (!(await dailyQuestions.take(friday ? 2 : 1))) {
          throw httpError(429, `Today's limit of ${questionsPerDay} questions is used up.`);
        }

        const disconnected = new AbortController();
        reply.raw.on("close", () => disconnected.abort());
        const signal = AbortSignal.any([
          disconnected.signal,
          AbortSignal.timeout(ANSWER_TIMEOUT_MS),
        ]);

        async function* answerEvents(): AsyncGenerator<AskEvent> {
          let answer = "";
          const splitter = createSentenceSplitter();
          const prepare = (sentence: string) => {
            if (wantsVoice) voice?.prepare(sessionId, sentence);
          };
          const earlier = turns ?? history.get(sessionId);
          for await (const text of ask({ jpeg, question, history: earlier, friday, signal })) {
            answer += text;
            splitter.push(text).forEach(prepare);
            yield { type: "text", text };
          }
          splitter.flush().forEach(prepare);
          if (!turns) history.add(sessionId, { question, answer });
          // Objects may still follow, and the last sentence shouldn't wait for them.
          if (friday) yield { type: "text_done" };
        }

        async function* objectEvents(): AsyncGenerator<AskEvent> {
          if (!friday || !locate) return;
          try {
            for await (const object of locate(jpeg, signal)) yield { type: "object", ...object };
          } catch (error) {
            if (signal.aborted) return;
            request.log.error(error);
            yield { type: "warning", message: `Couldn't mark the objects. ${describeError(error)}` };
          }
        }

        async function* events(): AsyncGenerator<AskEvent> {
          try {
            yield* merge(answerEvents(), objectEvents());
            yield { type: "done" };
          } catch (error) {
            if (disconnected.signal.aborted) return;
            request.log.error(error);
            yield {
              type: "error",
              message: signal.aborted
                ? "Claude took too long to answer. Please try again."
                : describeError(error),
            };
          }
        }

        return reply
          .type("application/x-ndjson; charset=utf-8")
          .header("cache-control", "no-store")
          .send(Readable.from(toLines(events())));
      });

      /** JSON {"text"} in, MP3 out. */
      api.post(
        "/speak",
        {
          bodyLimit: 16 * 1024,
          config: {
            rateLimit: {
              max: requestsPerMinute * SPEECH_REQUESTS_PER_QUESTION,
              timeWindow: "1 minute",
            },
          },
        },
        async (request, reply) => {
          if (!voice) return reply.code(501).send({ error: "ElevenLabs isn't set up." });

          const text = (request.body as { text?: unknown } | null)?.text;
          if (typeof text !== "string" || !text.trim()) throw httpError(400, 'Missing the "text".');
          if (text.length > MAX_SPEECH_CHARS) {
            throw httpError(400, `The text is longer than ${MAX_SPEECH_CHARS} characters.`);
          }

          try {
            const mp3 = await voice.get(sessionOf(request), text.trim());
            return reply.type("audio/mpeg").header("cache-control", "no-store").send(mp3);
          } catch (error) {
            if (!(error instanceof SpeakError)) throw error;
            request.log.error(error);
            return reply.code(502).send({ error: error.message });
          }
        },
      );

      // A real route rather than a 404 handler, so unknown paths are rate limited as well.
      api.all("/*", async () => {
        throw httpError(404, "Not found.");
      });
    },
    { prefix: "/api" },
  );

  return app;
}

async function readQuestion(request: FastifyRequest) {
  let jpeg: Buffer | undefined;
  let question = "";
  let historyField: string | undefined;
  let wantsVoice = false;
  let friday = false;

  // Validate only after the loop: leaving it early keeps the rest of the upload unread,
  // which blocks the connection for the client's next request.
  for await (const part of request.parts()) {
    if (part.type === "file") {
      const data = await part.toBuffer(); // Throws a 413 above MAX_IMAGE_BYTES.
      if (part.fieldname === "image") jpeg = data;
    } else if (part.fieldname === "question") {
      question = String(part.value).trim();
    } else if (part.fieldname === "history") {
      historyField = String(part.value);
    } else if (part.fieldname === "voice") {
      wantsVoice = part.value === "1";
    } else if (part.fieldname === "mode") {
      friday = part.value === "friday";
    }
  }

  if (question.length > MAX_QUESTION_CHARS) {
    throw httpError(400, `The question is longer than ${MAX_QUESTION_CHARS} characters.`);
  }
  // Undefined for clients that leave it to the server to remember them.
  const turns = historyField === undefined ? undefined : parseHistory(historyField);
  if (!jpeg) throw httpError(400, 'Missing the "image" file.');
  if (!jpeg.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
    throw httpError(400, "The image must be a JPEG.");
  }
  return { jpeg, question: question || DEFAULT_QUESTION, turns, wantsVoice, friday };
}

function parseHistory(json: string): Turn[] {
  const isText = (value: unknown, maxLength: number) =>
    typeof value === "string" && value.trim() !== "" && value.length <= maxLength;
  let turns: unknown;
  try {
    turns = JSON.parse(json);
  } catch {} // Not a list either, so it's rejected below.
  if (
    !Array.isArray(turns) ||
    turns.length > MAX_TURNS ||
    !turns.every((turn) => isText(turn?.question, MAX_QUESTION_CHARS) && isText(turn?.answer, MAX_ANSWER_CHARS))
  ) {
    throw httpError(400, `The "history" must be JSON with at most ${MAX_TURNS} earlier turns.`);
  }
  return turns.map(({ question, answer }) => ({ question, answer }));
}

/** Passes on items from all sources as they come. Fails as soon as one source fails. */
async function* merge<T>(...sources: AsyncGenerator<T>[]): AsyncGenerator<T> {
  const next = (source: AsyncGenerator<T>) =>
    source.next().then((result) => ({ source, result }));
  const waiting = new Map(sources.map((source) => [source, next(source)]));
  while (waiting.size > 0) {
    const { source, result } = await Promise.race(waiting.values());
    if (result.done) waiting.delete(source);
    else {
      waiting.set(source, next(source));
      yield result.value;
    }
  }
}

async function* toLines(events: AsyncIterable<AskEvent>) {
  for await (const event of events) yield `${JSON.stringify(event)}\n`;
}

function sessionOf(request: FastifyRequest): string {
  return String(request.headers["x-session-id"] ?? "default").slice(0, 64);
}

function hasToken(request: FastifyRequest, expected: string): boolean {
  const given = request.headers.authorization?.replace(/^Bearer /i, "") ?? "";
  // Hashing gives equal lengths, which timingSafeEqual needs.
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(given), hash(expected));
}

function httpError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}
