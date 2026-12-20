import type { z } from 'zod';
import { scrubSecrets } from './security.ts';
import type { GroqModelId } from '../shared/types.ts';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const SUPPORTED_GROQ_MODELS: GroqModelId[] = ['openai/gpt-oss-120b', 'qwen/qwen3-32b'];
const MAX_RETRIES_PER_MODEL = 2;

export function getGroqEnvConfig(): {
  apiKey: string;
  configured: boolean;
  activeModel: GroqModelId;
  supportedModels: GroqModelId[];
  missingEnvVars: string[];
} {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  const envModel = (process.env.GROQ_MODEL || '').trim() as GroqModelId;
  const activeModel = SUPPORTED_GROQ_MODELS.includes(envModel) ? envModel : 'openai/gpt-oss-120b';
  return {
    apiKey,
    configured: Boolean(apiKey),
    activeModel,
    supportedModels: SUPPORTED_GROQ_MODELS,
    missingEnvVars: apiKey ? [] : ['GROQ_API_KEY'],
  };
}

export function resolveGroqModel(requested?: string): GroqModelId {
  if (requested && SUPPORTED_GROQ_MODELS.includes(requested as GroqModelId)) {
    return requested as GroqModelId;
  }
  return getGroqEnvConfig().activeModel;
}

export interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GroqCompletionResult {
  ok: boolean;
  content: string;
  modelUsed: GroqModelId;
  latencyMs: number;
  error?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseJsonWithSchema<T>(raw: string, schema: z.ZodType<T>): T | null {
  try {
    const cleaned = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed: unknown = JSON.parse(cleaned);
    const result = schema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export async function callGroqChat(
  messages: GroqMessage[],
  options?: { model?: string; temperature?: number; maxTokens?: number; jsonMode?: boolean }
): Promise<GroqCompletionResult> {
  const started = Date.now();
  const cfg = getGroqEnvConfig();
  const primaryModel = resolveGroqModel(options?.model);

  if (!cfg.configured) {
    return {
      ok: false,
      content: '',
      modelUsed: primaryModel,
      latencyMs: Date.now() - started,
      error: 'GROQ_API_KEY is not configured in server secrets.',
    };
  }

  const sanitizedMessages: GroqMessage[] = messages.map((m) => ({
    role: m.role,
    content: scrubSecrets(m.content),
  }));

  const candidates: GroqModelId[] = [
    primaryModel,
    ...SUPPORTED_GROQ_MODELS.filter((m) => m !== primaryModel),
  ];

  let lastError = 'Groq request failed.';

  for (const model of candidates) {
    for (let attempt = 0; attempt <= MAX_RETRIES_PER_MODEL; attempt++) {
      try {
        const body: Record<string, unknown> = {
          model,
          messages: sanitizedMessages,
          temperature: options?.temperature ?? 0.2,
          max_tokens: options?.maxTokens ?? 900,
        };
        if (options?.jsonMode) {
          body.response_format = { type: 'json_object' };
        }

        const res = await fetch(GROQ_API_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(22000),
        });

        if (!res.ok) {
          const text = scrubSecrets((await res.text().catch(() => '')).slice(0, 220));
          const isTransient = res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
          if (isTransient && attempt < MAX_RETRIES_PER_MODEL) {
            lastError = `Groq transient error (${res.status}) on ${model}.`;
            await sleep(450 * (attempt + 1));
            continue;
          }
          if (res.status === 429) {
            lastError = `Groq rate limit reached on ${model}.`;
            break;
          }
          if (res.status === 404 || text.toLowerCase().includes('model')) {
            lastError = `Model ${model} unavailable on this Groq account.`;
            break;
          }
          lastError = `Groq API error (${res.status}): ${text || 'request rejected'}`;
          return {
            ok: false,
            content: '',
            modelUsed: model,
            latencyMs: Date.now() - started,
            error: lastError,
          };
        }

        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string | null } }>;
        };
        const rawContent = data.choices?.[0]?.message?.content;
        if (typeof rawContent !== 'string' || !rawContent.trim()) {
          lastError = `Groq returned an empty response for ${model}.`;
          break;
        }

        const cleaned = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        return {
          ok: true,
          content: cleaned || rawContent.trim(),
          modelUsed: model,
          latencyMs: Date.now() - started,
        };
      } catch (err) {
        const msg = err instanceof Error ? scrubSecrets(err.message) : 'Network error calling Groq API.';
        lastError = msg;
        if (attempt < MAX_RETRIES_PER_MODEL) {
          await sleep(400 * (attempt + 1));
          continue;
        }
      }
    }
  }

  return {
    ok: false,
    content: '',
    modelUsed: primaryModel,
    latencyMs: Date.now() - started,
    error: lastError,
  };
}

export async function testGroqConnection(requestedModel?: string): Promise<{
  configured: boolean;
  connected: boolean;
  modelUsed: GroqModelId;
  latencyMs: number;
  error?: string;
}> {
  const cfg = getGroqEnvConfig();
  const model = resolveGroqModel(requestedModel);
  if (!cfg.configured) {
    return {
      configured: false,
      connected: false,
      modelUsed: model,
      latencyMs: 0,
      error: 'GROQ_API_KEY is not set in server secrets.',
    };
  }

  const res = await callGroqChat(
    [
      { role: 'system', content: 'Respond with exactly: NEXOPS_OK' },
      { role: 'user', content: 'Health check ping' },
    ],
    { model, maxTokens: 16, temperature: 0 }
  );

  return {
    configured: true,
    connected: res.ok,
    modelUsed: res.modelUsed,
    latencyMs: res.latencyMs,
    error: res.ok ? undefined : res.error,
  };
}
