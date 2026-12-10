export type ConvertResult = {
  title: string;
  mime: string;
  pages: { page: number; markdown: string }[];
  warnings: string[];
};

export class ParseError extends Error {}

export interface Parser {
  parse(bytes: Buffer, filename: string): Promise<ConvertResult>;
}

/** HTTP client for services/parser. 422 → ParseError (user-facing reason); other failures throw (retryable). */
export function createParserClient(baseUrl: string): Parser {
  return {
    async parse(bytes, filename) {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(bytes)]), filename);
      form.append("filename", filename);
      const res = await fetch(`${baseUrl}/convert`, { method: "POST", body: form, signal: AbortSignal.timeout(300_000) });
      if (res.status === 422) throw new ParseError(((await res.json()) as { error: string }).error);
      if (!res.ok) throw new Error(`parser ${res.status}`);
      return (await res.json()) as ConvertResult;
    },
  };
}
