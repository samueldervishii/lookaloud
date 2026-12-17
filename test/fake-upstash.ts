import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** A stand-in for Upstash Redis over HTTP, with the few commands the server uses. */
export async function startFakeUpstash() {
  const token = "redis-token";
  const data = new Map<string, { value: number; expiresAt: number }>();
  const state = { requests: 0, down: false };

  function run([name, key, ...args]: [string, string, ...(string | number)[]]): unknown {
    const now = Date.now();
    if ((data.get(key)?.expiresAt ?? Infinity) <= now) data.delete(key);
    const entry = data.get(key);
    const add = (amount: number) => {
      const value = (entry?.value ?? 0) + amount;
      data.set(key, { value, expiresAt: entry?.expiresAt ?? Infinity });
      return value;
    };
    switch (name) {
      case "SET": {
        const [value, px, ms, nx] = args;
        if (px !== "PX" || nx !== "NX") throw new Error("ERR syntax error");
        if (entry) return null;
        data.set(key, { value: Number(value), expiresAt: now + Number(ms) });
        return "OK";
      }
      case "INCR":
        return add(1);
      case "INCRBY":
        return add(Number(args[0]));
      case "DECRBY":
        return add(-Number(args[0]));
      case "EXPIRE":
        if (entry) entry.expiresAt = now + Number(args[0]) * 1000;
        return entry ? 1 : 0;
      case "PTTL":
        if (!entry) return -2;
        return entry.expiresAt === Infinity ? -1 : entry.expiresAt - now;
      default:
        throw new Error(`ERR unknown command '${name}'`);
    }
  }

  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    state.requests++;
    const send = (status: number, reply: unknown) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(reply));

    if (state.down) return send(500, { error: "ERR secret detail" });
    if (request.headers.authorization !== `Bearer ${token}`) return send(401, { error: "Unauthorized" });
    if (request.method !== "POST" || request.url !== "/multi-exec") return send(400, { error: "ERR path" });
    send(
      200,
      JSON.parse(body).map((command: [string, string]) => {
        try {
          return { result: run(command) };
        } catch (error) {
          return { error: (error as Error).message };
        }
      }),
    );
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    token,
    data,
    state,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
