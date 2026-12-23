import * as lancedb from "@lancedb/lancedb";
import * as arrow from "apache-arrow";
import type { Config } from "../config/schema.js";
import type { RagPaths } from "../core/paths.js";
import { McpediaError, toError } from "../core/errors.js";
import { logger } from "../core/logger.js";

export interface StoreRow {
  id: string;
  text: string;
  vector: number[];
  path: string;
  language: string;
  strategy: string;
  symbol: string;
  startLine: number;
  endLine: number;
}

export interface SearchHit {
  id: string;
  text: string;
  path: string;
  language: string;
  symbol: string;
  startLine: number;
  endLine: number;
  score: number;
}

/** Marks the last complete index while a rebuild writes newer versions of the same table. */
const PREVIOUS_TAG = "mcpedia-previous";

export class LanceStore {
  private constructor(
    private readonly db: lancedb.Connection,
    private readonly table: lancedb.Table,
    private readonly cfg: Config,
  ) {}

  private static buildSchema(dim: number): arrow.Schema {
    return new arrow.Schema([
      new arrow.Field("id", new arrow.Utf8(), false),
      new arrow.Field("text", new arrow.Utf8(), false),
      new arrow.Field(
        "vector",
        new arrow.FixedSizeList(dim, new arrow.Field("item", new arrow.Float32(), true)),
        false,
      ),
      new arrow.Field("path", new arrow.Utf8(), true),
      new arrow.Field("language", new arrow.Utf8(), true),
      new arrow.Field("strategy", new arrow.Utf8(), true),
      new arrow.Field("symbol", new arrow.Utf8(), true),
      new arrow.Field("startLine", new arrow.Int32(), true),
      new arrow.Field("endLine", new arrow.Int32(), true),
    ]);
  }

  /**
   * Start a fresh index. Searches keep using the previous one until
   * finalizeIndexes publishes this one, even if the process dies before that.
   */
  static async create(paths: RagPaths, cfg: Config): Promise<LanceStore> {
    const db = await lancedb.connect(paths.storeDir(cfg.store.path));
    // Mode "create" fails on an existing table, so an index that cannot be opened is never overwritten.
    const current = await db.openTable(cfg.store.tableName).catch(() =>
      db.createEmptyTable(cfg.store.tableName, LanceStore.buildSchema(cfg.embedding.dimension), { mode: "create" }),
    );
    try {
      const tags = await current.tags();
      // A tag left by a killed run already marks the last complete index.
      if (!(PREVIOUS_TAG in (await tags.list()))) {
        await tags.create(PREVIOUS_TAG, await current.version());
      }
    } finally {
      current.close();
    }
    return new LanceStore(db, await LanceStore.emptyTable(db, cfg), cfg);
  }

  /** Commit an empty latest version and delete the data of unfinished runs; tagged versions stay. */
  private static async emptyTable(db: lancedb.Connection, cfg: Config): Promise<lancedb.Table> {
    const table = await db.createEmptyTable(
      cfg.store.tableName,
      LanceStore.buildSchema(cfg.embedding.dimension),
      { mode: "overwrite" },
    );
    try {
      await table.optimize({ cleanupOlderThan: new Date() });
    } catch (e) {
      logger.warn(`Could not remove old index data: ${toError(e).message}`);
    }
    return table;
  }

  /** Open an existing table for search; errors clearly if not indexed. */
  static async open(paths: RagPaths, cfg: Config): Promise<LanceStore> {
    const db = await lancedb.connect(paths.storeDir(cfg.store.path));
    let names: string[];
    try {
      names = await db.tableNames();
    } catch (e) {
      throw new McpediaError("Could not open the store.", {
        hint: "Run `mcpedia index` first.",
        cause: toError(e),
      });
    }
    const notIndexed = new McpediaError("The index is empty or missing.", {
      hint: "Run `mcpedia index` before searching.",
    });
    if (!names.includes(cfg.store.tableName)) throw notIndexed;
    const table = await db.openTable(cfg.store.tableName);
    const tags = await table.tags();
    let previous = (await tags.list())[PREVIOUS_TAG];
    if (!previous) {
      // The table may have been opened mid-rebuild and published since, or a rebuild may start now.
      await table.checkoutLatest();
      previous = (await tags.list())[PREVIOUS_TAG];
    }
    if (previous) await table.checkout(previous.version);
    if ((await table.countRows()) === 0) {
      table.close();
      throw notIndexed;
    }
    return new LanceStore(db, table, cfg);
  }

