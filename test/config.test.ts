import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError, readConfig } from "../src/config.ts";

const LOCAL = { ANTHROPIC_API_KEY: "key", ACCESS_TOKEN: "0123456789abcdef" };
const VERCEL = {
  ...LOCAL,
  VERCEL: "1",
  KV_REST_API_URL: "https://example.upstash.io",
  KV_REST_API_TOKEN: "redis",
};

function rejects(env: Record<string, string | undefined>, reason: RegExp) {
  assert.throws(
    () => readConfig(env),
    (error: Error) => error instanceof ConfigError && reason.test(error.message),
  );
}

test("needs only a key and a token on your own computer", () => {
  const config = readConfig(LOCAL);
  assert.deepEqual(config, {
    apiKey: "key",
    accessToken: "0123456789abcdef",
    model: "claude-haiku-5-5",
    effort: "low",
    voice: undefined,
    redis: undefined,
    questionsPerDay: 200,
    port: 3000,
    onVercel: false,
    warnings: [],
  });
  assert.equal(readConfig({ ...LOCAL, EFFORT: "" }).effort, "");
});

test("lists every problem at once", () => {
  rejects({}, /ANTHROPIC_API_KEY is missing[\s\S]*ACCESS_TOKEN is missing/);
  rejects({ ...LOCAL, ACCESS_TOKEN: "short" }, /at least 12/);
  rejects({ ...LOCAL, ELEVENLABS_API_KEY: "x" }, /ELEVENLABS_VOICE_ID is missing/);
  rejects({ ...LOCAL, ELEVENLABS_VOICE_ID: "x" }, /ELEVENLABS_API_KEY is missing/);
  rejects({ ...LOCAL, DAILY_QUESTIONS: "0" }, /DAILY_QUESTIONS/);
  rejects({ ...LOCAL, DAILY_QUESTIONS: "many" }, /DAILY_QUESTIONS/);
  rejects({ ...LOCAL, PORT: "99999" }, /PORT/);
  rejects({ ...LOCAL, KV_REST_API_URL: "https://x.io" }, /KV_REST_API_TOKEN is missing/);
  rejects({ ...LOCAL, KV_REST_API_TOKEN: "x" }, /KV_REST_API_URL is missing/);
  rejects({ ...LOCAL, KV_REST_API_URL: "x", KV_REST_API_TOKEN: "x" }, /not a valid address/);
});

test("refuses to run on Vercel without Redis, because the daily limit wouldn't hold", () => {
  rejects({ ...LOCAL, VERCEL: "1" }, /no Redis database/);
  const config = readConfig(VERCEL);
  assert.equal(config.onVercel, true);
  assert.deepEqual(config.redis, { url: "https://example.upstash.io", token: "redis" });
});

test("also accepts Upstash's own names for the Redis settings", () => {
  const { redis } = readConfig({
    ...LOCAL,
    UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
    UPSTASH_REDIS_REST_TOKEN: "redis",
  });
  assert.deepEqual(redis, { url: "https://example.upstash.io", token: "redis" });
});

test("only warns about a weak token at home, but refuses it on Vercel", () => {
  const ACCESS_TOKEN = "aaaaaaaaaaaaaaaaaaaa";
  assert.match(readConfig({ ...LOCAL, ACCESS_TOKEN }).warnings[0]!, /easy to guess/);
  rejects({ ...VERCEL, ACCESS_TOKEN }, /easy to guess/);
});
