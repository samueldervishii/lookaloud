export interface Config {
  apiKey: string;
  accessToken: string;
  model: string;
  effort: string;
  voice?: { apiKey: string; voiceId: string; model: string };
  redis?: { url: string; token: string };
  questionsPerDay: number;
  port: number;
  onVercel: boolean;
  warnings: string[];
}

/** Its message lists everything that needs fixing. */
export class ConfigError extends Error {}

/** Reads the settings from environment variables. Throws a ConfigError if any are wrong. */
export function readConfig(env: Record<string, string | undefined>): Config {
  const read = (...names: string[]) => names.map((name) => env[name]?.trim()).find(Boolean);

  const onVercel = Boolean(read("VERCEL"));
  const apiKey = read("ANTHROPIC_API_KEY");
  const accessToken = read("ACCESS_TOKEN");
  const voiceKey = read("ELEVENLABS_API_KEY");
  const voiceId = read("ELEVENLABS_VOICE_ID");
  // Vercel's Upstash integration uses the KV names, and Upstash itself the others.
  const redisUrl = read("KV_REST_API_URL", "UPSTASH_REDIS_REST_URL");
  const redisToken = read("KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN");
  const questionsPerDay = Number(read("DAILY_QUESTIONS") ?? 200);
  const port = Number(read("PORT") ?? 3000);

  const problems: string[] = [];
  const warnings: string[] = [];

  if (!apiKey) problems.push("ANTHROPIC_API_KEY is missing.");
  if (!accessToken) problems.push("ACCESS_TOKEN is missing.");
  else if (accessToken.length < 12) problems.push("ACCESS_TOKEN needs at least 12 characters.");
  else if (accessToken.length < 16 || new Set(accessToken).size < 8) {
    const message =
      "ACCESS_TOKEN looks easy to guess, and it's all that protects this server. " +
      "Make a random one with the command in .env.example, then enter it on the phone again.";
    // On Vercel the server is always online, so there's a lot more time to guess.
    (onVercel ? problems : warnings).push(message);
  }
  if (voiceKey && !voiceId) problems.push("ELEVENLABS_VOICE_ID is missing.");
  if (voiceId && !voiceKey) problems.push("ELEVENLABS_API_KEY is missing.");
  if (redisUrl && !URL.canParse(redisUrl)) problems.push("KV_REST_API_URL is not a valid address.");
  if (redisUrl && !redisToken) problems.push("KV_REST_API_TOKEN is missing.");
  if (redisToken && !redisUrl) problems.push("KV_REST_API_URL is missing.");
  if (onVercel && !redisUrl && !redisToken) {
    problems.push(
      "There's no Redis database. Connect Upstash Redis to this project in Vercel, then redeploy. " +
        "Without it the daily limit doesn't work, because Vercel can run several copies of the server.",
    );
  }
  if (!Number.isInteger(questionsPerDay) || questionsPerDay < 1) {
    problems.push("DAILY_QUESTIONS is not a whole number above 0.");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("PORT is not a valid port.");

  if (!apiKey || !accessToken || problems.length > 0) throw new ConfigError(`- ${problems.join("\n- ")}`);

  return {
    apiKey,
    accessToken,
    model: read("MODEL") ?? "claude-haiku-5-5",
    // Empty means "don't send it", so only a missing one gets the default.
    effort: env.EFFORT?.trim() ?? "low",
    voice:
      voiceKey && voiceId
        ? { apiKey: voiceKey, voiceId, model: read("ELEVENLABS_MODEL") ?? "eleven_flash_v2_5" }
        : undefined,
    redis: redisUrl && redisToken ? { url: redisUrl, token: redisToken } : undefined,
    questionsPerDay,
    port,
    onVercel,
    warnings,
  };
}
