/** File extensions the parser accepts (MarkItDown + pdfplumber). */
export const SUPPORTED_EXTENSIONS = [
  "pdf", "docx", "pptx", "xlsx", "xls", "csv", "html", "htm",
  "md", "markdown", "txt", "json", "xml", "epub", "msg",
] as const;

export function extensionOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i + 1).toLowerCase();
}

export function isSupportedFile(name: string): boolean {
  return (SUPPORTED_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}
