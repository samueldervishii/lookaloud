import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildApp, SECURITY_HEADERS } from "../src/build-app.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

test("Vercel sends the same security headers as the server", () => {
  const { headers } = JSON.parse(readFileSync(`${root}/vercel.json`, "utf8"));
  assert.equal(headers.length, 1);
  assert.equal(headers[0].source, "/(.*)");
  const sent = headers[0].headers.map(({ key, value }: { key: string; value: string }) => [key, value]);
  assert.deepEqual(Object.fromEntries(sent), SECURITY_HEADERS);
});

test("Vercel finds src/server.ts and nothing else to start", () => {
  // Vercel takes the first file with one of these names that imports fastify.
  const candidates = ["", "src/"].flatMap((folder) =>
    readdirSync(root + folder)
      .filter((name) => /^(app|index|server)\.[cm]?[jt]s$/.test(name))
      .map((name) => folder + name)
      .filter((path) => /(from|require|import)\s*\(?\s*["']fastify["']/.test(readFileSync(root + path, "utf8"))),
  );
  assert.deepEqual(candidates, ["src/server.ts"]);
});

test("behind Vercel, trusts its visitor address and still serves the page", async () => {
  const app = await buildApp({ accessToken: "test-token-1234", onVercel: true, ask: async function* () {} });
  app.get("/ip", async (request) => request.ip);
  const ip = await app.inject({
    url: "/ip",
    remoteAddress: "10.1.2.3", // Not this computer, unlike with ngrok.
    headers: { "x-forwarded-for": "1.2.3.4" },
  });
  assert.equal(ip.body, "1.2.3.4");
  // Vercel's Fastify builder sends every request here, also those for public/.
  assert.equal((await app.inject("/")).statusCode, 200);
  assert.equal((await app.inject("/app.js")).statusCode, 200);
  await app.close();
});
