import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { z } from 'zod';
import type { Env } from '../../config/env';
import { AiOutputError, type AiProvider, type AiRequest, type AiResult } from './types';
import { MockAiProvider } from './mock';

/** Structured-output APIs accept a JSON Schema subset: closed objects, all keys required, no length or range limits. */
export function toStrictSchema(schema: z.ZodType): Record<string, unknown> {
  const unsupported = new Set([
    '$schema',
    'default',
    'minLength',
    'maxLength',
    'minItems',
    'maxItems',
    'minimum',
    'maximum',
    'pattern',
    'format',
  ]);
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === 'properties') out[k] = Object.fromEntries(Object.entries(v as object).map(([p, s]) => [p, walk(s)]));
      else if (!unsupported.has(k)) out[k] = walk(v);
    }
    if (out.type === 'object') {
      out.additionalProperties = false;
      out.required = Object.keys((out.properties as object | undefined) ?? {});
    }
    return out;
  };
  return walk(z.toJSONSchema(schema, { io: 'input' })) as Record<string, unknown>;
}
const parse = (text: string | null | undefined): unknown => {
  try {
    return JSON.parse(text ?? '');
  } catch {
    throw new AiOutputError('The model did not return valid JSON');
  }
};

export class AnthropicProvider implements AiProvider {
  readonly name = 'anthropic';
  private readonly client: Anthropic;
  constructor(
    apiKey: string,
    readonly model: string,
  ) {
    // Retries are handled in AiService, so they are counted and bounded in one place.
    this.client = new Anthropic({ apiKey, maxRetries: 0 });
  }
  async complete(r: AiRequest): Promise<AiResult> {
    const message = await this.client.messages.create(
      {
        model: this.model,
        max_tokens: r.maxTokens,
        system: r.system,
        messages: [{ role: 'user', content: r.prompt }],
        output_config: { format: { type: 'json_schema', schema: toStrictSchema(r.schema) } },
      },
      { signal: r.signal },
    );
    if (message.stop_reason !== 'end_turn') throw new AiOutputError(`The model stopped early: ${message.stop_reason}`);
    const text = message.content.find((b) => b.type === 'text');
    return {
      json: parse(text?.text),
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
    };
  }
}

export class OpenAiProvider implements AiProvider {
  readonly name = 'openai';
  private readonly client: OpenAI;
  constructor(
    apiKey: string,
    readonly model: string,
  ) {
    this.client = new OpenAI({ apiKey, maxRetries: 0 });
  }
  async complete(r: AiRequest): Promise<AiResult> {
    const completion = await this.client.chat.completions.create(
      {
        model: this.model,
        max_completion_tokens: r.maxTokens,
        messages: [
          { role: 'system', content: r.system },
          { role: 'user', content: r.prompt },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: r.operation, strict: true, schema: toStrictSchema(r.schema) },
        },
      },
      { signal: r.signal },
    );
    const choice = completion.choices[0];
    if (choice?.finish_reason !== 'stop') throw new AiOutputError(`The model stopped early: ${choice?.finish_reason}`);
    return {
      json: parse(choice.message.content),
      inputTokens: completion.usage?.prompt_tokens ?? 0,
      outputTokens: completion.usage?.completion_tokens ?? 0,
    };
  }
}

export function createAiProvider(env: Env): AiProvider {
  if (env.AI_PROVIDER === 'anthropic') return new AnthropicProvider(env.ANTHROPIC_API_KEY!, env.ANTHROPIC_MODEL);
  if (env.AI_PROVIDER === 'openai') return new OpenAiProvider(env.OPENAI_API_KEY!, env.OPENAI_MODEL!);
  return new MockAiProvider();
}
