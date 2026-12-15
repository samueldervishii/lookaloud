import { createHash, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyError, type FastifyRequest } from "fastify";
import { type Ask, describeError } from "./claude.ts";
import { History } from "./history.ts";

const DEFAULT_QUESTION = "What am I looking at?";
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_QUESTION_CHARS = 500;
const ANSWER_TIMEOUT_MS = 45_000;

export interface AppOptions {
  accessToken: string;
  ask: Ask;
  requestsPerMinute?: number;
  logger?: boolean;
}

/** One line of the /api/ask response. */
type AskEvent =
  | { type: "text"; text: string }
  | { type: "done" }
  | { type: "error"; message: string };

export async function buildApp(options: AppOptions) {
  const { accessToken, ask, requestsPerMinute = 20, logger = false } = options;
  const history = new History();

  // ngrok connects from this machine, so trust its X-Forwarded-For header.
  // That makes the rate limit count each real visitor separately.
  const app = Fastify({ logger, trustProxy: "loopback" });

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    const message = status >= 500 ? "Something went wrong on the server." : error.message;
    return reply.code(status).send({ error: message });
  });

  await app.register(fastifyStatic, {
    root: fileURLToPath(new URL("../public", import.meta.url)),
  });

  await app.register(
    async (api) => {
      // The rate limit runs in onRequest, before the token check, so wrong guesses count too.
      await api.register(rateLimit, { max: requestsPerMinute, timeWindow: "1 minute" });
      await api.register(multipart, {
        limits: { files: 1, fileSize: MAX_IMAGE_BYTES, fields: 4, fieldSize: 4096 },
      });

      // preParsing runs before the body is read, so strangers can't make us buffer uploads.
      api.addHook("preParsing", async (request) => {
        if (!hasToken(request, accessToken)) throw httpError(401, "Wrong or missing access token.");
      });

      /** Lets a client test its token. */
      api.get("/check", async (_request, reply) => reply.code(204).send());

      api.post("/ask", async (request, reply) => {
        const { jpeg, question } = await readQuestion(request);
        const sessionId = String(request.headers["x-session-id"] ?? "default").slice(0, 64);

        const disconnected = new AbortController();
        reply.raw.on("close", () => disconnected.abort());
        const signal = AbortSignal.any([
          disconnected.signal,
          AbortSignal.timeout(ANSWER_TIMEOUT_MS),
        ]);

        async function* events(): AsyncGenerator<AskEvent> {
          let answer = "";
          try {
            for await (const text of ask({
              jpeg,
              question,
              history: history.get(sessionId),
              signal,
            })) {
              answer += text;
              yield { type: "text", text };
            }
            history.add(sessionId, { question, answer });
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

  // Validate only after the loop: leaving it early keeps the rest of the upload unread,
  // which blocks the connection for the client's next request.
  for await (const part of request.parts()) {
    if (part.type === "file") {
      const data = await part.toBuffer(); // Throws a 413 above MAX_IMAGE_BYTES.
      if (part.fieldname === "image") jpeg = data;
    } else if (part.fieldname === "question") {
      question = String(part.value).trim();
    }
  }

  if (question.length > MAX_QUESTION_CHARS) {
    throw httpError(400, `The question is longer than ${MAX_QUESTION_CHARS} characters.`);
  }
  if (!jpeg) throw httpError(400, 'Missing the "image" file.');
  if (!jpeg.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
    throw httpError(400, "The image must be a JPEG.");
  }
  return { jpeg, question: question || DEFAULT_QUESTION };
}

async function* toLines(events: AsyncIterable<AskEvent>) {
  for await (const event of events) yield `${JSON.stringify(event)}\n`;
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
