import type { DeploymentRecord, IncidentRecord, MemoryLogRecord } from '../../shared/types.ts';

export interface SeedPayload {
  deployments: Omit<DeploymentRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>[];
  incidents: Omit<IncidentRecord, 'id' | 'ownerId' | 'createdAtIso' | 'updatedAtIso'>[];
  memoryLogs: Omit<MemoryLogRecord, 'id' | 'ownerId' | 'createdAtIso'>[];
}

export function buildSyntheticDemoData(bankId: string): SeedPayload {
  const deployments: SeedPayload['deployments'] = [
    {
      service: 'payments-api',
      version: 'v2.11.4',
      environment: 'production',
      status: 'failed',
      infraChanges: 'PgBouncer max_client_conn lowered from 800 to 300; pool_mode switched to session.',
      configChanges: 'DB_POOL_IDLE_TIMEOUT_MS=5000, RETRY_MAX_ATTEMPTS=5',
      summary: 'Connection pool tuning release triggered checkout 503 exhaustion.',
      errorMessage: 'PgBouncerError: no more connections allowed (max_client_conn=300)',
      failureLog: `[14:12:04Z] INFO payments-api v2.11.4 rollout reached 40% pods\n[14:13:18Z] WARN db.pool waiting_clients=142 active=300/300\n[14:13:29Z] ERROR PgBouncerError: no more connections allowed (max_client_conn=300)\n[14:13:41Z] ERROR POST /v1/charges 503 Service Unavailable (retry storm active)\n[14:15:02Z] INFO automated rollback to v2.11.3 initiated`,
      rootCause:
        'Session-mode PgBouncer combined with lowered max_client_conn (300) and aggressive 5x client retries exhausted available database connections during traffic burst.',
      resolution:
        'Reverted pool_mode to transaction, restored max_client_conn to 900, and added jittered exponential backoff with max 2 retries on charge timeouts.',
      preventiveActions: [
        'Keep PgBouncer in transaction mode for stateless API pods.',
        'Cap retry attempts at 2 with jitter to prevent retry storms.',
        'Run staging saturation test at 1.5x peak TPS before production promotion.',
      ],
      stages: [
        { name: 'Build', state: 'passed', durationSec: 84 },
        { name: 'Test', state: 'passed', durationSec: 162 },
        { name: 'Staging', state: 'passed', durationSec: 95, note: 'Low traffic missed pool exhaustion.' },
        { name: 'Production', state: 'failed', durationSec: 178, note: '503 spike at 40% rollout.' },
      ],
      riskScore: 81,
      riskLevel: 'critical',
      isSynthetic: true,
      retainedInHindsight: true,
      deployedBy: 'release-bot (demo)',
    },
    {
      service: 'billing-service',
      version: 'v4.8.0',
      environment: 'production',
      status: 'rolled_back',
      infraChanges: 'Flyway migration 084 adding NOT NULL column invoice_region with backfill.',
      configChanges: 'MIGRATION_LOCK_TIMEOUT=0 (disabled)',
      summary: 'Synchronous table rewrite blocked invoice writes for 11 minutes.',
      errorMessage: 'LockWaitTimeout: relation "invoices" locked by ALTER TABLE',
      failureLog: `[09:04:11Z] INFO running flyway migration V084__add_invoice_region.sql\n[09:05:44Z] WARN active queries blocked on AccessExclusiveLock(invoices)\n[09:07:10Z] ERROR billing-service health check timeout (db write stalled)`,
      rootCause:
        'Single-step NOT NULL column migration with inline backfill acquired an AccessExclusiveLock on a 42M-row invoices table during business hours.',
      resolution:
        'Aborted migration and rolled back. Re-implemented via expand-and-contract: nullable column first, batched backfill, then validate constraint NOT VALID.',
      preventiveActions: [
        'Always set lock_timeout=2s on PostgreSQL DDL migrations.',
        'Split NOT NULL + backfill migrations into separate expand-and-contract deploys.',
      ],
      stages: [
        { name: 'Build', state: 'passed', durationSec: 72 },
        { name: 'Test', state: 'passed', durationSec: 194 },
        { name: 'Staging', state: 'passed', durationSec: 65, note: 'Small staging DB masked lock.' },
        { name: 'Production', state: 'failed', durationSec: 210, note: 'Table lock blocked writes.' },
      ],
      riskScore: 76,
      riskLevel: 'critical',
      isSynthetic: true,
      retainedInHindsight: true,
      deployedBy: 'release-bot (demo)',
    },
    {
      service: 'auth-gateway',
      version: 'v1.19.2',
      environment: 'production',
      status: 'succeeded',
      infraChanges: 'Updated ingress TLS policy to TLS 1.3 minimum.',
      configChanges: 'JWT_CLOCK_SKEW_SEC=30, JWKS_CACHE_TTL_SEC=300',
      summary: 'Hardened TLS and stabilized JWKS key rotation window.',
      stages: [
        { name: 'Build', state: 'passed', durationSec: 54 },
        { name: 'Test', state: 'passed', durationSec: 118 },
        { name: 'Staging', state: 'passed', durationSec: 88 },
        { name: 'Production', state: 'passed', durationSec: 142 },
      ],
      riskScore: 34,
      riskLevel: 'moderate',
      isSynthetic: true,
      retainedInHindsight: true,
      resolution: 'Canary rollout verified zero 401 spikes across edge POPs.',
      deployedBy: 'release-bot (demo)',
    },
    {
      service: 'checkout-worker',
      version: 'v3.5.1',
      environment: 'production',
      status: 'failed',
      infraChanges: 'Redis cluster TTL lowered globally from 3600s to 60s for cart sessions.',
      configChanges: 'CACHE_WARM_ON_BOOT=false',
      summary: 'Aggressive TTL caused Redis miss storm and downstream MySQL CPU saturation.',
      errorMessage: 'MySQLTooManyConnections: primary writer CPU at 99%',
      failureLog: `[18:22:01Z] WARN redis.hit_ratio dropped from 0.94 to 0.21\n[18:22:30Z] ERROR mysql.writer cpu_util=99.4% queue_depth=812\n[18:23:12Z] ERROR checkout-worker job timeout after 15000ms`,
      rootCause:
        'Global 60-second TTL expired hot catalog and cart keys simultaneously, causing a thundering herd cache stampede against the primary database.',
      resolution:
        'Restored TTL to 1800s with +/-15% random jitter and enabled request coalescing (singleflight) on cache misses.',
      preventiveActions: [
        'Add randomized jitter to cache TTLs to avoid synchronized expiration.',
        'Enable singleflight/coalescing before reducing cache lifetimes.',
      ],
      stages: [
        { name: 'Build', state: 'passed', durationSec: 63 },
        { name: 'Test', state: 'passed', durationSec: 129 },
        { name: 'Staging', state: 'passed', durationSec: 74 },
        { name: 'Production', state: 'failed', durationSec: 155 },
      ],
      riskScore: 69,
      riskLevel: 'high',
      isSynthetic: true,
      retainedInHindsight: true,
      deployedBy: 'release-bot (demo)',
    },
    {
      service: 'search-indexer',
      version: 'v2.4.0',
      environment: 'production',
      status: 'succeeded',
      infraChanges: 'Kubernetes pod memory limit raised from 2Gi to 4Gi; HPA target 70%.',
      configChanges: 'NODE_OPTIONS=--max-old-space-size=3072',
      summary: 'Resolved previous OOMKills by aligning V8 heap cap to 75% of container limit.',
      stages: [
        { name: 'Build', state: 'passed', durationSec: 91 },
        { name: 'Test', state: 'passed', durationSec: 147 },
        { name: 'Staging', state: 'passed', durationSec: 112 },
        { name: 'Production', state: 'passed', durationSec: 168 },
      ],
      riskScore: 26,
      riskLevel: 'low',
      isSynthetic: true,
      retainedInHindsight: true,
      resolution: 'Zero pod restarts observed over 72-hour soak window.',
      deployedBy: 'release-bot (demo)',
    },
    {
      service: 'payments-api',
      version: 'v2.14.0',
      environment: 'production',
      status: 'planned',
      infraChanges: 'PgBouncer pool tuning (max_client_conn=350, session mode) and schema index migration.',
      configChanges: 'RETRY_MAX_ATTEMPTS=4, DB_POOL_IDLE_TIMEOUT_MS=6000',
      summary: 'Upcoming high-risk payments release — ideal for Before vs After memory demo.',
      stages: [
        { name: 'Build', state: 'passed', durationSec: 88 },
        { name: 'Test', state: 'passed', durationSec: 170 },
        { name: 'Staging', state: 'pending', note: 'Awaiting pre-deployment risk review.' },
        { name: 'Production', state: 'pending' },
      ],
      riskScore: 86,
      riskLevel: 'critical',
      isSynthetic: true,
      retainedInHindsight: false,
      deployedBy: 'release-bot (demo)',
    },
    {
      service: 'notification-hub',
      version: 'v1.8.3',
      environment: 'staging',
      status: 'succeeded',
      infraChanges: 'Added dead-letter queue for webhook delivery failures.',
      configChanges: 'WEBHOOK_TIMEOUT_MS=4000',
      summary: 'Clean staging rollout isolating slow customer webhook endpoints.',
      stages: [
        { name: 'Build', state: 'passed', durationSec: 47 },
        { name: 'Test', state: 'passed', durationSec: 92 },
        { name: 'Staging', state: 'passed', durationSec: 61 },
        { name: 'Production', state: 'skipped' },
      ],
      riskScore: 21,
      riskLevel: 'low',
      isSynthetic: true,
      retainedInHindsight: false,
      deployedBy: 'release-bot (demo)',
    },
  ];

  const incidents: SeedPayload['incidents'] = [
    {
      service: 'payments-api',
      version: 'v2.11.4',
      environment: 'production',
      severity: 'critical',
      title: 'PgBouncer pool exhaustion triggered checkout 503 outage',
      errorSummary: 'no more connections allowed (max_client_conn=300) amplified by 5x client retries.',
      rootCause:
        'Switching PgBouncer to session mode while reducing max_client_conn to 300 starved concurrent payment workers during peak traffic.',
      resolution:
        'Reverted to transaction pooling, set max_client_conn to 900, and capped retries at 2 with jitter.',
      lessonsLearned:
        'Always verify PgBouncer pool_mode and run saturation load tests before lowering connection limits on payments-api.',
      affectedServices: ['payments-api', 'checkout-web', 'order-ledger'],
      timeline: [
        { time: '14:12 UTC', event: 'Canary rollout reached 40% of production pods', actor: 'Pipeline' },
        { time: '14:13 UTC', event: 'Waiting DB clients spiked past 140; 503 error rate exceeded 8%', actor: 'Alert' },
        { time: '14:15 UTC', event: 'Automatic rollback to v2.11.3 executed', actor: 'Pipeline' },
        { time: '14:21 UTC', event: 'Checkout latency recovered to p95 190ms', actor: 'On-call' },
      ],
      evidence: 'PgBouncerError: no more connections allowed (max_client_conn=300); active=300/300',
      isSynthetic: true,
      retainedInHindsight: true,
    },
    {
      service: 'billing-service',
      version: 'v4.8.0',
      environment: 'production',
      severity: 'high',
      title: 'NOT NULL Flyway migration locked invoices table for 11 minutes',
      errorSummary: 'AccessExclusiveLock stalled invoice creation and billing webhooks.',
      rootCause:
        'Flyway V084 combined schema alteration and backfill into a single locked transaction with lock_timeout disabled.',
      resolution:
        'Rolled back and split into expand-and-contract steps with lock_timeout=2s.',
      lessonsLearned:
        'Staging datasets do not catch production table locks; enforce lock_timeout and zero-downtime migration patterns.',
      affectedServices: ['billing-service', 'invoice-pdf-worker'],
      timeline: [
        { time: '09:04 UTC', event: 'Migration V084 started on primary database', actor: 'Deployer' },
        { time: '09:05 UTC', event: 'Write queue stalled behind AccessExclusiveLock', actor: 'DB Monitor' },
        { time: '09:11 UTC', event: 'Migration aborted and release rolled back', actor: 'On-call' },
      ],
      evidence: 'LockWaitTimeout: relation "invoices" locked by ALTER TABLE',
      isSynthetic: true,
      retainedInHindsight: true,
    },
    {
      service: 'checkout-worker',
      version: 'v3.5.1',
      environment: 'production',
      severity: 'high',
      title: 'Global Redis TTL reduction caused primary MySQL cache stampede',
      errorSummary: 'Redis hit ratio collapsed from 94% to 21%, saturating writer CPU.',
      rootCause:
        'Lowering TTL to 60s without jitter expired hot cart and catalog keys in lockstep.',
      resolution:
        'Restored 1800s TTL with +/-15% jitter and added singleflight coalescing.',
      lessonsLearned:
        'Never cut cache TTLs globally without jitter and request coalescing safeguards.',
      affectedServices: ['checkout-worker', 'catalog-api', 'mysql-primary'],
      timeline: [
        { time: '18:22 UTC', event: 'TTL change propagated across Redis shards', actor: 'Config' },
        { time: '18:23 UTC', event: 'Primary writer CPU hit 99.4% with timeout errors', actor: 'Alert' },
        { time: '18:29 UTC', event: 'TTL reverted and DB queue drained', actor: 'On-call' },
      ],
      evidence: 'redis.hit_ratio=0.21; mysql.writer cpu_util=99.4%',
      isSynthetic: true,
      retainedInHindsight: true,
    },
  ];

  const memoryLogs: SeedPayload['memoryLogs'] = [
    {
      operation: 'retain',
      bankId,
      source: 'local-demo',
      service: 'payments-api',
      version: 'v2.11.4',
      environment: 'production',
      summary: 'PgBouncer session mode + max_client_conn=300 exhausted DB connections on payments-api.',
      content:
        'Incident: payments-api v2.11.4 (production) failed with PgBouncerError: no more connections allowed (max_client_conn=300). Root cause: session mode pooling + lowered connection cap + 5x client retries triggered retry storm. Resolution: transaction mode, max_client_conn=900, max 2 retries with jitter.',
      rootCause:
        'Session-mode PgBouncer with max_client_conn=300 and 5x retries exhausted database connections under peak load.',
      resolution:
        'Revert PgBouncer pool_mode to transaction, keep max_client_conn >= 900, and cap retries at 2 with jitter.',
      tags: ['payments-api', 'pgbouncer', 'production', 'pool-exhaustion'],
      latencyMs: 12,
      isSynthetic: true,
    },
    {
      operation: 'retain',
      bankId,
      source: 'local-demo',
      service: 'billing-service',
      version: 'v4.8.0',
      environment: 'production',
      summary: 'Single-step NOT NULL migration with backfill locked invoices table for 11 minutes.',
      content:
        'Incident: billing-service v4.8.0 (production) rolled back due to AccessExclusiveLock on invoices table during Flyway V084 NOT NULL migration with lock_timeout=0. Resolution: split into expand-and-contract migrations with lock_timeout=2s.',
      rootCause: 'Synchronous NOT NULL migration + backfill acquired AccessExclusiveLock on 42M-row table.',
      resolution: 'Use expand-and-contract migrations and enforce lock_timeout=2s on PostgreSQL DDL.',
      tags: ['billing-service', 'migration', 'postgres', 'table-lock'],
      latencyMs: 11,
      isSynthetic: true,
    },
    {
      operation: 'retain',
      bankId,
      source: 'local-demo',
      service: 'checkout-worker',
      version: 'v3.5.1',
      environment: 'production',
      summary: 'Global Redis TTL drop from 3600s to 60s triggered MySQL stampede.',
      content:
        'Incident: checkout-worker v3.5.1 (production) failed after Redis TTL dropped globally to 60s without jitter. Cache hit ratio fell to 21%, saturating MySQL writer CPU at 99%. Resolution: restore 1800s TTL with +/-15% jitter and singleflight request coalescing.',
      rootCause: 'Synchronized cache expiration without jitter caused thundering herd against MySQL.',
      resolution: 'Add +/-15% random TTL jitter and singleflight coalescing before lowering cache lifetimes.',
      tags: ['checkout-worker', 'redis', 'cache-stampede', 'mysql'],
      latencyMs: 9,
      isSynthetic: true,
    },
    {
      operation: 'retain',
      bankId,
      source: 'local-demo',
      service: 'search-indexer',
      version: 'v2.4.0',
      environment: 'production',
      summary: 'Raising pod memory to 4Gi with V8 heap cap at 3072MB eliminated recurring OOMKills.',
      content:
        'Learning: search-indexer v2.4.0 (production) succeeded cleanly after aligning NODE_OPTIONS=--max-old-space-size=3072 to 75% of the 4Gi container limit. Zero restarts over 72h.',
      rootCause: 'Previously unaligned heap cap allowed Node process to exceed 2Gi container limit.',
      resolution: 'Always size Node heap cap to 70-75% of Kubernetes container memory limit.',
      tags: ['search-indexer', 'kubernetes', 'oom', 'prevention'],
      latencyMs: 8,
      isSynthetic: true,
    },
  ];

  return { deployments, incidents, memoryLogs };
}
