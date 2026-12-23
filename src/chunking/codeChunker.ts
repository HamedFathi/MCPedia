import type { Node, Parser } from "@xberg-io/tree-sitter-language-pack";
import type { Tokenizer } from "./tokenizer.js";
import { lineRange, type RecursiveTextSplitter } from "./recursiveTextSplitter.js";
import type { Chunk } from "./types.js";

/**
 * Structural chunking using the Parser and Node classes supplied directly by
 * @xberg-io/tree-sitter-language-pack. Sibling syntax nodes are packed up to
 * the configured token ceiling; oversized nodes recurse into named children
 * and the text around them, and oversized text uses the token-aware splitter.
 */
export function chunkCode(
  source: string,
  parser: Parser,
  tokenizer: Tokenizer,
  chunkSize: number,
  textSplitter: RecursiveTextSplitter,
): Chunk[] {
  const tree = parser.parse(source);
  if (!tree) throw new Error("Tree-sitter returned no parse tree.");

  const root = tree.rootNode();
  const sourceBytes = Buffer.from(source, "utf8");
  const whole: Span = {
    start: 0,
    end: sourceBytes.length,
    startRow: 0,
    endRow: root.endPosition().row,
  };
  return packSiblings(
    childSpans(whole, root, sourceBytes),
    sourceBytes,
    tokenizer,
    chunkSize,
    textSplitter,
  );
}

/** A named node, or source text between named nodes (keywords, braces, string content). */
interface Span {
  start: number; // UTF-8 byte offset
  end: number;
  startRow: number;
  endRow: number;
  node?: Node;
}

function packSiblings(
  spans: Span[],
  sourceBytes: Buffer,
  tokenizer: Tokenizer,
  chunkSize: number,
  textSplitter: RecursiveTextSplitter,
): Chunk[] {
  const chunks: Chunk[] = [];
  let first: Span | null = null;
  let last: Span | null = null;
  let firstNode: Node | undefined;
  let bucketTokens = 0; // measured on the joined text
  let addedTokens = 0; // estimate of what was added since that measurement

  const flush = () => {
    if (first && last) chunks.push(sliceChunk(sourceBytes, first, last, firstNode));
    first = last = null;
    firstNode = undefined;
    bucketTokens = addedTokens = 0;
  };

  for (let i = 0; i < spans.length; i++) {
    const span = spans[i]!;
    const text = sliceUtf8(sourceBytes, span.start, span.end);
    if (text.trim().length === 0) continue;
    const tokens = tokenizer.count(text);

    if (tokens > chunkSize) {
      // Text around the node goes with it, so "export" or ";" is not a chunk of its own.
      const from: Span = first && !firstNode ? first : span;
      if (from !== span) first = last = null;
      flush();
      const next = spans[i + 1];
      const to = next && !next.node ? next : span;
      if (to !== span) i++;

      if (span.node) {
        const oversized = { start: from.start, end: to.end, startRow: from.startRow, endRow: to.endRow };
        chunks.push(
          ...packSiblings(
            childSpans(oversized, span.node, sourceBytes),
            sourceBytes,
            tokenizer,
            chunkSize,
            textSplitter,
          ),
        );
      } else {
        const oversized = sliceUtf8(sourceBytes, from.start, to.end);
        for (const piece of textSplitter.splitWithOffsets(oversized)) {
          const { startLine, endLine } = lineRange(oversized, piece);
          chunks.push({
            text: piece.text,
            startLine: from.startRow + startLine,
            endLine: from.startRow + endLine,
          });
        }
      }
      continue;
    }

    if (first && last) {
      // Whitespace between spans has at most one token per byte. Measure the joined text
      // only when the estimate has used half of the room left, which keeps large files fast.
      addedTokens += tokens + span.start - last.end;
      if (addedTokens > (chunkSize - bucketTokens) / 2) {
        const joined = tokenizer.count(sliceUtf8(sourceBytes, first.start, span.end));
        if (joined > chunkSize) flush();
        else {
          bucketTokens = joined;
          addedTokens = 0;
        }
      }
    }
    if (!first) {
      first = span;
      bucketTokens = tokens;
    }
    last = span;
    firstNode ??= span.node;
  }

  flush();
  return chunks;
}

/** Cover a range with the named children of its node and the text around them. */
function childSpans(range: Span, node: Node, sourceBytes: Buffer): Span[] {
  const spans: Span[] = [];
  let at = range.start;
  let row = range.startRow;

  const addText = (end: number) => {
    const text = sliceUtf8(sourceBytes, at, end);
    const body = text.trim();
    if (body.length === 0) return;
    const lead = text.slice(0, text.indexOf(body));
    const start = at + Buffer.byteLength(lead);
    const startRow = row + countNewlines(lead);
    spans.push({
      start,
      end: start + Buffer.byteLength(body),
      startRow,
      endRow: startRow + countNewlines(body),
    });
  };

  for (const child of namedChildren(node)) {
    addText(child.startByte());
    spans.push({
      start: child.startByte(),
      end: child.endByte(),
      startRow: child.startPosition().row,
      endRow: child.endPosition().row,
      node: child,
    });
    at = child.endByte();
    row = child.endPosition().row;
  }
  addText(range.end);
  return spans;
}

function countNewlines(text: string): number {
  return text.split("\n").length - 1;
}

function namedChildren(node: Node): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < node.namedChildCount(); i++) {
    const child = node.namedChild(i);
    if (child) out.push(child);
  }
  return out;
}

function sliceChunk(sourceBytes: Buffer, first: Span, last: Span, node?: Node): Chunk {
  return {
    text: sliceUtf8(sourceBytes, first.start, last.end),
    startLine: first.startRow + 1,
    endLine: last.endRow + 1,
    symbol: node && symbolName(node, sourceBytes),
  };
}

/** Best-effort declaration name for nicer search results. */
function symbolName(node: Node, sourceBytes: Buffer): string | undefined {
  const named = node.childByFieldName("name");
  if (named) return sliceUtf8(sourceBytes, named.startByte(), named.endByte());

  for (const child of namedChildren(node)) {
    const kind = child.kind();
    if (kind === "identifier" || kind.endsWith("identifier")) {
      return sliceUtf8(sourceBytes, child.startByte(), child.endByte());
    }
  }
  return undefined;
}

function sliceUtf8(sourceBytes: Buffer, startByte: number, endByte: number): string {
  return sourceBytes.subarray(startByte, endByte).toString("utf8");
}
