import type {
  ContributingFactor,
  MemoryLogRecord,
  MemorySource,
  RecalledMemoryItem,
  RecommendedMitigation,
  RiskLevel,
} from '../shared/types.ts';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'over', 'after',
  'before', 'when', 'where', 'have', 'been', 'will', 'were', 'was', 'are', 'not',
  'but', 'can', 'has', 'had', 'out', 'all', 'any', 'deployment', 'service', 'version',
  'change', 'changes', 'update', 'updated',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

export function scoreToRiskLevel(score: number): RiskLevel {
  if (score >= 75) return 'critical';
  if (score >= 52) return 'high';
  if (score >= 28) return 'moderate';
  return 'low';
}

export function localRecallFromMemories(
  query: string,
  service: string | undefined,
  memories: Array<{
    id: string;
    service?: string;
    environment?: string;
    summary: string;
    content?: string;
    rootCause?: string;
    resolution?: string;
    tags?: string[];
    createdAtIso?: string;
  }>,
  limit = 6
): RecalledMemoryItem[] {
  const qTokens = tokenize(`${query} ${service || ''}`);
  const serviceNorm = (service || '').toLowerCase().trim();

  const scored = memories
    .map((m) => {
      const hay = `${m.service || ''} ${m.environment || ''} ${m.summary} ${m.content || ''} ${m.rootCause || ''} ${m.resolution || ''} ${(m.tags || []).join(' ')}`.toLowerCase();
      let hits = 0;
      for (const tok of qTokens) {
        if (hay.includes(tok)) hits += 1;
      }
      const sameService = serviceNorm && (m.service || '').toLowerCase().includes(serviceNorm);
      const rawScore = hits * 0.14 + (sameService ? 0.35 : 0);
      const clamped = Math.min(0.96, Number(rawScore.toFixed(2)));
      return { memory: m, score: clamped, hits, sameService };
    })
    .filter((entry) => entry.sameService || entry.hits >= 2 || (qTokens.length <= 2 && entry.hits >= 1))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return scored.map(({ memory, score }, idx) => ({
    id: memory.id,
    text: memory.content || memory.summary,
    type: 'experience',
    context: memory.summary,
    tags: memory.tags,
    source: 'local-demo',
    relevanceLabel: idx < 2 && score >= 0.45 ? 'High Match' : score >= 0.28 ? 'Related Pattern' : 'Context',
    score,
    service: memory.service,
    environment: memory.environment,
    rootCause: memory.rootCause,
    resolution: memory.resolution,
    timestamp: memory.createdAtIso,
  }));
}

export interface DeterministicRiskInput {
  service: string;
  version: string;
  environment: string;
  infraChanges?: string;
  configChanges?: string;
  errorLog?: string;
  recalledMemories: RecalledMemoryItem[];
  memorySource: MemorySource;
}

const HIGH_RISK_KEYWORDS: Array<{ pattern: RegExp; label: string; points: number; explanation: string }> = [
  {
    pattern: /(migration|schema|alter table|drop column|backfill|prisma|flyway|alembic)/i,
    label: 'Database schema or migration change',
    points: 18,
    explanation: 'Schema changes can lock production tables or break backward compatibility with running pods.',
  },
  {
    pattern: /(pgbouncer|pool|max_connections|pool_size|timeout|connection)/i,
    label: 'Connection pool or timeout adjustment',
    points: 16,
    explanation: 'Pooler limits and idle timeouts frequently trigger cascading exhaustion under peak traffic.',
  },
  {
    pattern: /(iam|rbac|secret|credential|kms|jwt|oauth|tls|cert|ssl|ingress)/i,
    label: 'Authentication, TLS, or IAM change',
    points: 15,
    explanation: 'Access and certificate changes can abruptly block service-to-service or edge traffic.',
  },
  {
    pattern: /(memory|oom|heap|cpu limit|autoscal|hpa|replica|node pool|kubernetes|helm)/i,
    label: 'Compute limits or autoscaling change',
    points: 12,
    explanation: 'Tight resource limits or aggressive scaling thresholds risk OOMKills and cold-start latency spikes.',
  },
  {
    pattern: /(redis|cache|ttl|kafka|queue|consumer|retry|backoff)/i,
    label: 'Caching or messaging behavior change',
    points: 11,
    explanation: 'Cache invalidation or retry loops can amplify load onto downstream datastores.',
  },
  {
    pattern: /(env|flag|feature|configmap|region|failover|dns)/i,
    label: 'Runtime configuration change',
    points: 8,
    explanation: 'Unvalidated environment or config updates can diverge between staging and production.',
  },
];

