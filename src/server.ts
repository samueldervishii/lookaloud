import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";
import { createClaude } from "./claude.ts";
import { createElevenLabs } from "./elevenlabs.ts";
import { createLocator } from "./locate.ts";

const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
const accessToken = process.env.ACCESS_TOKEN?.trim();
const model = process.env.MODEL?.trim() || "claude-haiku-5-5";
const effort = process.env.EFFORT?.trim() ?? "low";
const voiceKey = process.env.ELEVENLABS_API_KEY?.trim();
const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim();
const voiceModel = process.env.ELEVENLABS_MODEL?.trim() || "eleven_flash_v2_5";
const questionsPerDay = Number(process.env.DAILY_QUESTIONS?.trim() || 200);
const port = Number(process.env.PORT?.trim() || 3000);

const problems: string[] = [];
if (!apiKey) problems.push("ANTHROPIC_API_KEY is missing.");
if (!accessToken) problems.push("ACCESS_TOKEN is missing.");
else if (accessToken.length < 12) problems.push("ACCESS_TOKEN needs at least 12 characters.");
if (voiceKey && !voiceId) problems.push("ELEVENLABS_VOICE_ID is missing.");
if (voiceId && !voiceKey) problems.push("ELEVENLABS_API_KEY is missing.");
if (!Number.isInteger(questionsPerDay) || questionsPerDay < 1) {
  problems.push("DAILY_QUESTIONS is not a whole number above 0.");
}
if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("PORT is not a valid port.");

if (!apiKey || !accessToken || problems.length > 0) {
  console.error(`Can't start. Fix these in .env (see .env.example):\n- ${problems.join("\n- ")}`);
  process.exit(1);
}

if (accessToken.length < 16 || new Set(accessToken).size < 8) {
  console.warn(
    "\nWARNING: ACCESS_TOKEN looks easy to guess, and it's all that protects this server.\n" +
      "Make a random one with the command in .env.example, then enter it on the phone again.\n",
  );
}

/** A connection stays open for a few seconds, long enough for the request that follows. */
function openConnection(url: string) {
  fetch(url, { signal: AbortSignal.timeout(2_000) })
    .then((response) => response.arrayBuffer())
    .catch(() => {}); // Only a head start. The real request reports problems.
}

const app = await buildApp({
  accessToken,
  ask: createClaude({ apiKey, model, effort }),
  locate: createLocator({ apiKey, model, effort }),
  speak:
    voiceKey && voiceId
      ? createElevenLabs({ apiKey: voiceKey, voiceId, model: voiceModel })
      : undefined,
  warmUp() {
    openConnection("https://api.anthropic.com/");
    if (voiceKey) openConnection("https://api.elevenlabs.io/");
  },
  questionsPerDay,
  logger: true,
});

// Only reachable from this machine. ngrok provides the public HTTPS address.
await app.listen({ host: "127.0.0.1", port });
const voice = voiceKey ? `ElevenLabs (${voiceModel})` : "the phone's own voice";
console.log(`\nglasses-mvp is running with ${model} and ${voice}. In a second terminal: ngrok http ${port} --inspect=false\n`);
