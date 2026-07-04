import type { Config } from "../config/schema.js";
import type { RagPaths } from "../core/paths.js";
import { createEmbeddingProvider } from "../providers/embeddings.js";
import { LanceStore, type SearchHit } from "../store/lance.js";

export async function runSearch(
  paths: RagPaths,
  cfg: Config,
  query: string,
  topK: number,
): Promise<SearchHit[]> {
  const store = await LanceStore.open(paths, cfg);
  try {
    const embeddings = createEmbeddingProvider(cfg.embedding);
    const [vector] = await embeddings.embed([query], "query");
    return await store.hybridSearch(query, vector!, topK);
  } finally {
    store.close();
  }
}
