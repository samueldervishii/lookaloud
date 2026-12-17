/** Runs the commands together, so nothing else comes between them. Gives one result per command. */
export type Redis = (commands: (string | number)[][]) => Promise<unknown[]>;

/** Its message is safe to show to anyone. The details are in "cause", for the log. */
export class RedisError extends Error {
  readonly statusCode = 503;

  constructor(cause: unknown) {
    super("The server can't check its limits right now. Please try again in a moment.", { cause });
  }
}

const TIMEOUT_MS = 3_000;

/** Talks to Upstash over HTTP, which suits a server that can be paused between requests. */
export function createRedis(options: { url: string; token: string }): Redis {
  const url = new URL("/multi-exec", options.url);

  return async function run(commands) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${options.token}`, "content-type": "application/json" },
        body: JSON.stringify(commands),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = (await response.json()) as { result?: unknown; error?: string }[] | { error?: string };
      if (!Array.isArray(body)) throw new Error(`${response.status}: ${body.error}`);
      return body.map(({ result, error }) => {
        if (error) throw new Error(error);
        return result;
      });
    } catch (error) {
      throw new RedisError(error);
    }
  };
}
