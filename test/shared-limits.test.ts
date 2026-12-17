import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { type AppOptions, buildApp } from "../src/build-app.ts";
import { SharedDailyLimit, sharedRateLimitStore } from "../src/limits.ts";
import { createRedis, type Redis, RedisError } from "../src/redis.ts";
import { startFakeUpstash } from "./fake-upstash.ts";

const TOKEN = "test-token-1234";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

let upstash: Awaited<ReturnType<typeof startFakeUpstash>>;
let redis: Redis;
let servers: Awaited<ReturnType<typeof buildApp>>[] = [];
let questionsAsked: number;

beforeEach(async () => {
  upstash = await startFakeUpstash();
  redis = createRedis(upstash);
  questionsAsked = 0;
});

afterEach(async () => {
  await Promise.all(servers.map((server) => server.close()));
  servers = [];
  upstash.close();
});

/** Starts one copy of the server. All copies share the same Redis, like on Vercel. */
async function startCopy(options: Partial<AppOptions> = {}) {
  const server = await buildApp({
    accessToken: TOKEN,
    onVercel: true,
    redis,
    requestsPerMinute: 1000,
    ask: async function* () {
      questionsAsked++;
      yield "A mug.";
    },
    ...options,
  });
  servers.push(server);
  return server.listen({ host: "127.0.0.1", port: 0 });
}

function ask(url: string, fields: Record<string, string> = {}) {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.append(name, value);
  body.append("image", new Blob([JPEG]), "frame.jpg");
  return fetch(`${url}/api/ask`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body });
}

function check(url: string, visitor: string, token = TOKEN) {
  const headers = { authorization: `Bearer ${token}`, "x-forwarded-for": visitor };
  return fetch(`${url}/api/check`, { headers });
}

function say(url: string, text: string) {
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
  return fetch(`${url}/api/speak`, { method: "POST", headers, body: JSON.stringify({ text }) });
}

test("all copies of the server share the daily limits, also after a restart", async () => {
  const options = { questionsPerDay: 3, speak: async () => new Blob(["mp3"]).stream() };
  const a = await startCopy(options);
  const b = await startCopy(options);
  assert.equal((await ask(a, { mode: "friday" })).status, 200); // Counts as 2.
  assert.equal((await ask(b, { mode: "friday" })).status, 429); // Only 1 left.
  assert.equal((await ask(b)).status, 200); // The refused scan didn't use it up.
  const blocked = await ask(await startCopy(options));
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /limit of 3 questions/);
  assert.equal(questionsAsked, 2);

  assert.equal((await say(a, "x".repeat(900))).status, 200);
  const silent = await say(b, "x");
  assert.equal(silent.status, 502);
  assert.match((await silent.json()).error, /Today's limit/);
});

test("simultaneous questions can't go over the daily limit", async () => {
  const limits = [1, 2].map(() => new SharedDailyLimit(redis, "questions", 10));
  const results = await Promise.all(Array.from({ length: 40 }, (_, n) => limits[n % 2]!.take()));
  assert.equal(results.filter(Boolean).length, 10);
});

test("starts a new total every day and lets old ones expire", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-31T23:59:00Z") });
  const limit = new SharedDailyLimit(redis, "questions", 1);
  assert.deepEqual([await limit.take(), await limit.take()], [true, false]);
  t.mock.timers.setTime(new Date("2027-01-01T00:00:00Z").getTime());
  assert.equal(await limit.take(), true);
  assert.deepEqual([...upstash.data.keys()], [
    "glasses:questions:2026-12-31",
    "glasses:questions:2027-01-01",
  ]);
  for (const { expiresAt } of upstash.data.values()) assert.ok(expiresAt < Infinity);
});

test("all copies of the server share the rate limit, for each visitor separately", async () => {
  const a = await startCopy({ requestsPerMinute: 3 });
  const b = await startCopy({ requestsPerMinute: 3 });
  for (const url of [a, b, a]) assert.equal((await check(url, "1.1.1.1", "guess")).status, 401);
  for (const url of [a, b]) {
    const blocked = await check(url, "1.1.1.1");
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  }
  assert.equal((await check(a, "2.2.2.2")).status, 204);
  // Speech has its own, higher limit.
  for (let n = 0; n < 12; n++) assert.equal((await say(a, "Hi")).status, 501);
  assert.equal((await say(b, "Hi")).status, 429);
});

test("doesn't bother Redis again about a visitor who is over the limit", async () => {
  const url = await startCopy({ requestsPerMinute: 2 });
  for (let n = 0; n < 3; n++) await check(url, "1.1.1.1", "guess");
  const before = upstash.state.requests;
  for (let n = 0; n < 20; n++) assert.equal((await check(url, "1.1.1.1", "guess")).status, 429);
  assert.equal(upstash.state.requests, before);
});

test("lets a visitor back in when the time is over", async () => {
  const store = new (sharedRateLimitStore(redis))({});
  const count = () =>
    new Promise<number>((resolve, reject) =>
      store.incr("1.1.1.1", (error, result) => (error ? reject(error) : resolve(result!.current)), 150, 1),
    );
  assert.deepEqual([await count(), await count(), await count()], [1, 2, 2]);
  await sleep(200);
  assert.equal(await count(), 1);
});

test("refuses questions when Redis is down, so they can't cost money uncounted", async () => {
  const url = await startCopy();
  upstash.state.down = true;
  const response = await ask(url);
  assert.equal(response.status, 503);
  const { error } = await response.json();
  assert.match(error, /can't check its limits/);
  assert.doesNotMatch(error, /secret/);
  assert.equal(questionsAsked, 0);

  await assert.rejects(new SharedDailyLimit(redis, "questions", 1).take(), RedisError);
  upstash.state.down = false;
  assert.equal((await ask(url)).status, 200);
});

test("reports a wrong Redis token, a failed command and an unreachable database", async () => {
  const cases: [Redis, unknown[][], RegExp][] = [
    [createRedis({ url: upstash.url, token: "wrong" }), [["INCR", "a"]], /401: Unauthorized/],
    [redis, [["NOPE", "a"]], /unknown command/],
    [createRedis({ url: "http://127.0.0.1:1", token: "x" }), [["INCR", "a"]], /fetch failed/],
  ];
  for (const [run, commands, reason] of cases) {
    await assert.rejects(run(commands as string[][]), (error: RedisError) => {
      assert.ok(error instanceof RedisError);
      assert.match(String(error.cause), reason);
      return true;
    });
  }
});
