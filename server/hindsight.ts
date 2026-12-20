import crypto from 'node:crypto';
import { HindsightClient } from '@vectorize-io/hindsight-client';
import { scrubSecrets } from './security.ts';
import type { MemorySource, RecalledMemoryItem } from '../shared/types.ts';

const DEFAULT_CLOUD_URL = 'https://api.hindsight.vectorize.io';
const DEFAULT_BANK_ID = 'nexops-pipeline-agent';
const BANK_ID_PATTERN = /^[a-zA-Z0-9_-]{3,64}$/;

export function getHindsightEnvConfig(): {
  apiKey: string;
  baseUrl: string;
  defaultBankId: string;
  isCloud: boolean;
  configured: boolean;
  missingEnvVars: string[];
} {
  const apiKey = (process.env.HINDSIGHT_API_KEY || '').trim();
  const rawUrl = (process.env.HINDSIGHT_API_URL || DEFAULT_CLOUD_URL).trim().replace(/\/+$/, '');
  const baseUrl = rawUrl || DEFAULT_CLOUD_URL;
  const rawBank = (process.env.HINDSIGHT_BANK_ID || DEFAULT_BANK_ID).trim();
  const defaultBankId = BANK_ID_PATTERN.test(rawBank) ? rawBank : DEFAULT_BANK_ID;
  const isCloud = baseUrl.includes('hindsight.vectorize.io');
  const missingEnvVars: string[] = [];

  if (isCloud && !apiKey) {
    missingEnvVars.push('HINDSIGHT_API_KEY');
  }

  const configured = isCloud ? Boolean(apiKey) : Boolean(baseUrl);
  return { apiKey, baseUrl, defaultBankId, isCloud, configured, missingEnvVars };
}

export function resolveBankId(requested?: string): string {
  const cfg = getHindsightEnvConfig();
  if (requested && BANK_ID_PATTERN.test(requested.trim())) {
    return requested.trim();
  }
  return cfg.defaultBankId;
}

/**
 * Derives a deterministic, per-user isolated Hindsight bank ID from the verified Firebase UID.
 * Prevents cross-user memory leakage even if two users specify the same bank name.
 */
export function resolveUserBankId(uid: string, requested?: string): string {
  const base = resolveBankId(requested);
  const hash = crypto.createHash('sha256').update(uid).digest('hex').slice(0, 12);
  const prefix = base.slice(0, 48).replace(/[-_]+$/, '') || 'nexops';
  return `${prefix}-u${hash}`;
}

export function getHindsightMode(): MemorySource {
  const cfg = getHindsightEnvConfig();
  if (!cfg.configured) return 'local-demo';
  return cfg.isCloud ? 'hindsight-cloud' : 'hindsight-self-hosted';
}

function buildClient(): HindsightClient {
  const cfg = getHindsightEnvConfig();
  if (!cfg.configured) {
    throw new Error('Hindsight is not configured. Set HINDSIGHT_API_KEY in server secrets.');
  }
  return new HindsightClient({
    baseUrl: cfg.baseUrl,
    ...(cfg.apiKey ? { apiKey: cfg.apiKey } : {}),
    userAgent: 'nexops-devops-agent/1.0.0',
  });
}

export interface HindsightHealthResult {
  configured: boolean;
  connected: boolean;
  mode: MemorySource;
  baseUrl: string;
  bankId: string;
  apiVersion?: string;
  missingEnvVars: string[];
  error?: string;
}

export async function checkHindsightHealth(bankIdOverride?: string): Promise<HindsightHealthResult> {
  const cfg = getHindsightEnvConfig();
  const bankId = resolveBankId(bankIdOverride);

  if (!cfg.configured) {
    return {
      configured: false,
      connected: false,
      mode: 'local-demo',
      baseUrl: cfg.baseUrl,
      bankId,
      missingEnvVars: cfg.missingEnvVars,
      error: 'HINDSIGHT_API_KEY is not set in server secrets. Local workspace memory only.',
    };
  }

  try {
    const client = buildClient();
    const version = await client.getVersion({ signal: AbortSignal.timeout(8000) });
    return {
      configured: true,
      connected: true,
      mode: cfg.isCloud ? 'hindsight-cloud' : 'hindsight-self-hosted',
      baseUrl: cfg.baseUrl,
      bankId,
      apiVersion: version.api_version,
      missingEnvVars: [],
    };
  } catch (err) {
    const message = err instanceof Error ? scrubSecrets(err.message) : 'Unable to reach Hindsight endpoint.';
    return {
      configured: true,
      connected: false,
      mode: 'local-demo',
      baseUrl: cfg.baseUrl,
      bankId,
      missingEnvVars: [],
      error: message,
    };
  }
}

