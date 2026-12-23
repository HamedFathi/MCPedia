import type { Tokenizer } from "./tokenizer.js";

export interface TextSplitterOptions {
  chunkSize: number; // tokens
  chunkOverlap: number; // tokens
  separators?: string[];
  keepSeparator?: boolean;
}

/** Text and its UTF-16 offset in the string that was split. */
export interface TextPiece {
  text: string;
  start: number;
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

/** 1-based, inclusive line range of a piece in the string it was split from. */
export function lineRange(source: string, piece: TextPiece): { startLine: number; endLine: number } {
  const start = piece.start + leadingWhitespace(piece.text);
  const startLine = source.slice(0, start).split("\n").length;
  return { startLine, endLine: startLine + piece.text.trim().split("\n").length - 1 };
}

function leadingWhitespace(text: string): number {
  return text.length - text.trimStart().length;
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
    return this.splitWithOffsets(text).map((c) => c.text);
  }

  /** Like split(), but each chunk also carries its position in `text`. */
  splitWithOffsets(text: string): TextPiece[] {
    return this.recurse({ text, start: 0 }, this.separators).filter((c) => c.text.trim().length > 0);
  }

  private splitWithSeparator(piece: TextPiece, sep: string): TextPiece[] {
    const gap = this.keepSeparator ? 0 : sep.length;
    let start = piece.start;
    return this.splitText(piece.text, sep)
      .map((text) => {
        const part = { text, start };
        start += text.length + gap;
        return part;
      })
      .filter((p) => p.text !== "");
  }

  private splitText(text: string, sep: string): string[] {
    if (sep === "") return Array.from(text);
    const escaped = escapeRegExp(sep);
    if (this.keepSeparator) {
      // Keep the separator attached to the start of the following piece.
      const parts = text.split(new RegExp(`(${escaped})`));
      const merged: string[] = [];
      for (let i = 1; i < parts.length; i += 2) {
        merged.push((parts[i] ?? "") + (parts[i + 1] ?? ""));
      }
      return [parts[0] ?? "", ...merged];
    }
    return text.split(new RegExp(escaped));
  }

  private recurse(source: TextPiece, separators: string[]): TextPiece[] {
    const finalChunks: TextPiece[] = [];

    // Choose the first separator that occurs in the text (else the last, "").
    let separator = separators[separators.length - 1] ?? "";
    let remaining: string[] = [];
    for (let i = 0; i < separators.length; i++) {
      const s = separators[i]!;
      if (s === "") {
        separator = s;
        break;
      }
      if (new RegExp(escapeRegExp(s)).test(source.text)) {
        separator = s;
        remaining = separators.slice(i + 1);
        break;
      }
    }

    const splits = this.splitWithSeparator(source, separator);
    const mergeSep = this.keepSeparator ? "" : separator;

    let good: TextPiece[] = [];
    for (const piece of splits) {
      if (this.len(piece.text) < this.chunkSize) {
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
  private mergeSplits(splits: TextPiece[], separator: string): TextPiece[] {
    const sepLen = this.len(separator);
    const docs: TextPiece[] = [];
    let current: TextPiece[] = [];
    let total = 0;

    const pushDoc = (parts: TextPiece[]): void => {
      const joined = parts.map((p) => p.text).join(separator);
      const text = joined.trim();
      if (text) docs.push({ text, start: parts[0]!.start + leadingWhitespace(joined) });
    };

    for (const piece of splits) {
      const pieceLen = this.len(piece.text);
      const withSep = total + pieceLen + (current.length > 0 ? sepLen : 0);

      if (withSep > this.chunkSize && current.length > 0) {
        pushDoc(current);

        // Shrink from the front to establish the overlap window.
        while (
          total > this.chunkOverlap ||
          (total + pieceLen + (current.length > 0 ? sepLen : 0) > this.chunkSize && total > 0)
        ) {
          const first = current[0]!;
          total -= this.len(first.text) + (current.length > 1 ? sepLen : 0);
          current.shift();
        }
      }

      current.push(piece);
      total += pieceLen + (current.length > 1 ? sepLen : 0);
    }

    pushDoc(current);
    return docs;
  }
}
