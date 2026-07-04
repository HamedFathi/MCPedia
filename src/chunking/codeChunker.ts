import type { Node, Parser } from "@xberg-io/tree-sitter-language-pack";
import type { Tokenizer } from "./tokenizer.js";
import type { RecursiveTextSplitter } from "./recursiveTextSplitter.js";
import type { Chunk } from "./types.js";

/**
 * Structural chunking using the Parser and Node classes supplied directly by
 * @xberg-io/tree-sitter-language-pack. Sibling syntax nodes are packed up to
 * the configured token ceiling; oversized nodes recurse into named children,
 * and atomic oversized nodes use the token-aware text splitter.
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
  const children = namedChildren(root);
  return packSiblings(
    children.length > 0 ? children : [root],
    sourceBytes,
    tokenizer,
    chunkSize,
    textSplitter,
  );
}

function packSiblings(
  nodes: Node[],
  sourceBytes: Buffer,
  tokenizer: Tokenizer,
  chunkSize: number,
  textSplitter: RecursiveTextSplitter,
): Chunk[] {
  const chunks: Chunk[] = [];
  let startNode: Node | null = null;
  let endNode: Node | null = null;
  let bucketTokens = 0;

  const flush = () => {
    if (startNode && endNode) chunks.push(sliceChunk(sourceBytes, startNode, endNode));
    startNode = endNode = null;
    bucketTokens = 0;
  };

  for (const node of nodes) {
    const text = sliceUtf8(sourceBytes, node.startByte(), node.endByte());
    if (text.trim().length === 0) continue;
    const tokens = tokenizer.count(text);

    if (tokens > chunkSize) {
      flush();
      const children = namedChildren(node);
      if (children.length > 0) {
        chunks.push(
          ...packSiblings(children, sourceBytes, tokenizer, chunkSize, textSplitter),
        );
      } else {
        const symbol = symbolName(node, sourceBytes);
        for (const part of textSplitter.split(text)) {
          chunks.push({
            text: part,
            startLine: node.startPosition().row + 1,
            endLine: node.endPosition().row + 1,
            symbol,
          });
        }
      }
      continue;
    }

    if (!startNode) {
      startNode = endNode = node;
      bucketTokens = tokens;
    } else if (bucketTokens + tokens <= chunkSize) {
      endNode = node;
      bucketTokens += tokens;
    } else {
      flush();
      startNode = endNode = node;
      bucketTokens = tokens;
    }
  }

  flush();
  return chunks;
}

function namedChildren(node: Node): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < node.namedChildCount(); i++) {
    const child = node.namedChild(i);
    if (child) out.push(child);
  }
  return out;
}

function sliceChunk(sourceBytes: Buffer, start: Node, end: Node): Chunk {
  return {
    text: sliceUtf8(sourceBytes, start.startByte(), end.endByte()),
    startLine: start.startPosition().row + 1,
    endLine: end.endPosition().row + 1,
    symbol: symbolName(start, sourceBytes),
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