export function evaluateDeterministicRisk(input: DeterministicRiskInput): {
  evidenceScore: number;
  riskLevel: RiskLevel;
  withoutMemoryScore: number;
  withoutMemoryLevel: RiskLevel;
  withoutMemorySummary: string;
  missedInsights: string[];
  contributingFactors: ContributingFactor[];
  mitigations: RecommendedMitigation[];
  headline: string;
  reasoningSummary: string;
} {
  const combinedText = `${input.service} ${input.infraChanges || ''} ${input.configChanges || ''} ${input.errorLog || ''}`;
  const factors: ContributingFactor[] = [];

  // Baseline for environment
  const envPoints = input.environment === 'production' ? 14 : input.environment === 'staging' ? 6 : 2;
  factors.push({
    factor: `Target environment: ${input.environment}`,
    impact: input.environment === 'production' ? 'medium' : 'low',
    points: envPoints,
    explanation:
      input.environment === 'production'
        ? 'Production deployments carry direct customer blast radius.'
        : 'Non-production deployments have lower blast radius than production.',
  });

  let staticScore = envPoints;
  for (const rule of HIGH_RISK_KEYWORDS) {
    if (rule.pattern.test(combinedText)) {
      staticScore += rule.points;
      factors.push({
        factor: rule.label,
        impact: rule.points >= 15 ? 'high' : 'medium',
        points: rule.points,
        explanation: rule.explanation,
      });
    }
  }

  if (input.errorLog && input.errorLog.trim().length > 0) {
    staticScore += 14;
    factors.push({
      factor: 'Build, test, or staging error signals attached',
      impact: 'high',
      points: 14,
      explanation: 'Pre-production log errors strongly elevate the chance of production regression.',
    });
  }

  const withoutMemoryScore = Math.min(68, Math.max(8, staticScore));
  const withoutMemoryLevel = scoreToRiskLevel(withoutMemoryScore);

  // Memory-backed signal
  const highMatches = input.recalledMemories.filter((m) => m.score >= 0.45);
  const memoryPoints =
    input.recalledMemories.length === 0
      ? 0
      : Math.min(34, 14 + highMatches.length * 10 + Math.max(0, input.recalledMemories.length - highMatches.length) * 4);

  if (input.recalledMemories.length > 0) {
    factors.unshift({
      factor: `${input.recalledMemories.length} matching historical incident${input.recalledMemories.length === 1 ? '' : 's'} recalled`,
      impact: memoryPoints >= 20 ? 'high' : 'medium',
      points: memoryPoints,
      explanation: `Retrieved from ${input.memorySource === 'local-demo' ? 'the local demo memory bank' : 'Hindsight'} based on service, infrastructure, and failure-pattern similarity.`,
    });
  }

  const evidenceScore = Math.min(96, Math.max(8, staticScore + memoryPoints));
  const riskLevel = scoreToRiskLevel(evidenceScore);

  const missedInsights = input.recalledMemories.slice(0, 3).map((m) => {
    if (m.rootCause) return `Past root cause (${m.service || 'service'}): ${m.rootCause}`;
    return `Past memory: ${m.context || m.text.slice(0, 120)}`;
  });

  const mitigations: RecommendedMitigation[] = [];
  for (const mem of input.recalledMemories.slice(0, 3)) {
    if (mem.resolution) {
      mitigations.push({
        action: mem.resolution,
        priority: 'critical',
        whyItMatters: `Directly resolved a matching incident on ${mem.service || input.service} (${mem.environment || input.environment}).`,
      });
    }
  }

  if (/(migration|schema|alter table|backfill)/i.test(combinedText)) {
    mitigations.push({
      action: 'Split schema migration into expand-and-contract steps and verify lock timeout before deploy.',
      priority: 'critical',
      whyItMatters: 'Avoids blocking active writes or breaking older pods during rolling updates.',
    });
  }
  if (/(pgbouncer|pool|max_connections|timeout)/i.test(combinedText)) {
    mitigations.push({
      action: 'Load-test pooler saturation at 1.5x peak concurrency and set explicit client connect timeouts.',
      priority: 'recommended',
      whyItMatters: 'Catches connection exhaustion in staging before customer traffic hits production.',
    });
  }
  if (input.environment === 'production') {
    mitigations.push({
      action: 'Roll out via 10% canary with automated rollback on 5xx error rate or p95 latency spikes.',
      priority: mitigations.length === 0 ? 'critical' : 'recommended',
      whyItMatters: 'Limits blast radius if an unforeseen interaction occurs post-release.',
    });
  }
  if (mitigations.length === 0) {
    mitigations.push({
      action: 'Verify smoke tests and health probes in staging before promoting to production.',
      priority: 'recommended',
      whyItMatters: 'Establishes baseline readiness and ensures clean rollback posture.',
    });
  }

  const headline =
    input.recalledMemories.length > 0
      ? `Elevated ${riskLevel} risk detected for ${input.service} ${input.version} based on ${input.recalledMemories.length} historical pattern${input.recalledMemories.length === 1 ? '' : 's'}.`
      : `Baseline ${riskLevel} risk assessment for ${input.service} ${input.version} (no closely matching prior incidents recalled yet).`;

  const reasoningSummary =
    input.recalledMemories.length > 0
      ? `Without historical memory, this change scores ${withoutMemoryScore}/100 (${withoutMemoryLevel}) from change keywords alone. After recalling ${input.recalledMemories.length} related incident${input.recalledMemories.length === 1 ? '' : 's'}, the evidence-based score rises to ${evidenceScore}/100 (${riskLevel}) because similar changes have previously triggered production regressions.`
      : `Static change analysis yields ${evidenceScore}/100 (${riskLevel}). Once deployment outcomes are retained in Hindsight, future assessments for ${input.service} will surface matching root causes automatically.`;

  const withoutMemorySummary = `Evaluated solely from environment (${input.environment}) and change keywords without prior incident context. Blind to past regressions on ${input.service}.`;

  return {
    evidenceScore,
    riskLevel,
    withoutMemoryScore,
    withoutMemoryLevel,
    withoutMemorySummary,
    missedInsights,
    contributingFactors: factors.slice(0, 6),
    mitigations: mitigations.slice(0, 5),
    headline,
    reasoningSummary,
  };
}

