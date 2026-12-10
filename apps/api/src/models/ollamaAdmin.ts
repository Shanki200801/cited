export type OllamaModel = { name: string; size: number; modifiedAt: string };

export interface OllamaAdmin {
  list(): Promise<OllamaModel[]>;
  pull(name: string, onProgress: (p: { status: string; completed?: number; total?: number }) => void, signal?: AbortSignal): Promise<void>;
  remove(name: string): Promise<void>;
}

export function createOllamaAdmin(baseUrl: string): OllamaAdmin {
  return {
    async list() {
      try {
        const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) return [];
        const body = (await res.json()) as { models?: { name: string; size: number; modified_at: string }[] };
        return (body.models ?? []).map((m) => ({ name: m.name, size: m.size, modifiedAt: m.modified_at }));
      } catch {
        return []; // Ollama not running → no server-local models
      }
    },
    async pull(name, onProgress, signal) {
      const res = await fetch(`${baseUrl}/api/pull`, { method: "POST", body: JSON.stringify({ model: name, stream: true }), signal });
      if (!res.ok || !res.body) throw new Error(`ollama pull failed: ${res.status}`);
      const decoder = new TextDecoder();
      let buf = "";
      for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
        buf += decoder.decode(part, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          if (msg.error) throw new Error(msg.error);
          onProgress(msg);
        }
      }
    },
    async remove(name) {
      const res = await fetch(`${baseUrl}/api/delete`, { method: "DELETE", body: JSON.stringify({ model: name }) });
      if (!res.ok && res.status !== 404) throw new Error(`ollama delete failed: ${res.status}`);
    },
  };
}
