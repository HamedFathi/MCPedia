import type { Config } from "../config/schema.js";
import type { RagPaths } from "../core/paths.js";
import type { SearchHit } from "../store/lance.js";
import { runSearch } from "./searcher.js";
import { createChatProvider } from "../providers/llm.js";

export interface AskResult {
  answer: string;
  sources: SearchHit[];
}

const SYSTEM_PROMPT =
  "You are a codebase assistant. Answer strictly from the provided context. " +
  "Cite files as `path:startLine-endLine`. If the context is insufficient, say so plainly.";

/** RAG answer: hybrid-retrieve, then ground the LLM in the retrieved chunks. */
export async function runAsk(paths: RagPaths, cfg: Config, question: string): Promise<AskResult> {
  const sources = await runSearch(paths, cfg, question, cfg.search.topK);

  const context = sources
    .map((s, i) => `[${i + 1}] ${s.path}:${s.startLine}-${s.endLine}\n${s.text}`)
    .join("\n\n---\n\n");

  const llm = createChatProvider(cfg.llm);
  const answer = await llm.complete([
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `Context:\n\n${context}\n\nQuestion: ${question}` },
  ]);

  return { answer, sources };
}
