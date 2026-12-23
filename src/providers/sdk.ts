import { McpediaError, toError } from "../core/errors.js";

export function requireApiKey(
  provider: "openai" | "anthropic" | "gemini",
  apiKey: string | undefined,
): string {
  if (apiKey) return apiKey;

  const env =
    provider === "openai"
      ? "OPENAI_API_KEY"
      : provider === "anthropic"
        ? "ANTHROPIC_API_KEY"
        : "GEMINI_API_KEY (or GOOGLE_API_KEY)";

  throw new McpediaError(`${providerName(provider)} requires an API key.`, {
    hint: `Set ${env}, or set apiKey under the matching provider in .rag/config.yaml.`,
  });
}

export function sdkFailure(
  provider: "Ollama" | "OpenAI" | "Anthropic" | "Gemini",
  operation: string,
  error: unknown,
  hint?: string,
): McpediaError {
  const cause = toError(error);
  redactSecrets(cause);
  return new McpediaError(`${provider} ${operation} failed: ${cause.message}`, {
    hint,
    cause,
  });
}

/**
 * fetch for the ollama package, which has no timeout option. The limit covers one attempt,
 * including the response body. Timeouts are not retried, as for Gemini: a local model that
 * was too slow once would only multiply the wait.
 */
export function fetchWithTimeout(timeoutMs: number): typeof fetch {
  return async (input, init) => {
    // Node fires timers above 2^31-1 ms immediately.
    const signal = AbortSignal.timeout(Math.min(timeoutMs, 2 ** 31 - 1));
    try {
      const response = await fetch(input, { ...init, signal });
      const body = await response.text();
      if (!response.ok) {
        // The ollama package logs to stdout while reading failed responses, so throw its error shape here.
        const message = ollamaErrorText(body) || `Error ${response.status}: ${response.statusText}`;
        throw Object.assign(new Error(message), { status_code: response.status });
      }
      return new Response(body, response);
    } catch (error) {
      if (!signal.aborted) throw error;
      throw new Error(`no complete response within timeoutMs (${timeoutMs} ms); timeouts are not retried`, {
        cause: error,
      });
    }
  };
}

function ollamaErrorText(body: string): string {
  try {
    const { error } = JSON.parse(body);
    if (typeof error === "string") return error;
  } catch {
    // Not JSON, for example a gateway's HTML page.
  }
  return body;
}

/** Hide URL credentials and rejected header values (API keys) in an error and its causes. */
function redactSecrets(error: Error): void {
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    for (const key of ["message", "stack"] as const) {
      const text = current[key];
      const redacted = text
        ?.replace(/(:\/\/)[^\s/?#]*@/g, "$1***@")
        .replace(/"[\s\S]*" is an invalid header value/, '"***" is an invalid header value');
      // defineProperty because DOMException messages have no setter.
      if (redacted !== text) Object.defineProperty(current, key, { value: redacted });
    }
  }
}

export function configuredBaseUrl(cfg: { baseUrl?: string }): string | undefined {
  return cfg.baseUrl;
}

export function ollamaHeaders(apiKey: string | undefined): Record<string, string> | undefined {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined;
}


/** Retry transient network/rate-limit/server failures for SDKs without built-in retries. */
export async function withRetries<T>(
  operation: () => Promise<T>,
  maxRetries: number,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || !isTransientSdkError(error)) throw error;
      await delay(Math.min(250 * 2 ** attempt, 2_000));
    }
  }
  throw lastError;
}

function isTransientSdkError(error: unknown): boolean {
  const record = typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {};
  const response =
    typeof record.response === "object" && record.response !== null
      ? (record.response as Record<string, unknown>)
      : {};
  const status =
    numberValue(record.status) ??
    numberValue(record.statusCode) ??
    numberValue(record.status_code) ?? // ResponseError from the ollama package
    numberValue(response.status);
  if (status !== undefined) {
    if ([408, 409, 425, 429].includes(status)) return true;
    return status >= 500;
  }
  const code = String(record.code ?? "").toUpperCase();
  const transient = [
    "ECONNRESET",
    "ECONNREFUSED",
    "ETIMEDOUT",
    "EAI_AGAIN",
    "ENOTFOUND",
    "UND_ERR_CONNECT_TIMEOUT",
    "UND_ERR_SOCKET",
  ].includes(code);
  // fetch rejects with "fetch failed" and keeps the network code on a nested cause.
  return transient || (record.cause !== undefined && isTransientSdkError(record.cause));
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function providerName(provider: "openai" | "anthropic" | "gemini"): string {
  return provider === "openai" ? "OpenAI" : provider === "anthropic" ? "Anthropic" : "Gemini";
}
