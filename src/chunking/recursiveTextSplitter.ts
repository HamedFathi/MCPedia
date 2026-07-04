import type { Tokenizer } from "./tokenizer.js";

export interface TextSplitterOptions {
  chunkSize: number; // tokens
  chunkOverlap: number; // tokens
  separators?: string[];
  keepSeparator?: boolean;
}

/** Rich, markdown- and code-aware default separators, tried in order. */
export const DEFAULT_SEPARATORS: string[] = [
  "\n# ",
  "\n## ",
  "\n### ",
  "\n#### ",
  "\n##### ",
  "\n###### ",
  "\n```",
  "\n\n---\n",
  "\n\n***\n",
  "\n\n___\n",
  "\n\n",
  "\n",
  ". ",
  "! ",
  "? ",
  "; ",
  ", ",
  " ",
  "",
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Token-based recursive splitter. Mirrors LangChain's algorithm:
 * pick the finest separator present, split, recurse into oversized pieces,
 * then greedily merge small pieces into chunks with token overlap.
 */
export class RecursiveTextSplitter {
  private readonly chunkSize: number;
  private readonly chunkOverlap: number;
  private readonly separators: string[];
  private readonly keepSeparator: boolean;

  constructor(
    private readonly tokenizer: Tokenizer,
    opts: TextSplitterOptions,
  ) {
    if (opts.chunkOverlap >= opts.chunkSize) {
      throw new Error("chunkOverlap must be smaller than chunkSize.");
    }
    this.chunkSize = opts.chunkSize;
    this.chunkOverlap = opts.chunkOverlap;
    this.separators = opts.separators && opts.separators.length > 0 ? opts.separators : DEFAULT_SEPARATORS;
    this.keepSeparator = opts.keepSeparator ?? true;
  }

  private len(text: string): number {
    return this.tokenizer.count(text);
  }

  split(text: string): string[] {
    return this.recurse(text, this.separators).filter((c) => c.trim().length > 0);
  }

  private splitWithSeparator(text: string, sep: string): string[] {
    if (sep === "") return Array.from(text);
    const escaped = escapeRegExp(sep);
    if (this.keepSeparator) {
      // Keep the separator attached to the start of the following piece.
      const parts = text.split(new RegExp(`(${escaped})`));
      const merged: string[] = [];
      for (let i = 1; i < parts.length; i += 2) {
        merged.push((parts[i] ?? "") + (parts[i + 1] ?? ""));
      }
      return [parts[0] ?? "", ...merged].filter((s) => s !== "");
    }
    return text.split(new RegExp(escaped)).filter((s) => s !== "");
  }

  private recurse(text: string, separators: string[]): string[] {
    const finalChunks: string[] = [];

    // Choose the first separator that occurs in the text (else the last, "").
    let separator = separators[separators.length - 1] ?? "";
    let remaining: string[] = [];
    for (let i = 0; i < separators.length; i++) {
      const s = separators[i]!;
      if (s === "") {
        separator = s;
        break;
      }
      if (new RegExp(escapeRegExp(s)).test(text)) {
        separator = s;
        remaining = separators.slice(i + 1);
        break;
      }
    }

    const splits = this.splitWithSeparator(text, separator);
    const mergeSep = this.keepSeparator ? "" : separator;

    let good: string[] = [];
    for (const piece of splits) {
      if (this.len(piece) < this.chunkSize) {
        good.push(piece);
        continue;
      }
      if (good.length) {
        finalChunks.push(...this.mergeSplits(good, mergeSep));
        good = [];
      }
      if (remaining.length === 0) finalChunks.push(piece);
      else finalChunks.push(...this.recurse(piece, remaining));
    }
    if (good.length) finalChunks.push(...this.mergeSplits(good, mergeSep));
    return finalChunks;
  }

  /** Greedy merge of small pieces into chunkSize-bounded chunks with overlap. */
  private mergeSplits(splits: string[], separator: string): string[] {
    const sepLen = this.len(separator);
    const docs: string[] = [];
    let current: string[] = [];
    let total = 0;

    const join = (parts: string[]): string => parts.join(separator).trim();

    for (const piece of splits) {
      const pieceLen = this.len(piece);
      const withSep = total + pieceLen + (current.length > 0 ? sepLen : 0);

      if (withSep > this.chunkSize && current.length > 0) {
        const doc = join(current);
        if (doc) docs.push(doc);

        // Shrink from the front to establish the overlap window.
        while (
          total > this.chunkOverlap ||
          (total + pieceLen + (current.length > 0 ? sepLen : 0) > this.chunkSize && total > 0)
        ) {
          const first = current[0]!;
          total -= this.len(first) + (current.length > 1 ? sepLen : 0);
          current.shift();
        }
      }

      current.push(piece);
      total += pieceLen + (current.length > 1 ? sepLen : 0);
    }

    const last = join(current);
    if (last) docs.push(last);
    return docs;
  }
}