  async addRows(rows: StoreRow[]): Promise<void> {
    if (rows.length) await this.table.add(rows as unknown as Record<string, unknown>[]);
  }

  /** Build FTS (required for hybrid) and, when large enough, a vector index, then publish. */
  async finalizeIndexes(rowCount: number): Promise<void> {
    logger.info("Building full-text index…");
    await this.table.createIndex("text", {
      // The default of 40 drops long identifiers from the index.
      config: lancedb.Index.fts({ maxTokenLength: 256 }),
    });
    if (rowCount >= this.cfg.search.createVectorIndexThreshold) {
      logger.info("Building vector (IVF-PQ) index…");
      await this.table.createIndex("vector", { config: lancedb.Index.ivfPq() });
    } else {
      logger.debug("Row count below threshold — using exact vector scan.");
    }
    if ((await this.table.countRows()) !== rowCount) {
      throw new McpediaError("The index changed while it was being built.", {
        hint: "Make sure no other `mcpedia index` is running for this project, then try again.",
      });
    }
    await (await this.table.tags()).delete(PREVIOUS_TAG);
  }

  /** Drop an unfinished index; searches stay on the previous one. */
  async discard(): Promise<void> {
    try {
      // Without the tag the latest version is the only index, so leave it alone.
      if (!(PREVIOUS_TAG in (await (await this.table.tags()).list()))) return;
      (await LanceStore.emptyTable(this.db, this.cfg)).close();
    } catch (e) {
      logger.warn(`Could not remove the unfinished index: ${toError(e).message}`);
    }
  }

  async count(): Promise<number> {
    return this.table.countRows();
  }

  close(): void {
    this.table.close();
  }

  /**
   * Hybrid search: FTS + vector on one query, merged by Reciprocal Rank Fusion.
   */
  async hybridSearch(queryText: string, queryVector: number[], topK: number): Promise<SearchHit[]> {
    const reranker = await lancedb.rerankers.RRFReranker.create();
    const limit = topK * this.cfg.search.overfetch;

    // Do not add `.select(...)` to this hybrid query. LanceDB executes the
    // full-text and vector branches before RRF fusion, and those branches use
    // different ranking columns (`_score` and `_distance`). Older LanceDB
    // versions auto-projected omitted score columns and emitted deprecation
    // warnings; future versions stop doing that. Leaving the projection unset
    // preserves each branch's ranking metadata without relying on deprecated
    // auto-projection. We discard unneeded columns while mapping the final rows.
    const rows = await this.table
      .query()
      .fullTextSearch(sanitizeFts(queryText), { columns: ["text"] })
      .nearestTo(queryVector)
      .rerank(reranker)
      .limit(limit)
      // LanceDB's public result type is intentionally dynamic because queries
      // can add ranking columns at runtime.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .toArray() as any[];

    return rows.slice(0, topK).map((r) => ({
      id: r.id,
      text: r.text,
      path: r.path,
      language: r.language,
      symbol: r.symbol ?? "",
      startLine: r.startLine ?? 0,
      endLine: r.endLine ?? 0,
      score: r._relevance_score ?? r._distance ?? 0,
    }));
  }
}

/** Strip characters that break tantivy FTS query parsing. */
function sanitizeFts(query: string): string {
  return query.replace(/["\\+\-!(){}\[\]^~*?:/]/g, " ").replace(/\s+/g, " ").trim();
}
