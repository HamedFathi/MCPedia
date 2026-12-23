import Anthropic from "@anthropic-ai/sdk";
import { GoogleGenAI } from "@google/genai";
import { Ollama } from "ollama";
import OpenAI from "openai";
import type { LlmConfig } from "../config/schema.js";
import { McpediaError } from "../core/errors.js";
import {
  configuredBaseUrl,
  fetchWithTimeout,
  ollamaHeaders,
  requireApiKey,
  sdkFailure,
  withRetries,
} from "./sdk.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatProvider {
  complete(messages: ChatMessage[]): Promise<string>;
}

export function createChatProvider(cfg: LlmConfig): ChatProvider {
  switch (cfg.provider) {
    case "ollama":
      return new OllamaChat(cfg);
    case "openai":
      return new OpenAIChat(cfg);
    case "anthropic":
      return new AnthropicChat(cfg);
    case "gemini":
      return new GeminiChat(cfg);
  }
}

/** Used for Ollama and Gemini when llm.temperature is unset. */
const DEFAULT_TEMPERATURE = 0.2;

class OllamaChat implements ChatProvider {
  private readonly client: Ollama;

  constructor(private readonly cfg: LlmConfig) {
    this.client = new Ollama({
      host: configuredBaseUrl(cfg) ?? "http://127.0.0.1:11434",
      headers: ollamaHeaders(cfg.apiKey),
      fetch: fetchWithTimeout(cfg.timeoutMs),
    });
  }

  async complete(messages: ChatMessage[]): Promise<string> {
    try {
      const response = await withRetries(
        () =>
          this.client.chat({
            model: this.cfg.model,
            messages,
            stream: false,
            options: {
              temperature: this.cfg.temperature ?? DEFAULT_TEMPERATURE,
              num_predict: this.cfg.maxTokens,
            },
          }),
        this.cfg.maxRetries,
      );
      return requireText("Ollama", response.message.content, response.done_reason);
    } catch (error) {
      if (error instanceof McpediaError) throw error;
      throw sdkFailure(
        "Ollama",
        "chat",
        error,
        `Ensure Ollama is running and the model exists: \`ollama pull ${this.cfg.model}\`.`,
      );
    }
  }
}

class OpenAIChat implements ChatProvider {
  private readonly client: OpenAI;

  constructor(private readonly cfg: LlmConfig) {
    this.client = new OpenAI({
      apiKey: requireApiKey("openai", cfg.apiKey),
      baseURL: configuredBaseUrl(cfg),
      timeout: cfg.timeoutMs,
      maxRetries: cfg.maxRetries,
    });
  }

  async complete(messages: ChatMessage[]): Promise<string> {
    try {
      const response = await this.client.responses.create({
        model: this.cfg.model,
        instructions: systemInstructions(messages),
        input: conversationText(messages),
        max_output_tokens: this.cfg.maxTokens,
        ...(this.cfg.temperature === undefined ? {} : { temperature: this.cfg.temperature }),
      });
      const refusal = response.output
        .flatMap((item) => (item.type === "message" ? item.content : []))
        .find((part) => part.type === "refusal")?.refusal;
      return requireText(
        "OpenAI",
        response.output_text,
        response.incomplete_details?.reason ?? response.error?.message ?? refusal ?? response.status,
      );
    } catch (error) {
      if (error instanceof McpediaError) throw error;
      throw sdkFailure("OpenAI", "response generation", error, "Check OPENAI_API_KEY and llm.model.");
    }
  }
}

class AnthropicChat implements ChatProvider {
  private readonly client: Anthropic;

  constructor(private readonly cfg: LlmConfig) {
    this.client = new Anthropic({
      apiKey: requireApiKey("anthropic", cfg.apiKey),
      baseURL: configuredBaseUrl(cfg),
      timeout: cfg.timeoutMs,
      maxRetries: cfg.maxRetries,
    });
  }

  async complete(messages: ChatMessage[]): Promise<string> {
    try {
      const response = await this.client.messages.create({
        model: this.cfg.model,
        max_tokens: this.cfg.maxTokens,
        system: systemInstructions(messages),
        messages: nonSystemMessages(messages).map((message) => ({
          role: message.role,
          content: message.content,
        })),
        // No temperature: API version 2026-10-21 rejects it with a 400 on every model.
      });
      const text = response.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n");
      return requireText("Anthropic", text, response.stop_reason);
    } catch (error) {
      if (error instanceof McpediaError) throw error;
      throw sdkFailure(
        "Anthropic",
        "message generation",
        error,
        "Check ANTHROPIC_API_KEY and llm.model.",
      );
    }
  }
}

class GeminiChat implements ChatProvider {
  private readonly client: GoogleGenAI;

  constructor(private readonly cfg: LlmConfig) {
    this.client = new GoogleGenAI({
      apiKey: requireApiKey("gemini", cfg.apiKey),
      httpOptions: {
        baseUrl: configuredBaseUrl(cfg),
        timeout: cfg.timeoutMs,
      },
    });
  }

  async complete(messages: ChatMessage[]): Promise<string> {
    try {
      const response = await withRetries(
        () =>
          this.client.models.generateContent({
            model: this.cfg.model,
            contents: conversationText(messages),
            config: {
              systemInstruction: systemInstructions(messages),
              maxOutputTokens: this.cfg.maxTokens,
              temperature: this.cfg.temperature ?? DEFAULT_TEMPERATURE,
            },
          }),
        this.cfg.maxRetries,
      );
      return requireText(
        "Gemini",
        response.text,
        response.promptFeedback?.blockReason ?? response.candidates?.[0]?.finishReason,
      );
    } catch (error) {
      if (error instanceof McpediaError) throw error;
      throw sdkFailure(
        "Gemini",
        "content generation",
        error,
        "Check GEMINI_API_KEY (or GOOGLE_API_KEY) and llm.model.",
      );
    }
  }
}

function systemInstructions(messages: ChatMessage[]): string | undefined {
  const system = messages
    .filter((message) => message.role === "system")
    .map((message) => message.content.trim())
    .filter(Boolean)
    .join("\n\n");
  return system || undefined;
}

function nonSystemMessages(messages: ChatMessage[]): Array<{ role: "user" | "assistant"; content: string }> {
  const filtered = messages.filter(
    (message): message is ChatMessage & { role: "user" | "assistant" } =>
      message.role === "user" || message.role === "assistant",
  );
  return filtered.length > 0 ? filtered : [{ role: "user", content: "Please answer the request." }];
}

function conversationText(messages: ChatMessage[]): string {
  const conversation = nonSystemMessages(messages);
  if (conversation.length === 1 && conversation[0]?.role === "user") {
    return conversation[0].content;
  }
  return conversation
    .map((message) => `${message.role === "assistant" ? "Assistant" : "User"}:\n${message.content}`)
    .join("\n\n");
}

/** Stop reasons that mean the answer hit llm.maxTokens: Ollama, OpenAI, Anthropic, Gemini. */
const TOKEN_LIMIT_REASONS = ["length", "max_output_tokens", "max_tokens", "MAX_TOKENS"];

function requireText(
  provider: string,
  text: string | undefined | null,
  stopReason: string | undefined | null,
): string {
  const value = text?.trim();
  if (value) return value;
  throw new McpediaError(
    `${provider} returned an empty text response${stopReason ? ` (reason: ${stopReason})` : ""}.`,
    {
      hint:
        stopReason && TOKEN_LIMIT_REASONS.includes(stopReason)
          ? "The token limit was used up before any answer text. Increase llm.maxTokens in .rag/config.yaml."
          : "Rephrase the question or try another llm.model.",
    },
  );
}
