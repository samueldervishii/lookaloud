import "fastify"; // Vercel starts the file that has this import, so keep it here.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildApp } from "./build-app.ts";
import { createClaude } from "./claude.ts";
import { type Config, ConfigError, readConfig } from "./config.ts";
import { createElevenLabs } from "./elevenlabs.ts";
import { createLocator } from "./locate.ts";
import { createRedis } from "./redis.ts";
import { LAB_FILES } from "../scripts/lab-assets.ts";

const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

function loadConfig(): Config {
  try {
    return readConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    const where = process.env.VERCEL ? "the Vercel project's environment variables" : ".env (see .env.example)";
    console.error(`Can't start. Fix these in ${where}:\n${error.message}`);
    process.exit(1);
  }
}

/** A connection stays open for a few seconds, long enough for the request that follows. */
function openConnection(url: string) {
  fetch(url, { signal: AbortSignal.timeout(2_000) })
    .then((response) => response.arrayBuffer())
    .catch(() => {}); // Only a head start. The real request reports problems.
}

const { accessToken, voice, redis, questionsPerDay, port, onVercel, warnings, ...claude } = loadConfig();
for (const warning of warnings) console.warn(`\nWARNING: ${warning}\n`);
const labFolder = fileURLToPath(new URL("../public/lab/vendor/", import.meta.url));
if (!onVercel && LAB_FILES.some((file) => !existsSync(labFolder + file))) {
  console.warn("\nWARNING: Lab mode's files are missing. Run npm run lab:setup to add them.\n");
}

const app = await buildApp({
  accessToken,
  ask: createClaude(claude),
  locate: createLocator(claude),
  speak: voice && createElevenLabs(voice),
  warmUp() {
    openConnection("https://api.anthropic.com/");
    if (voice) openConnection("https://api.elevenlabs.io/");
  },
  redis: redis && createRedis(redis),
  onVercel,
  questionsPerDay,
  logger: true,
});

// Only reachable from this machine. ngrok or Vercel provides the public HTTPS address.
await app.listen({ host: "127.0.0.1", port });
if (!onVercel) {
  const speaker = voice ? `ElevenLabs (${voice.model})` : "the phone's own voice";
  console.log(
    `\nglasses-mvp is running with ${claude.model} and ${speaker}. In a second terminal: ngrok http ${port} --inspect=false\n`,
  );
}