export async function ensureNexopsBank(bankIdOverride?: string): Promise<{
  ok: boolean;
  bankId: string;
  mode: MemorySource;
  error?: string;
}> {
  const bankId = resolveBankId(bankIdOverride);
  const cfg = getHindsightEnvConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      bankId,
      mode: 'local-demo',
      error: 'HINDSIGHT_API_KEY is missing. Configure it in server secrets to initialize a live Hindsight bank.',
    };
  }

  try {
    const client = buildClient();
    await client.createBank(bankId, {
      name: 'NEXOPS Pipeline Agent',
      reflectMission:
        'Analyze historical deployment failures, recurring infrastructure change regressions, and verified mitigations to warn engineers before similar changes reach production.',
      retainMission:
        'Extract service name, deployment version, environment, exact infrastructure/configuration change, error signature, root cause, downstream impact, resolution, and preventive action.',
      dispositionSkepticism: 4,
      dispositionLiteralism: 4,
      enableObservations: true,
      signal: AbortSignal.timeout(10000),
    });
    return {
      ok: true,
      bankId,
      mode: cfg.isCloud ? 'hindsight-cloud' : 'hindsight-self-hosted',
    };
  } catch (err) {
    return {
      ok: false,
      bankId,
      mode: 'local-demo',
      error: err instanceof Error ? scrubSecrets(err.message) : 'Failed to initialize Hindsight memory bank.',
    };
  }
}

export interface RetainIncidentPayload {
  service: string;
  version?: string;
  environment: string;
  outcome: 'failed' | 'succeeded' | 'rolled_back' | 'prevented' | 'note';
  infraChanges?: string;
  configChanges?: string;
  errorMessage?: string;
  rootCause?: string;
  impact?: string;
  resolution?: string;
  preventiveAction?: string;
  summary: string;
  tags?: string[];
  documentId?: string;
}

