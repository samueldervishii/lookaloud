import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

export interface FakeReply {
  /** Anything but 200 is sent as an API error. */
  status?: number;
  chunks?: string[];
  stopReason?: string;
  delayMs?: number;
}

/** A stand-in for the Claude API: streams canned replies and records every request. */
export async function startFakeClaude() {
  const requests: any[] = [];
  const state = { reply: {} as FakeReply, disconnects: 0 };

  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));

    const { status = 200, chunks = [], stopReason = "end_turn", delayMs = 0 } = state.reply;
    if (status !== 200) {
      response.writeHead(status, { "content-type": "application/json", "x-should-retry": "false" });
      response.end(
        JSON.stringify({ type: "error", error: { type: "api_error", message: "reason from Claude" } }),
      );
      return;
    }

    response.on("close", () => {
      if (!response.writableFinished) state.disconnects++;
    });
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (event: { type: string; [key: string]: unknown }) =>
      response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);

    send({
      type: "message_start",
      message: {
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "fake",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    });
    // Like the real model, start with a thinking block that must not be read aloud.
    send({
      type: "content_block_start",
      index: 0,
      content_block: { type: "thinking", thinking: "", signature: "" },
    });
    send({ type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "s" } });
    send({ type: "content_block_stop", index: 0 });
    send({ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } });
    for (const text of chunks) {
      await sleep(delayMs);
      send({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text } });
    }
    send({ type: "content_block_stop", index: 1 });
    send({
      type: "message_delta",
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: 5 },
    });
    send({ type: "message_stop" });
    response.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    state,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
