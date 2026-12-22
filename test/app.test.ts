import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { buildApp } from "../src/build-app.ts";
import { createClaude, withoutThinking } from "../src/claude.ts";
import { createElevenLabs, SpeakError } from "../src/elevenlabs.ts";
import { DailyLimit, visitorKey } from "../src/limits.ts";
import { createLocator, parseObject } from "../src/locate.ts";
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
  history?: string;
  signal?: AbortSignal;
}

function ask({ question, image = JPEG, token = TOKEN, session, history, signal }: AskOptions = {}) {
  const body = new FormData();
  if (question !== undefined) body.append("question", question);
  if (history !== undefined) body.append("history", history);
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

test("uses the earlier turns that the phone sends instead of its own memory", async () => {
  await events(await ask({ question: "Remembered by the server", session: "a" }));

  const turns = Array.from({ length: 5 }, (_, n) => ({ question: `Q${n}`, answer: "字".repeat(4000) }));
  const answer = await events(await ask({ question: "And now?", session: "a", history: JSON.stringify(turns) }));
  assert.equal(answer.at(-1).type, "done");
  const { messages } = claude.requests.at(-1);
  assert.equal(messages.length, 11);
  assert.deepEqual(messages.slice(0, 2), [
    { role: "user", content: "Q0" },
    { role: "assistant", content: turns[0]!.answer },
  ]);

  // Nothing yet is an answer too: a reloaded page starts over.
  await events(await ask({ session: "a", history: "[]" }));
  assert.equal(claude.requests.at(-1).messages.length, 1);
  // The server's own memory is untouched by all that.
  await events(await ask({ session: "a" }));
  assert.equal(claude.requests.at(-1).messages.length, 3);
});

test("rejects broken history before calling Claude", async () => {
  const turn = { question: "Q", answer: "A" };
  const broken = [
    "not json",
    "null",
    "{}",
    "[null]",
    JSON.stringify([{ question: "Q" }]),
    JSON.stringify([{ question: "Q", answer: " " }]),
    JSON.stringify([{ question: "Q", answer: ["A"] }]),
    JSON.stringify([{ question: "x".repeat(501), answer: "A" }]),
    JSON.stringify([{ question: "Q", answer: "x".repeat(4001) }]),
    JSON.stringify(Array(6).fill(turn)),
    "x".repeat(100_000),
  ];
  for (const history of broken) {
    const response = await ask({ history });
    assert.equal(response.status, 400, history.slice(0, 50));
    assert.match((await response.json()).error, /"history" must be JSON/);
  }
  assert.equal(claude.requests.length, 0);

  // Anything extra in a turn isn't passed on.
  await events(await ask({ history: JSON.stringify([{ ...turn, role: "system" }]) }));
  assert.deepEqual(claude.requests.at(-1).messages[0], { role: "user", content: "Q" });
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
  const tooBig = new Uint8Array(1024 * 1024 + 1);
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
  const image = new Uint8Array(1024 * 1024 - 1);
  image.set(JPEG);
  for (let n = 0; n < 5; n++) {
    assert.equal((await ask({ image, question: "x".repeat(5000) })).status, 400);
    assert.equal((await ask({ image, token: "wrong" })).status, 401);
    assert.equal((await events(await ask({ image }))).at(-1).type, "done");
  }
});

test("reports the real reason for Claude failures, without the API key or remembering them", async () => {
  const cases = [
    [{ status: 400 }, /rejected the request/],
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
    if ("status" in reply) assert.match(event.message, new RegExp(`${reply.status}: reason from Claude`));
    assert.doesNotMatch(event.message, /fake-key/);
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
  assert.match(await page.text(), /<title>Lookaloud<\/title>/);
  for (const path of ["/.env", "/.env.example", "/package.json", "/..%2fpackage.json", "/src/server.ts"]) {
    assert.ok((await fetch(url + path)).status >= 400, path);
  }
});

test("speaks text with ElevenLabs", async () => {
  const requests: { url?: string; key: unknown; body: any }[] = [];
  let reply = { status: 200, body: "mp3 bytes" };
  const elevenLabs = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    if (reply.status === 0) return; // Never answers.
    requests.push({ url: request.url, key: request.headers["xi-api-key"], body: JSON.parse(body) });
    response.writeHead(reply.status).end(reply.body);
  });
  await new Promise<void>((resolve) => elevenLabs.listen(0, "127.0.0.1", resolve));

  const say = (body: unknown, token = TOKEN) =>
    fetch(`${url}/api/speak`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  try {
    assert.equal((await say({ text: "Hi" })).status, 501); // Not set up.
    await app.close();
    app = await buildApp({
      accessToken: TOKEN,
      ask: async function* () {},
      speak: createElevenLabs({
        apiKey: "voice-key",
        voiceId: "voice1",
        model: "eleven_flash_v2_5",
        baseURL: `http://127.0.0.1:${(elevenLabs.address() as AddressInfo).port}`,
      }),
    });
    url = await app.listen({ host: "127.0.0.1", port: 0 });

    assert.equal((await say({ text: "Hi" }, "wrong")).status, 401);
    for (const body of [{}, { text: " " }, { text: 5 }, null, { text: "x".repeat(1001) }]) {
      assert.equal((await say(body)).status, 400);
    }
    assert.equal(requests.length, 0);

    const spoken = await say({ text: "A red mug." });
    assert.equal(spoken.headers.get("content-type"), "audio/mpeg");
    assert.equal(await spoken.text(), "mp3 bytes");
    assert.match(requests[0]!.url!, /^\/v1\/text-to-speech\/voice1\/stream\?/);
    assert.equal(requests[0]!.key, "voice-key");
    assert.deepEqual(requests[0]!.body, { text: "A red mug.", model_id: "eleven_flash_v2_5" });

    for (const detail of ["quota reason", { message: "quota reason" }, [{ msg: "quota reason" }]]) {
      reply = { status: 401, body: JSON.stringify({ detail }) };
      const failed = await say({ text: "Hi" });
      assert.equal(failed.status, 502);
      const { error } = await failed.json();
      assert.match(error, /401: quota reason/);
      assert.doesNotMatch(error, /voice-key/);
    }

    reply = { status: 0, body: "" };
    const startedAt = performance.now();
    const stuck = await say({ text: "Hi" });
    assert.equal(stuck.status, 502);
    assert.match((await stuck.json()).error, /took too long/);
    assert.ok(performance.now() - startedAt < 4_000);
  } finally {
    elevenLabs.closeAllConnections();
    elevenLabs.close();
  }
});

async function restart(options: Partial<Parameters<typeof buildApp>[0]>) {
  await app.close();
  app = await buildApp({
    accessToken: TOKEN,
    requestsPerMinute: 1000,
    ask: async function* () {
      yield "A red mug. It looks";
      yield " full.";
    },
    ...options,
  });
  url = await app.listen({ host: "127.0.0.1", port: 0 });
}

function say(text: string, session: string) {
  return fetch(`${url}/api/speak`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${TOKEN}`,
      "content-type": "application/json",
      "x-session-id": session,
    },
    body: JSON.stringify({ text }),
  });
}

test("prepares the voice while answering, and only for clients that want it", async () => {
  const spoken: string[] = [];
  await restart({
    speak: async (text) => {
      spoken.push(text);
      return new Blob([`mp3 of ${text}`]).stream();
    },
  });
  await events(await ask({ session: "a" }));
  assert.deepEqual(spoken, []);

  const body = new FormData();
  body.append("voice", "1");
  body.append("image", new Blob([JPEG]), "frame.jpg");
  const headers = { authorization: `Bearer ${TOKEN}`, "x-session-id": "a" };
  await events(await fetch(`${url}/api/ask`, { method: "POST", headers, body }));
  assert.deepEqual(spoken, ["A red mug.", "It looks full."]);

  assert.equal(await (await say("A red mug.", "a")).text(), "mp3 of A red mug.");
  assert.equal(spoken.length, 2); // Not made, or paid for, twice.
  await say("It looks full.", "b");
  assert.equal(spoken.length, 3); // Another session can't get this one's audio.
});

test("stops at the daily limits, counting all visitors together", async () => {
  await restart({ questionsPerDay: 2, speak: async () => new Blob(["mp3"]).stream() });
  assert.equal((await ask({ session: "a" })).status, 200);
  assert.equal((await ask({ session: "b" })).status, 200);
  const blocked = await ask({ session: "c" });
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /limit of 2 questions/);

  assert.equal((await say("x".repeat(600), "a")).status, 200);
  const silent = await say("x", "a");
  assert.equal(silent.status, 502);
  assert.match((await silent.json()).error, /Today's limit/);

  const limit = new DailyLimit(5);
  assert.deepEqual([limit.take(3), limit.take(3), limit.take(2)], [true, false, true]);
});

test("opens connections only for clients with the token, and passes on voice errors", async () => {
  let warmUps = 0;
  await restart({
    warmUp: () => warmUps++,
    speak: async () => {
      throw new SpeakError("a clear reason");
    },
  });
  await ask({ token: "wrong" });
  assert.equal(warmUps, 0);
  await events(await ask());
  assert.equal(warmUps, 1);
  assert.deepEqual(await (await say("Hi", "a")).json(), { error: "a clear reason" });
});

test("sends security headers everywhere, also on errors", async () => {
  for (const path of ["/", "/app.js", "/api/check", "/nothing"]) {
    const { headers } = await fetch(url + path);
    assert.match(headers.get("content-security-policy")!, /default-src 'none'.*frame-ancestors 'none'/);
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("referrer-policy"), "no-referrer");
  }
});

test("serves Lab without a token, and only its page may run WebAssembly", async () => {
  const lab = await fetch(`${url}/lab`);
  assert.equal(lab.status, 200);
  assert.match(lab.headers.get("content-type")!, /text\/html/);
  assert.match(await lab.text(), /<script type="module" src="\/lab\/main.js">/);
  assert.match(lab.headers.get("content-security-policy")!, /script-src 'self' 'wasm-unsafe-eval';/);
  assert.equal(lab.headers.get("x-content-type-options"), "nosniff");

  for (const path of ["/", "/lab/main.js", "/app.js"]) {
    const { headers } = await fetch(url + path);
    assert.match(headers.get("content-security-policy")!, /script-src 'self';/, path);
  }
  // The worker runs the tracking's WebAssembly, so it needs the same CSP as the page.
  const worker = await fetch(`${url}/lab/tracker-worker.js`);
  assert.equal(worker.status, 200);
  assert.match(worker.headers.get("content-type")!, /javascript/);
  assert.match(worker.headers.get("content-security-policy")!, /script-src 'self' 'wasm-unsafe-eval';/);
  const script = await fetch(`${url}/lab/gestures.js`);
  assert.match(script.headers.get("content-type")!, /javascript/);
});

const vendor = new URL("../public/lab/vendor/", import.meta.url);
test(
  "serves the files from npm run lab:setup with types the browser accepts",
  { skip: !existsSync(new URL("mediapipe/wasm/vision_wasm_internal.wasm", vendor)) && "run npm run lab:setup first" },
  async () => {
    const types = {
      "/lab/vendor/mediapipe/wasm/vision_wasm_internal.wasm": /^application\/wasm/,
      "/lab/vendor/mediapipe/wasm/vision_wasm_internal.js": /javascript/,
      "/lab/vendor/mediapipe/wasm/vision_wasm_module_internal.wasm": /^application\/wasm/,
      "/lab/vendor/mediapipe/vision_bundle.mjs": /javascript/,
      "/lab/vendor/three/three.module.js": /javascript/,
      "/lab/vendor/hand_landmarker.task": /./,
    };
    for (const [path, type] of Object.entries(types)) {
      const response = await fetch(url + path, { method: "HEAD" });
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get("content-type")!, type, path);
    }
  },
);

test("counts a whole IPv6 network as one visitor", () => {
  assert.equal(visitorKey("1.2.3.4"), "1.2.3.4");
  assert.equal(visitorKey("2a02:26f7:e244:4000:d000::a"), "2a02:26f7:e244:4000");
  assert.equal(visitorKey("2a02:26f7:e244:4000:1:2:3:4"), "2a02:26f7:e244:4000");
  assert.notEqual(visitorKey("2a02:26f7:e244:4001::a"), visitorKey("2a02:26f7:e244:4000::a"));
  assert.equal(visitorKey("::1"), "0:0:0:0");
});

async function scan() {
  const body = new FormData();
  body.append("mode", "friday");
  body.append("image", new Blob([JPEG]), "frame.jpg");
  const headers = { authorization: `Bearer ${TOKEN}` };
  return events(await fetch(`${url}/api/ask`, { method: "POST", headers, body }));
}

test("Friday mode streams objects next to the answer, and works without them", async () => {
  const duck = { label: "Duck", note: "yellow", box: [1, 2, 3, 4] as [number, number, number, number] };
  let fails = false;
  const modes: unknown[] = [];
  await restart({
    ask: async function* ({ friday }) {
      modes.push(friday);
      yield "A duck, boss.";
    },
    locate: async function* () {
      await sleep(100); // Slower than the answer.
      if (fails) throw new Error("no luck");
      yield duck;
    },
  });
  assert.deepEqual(await scan(), [
    { type: "text", text: "A duck, boss." },
    { type: "text_done" },
    { type: "object", ...duck },
    { type: "done" },
  ]);

  fails = true;
  const [, , warning, done] = await scan();
  assert.equal(warning.type, "warning");
  assert.match(warning.message, /Couldn't mark the objects.*no luck/);
  assert.equal(done.type, "done");

  assert.deepEqual((await events(await ask())).map((event) => event.type), ["text", "done"]);
  assert.deepEqual(modes, [true, true, false]);
});

test("reads objects from Claude line by line and skips everything else", async () => {
  claude.state.reply = {
    chunks: ["Here you go:\n10 20 30", " 40 | Duck | yellow toy\n50 60 20 ", "90 | Bad box | x\n1, 2, 3, 4 | Cup"],
  };
  const locate = createLocator({
    apiKey: "fake-key",
    model: "claude-haiku-5-5",
    effort: "low",
    baseURL: claude.baseURL,
  });
  const found = [];
  for await (const object of locate(Buffer.from(JPEG), new AbortController().signal)) found.push(object);
  assert.deepEqual(found, [
    { label: "Duck", note: "yellow toy", box: [10, 20, 30, 40] },
    { label: "Cup", note: "", box: [1, 2, 3, 4] },
  ]);
  assert.equal(parseObject("NONE"), undefined);

  claude.state.reply = { chunks: ["<re"], stopReason: "refusal" };
  await assert.rejects(async () => {
    for await (const _object of locate(Buffer.from(JPEG), new AbortController().signal));
  }, /declined/);
  assert.deepEqual(claude.requests[0].thinking, { type: "disabled" });
  assert.deepEqual(withoutThinking({ apiKey: "", model: "claude-opus-5-5", effort: "low" }), {});
});
