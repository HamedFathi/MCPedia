import { get_encoding, type Tiktoken } from "tiktoken";
import { logger } from "../core/logger.js";

/**
 * Thin tiktoken wrapper. All chunk sizes/overlaps are measured in tokens
 * from this encoding, so the splitter's output respects real model limits.
 */
export class Tokenizer {
  private enc: Tiktoken;
  private decoder = new TextDecoder();

  constructor(encoding: string) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.enc = get_encoding(encoding as any);
    } catch {
      logger.warn(`Unknown tiktoken encoding "${encoding}", falling back to o200k_base.`);
      this.enc = get_encoding("o200k_base");
    }
  }

  // encode_ordinary: file text may contain control markers such as <|endoftext|>, which encode() rejects.
  count(text: string): number {
    return this.enc.encode_ordinary(text).length;
  }

  encode(text: string): number[] {
    return Array.from(this.enc.encode_ordinary(text));
  }

  decode(tokens: number[]): string {
    return this.decoder.decode(this.enc.decode(new Uint32Array(tokens)));
  }

  free(): void {
    this.enc.free();
  }
}
