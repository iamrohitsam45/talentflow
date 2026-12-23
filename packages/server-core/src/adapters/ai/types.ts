import type { z } from 'zod';

export type AiOperation = 'extract_resume' | 'extract_criteria' | 'recommend';
export interface AiRequest {
  operation: AiOperation;
  system: string;
  /** The untrusted document, already wrapped in its boundary markers. */
  prompt: string;
  /** The same document without markers. Only the mock provider reads it. */
  document: string;
  schema: z.ZodType;
  maxTokens: number;
  signal: AbortSignal;
}
export interface AiResult {
  json: unknown;
  inputTokens: number;
  outputTokens: number;
}
/** Everything provider-specific sits behind this. Validation, retries and metering live in AiService. */
export interface AiProvider {
  readonly name: 'anthropic' | 'openai' | 'mock';
  readonly model: string;
  complete(request: AiRequest): Promise<AiResult>;
}
/** The provider answered, but not usefully. Worth one more try. */
export class AiOutputError extends Error {
  override name = 'AiOutputError';
}
