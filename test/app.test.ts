import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { buildApp } from "../src/app.ts";
import { createClaude } from "../src/claude.ts";
import { startFakeClaude } from "./fake-claude.ts";

const TOKEN = "test-token-1234";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

let claude: Awaited<ReturnType<typeof startFakeClaude>>;
let app: Awaited<ReturnType<typeof buildApp>>;
let url: string;

async function start(requestsPerMinute = 1000) {
  app = await buildApp({
    accessToken: TOKEN,
    requestsPerMinute,
    ask: createClaude({
      apiKey: "fake-key",
      model: "claude-haiku-5-5",
      effort: "low",
      baseURL: claude.baseURL,
    }),
  });
  url = await app.listen({ host: "127.0.0.1", port: 0 });
}

beforeEach(async () => {
  claude = await startFakeClaude();
  claude.state.reply = { chunks: ["A red ", "mug."] };
  await start();
});

afterEach(async () => {
  claude.close();
  await app.close();
});

interface AskOptions {
  question?: string;
  image?: Uint8Array<ArrayBuffer> | null;
  token?: string;
  session?: string;
  signal?: AbortSignal;
}

function ask({ question, image = JPEG, token = TOKEN, session, signal }: AskOptions = {}) {
  const body = new FormData();
  if (question !== undefined) body.append("question", question);
  if (image) body.append("image", new Blob([image], { type: "image/jpeg" }), "frame.jpg");
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (session) headers["x-session-id"] = session;
  return fetch(`${url}/api/ask`, { method: "POST", headers, body, signal });
}

async function events(response: Response) {
  return (await response.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("streams the answer and sends Claude the photo and question", async () => {
  const response = await ask({ question: "What colour is it?" });
  assert.equal(response.status, 200);
  assert.deepEqual(await events(response), [
    { type: "text", text: "A red " },
    { type: "text", text: "mug." },
    { type: "done" },
  ]);

  const [request] = claude.requests;
  assert.equal(request.model, "claude-haiku-5-5");
  assert.equal(request.stream, true);
  assert.deepEqual(request.output_config, { effort: "low" });
  assert.deepEqual(request.messages, [
    {
      role: "user",
      content: [
        {
          type: "image",
          source: {
            type: "base64",
            media_type: "image/jpeg",
            data: Buffer.from(JPEG).toString("base64"),
          },
        },
        { type: "text", text: "What colour is it?" },
      ],
    },
  ]);
});

test("delivers chunks as they arrive instead of all at once", async () => {
  claude.state.reply = { chunks: ["One. ", "Two."], delayMs: 300 };
  const reader = (await ask()).body!.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.match(first, /One/);
  assert.doesNotMatch(first, /Two/);
  await reader.cancel();
});

test("asks the default question when none is given", async () => {
  await events(await ask({ question: "  " }));
  await events(await ask({}));
  for (const request of claude.requests) {
    assert.equal(request.messages.at(-1).content[1].text, "What am I looking at?");
  }
});

test("remembers the last 5 turns per session, without photos", async () => {
  for (let n = 1; n <= 7; n++) await events(await ask({ question: `Q${n}`, session: "a" }));
  const { messages } = claude.requests.at(-1);
  assert.equal(messages.length, 11);
  assert.deepEqual(messages.slice(0, 2), [
    { role: "user", content: "Q2" },
    { role: "assistant", content: "A red mug." },
  ]);

  await events(await ask({ question: "Hi", session: "b" }));
  assert.equal(claude.requests.at(-1).messages.length, 1);
});

test("rejects every API request without the right token", async () => {
  const attempts = [
    await ask({ token: "wrong" }),
    await fetch(`${url}/api/ask`, { method: "POST" }),
    await fetch(`${url}/api/check`),
    await fetch(`${url}/api/unknown`),
  ];
  for (const response of attempts) {
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Wrong or missing access token." });
  }
  assert.equal(claude.requests.length, 0);

  const headers = { authorization: `Bearer ${TOKEN}` };
  assert.equal((await fetch(`${url}/api/check`, { headers })).status, 204);
  assert.equal((await fetch(`${url}/api/unknown`, { headers })).status, 404);
});

test("rate limits wrong tokens too, and counts each visitor separately", async () => {
  await app.close();
  await start(3);
  const check = (path: string, visitor: string, token: string) =>
    fetch(`${url}${path}`, {
      headers: { "x-forwarded-for": visitor, authorization: `Bearer ${token}` },
    });
  // Guessing on different paths must share one allowance.
  for (const path of ["/api/check", "/api/unknown", "/api/check"]) {
    assert.equal((await check(path, "1.1.1.1", "guess")).status, 401);
  }
  const blocked = await check("/api/unknown", "1.1.1.1", TOKEN);
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /Rate limit/);
  assert.equal((await check("/api/check", "2.2.2.2", TOKEN)).status, 204);
});

test("rejects bad uploads before calling Claude", async () => {
  const tooBig = new Uint8Array(2 * 1024 * 1024 + 1);
  tooBig.set(JPEG);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  assert.equal((await ask({ image: tooBig })).status, 413);
  assert.equal((await ask({ image: png })).status, 400);
  assert.equal((await ask({ image: null, question: "Hi" })).status, 400);
  assert.equal((await ask({ question: "x".repeat(501) })).status, 400);
  assert.equal((await ask({ question: "x".repeat(5000) })).status, 400);
  assert.equal(claude.requests.length, 0);
});

test("a rejected upload doesn't block the next request", { timeout: 10_000 }, async () => {
  const image = new Uint8Array(1024 * 1024);
  image.set(JPEG);
  for (let n = 0; n < 5; n++) {
    assert.equal((await ask({ image, question: "x".repeat(5000) })).status, 400);
    assert.equal((await ask({ image, token: "wrong" })).status, 401);
    assert.equal((await events(await ask({ image }))).at(-1).type, "done");
  }
});

test("reports Claude failures clearly, without leaking details or remembering them", async () => {
  const cases = [
    [{ status: 401 }, /API key/],
    [{ status: 404 }, /MODEL/],
    [{ status: 429 }, /rate limit/],
    [{ status: 529 }, /trouble/],
    [{ chunks: [], stopReason: "refusal" }, /declined/],
    [{ chunks: [], stopReason: "max_tokens" }, /empty/],
  ] as const;
  for (const [reply, expected] of cases) {
    claude.state.reply = { ...reply, chunks: [] };
    const [event] = await events(await ask());
    assert.equal(event.type, "error");
    assert.match(event.message, expected);
    assert.doesNotMatch(event.message, /secret detail/);
  }
  claude.state.reply = { chunks: ["Fine."] };
  await events(await ask());
  assert.equal(claude.requests.at(-1).messages.length, 1);
});

test("stops the Claude request when the client disconnects", async () => {
  claude.state.reply = { chunks: Array(50).fill("word "), delayMs: 50 };
  const controller = new AbortController();
  const response = await ask({ signal: controller.signal });
  await response.body!.getReader().read();
  controller.abort();
  await sleep(500);
  assert.equal(claude.state.disconnects, 1);
});

test("serves the app but nothing outside public/", async () => {
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>Glasses<\/title>/);
  for (const path of ["/.env", "/.env.example", "/package.json", "/..%2fpackage.json", "/src/server.ts"]) {
    assert.ok((await fetch(url + path)).status >= 400, path);
  }
});
