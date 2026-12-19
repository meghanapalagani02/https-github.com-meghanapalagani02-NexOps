import type { GroqModelId } from '../shared/types.ts';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const SUPPORTED_GROQ_MODELS: GroqModelId[] = ['openai/gpt-oss-120b', 'qwen/qwen3-32b'];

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

  const candidates: GroqModelId[] = [
    primaryModel,
    ...SUPPORTED_GROQ_MODELS.filter((m) => m !== primaryModel),
  ];

  let lastError = 'Groq request failed.';

  for (const model of candidates) {
    try {
      const body: Record<string, unknown> = {
        model,
        messages,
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
        const text = await res.text().catch(() => '');
        if (res.status === 429) {
          lastError = `Groq rate limit reached on ${model}.`;
          continue;
        }
        if (res.status === 404 || text.toLowerCase().includes('model')) {
          lastError = `Model ${model} unavailable on this Groq account.`;
          continue;
        }
        lastError = `Groq API error (${res.status}): ${text.slice(0, 220)}`;
        break;
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const rawContent = data.choices?.[0]?.message?.content;
      if (typeof rawContent !== 'string' || !rawContent.trim()) {
        lastError = `Groq returned an empty response for ${model}.`;
        continue;
      }

      // Clean any reasoning tags if emitted by Qwen3
      const cleaned = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      return {
        ok: true,
        content: cleaned || rawContent.trim(),
        modelUsed: model,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error calling Groq API.';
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