export async function retainToHindsight(
  bankIdOverride: string | undefined,
  payload: RetainIncidentPayload
): Promise<{
  ok: boolean;
  connected: boolean;
  source: MemorySource;
  bankId: string;
  documentId: string;
  structuredContent: string;
  latencyMs: number;
  liveError?: string;
}> {
  const started = Date.now();
  const bankId = resolveBankId(bankIdOverride);
  const documentId =
    payload.documentId && /^[a-zA-Z0-9_-]{3,128}$/.test(payload.documentId)
      ? payload.documentId
      : `nexops-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const structuredContent = scrubSecrets(
    [
      `Deployment Memory — Service: ${payload.service} (${payload.version || 'unspecified'})`,
      `Environment: ${payload.environment} | Outcome: ${payload.outcome}`,
      `Summary: ${payload.summary}`,
      payload.infraChanges ? `Infrastructure Changes: ${payload.infraChanges}` : '',
      payload.configChanges ? `Configuration Changes: ${payload.configChanges}` : '',
      payload.errorMessage ? `Error Signature: ${payload.errorMessage}` : '',
      payload.rootCause ? `Root Cause: ${payload.rootCause}` : '',
      payload.impact ? `Downstream Impact: ${payload.impact}` : '',
      payload.resolution ? `Resolution: ${payload.resolution}` : '',
      payload.preventiveAction ? `Preventive Action: ${payload.preventiveAction}` : '',
    ]
      .filter(Boolean)
      .join('\n')
  );

  const cfg = getHindsightEnvConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      connected: false,
      source: 'local-demo',
      bankId,
      documentId,
      structuredContent,
      latencyMs: Date.now() - started,
      liveError: 'HINDSIGHT_API_KEY is not configured. Entry was NOT sent to Hindsight Cloud; save in local Firestore mirror only.',
    };
  }

  try {
    const client = buildClient();
    const tags = Array.from(
      new Set([
        'nexops',
        `service:${payload.service.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`,
        `env:${payload.environment.toLowerCase()}`,
        `outcome:${payload.outcome}`,
        ...(payload.tags || []).slice(0, 6),
      ])
    ).slice(0, 12);

    await client.retain(bankId, structuredContent, {
      timestamp: new Date(),
      context: scrubSecrets(`NEXOPS deployment ${payload.outcome} on ${payload.service} (${payload.environment})`),
      documentId,
      tags,
      metadata: {
        service: payload.service.slice(0, 100),
        version: (payload.version || '').slice(0, 64),
        environment: payload.environment.slice(0, 32),
        outcome: payload.outcome,
      },
      signal: AbortSignal.timeout(15000),
    });

    return {
      ok: true,
      connected: true,
      source: cfg.isCloud ? 'hindsight-cloud' : 'hindsight-self-hosted',
      bankId,
      documentId,
      structuredContent,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      connected: false,
      source: 'local-demo',
      bankId,
      documentId,
      structuredContent,
      latencyMs: Date.now() - started,
      liveError: err instanceof Error ? scrubSecrets(err.message) : 'Hindsight retain failed.',
    };
  }
}

export async function recallFromHindsight(
  bankIdOverride: string | undefined,
  query: string,
  options?: { tags?: string[]; maxTokens?: number }
): Promise<{
  connected: boolean;
  source: MemorySource;
  bankId: string;
  items: RecalledMemoryItem[];
  latencyMs: number;
  liveError?: string;
}> {
  const started = Date.now();
  const bankId = resolveBankId(bankIdOverride);
  const cfg = getHindsightEnvConfig();

  if (!cfg.configured) {
    return {
      connected: false,
      source: 'local-demo',
      bankId,
      items: [],
      latencyMs: Date.now() - started,
    };
  }

  try {
    const client = buildClient();
    const res = await client.recall(bankId, scrubSecrets(query), {
      budget: 'mid',
      maxTokens: options?.maxTokens ?? 2048,
      includeEntities: true,
      tags: options?.tags,
      tagsMatch: options?.tags?.length ? 'any' : undefined,
      signal: AbortSignal.timeout(15000),
    });

    const source: MemorySource = cfg.isCloud ? 'hindsight-cloud' : 'hindsight-self-hosted';
    const items: RecalledMemoryItem[] = (res.results || []).slice(0, 12).map((r, idx) => {
      const metadata = (r.metadata || {}) as Record<string, string>;
      return {
        id: r.id || `hs-${idx}`,
        text: r.text || '',
        type: r.type || undefined,
        context: r.context || undefined,
        tags: r.tags || undefined,
        source,
        relevanceLabel: idx < 2 ? 'High Match' : idx < 5 ? 'Related Pattern' : 'Context',
        score: Math.max(0.35, Number((0.95 - idx * 0.08).toFixed(2))),
        service: metadata.service || undefined,
        environment: metadata.environment || undefined,
        timestamp: r.mentioned_at || r.occurred_start || undefined,
      };
    });

    return {
      connected: true,
      source,
      bankId,
      items,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    return {
      connected: false,
      source: 'local-demo',
      bankId,
      items: [],
      latencyMs: Date.now() - started,
      liveError: err instanceof Error ? scrubSecrets(err.message) : 'Hindsight recall request failed.',
    };
  }
}

export async function reflectWithHindsight(
  bankIdOverride: string | undefined,
  query: string,
  context?: string
): Promise<{
  connected: boolean;
  source: MemorySource;
  bankId: string;
  text: string;
  basedOnCount: number;
  latencyMs: number;
  liveError?: string;
}> {
  const started = Date.now();
  const bankId = resolveBankId(bankIdOverride);
  const cfg = getHindsightEnvConfig();

  if (!cfg.configured) {
    return {
      connected: false,
      source: 'local-demo',
      bankId,
      text: '',
      basedOnCount: 0,
      latencyMs: Date.now() - started,
    };
  }

  try {
    const client = buildClient();
    const res = await client.reflect(bankId, scrubSecrets(query), {
      context: context ? scrubSecrets(context) : undefined,
      budget: 'low',
      includeFacts: true,
      signal: AbortSignal.timeout(20000),
    });

    const basedOnMemories = res.based_on?.memories?.length || 0;
    return {
      connected: true,
      source: cfg.isCloud ? 'hindsight-cloud' : 'hindsight-self-hosted',
      bankId,
      text: res.text || '',
      basedOnCount: basedOnMemories,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    return {
      connected: false,
      source: 'local-demo',
      bankId,
      text: '',
      basedOnCount: 0,
      latencyMs: Date.now() - started,
      liveError: err instanceof Error ? scrubSecrets(err.message) : 'Hindsight reflect request failed.',
    };
  }
}

export async function listHindsightMemories(
  bankIdOverride: string | undefined,
  options?: { q?: string; limit?: number }
): Promise<{
  connected: boolean;
  source: MemorySource;
  bankId: string;
  total: number;
  items: Array<{ id: string; text: string; type?: string; tags?: string[]; createdAt?: string; context?: string }>;
  error?: string;
}> {
  const bankId = resolveBankId(bankIdOverride);
  const cfg = getHindsightEnvConfig();
  if (!cfg.configured) {
    return {
      connected: false,
      source: 'local-demo',
      bankId,
      total: 0,
      items: [],
      error: 'HINDSIGHT_API_KEY is not configured.',
    };
  }

  try {
    const client = buildClient();
    const res = await client.listMemories(bankId, {
      limit: Math.min(Math.max(options?.limit || 30, 1), 100),
      q: options?.q ? scrubSecrets(options.q) : undefined,
      signal: AbortSignal.timeout(12000),
    });
    return {
      connected: true,
      source: cfg.isCloud ? 'hindsight-cloud' : 'hindsight-self-hosted',
      bankId,
      total: res.total ?? (res.items || []).length,
      items: (res.items || []).map((item) => ({
        id: item.id,
        text: item.text || '',
        type: item.fact_type || undefined,
        tags: item.tags || undefined,
        createdAt: item.mentioned_at || undefined,
        context: item.context || undefined,
      })),
    };
  } catch (err) {
    return {
      connected: false,
      source: 'local-demo',
      bankId,
      total: 0,
      items: [],
      error: err instanceof Error ? scrubSecrets(err.message) : 'Failed to list Hindsight memories.',
    };
  }
}
