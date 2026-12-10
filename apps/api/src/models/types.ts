export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
export type StreamOpts = { temperature?: number; maxTokens?: number; signal?: AbortSignal };

export interface ChatModel {
  ref: string;
  stream(messages: ChatMessage[], opts?: StreamOpts): AsyncIterable<string>;
}

/** Collects a stream into a string. */
export async function complete(model: ChatModel, messages: ChatMessage[], opts?: StreamOpts): Promise<string> {
  let out = "";
  for await (const t of model.stream(messages, opts)) out += t;
  return out;
}
