const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, replacement: '[REDACTED_PRIVATE_KEY]' },
  { pattern: /\b(gsk_[A-Za-z0-9_-]{16,})\b/g, replacement: '[REDACTED_GROQ_KEY]' },
  { pattern: /\b(sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,})\b/g, replacement: '[REDACTED_API_KEY]' },
  { pattern: /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, replacement: '[REDACTED_GITHUB_TOKEN]' },
  { pattern: /\b(AIza[0-9A-Za-z_-]{28,})\b/g, replacement: '[REDACTED_GOOGLE_KEY]' },
  { pattern: /\b(AKIA[0-9A-Z]{16})\b/g, replacement: '[REDACTED_AWS_KEY]' },
  { pattern: /(Authorization\s*:\s*Bearer\s+)[^\s"',;]+/gi, replacement: '$1[REDACTED_TOKEN]' },
  { pattern: /(\bBearer\s+)[A-Za-z0-9._~+/-]{20,}=*/gi, replacement: '$1[REDACTED_TOKEN]' },
  { pattern: /((?:api[_-]?key|secret|password|passwd|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*["']?)(?!\[REDACTED)[^\s"',;\n]{6,}/gi, replacement: '$1[REDACTED]' },
  { pattern: /(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/([^:\s]+):([^@\s]+)@/gi, replacement: '$1://$2:[REDACTED]@' },
];

export function scrubSecrets(input: string): string {
  if (!input) return '';
  let out = input;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta?: Record<string, string | number | boolean | undefined>
): void {
  const safeMeta: Record<string, string | number | boolean> = {};
  if (meta) {
    for (const [key, val] of Object.entries(meta)) {
      if (val === undefined) continue;
      if (/key|token|secret|password|authorization|cookie|envelope|ciphertext/i.test(key)) continue;
      safeMeta[key] = typeof val === 'string' ? scrubSecrets(val).slice(0, 300) : val;
    }
  }
  const entry = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...safeMeta,
  });
  if (level === 'error') {
    console.error(entry);
  } else if (level === 'warn') {
    console.warn(entry);
  } else {
    console.info(entry);
  }
}

export function createSimpleRateLimiter(maxRequests: number, windowMs: number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return function checkRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const existing = buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      if (buckets.size > 500) {
        for (const [k, v] of buckets.entries()) {
          if (now >= v.resetAt) buckets.delete(k);
        }
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    if (existing.count >= maxRequests) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  };
}

export function getRateLimiterBackend(): 'upstash-redis' | 'in-memory' {
  const url = (process.env['UPSTASH_REDIS_REST_URL'] || '').trim();
  const token = (process.env['UPSTASH_REDIS_REST_TOKEN'] || '').trim();
  return url && token ? 'upstash-redis' : 'in-memory';
}

/**
 * Serverless-friendly rate limiter: uses Upstash Redis REST pipeline when
 * UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are configured, with a
 * clean bounded in-memory fallback otherwise.
 */
export function createDistributedRateLimiter(namespace: string, maxRequests: number, windowMs: number) {
  const memoryFallback = createSimpleRateLimiter(maxRequests, windowMs);
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));

  return async function check(key: string): Promise<{ allowed: boolean; retryAfterSec: number; backend: 'upstash-redis' | 'in-memory' }> {
    const baseUrl = (process.env['UPSTASH_REDIS_REST_URL'] || '').trim().replace(/\/+$/, '');
    const token = (process.env['UPSTASH_REDIS_REST_TOKEN'] || '').trim();
    if (!baseUrl || !token) {
      const local = memoryFallback(key);
      return { ...local, backend: 'in-memory' };
    }

    const bucketKey = `nexops:rl:${namespace}:${key}:${Math.floor(Date.now() / windowMs)}`;
    try {
      const res = await fetch(`${baseUrl}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', bucketKey],
          ['EXPIRE', bucketKey, String(windowSec + 5)],
        ]),
        signal: AbortSignal.timeout(2500),
      });
      if (!res.ok) {
        const local = memoryFallback(key);
        return { ...local, backend: 'in-memory' };
      }
      const data = (await res.json()) as Array<{ result?: number }>;
      const count = typeof data?.[0]?.result === 'number' ? data[0].result : 0;
      if (count > maxRequests) {
        const retryAfterSec = Math.max(1, Math.ceil((windowMs - (Date.now() % windowMs)) / 1000));
        return { allowed: false, retryAfterSec, backend: 'upstash-redis' };
      }
      return { allowed: true, retryAfterSec: 0, backend: 'upstash-redis' };
    } catch {
      const local = memoryFallback(key);
      return { ...local, backend: 'in-memory' };
    }
  };
}

