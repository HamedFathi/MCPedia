export interface Chunk {
  text: string;
  startLine: number; // 1-based, inclusive
  endLine: number; // 1-based, inclusive
  symbol?: string; // best-effort name (function/class) for code chunks
}

export interface FileChunks {
  relPath: string;
  language: string; // grammar name or "text"
  strategy: "tree-sitter" | "text" | "document";
  chunks: Chunk[];
}
