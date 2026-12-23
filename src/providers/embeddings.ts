import { GoogleGenAI } from "@google/genai";
import { Ollama } from "ollama";
import OpenAI from "openai";
import type { EmbeddingConfig } from "../config/schema.js";
import { McpediaError } from "../core/errors.js";
import {
  configuredBaseUrl,
  fetchWithTimeout,
  ollamaHeaders,
  requireApiKey,
  sdkFailure,
  withRetries,
} from "./sdk.js";

export type EmbeddingPurpose = "document" | "query";

export interface EmbeddingProvider {
  readonly dimension: number;
  embed(texts: string[], purpose?: EmbeddingPurpose): Promise<number[][]>;
}

export function createEmbeddingProvider(cfg: EmbeddingConfig): EmbeddingProvider {
  switch (cfg.provider) {
    case "ollama":
      return new OllamaEmbeddings(cfg);
    case "openai":
      return new OpenAIEmbeddings(cfg);
    case "gemini":
      return new GeminiEmbeddings(cfg);
  }
}

abstract class BaseEmbeddings implements EmbeddingProvider {
  constructor(protected readonly cfg: EmbeddingConfig) {}

  get dimension(): number {
    return this.cfg.dimension;
  }

  async embed(texts: string[], purpose: EmbeddingPurpose = "document"): Promise<number[][]> {
    if (texts.length === 0) return [];
    if (texts.some((text) => text.trim().length === 0)) {
      throw new McpediaError("Cannot embed empty text.", {
        hint: "Remove empty chunks before calling the embedding provider.",
      });
    }

    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += this.cfg.batchSize) {
      const batch = texts.slice(i, i + this.cfg.batchSize);
      const vectors = await this.embedBatch(batch, purpose);
      if (vectors.length !== batch.length) {
        throw new McpediaError(
          `${this.cfg.provider} returned ${vectors.length} embeddings for ${batch.length} inputs.`,
        );
      }
      this.validateDimensions(vectors);
      out.push(...vectors);
    }
    return out;
  }

  private validateDimensions(vectors: number[][]): void {
    for (const vector of vectors) {
      if (vector.length !== this.cfg.dimension) {
        throw new McpediaError(
          `Embedding dimension mismatch: config says ${this.cfg.dimension}, model returned ${vector.length}.`,
          {
            hint: `Set embedding.dimension: ${vector.length} in .rag/config.yaml, then rebuild the index.`,
          },
        );
      }
      if (vector.some((value) => !Number.isFinite(value))) {
        throw new McpediaError(`${this.cfg.provider} returned a non-finite embedding value.`);
      }
    }
  }

  protected abstract embedBatch(
    texts: string[],
    purpose: EmbeddingPurpose,
  ): Promise<number[][]>;
}

class OllamaEmbeddings extends BaseEmbeddings {
  private readonly client: Ollama;

  constructor(cfg: EmbeddingConfig) {
    super(cfg);
    this.client = new Ollama({
      host: configuredBaseUrl(cfg) ?? "http://127.0.0.1:11434",
      headers: ollamaHeaders(cfg.apiKey),
      fetch: fetchWithTimeout(cfg.timeoutMs),
    });
  }

  protected async embedBatch(texts: string[]): Promise<number[][]> {
    try {
      const response = await withRetries(
        () => this.client.embed({ model: this.cfg.model, input: texts }),
        this.cfg.maxRetries,
      );
      return response.embeddings;
    } catch (error) {
      throw sdkFailure(
        "Ollama",
        "embedding",
        error,
        `Ensure Ollama is running and the model exists: \`ollama pull ${this.cfg.model}\`.`,
      );
    }
  }
}

class OpenAIEmbeddings extends BaseEmbeddings {
  private readonly client: OpenAI;

  constructor(cfg: EmbeddingConfig) {
    super(cfg);
    this.client = new OpenAI({
      apiKey: requireApiKey("openai", cfg.apiKey),
      baseURL: configuredBaseUrl(cfg),
      timeout: cfg.timeoutMs,
      maxRetries: cfg.maxRetries,
    });
  }

  protected async embedBatch(texts: string[]): Promise<number[][]> {
    try {
      const response = await this.client.embeddings.create({
        model: this.cfg.model,
        input: texts,
        encoding_format: "float",
        ...(supportsOpenAIDimensionOverride(this.cfg.model)
          ? { dimensions: this.cfg.dimension }
          : {}),
      });
      return response.data
        .sort((a, b) => a.index - b.index)
        .map((item) => Array.from(item.embedding));
    } catch (error) {
      throw sdkFailure("OpenAI", "embedding", error, "Check OPENAI_API_KEY and embedding.model.");
    }
  }
}

class GeminiEmbeddings extends BaseEmbeddings {
  private readonly client: GoogleGenAI;

  constructor(cfg: EmbeddingConfig) {
    super(cfg);
    this.client = new GoogleGenAI({
      apiKey: requireApiKey("gemini", cfg.apiKey),
      httpOptions: {
        baseUrl: configuredBaseUrl(cfg),
        timeout: cfg.timeoutMs,
      },
    });
  }

  protected async embedBatch(
    texts: string[],
    purpose: EmbeddingPurpose,
  ): Promise<number[][]> {
    try {
      // One SDK request per input works consistently for both text-only embedding
      // models and newer models that aggregate multiple content parts.
      return await withRetries(
        () =>
          Promise.all(
            texts.map(async (text) => {
              const response = await this.client.models.embedContent({
                model: this.cfg.model,
                contents: text,
                config: {
                  taskType: purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
                  outputDimensionality: this.cfg.dimension,
                },
              });
              const vector = response.embeddings?.[0]?.values;
              if (!vector) throw new Error("The SDK response contained no embedding vector.");
              return vector;
            }),
          ),
        this.cfg.maxRetries,
      );
    } catch (error) {
      throw sdkFailure(
        "Gemini",
        "embedding",
        error,
        "Check GEMINI_API_KEY (or GOOGLE_API_KEY), embedding.model, and embedding.dimension.",
      );
    }
  }
}

function supportsOpenAIDimensionOverride(model: string): boolean {
  return /^text-embedding-3(?:-|$)/i.test(model);
}
