import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Minimal OpenAI-compatible chat server. `reply(messages)` decides the answer text,
 * which is streamed word by word as SSE chunks. Records every request body.
 */
export async function startMockLlm(reply: (messages: { role: string; content: string }[]) => string) {
  const calls: { model: string; messages: { role: string; content: string }[] }[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const json = JSON.parse(body || "{}");
      calls.push({ model: json.model, messages: json.messages });
      const text = reply(json.messages ?? []);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const parts = text.match(/\S+\s*/g) ?? [];
      for (const p of parts) {
        res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: json.model, choices: [{ index: 0, delta: { content: p }, finish_reason: null }] })}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: json.model, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  return { url, calls, close: () => new Promise<void>((r) => server.close(() => r())) };
}