export function buildLocalReflection(
  query: string,
  memories: Array<Pick<MemoryLogRecord, 'service' | 'environment' | 'summary' | 'rootCause' | 'resolution' | 'operation'>>
): string {
  const retainMemories = memories.filter((m) => m.operation === 'retain');
  if (retainMemories.length === 0) {
    return 'No retained deployment incidents are available yet. Record a deployment failure and retain its root cause to enable historical reflection.';
  }
  const byService = new Map<string, number>();
  const rootCauses: string[] = [];
  const fixes: string[] = [];

  for (const m of retainMemories) {
    const svc = m.service || 'unknown-service';
    byService.set(svc, (byService.get(svc) || 0) + 1);
    if (m.rootCause && rootCauses.length < 4) rootCauses.push(`${svc}: ${m.rootCause}`);
    if (m.resolution && fixes.length < 4) fixes.push(`${svc}: ${m.resolution}`);
  }

  const topServices = Array.from(byService.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([svc, count]) => `${svc} (${count} retained)`)
    .join(', ');

  return [
    `Reflection (local demo mode — connect Hindsight Cloud for semantic graph reflection):`,
    `Query: "${query}"`,
    `Analyzed ${retainMemories.length} retained incident record${retainMemories.length === 1 ? '' : 's'}. Most frequently referenced services: ${topServices}.`,
    rootCauses.length > 0 ? `Recurring root causes:\n- ${rootCauses.join('\n- ')}` : '',
    fixes.length > 0 ? `Proven mitigations to apply before production:\n- ${fixes.join('\n- ')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}
