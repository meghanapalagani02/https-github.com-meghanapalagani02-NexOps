import crypto from 'node:crypto';
import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { getFirebaseServerConfig, requireAuth } from './auth.ts';
import type { AuthenticatedRequest } from './auth.ts';
import {
  checkHindsightHealth,
  ensureNexopsBank,
  getHindsightEnvConfig,
  listHindsightMemories,
  recallFromHindsight,
  reflectWithHindsight,
  resolveUserBankId,
  retainToHindsight,
} from './hindsight.ts';
import {
  callGroqChat,
  getGroqEnvConfig,
  parseJsonWithSchema,
  resolveGroqModel,
  SUPPORTED_GROQ_MODELS,
  testGroqConnection,
} from './groq.ts';
import {
  buildLocalReflection,
  evaluateDeterministicRisk,
  localRecallFromMemories,
} from './riskEngine.ts';
import { fetchPublicSource, parseGitHubUrl } from './problemFetcher.ts';
import { analyzeGitHubRepo } from './githubAnalyzer.ts';
import { analyzeProblemWithGroq } from './problemAnalyzer.ts';
import { formatLearningTopic, matchLearningTopic } from './learningTopics.ts';
import { getIntegrationCatalog, verifyIntegrationConnection } from './integrations.ts';
import { runMonitoringProbe } from './monitoring.ts';
import { detectEarlyWarnings } from './earlyWarning.ts';
import {
  dispatchEmailNotification,
  getNotificationChannelStatus,
  meetsSeverityThreshold,
  shouldSkipDuplicateNotification,
} from './notifications.ts';
import {
  buildOAuthStateCookie,
  createOAuthAuthorizationSession,
  getUserOAuthConnectionStatuses,
  getUserOAuthEnvelope,
  getValidUserAccessToken,
  revokeAndDisconnectOAuth,
} from './oauth.ts';
import type { EncryptedTokenEnvelope, OAuthProviderId } from './tokenVault.ts';
import {
  clearUserScheduledTargets,
  getScheduledTargetsForUser,
  getSchedulerRegistrySize,
  runScheduledMonitoringCycle,
  syncUserScheduledTargets,
} from './scheduler.ts';
import { createDistributedRateLimiter, getRateLimiterBackend, logEvent, scrubSecrets } from './security.ts';
import type {
  GitHubRepoReport,
  IntegrationStatus,
  ProblemSourceMeta,
  RecalledMemoryItem,
  RecommendedMitigation,
  RiskAssessmentResult,
} from '../shared/types.ts';

export const apiRouter = Router();
const aiRateLimiter = createDistributedRateLimiter('ai', 30, 60_000);
const monitorRateLimiter = createDistributedRateLimiter('monitor', 25, 60_000);

function rateLimitAi(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const key = req.user?.uid || req.ip || 'anon';
  void aiRateLimiter(key).then((check) => {
    if (!check.allowed) {
      res.setHeader('Retry-After', String(check.retryAfterSec));
      res.status(429).json({ error: `Rate limit exceeded. Retry in ${check.retryAfterSec}s.` });
      return;
    }
    next();
  });
}

// Minimal public liveness endpoint (exposes no secrets or config)
apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'nexops-api' });
});

// Scheduled cron hook protected by timing-safe CRON_SECRET comparison
apiRouter.get('/cron/monitor', async (req, res) => {
  const configured = (process.env.CRON_SECRET || '').trim();
  if (!configured) {
    res.status(503).json({
      ok: false,
      error: 'CRON_SECRET is not configured on the server. Scheduled monitoring is disabled until set.',
    });
    return;
  }
  const authHeader = req.get('authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const supplied = bearer || (req.get('x-cron-secret') || '').trim();
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(configured, 'utf8');
  if (!supplied || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ ok: false, error: 'Unauthorized cron request.' });
    return;
  }
  const summary = await runScheduledMonitoringCycle();
  logEvent('info', 'cron_monitor_tick', {
    ok: true,
    checkedCount: summary.checkedCount,
    failedProbeCount: summary.failedProbeCount,
    warningsGenerated: summary.warningsGenerated,
    notificationsSent: summary.notificationsDelivered,
  });
  res.json({
    ok: true,
    ...summary,
  });
});

// Protect all other API routes with verified Firebase ID tokens
apiRouter.use(requireAuth);

function rateLimitMonitor(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const key = req.user?.uid || req.ip || 'anon';
  void monitorRateLimiter(key).then((check) => {
    if (!check.allowed) {
      res.setHeader('Retry-After', String(check.retryAfterSec));
      res.status(429).json({ error: `Monitoring rate limit exceeded. Retry in ${check.retryAfterSec}s.` });
      return;
    }
    next();
  });
}

const localMemoryItemSchema = z.object({
  id: z.string().max(128),
  service: z.string().max(100).optional(),
  environment: z.string().max(40).optional(),
  summary: z.string().max(1000),
  content: z.string().max(6000).optional(),
  rootCause: z.string().max(2000).optional(),
  resolution: z.string().max(2000).optional(),
  tags: z.array(z.string().max(60)).max(12).optional(),
  operation: z.enum(['retain', 'recall', 'reflect']).optional(),
  createdAtIso: z.string().max(64).optional(),
});

const retainSchema = z.object({
  bankId: z.string().max(64).optional(),
  service: z.string().min(1).max(100),
  version: z.string().max(64).optional(),
  environment: z.enum(['development', 'staging', 'production']).default('production'),
  outcome: z.enum(['failed', 'succeeded', 'rolled_back', 'prevented', 'note']).default('failed'),
  infraChanges: z.string().max(2000).optional(),
  configChanges: z.string().max(2000).optional(),
  errorMessage: z.string().max(1500).optional(),
  rootCause: z.string().max(2000).optional(),
  impact: z.string().max(1000).optional(),
  resolution: z.string().max(2000).optional(),
  preventiveAction: z.string().max(1500).optional(),
  summary: z.string().min(1).max(1000),
  tags: z.array(z.string().max(60)).max(10).optional(),
  documentId: z.string().max(128).optional(),
});

const recallSchema = z.object({
  bankId: z.string().max(64).optional(),
  query: z.string().min(2).max(1000),
  service: z.string().max(100).optional(),
  tags: z.array(z.string().max(60)).max(8).optional(),
  localMemories: z.array(localMemoryItemSchema).max(60).optional(),
});

const reflectSchema = z.object({
  bankId: z.string().max(64).optional(),
  query: z.string().min(3).max(1200),
  context: z.string().max(1500).optional(),
  localMemories: z.array(localMemoryItemSchema).max(60).optional(),
});

const riskAssessSchema = z.object({
  bankId: z.string().max(64).optional(),
  model: z.string().max(80).optional(),
  service: z.string().min(1).max(100),
  version: z.string().min(1).max(64),
  environment: z.enum(['development', 'staging', 'production']),
  infraChanges: z.string().max(2000).optional(),
  configChanges: z.string().max(2000).optional(),
  errorLog: z.string().max(4000).optional(),
  localMemories: z.array(localMemoryItemSchema).max(60).optional(),
  pastDeployments: z
    .array(
      z.object({
        service: z.string().max(100),
        environment: z.string().max(40),
        status: z.string().max(40),
        riskScore: z.number().min(0).max(100).optional(),
      })
    )
    .max(60)
    .optional(),
  recentIncidents: z
    .array(
      z.object({
        service: z.string().max(100),
        environment: z.string().max(40),
        severity: z.string().max(40),
        status: z.string().max(40).optional(),
      })
    )
    .max(60)
    .optional(),
});

const groqRiskResponseSchema = z.object({
  headline: z.string().optional(),
  reasoningSummary: z.string().optional(),
  mitigations: z
    .array(
      z.object({
        action: z.string(),
        priority: z.enum(['critical', 'recommended', 'optional']).optional(),
        whyItMatters: z.string(),
      })
    )
    .optional(),
});

const agentChatSchema = z.object({
  bankId: z.string().max(64).optional(),
  model: z.string().max(80).optional(),
  explanationMode: z.enum(['beginner', 'advanced']).optional(),
  message: z.string().min(1).max(4000),
  analysisContext: z
    .object({
      title: z.string().max(160),
      summary: z.string().max(1000).optional(),
      severity: z.string().max(40).optional(),
      rootCause: z.string().max(1000).optional(),
      confirmedEvidence: z.array(z.string().max(300)).max(6).optional(),
    })
    .optional(),
  deploymentContext: z
    .object({
      service: z.string().max(100).optional(),
      version: z.string().max(64).optional(),
      environment: z.string().max(40).optional(),
      infraChanges: z.string().max(1500).optional(),
      configChanges: z.string().max(1500).optional(),
      failureLog: z.string().max(3000).optional(),
    })
    .optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(3000),
      })
    )
    .max(10)
    .optional(),
  localMemories: z.array(localMemoryItemSchema).max(60).optional(),
});

const githubAnalyzeSchema = z.object({
  githubUrl: z.string().min(1).max(2048),
});

const problemAnalyzeSchema = z.object({
  url: z.string().max(2048).optional(),
  githubUrl: z.string().max(2048).optional(),
  text: z.string().max(20000).optional(),
  errorLog: z.string().max(20000).optional(),
  bankId: z.string().max(64).optional(),
  model: z.string().max(80).optional(),
  explanationMode: z.enum(['beginner', 'advanced']).optional(),
  projectContext: z
    .object({
      name: z.string().max(120),
      repositoryUrl: z.string().max(500).optional(),
      description: z.string().max(500).optional(),
    })
    .optional(),
  localMemories: z.array(localMemoryItemSchema).max(60).optional(),
});

apiRouter.get('/integrations/status', async (req: AuthenticatedRequest, res) => {
  const bankIdParam = typeof req.query.bankId === 'string' ? req.query.bankId : undefined;
  const scopedBankId = resolveUserBankId(req.user!.uid, bankIdParam);
  const hindsightHealth = await checkHindsightHealth(scopedBankId);
  const groqCfg = getGroqEnvConfig();
  const firebaseCfg = getFirebaseServerConfig();

  const status: IntegrationStatus = {
    hindsight: {
      configured: hindsightHealth.configured,
      connected: hindsightHealth.connected,
      mode: hindsightHealth.mode,
      baseUrl: hindsightHealth.baseUrl,
      bankId: hindsightHealth.bankId,
      apiVersion: hindsightHealth.apiVersion,
      missingEnvVars: hindsightHealth.missingEnvVars,
      error: hindsightHealth.error,
    },
    groq: {
      configured: groqCfg.configured,
      activeModel: groqCfg.activeModel,
      supportedModels: SUPPORTED_GROQ_MODELS,
      missingEnvVars: groqCfg.missingEnvVars,
    },
    firebase: {
      projectId: firebaseCfg.projectId,
      firestoreDatabaseId: firebaseCfg.firestoreDatabaseId,
      configured: Boolean(firebaseCfg.projectId),
    },
    envChecklist: {
      HINDSIGHT_API_KEY: Boolean((process.env.HINDSIGHT_API_KEY || '').trim()),
      HINDSIGHT_API_URL: Boolean((process.env.HINDSIGHT_API_URL || '').trim()),
      HINDSIGHT_BANK_ID: Boolean((process.env.HINDSIGHT_BANK_ID || '').trim()),
      GROQ_API_KEY: Boolean((process.env.GROQ_API_KEY || '').trim()),
      GROQ_MODEL: Boolean((process.env.GROQ_MODEL || '').trim()),
      FIREBASE_PROJECT_ID: Boolean(firebaseCfg.projectId),
      FIREBASE_DATABASE_ID: Boolean(firebaseCfg.firestoreDatabaseId),
    },
  };

  res.json(status);
});

apiRouter.post('/integrations/hindsight/test', async (req: AuthenticatedRequest, res) => {
  const bankId = typeof req.body?.bankId === 'string' ? req.body.bankId : undefined;
  const health = await checkHindsightHealth(resolveUserBankId(req.user!.uid, bankId));
  res.json(health);
});

apiRouter.post('/integrations/groq/test', async (req, res) => {
  const model = typeof req.body?.model === 'string' ? req.body.model : undefined;
  const result = await testGroqConnection(model);
  res.json(result);
});

apiRouter.post('/github/analyze', rateLimitAi, async (req: AuthenticatedRequest, res) => {
  const parsed = githubAnalyzeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid GitHub URL payload.', details: parsed.error.flatten() });
    return;
  }
  // Use ONLY this authenticated user's own GitHub OAuth token if connected
  const ghAuth = await getValidUserAccessToken(req.user!.uid, 'github');
  const result = await analyzeGitHubRepo(parsed.data.githubUrl, ghAuth.token);
  logEvent('info', 'github_analyze', {
    uid: req.user?.uid,
    ok: result.ok,
    fetchStatus: result.fetchStatus,
  });
  if (!result.ok) {
    res.status(result.fetchStatus === 'invalid_url' ? 400 : 422).json({
      error: result.error || 'Could not inspect repository.',
      fetchStatus: result.fetchStatus,
    });
    return;
  }
  res.json({ report: result.report, fetchStatus: result.fetchStatus });
});

apiRouter.post('/hindsight/ensure-bank', async (req: AuthenticatedRequest, res) => {
  const bankId = typeof req.body?.bankId === 'string' ? req.body.bankId : undefined;
  const result = await ensureNexopsBank(resolveUserBankId(req.user!.uid, bankId));
  res.json(result);
});

apiRouter.get('/hindsight/memories', async (req: AuthenticatedRequest, res) => {
  const bankId = typeof req.query.bankId === 'string' ? req.query.bankId : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : undefined;
  const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 30;
  const result = await listHindsightMemories(resolveUserBankId(req.user!.uid, bankId), {
    q,
    limit: Number.isFinite(limitRaw) ? limitRaw : 30,
  });
  res.json(result);
});

apiRouter.post('/hindsight/retain', async (req: AuthenticatedRequest, res) => {
  const parsed = retainSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid retain payload.', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const scopedBankId = resolveUserBankId(req.user!.uid, data.bankId);
  const result = await retainToHindsight(scopedBankId, {
    service: data.service,
    version: data.version,
    environment: data.environment,
    outcome: data.outcome,
    infraChanges: data.infraChanges,
    configChanges: data.configChanges,
    errorMessage: data.errorMessage,
    rootCause: data.rootCause,
    impact: data.impact,
    resolution: data.resolution,
    preventiveAction: data.preventiveAction,
    summary: data.summary,
    tags: data.tags,
    documentId: data.documentId,
  });

  logEvent('info', 'hindsight_retain', {
    uid: req.user?.uid,
    connected: result.connected,
    source: result.source,
    ok: result.ok,
  });

  res.json(result);
});

apiRouter.post('/hindsight/recall', async (req: AuthenticatedRequest, res) => {
  const parsed = recallSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid recall payload.', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const scopedBankId = resolveUserBankId(req.user!.uid, data.bankId);
  const live = await recallFromHindsight(scopedBankId, data.query, { tags: data.tags });

  if (live.connected) {
    res.json({
      source: live.source,
      connected: true,
      bankId: live.bankId,
      latencyMs: live.latencyMs,
      items: live.items,
    });
    return;
  }

  const localItems = localRecallFromMemories(
    data.query,
    data.service,
    (data.localMemories || []).map((m) => ({
      ...m,
      summary: m.summary,
    }))
  );

  res.json({
    source: 'local-demo',
    connected: false,
    bankId: scopedBankId,
    latencyMs: live.latencyMs,
    items: localItems,
    liveError: live.liveError,
    notice: getHindsightEnvConfig().configured
      ? `Hindsight unreachable (${live.liveError || 'error'}). Showing local workspace recall.`
      : 'HINDSIGHT_API_KEY not configured. Showing local recall from Firestore workspace memories.',
  });
});

apiRouter.post('/hindsight/reflect', async (req: AuthenticatedRequest, res) => {
  const parsed = reflectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reflect payload.', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const scopedBankId = resolveUserBankId(req.user!.uid, data.bankId);
  const live = await reflectWithHindsight(scopedBankId, data.query, data.context);

  if (live.connected && live.text) {
    res.json({
      source: live.source,
      connected: true,
      bankId: live.bankId,
      text: live.text,
      basedOnCount: live.basedOnCount,
      latencyMs: live.latencyMs,
    });
    return;
  }

  const fallbackText = buildLocalReflection(
    data.query,
    (data.localMemories || []).map((m) => ({
      service: m.service,
      environment: m.environment,
      summary: m.summary,
      rootCause: m.rootCause,
      resolution: m.resolution,
      operation: m.operation || 'retain',
    }))
  );

  res.json({
    source: 'local-demo',
    connected: false,
    bankId: scopedBankId,
    text: fallbackText,
    basedOnCount: (data.localMemories || []).filter((m) => (m.operation || 'retain') === 'retain').length,
    latencyMs: live.latencyMs,
    liveError: live.liveError,
    notice: getHindsightEnvConfig().configured
      ? `Hindsight unreachable (${live.liveError || 'error'}). Showing local synthesis.`
      : 'HINDSIGHT_API_KEY not configured. Showing local synthesis from Firestore workspace memories.',
  });
});

apiRouter.post('/risk/assess', rateLimitAi, async (req: AuthenticatedRequest, res) => {
  const parsed = riskAssessSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid risk assessment payload.', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const recallQuery = [
    `Deployment risk for ${data.service} ${data.version} to ${data.environment}.`,
    data.infraChanges ? `Infra changes: ${data.infraChanges}.` : '',
    data.configChanges ? `Config changes: ${data.configChanges}.` : '',
    data.errorLog ? `Errors: ${data.errorLog.slice(0, 350)}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const scopedBankId = resolveUserBankId(req.user!.uid, data.bankId);
  const liveRecall = await recallFromHindsight(scopedBankId, recallQuery);
  let recalledItems: RecalledMemoryItem[] = liveRecall.items;
  let memorySource = liveRecall.source;

  if (!liveRecall.connected) {
    recalledItems = localRecallFromMemories(recallQuery, data.service, data.localMemories || [], 6);
    memorySource = 'local-demo';
  }

  const det = evaluateDeterministicRisk({
    service: data.service,
    version: data.version,
    environment: data.environment,
    infraChanges: data.infraChanges,
    configChanges: data.configChanges,
    errorLog: data.errorLog,
    recalledMemories: recalledItems,
    memorySource,
    pastDeployments: data.pastDeployments,
    recentIncidents: data.recentIncidents,
  });

  const modelRequested = resolveGroqModel(data.model);
  let aiProvider: 'groq' | 'deterministic-fallback' = 'deterministic-fallback';
  let modelUsed: string | undefined;
  let headline = det.headline;
  let reasoningSummary = det.reasoningSummary;
  let mitigations: RecommendedMitigation[] = det.mitigations;

  const memoryDigest =
    recalledItems.length > 0
      ? recalledItems
          .map(
            (m, i) =>
              `[Memory ${i + 1}] (${m.service || 'service'} / ${m.environment || 'env'}): ${m.context || m.text.slice(0, 260)}${m.rootCause ? ` | Root Cause: ${m.rootCause}` : ''}${m.resolution ? ` | Resolution: ${m.resolution}` : ''}`
          )
          .join('\n')
      : 'None recalled yet.';

  const groqRes = await callGroqChat(
    [
      {
        role: 'system',
        content:
          'You are NEXOPS, an intelligent DevOps Pipeline Agent. Respond strictly in JSON with keys: "headline" (string, max 160 chars), "reasoningSummary" (string, concise evidence-based explanation, never claim guaranteed probability), and "mitigations" (array of 2-4 objects with "action", "priority" in ["critical","recommended","optional"], and "whyItMatters"). Cite only evidence present in the prompt.',
      },
      {
        role: 'user',
        content: scrubSecrets(`Assess upcoming deployment:
Service: ${data.service} ${data.version}
Environment: ${data.environment}
Infra changes: ${data.infraChanges || 'None specified'}
Config changes: ${data.configChanges || 'None specified'}
Error log snippet: ${data.errorLog || 'None'}
Deterministic evidence score: ${det.evidenceScore}/100 (${det.riskLevel})
Without-memory score: ${det.withoutMemoryScore}/100 (${det.withoutMemoryLevel})
Limited evidence: ${det.limitedAssessment ? 'yes' : 'no'}

Recalled historical incidents:
${memoryDigest}`),
      },
    ],
    { model: modelRequested, jsonMode: true, temperature: 0.2, maxTokens: 700 }
  );

  if (groqRes.ok) {
    const json = parseJsonWithSchema(groqRes.content, groqRiskResponseSchema);
    if (json) {
      if (json.headline?.trim()) headline = json.headline.trim().slice(0, 220);
      if (json.reasoningSummary?.trim()) reasoningSummary = json.reasoningSummary.trim().slice(0, 1200);
      if (json.mitigations?.length) {
        mitigations = json.mitigations.slice(0, 6).map((item) => ({
          action: item.action.slice(0, 320),
          priority: item.priority || 'recommended',
          whyItMatters: item.whyItMatters.slice(0, 320),
        }));
      }
      aiProvider = 'groq';
      modelUsed = groqRes.modelUsed;
    }
  }

  const assessment: RiskAssessmentResult = {
    evidenceScore: det.evidenceScore,
    riskLevel: det.riskLevel,
    scoreDisclaimer:
      'Evidence-based heuristic risk score (0–100) derived from change signals, deployment/incident history, and recalled memory — not a statistically calibrated failure probability.',
    headline,
    reasoningSummary,
    aiProvider,
    modelUsed,
    memorySource,
    memoryUsedCount: recalledItems.length,
    contributingFactors: det.contributingFactors,
    supportingMemories: recalledItems,
    mitigations,
    calculationBreakdown: det.calculationBreakdown,
    limitedAssessment: det.limitedAssessment,
    deploymentReadiness: det.deploymentReadiness,
    withoutMemoryComparison: {
      evidenceScore: det.withoutMemoryScore,
      riskLevel: det.withoutMemoryLevel,
      summary: det.withoutMemorySummary,
      missedInsights: det.missedInsights,
    },
    generatedAtIso: new Date().toISOString(),
  };

  logEvent('info', 'risk_assess', {
    uid: req.user?.uid,
    score: assessment.evidenceScore,
    level: assessment.riskLevel,
    aiProvider,
    memorySource,
  });

  res.json(assessment);
});

apiRouter.post('/agent/chat', rateLimitAi, async (req: AuthenticatedRequest, res) => {
  const parsed = agentChatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid chat payload.', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const searchQuery = [
    data.message,
    data.deploymentContext?.service || '',
    data.deploymentContext?.infraChanges || '',
    data.deploymentContext?.configChanges || '',
    data.deploymentContext?.failureLog?.slice(0, 260) || '',
  ]
    .filter(Boolean)
    .join(' ');

  const scopedBankId = resolveUserBankId(req.user!.uid, data.bankId);
  const liveRecall = await recallFromHindsight(scopedBankId, searchQuery);
  let recalledItems: RecalledMemoryItem[] = liveRecall.items;
  let memorySource = liveRecall.source;

  if (!liveRecall.connected) {
    recalledItems = localRecallFromMemories(
      searchQuery,
      data.deploymentContext?.service,
      data.localMemories || [],
      5
    );
    memorySource = 'local-demo';
  }

  const memoryContextBlock =
    recalledItems.length > 0
      ? recalledItems
          .map(
            (m, i) =>
              `[${i + 1}] Service: ${m.service || 'unknown'} | Env: ${m.environment || 'unknown'} | Relevance: ${m.relevanceLabel}\nSummary: ${m.context || m.text.slice(0, 300)}${m.rootCause ? `\nRoot Cause: ${m.rootCause}` : ''}${m.resolution ? `\nResolution: ${m.resolution}` : ''}`
          )
          .join('\n\n')
      : 'No matching incidents were recalled from memory for this query.';

  const deploymentBlock = data.deploymentContext?.service
    ? scrubSecrets(
        `Active Deployment Context: ${data.deploymentContext.service} ${data.deploymentContext.version || ''} (${data.deploymentContext.environment || 'production'})\nInfra Changes: ${data.deploymentContext.infraChanges || 'None'}\nConfig Changes: ${data.deploymentContext.configChanges || 'None'}\nFailure Log: ${data.deploymentContext.failureLog || 'None'}`
      )
    : 'No specific deployment record attached.';

  const analysisBlock = data.analysisContext
    ? scrubSecrets(
        `Active Analysis Report Context:\nTitle: ${data.analysisContext.title}\nSeverity: ${data.analysisContext.severity || 'unknown'}\nSummary: ${data.analysisContext.summary || ''}\nRoot Cause Summary: ${data.analysisContext.rootCause || ''}\nEvidence: ${(data.analysisContext.confirmedEvidence || []).join(' | ')}`
      )
    : '';

  const systemPrompt = `You are NEXOPS – Intelligent DevOps Risk & Memory Platform.
Tagline: Detect Early. Explain Simply. Prevent Smartly.
Maintain one unified, accessible response style suitable for students, business owners, non-technical users, and experienced developers alike:
1. Start with a plain-English summary anyone can understand.
2. Explain what happened or what the concept means and why it matters.
3. Show concrete supporting evidence vs unconfirmed assumptions (never invent incident IDs, metrics, or guaranteed probabilities).
4. Provide clear step-by-step actions to resolve or check the issue.
5. Add practical prevention tips and a concise technical note with relevant technical details.
6. Never execute or claim to have modified deployments, repositories, databases, or user infrastructure without explicit user approval.`;

  const messages = [
    { role: 'system' as const, content: systemPrompt },
    ...(data.history || []).slice(-6).map((h) => ({
      role: h.role as 'user' | 'assistant',
      content: h.content,
    })),
    {
      role: 'user' as const,
      content: [
        data.message,
        '---',
        deploymentBlock,
        analysisBlock,
        `Recalled Historical Incidents (${memorySource === 'local-demo' ? 'Local Workspace Memory' : 'Hindsight'}):\n${memoryContextBlock}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
    },
  ];

  const groqRes = await callGroqChat(messages, {
    model: data.model,
    temperature: 0.25,
    maxTokens: 900,
  });

  if (groqRes.ok) {
    res.json({
      content: groqRes.content,
      provider: 'groq',
      modelUsed: groqRes.modelUsed,
      memorySource,
      memoryEvidence: recalledItems,
      createdAtIso: new Date().toISOString(),
    });
    return;
  }

  const det = evaluateDeterministicRisk({
    service: data.deploymentContext?.service || 'target-service',
    version: data.deploymentContext?.version || 'upcoming',
    environment: data.deploymentContext?.environment || 'production',
    infraChanges: `${data.message} ${data.deploymentContext?.infraChanges || ''}`,
    configChanges: data.deploymentContext?.configChanges,
    errorLog: data.deploymentContext?.failureLog,
    recalledMemories: recalledItems,
    memorySource,
  });

  const evidenceLines =
    recalledItems.length > 0
      ? recalledItems
          .map(
            (m, i) =>
              `${i + 1}. **${m.service || 'Service'}** (${m.environment || 'env'}) — ${m.context || m.text.slice(0, 140)}${m.rootCause ? ` | Root cause: ${m.rootCause}` : ''}`
          )
          .join('\n')
      : 'No closely matching past incidents were found in the current memory bank yet.';

  const mitigationLines = det.mitigations
    .map((m) => `- **${m.action}** — ${m.whyItMatters}`)
    .join('\n');

  const reportLine = data.analysisContext
    ? `**Attached Report:** ${data.analysisContext.title} (${data.analysisContext.severity || 'unknown'} severity)${data.analysisContext.rootCause ? ` — ${data.analysisContext.rootCause}` : ''}`
    : '';

  // When Groq is unavailable, return an accurate structured concept lesson if the user asked a learning topic
  const learningTopic = matchLearningTopic(data.message);
  if (learningTopic) {
    res.json({
      content: `${formatLearningTopic(learningTopic, 'beginner')}\n\n${formatLearningTopic(learningTopic, 'advanced')}`,
      provider: 'student-reference',
      modelUsed: undefined,
      memorySource,
      memoryEvidence: recalledItems,
      mitigations: [],
      fallbackReason: groqRes.error,
      createdAtIso: new Date().toISOString(),
    });
    return;
  }

  const fallbackContent = [
    `*(Groq AI unavailable — ${groqRes.error || 'GROQ_API_KEY not configured'}. Showing honest evidence-based analysis instead.)*`,
    reportLine,
    `### Plain-Language Summary\n${det.headline}\n\n${det.reasoningSummary}`,
    `### What To Do Next & How To Prevent It\n${mitigationLines}`,
    `### Matching Past Incidents (${memorySource === 'local-demo' ? 'Local Workspace Memory' : 'Hindsight'})\n${evidenceLines}`,
    `### Technical Details\nHeuristic evidence score: ${det.evidenceScore}/100 (${det.riskLevel}) · Without-memory baseline: ${det.withoutMemoryScore}/100. Not a guaranteed prediction.`,
  ]
    .filter(Boolean)
    .join('\n\n');

  res.json({
    content: fallbackContent,
    provider: 'deterministic-fallback',
    modelUsed: undefined,
    memorySource,
    memoryEvidence: recalledItems,
    mitigations: det.mitigations,
    fallbackReason: groqRes.error,
    createdAtIso: new Date().toISOString(),
  });
});

apiRouter.post('/problem/analyze', rateLimitAi, async (req: AuthenticatedRequest, res) => {
  const parsed = problemAnalyzeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid problem analysis request.', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const rawUrl = (data.url || '').trim();
  const rawGithubUrl = (data.githubUrl || '').trim();
  const pastedText = (data.text || '').trim();
  const errorLog = (data.errorLog || '').trim();

  if (!rawUrl && !rawGithubUrl && !pastedText && !errorLog) {
    res.status(400).json({
      error: 'Please paste a public URL, GitHub repository link, problem statement, or error log to analyze.',
    });
    return;
  }

  const inputTypes: ProblemSourceMeta['inputTypes'] = [];
  if (rawUrl) inputTypes.push('url');
  if (rawGithubUrl) inputTypes.push('github');
  if (pastedText) inputTypes.push('text');
  if (errorLog) inputTypes.push('error_log');

  const fetchTarget = rawGithubUrl || rawUrl;
  const preferGitHub = Boolean(rawGithubUrl);

  let fetchedText = '';
  let githubReport: GitHubRepoReport | undefined;
  let sourceMeta: ProblemSourceMeta = {
    inputTypes,
    sourceKind: errorLog && !pastedText ? 'error_log' : 'pasted_text',
    fetchStatus: 'not_requested',
    extractedCharCount: 0,
    technicalDetails: [],
  };

  if (fetchTarget) {
    const ghParsed = parseGitHubUrl(fetchTarget);
    if (ghParsed && ghParsed.type === 'repo') {
      const ghScan = await analyzeGitHubRepo(fetchTarget);
      if (ghScan.ok && ghScan.report) {
        githubReport = ghScan.report;
        fetchedText = ghScan.digest || '';
        sourceMeta = {
          inputTypes,
          sourceUrl: ghScan.report.htmlUrl,
          sourceTitle: ghScan.report.fullName,
          sourceKind: 'github_repo',
          fetchStatus: 'ok',
          extractedCharCount: fetchedText.length,
          technicalDetails: [
            ...ghScan.report.detectedFrameworks,
            ...ghScan.report.languages.slice(0, 3),
          ].slice(0, 8),
          truncated: ghScan.report.treeTruncated,
        };
      } else {
        if (!pastedText && !errorLog) {
          res.status(422).json({
            error:
              ghScan.error ||
              'Could not read content from that GitHub repository. Please copy and paste its README or error text instead.',
            fetchStatus: ghScan.fetchStatus,
            sourceUrl: fetchTarget,
            needsManualPaste: true,
          });
          return;
        }
        sourceMeta = {
          inputTypes,
          sourceUrl: fetchTarget,
          sourceKind: 'github_repo',
          fetchStatus: ghScan.fetchStatus,
          fetchMessage: ghScan.error,
          extractedCharCount: 0,
          technicalDetails: [],
        };
      }
    } else {
      const fetched = await fetchPublicSource(fetchTarget, preferGitHub);
      if (!fetched.ok) {
        if (!pastedText && !errorLog) {
          res.status(422).json({
            error:
              fetched.message ||
              'Could not read content from that link. Please copy and paste the text directly instead.',
            fetchStatus: fetched.fetchStatus,
            sourceUrl: fetched.sourceUrl,
            needsManualPaste: true,
          });
          return;
        }

        sourceMeta = {
          inputTypes,
          sourceUrl: fetched.sourceUrl || fetchTarget,
          sourceTitle: fetched.sourceTitle,
          sourceKind: fetched.sourceKind,
          fetchStatus: fetched.fetchStatus,
          fetchMessage: fetched.message,
          extractedCharCount: 0,
          technicalDetails: [],
        };
      } else {
        fetchedText = fetched.extractedText;
        sourceMeta = {
          inputTypes,
          sourceUrl: fetched.sourceUrl,
          sourceTitle: fetched.sourceTitle,
          sourceKind: fetched.sourceKind,
          fetchStatus: 'ok',
          extractedCharCount: fetched.extractedText.length,
          technicalDetails: fetched.technicalDetails,
          truncated: fetched.truncated,
        };
      }
    }
  }

  const combinedParts = [
    fetchedText ? `[Fetched Source Content]\n${fetchedText}` : '',
    pastedText ? `[Pasted Problem Statement]\n${pastedText}` : '',
    errorLog ? `[Pasted Error / Build Log]\n${errorLog}` : '',
  ].filter(Boolean);

  const combinedText = combinedParts.join('\n\n').slice(0, 18000);
  if (!sourceMeta.extractedCharCount) {
    sourceMeta.extractedCharCount = combinedText.length;
  }

  const recallQuery = [
    sourceMeta.sourceTitle || '',
    data.projectContext?.name || '',
    pastedText.slice(0, 400),
    errorLog.slice(0, 400),
    fetchedText.slice(0, 400),
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 900);

  const scopedBankId = resolveUserBankId(req.user!.uid, data.bankId);
  const liveRecall = await recallFromHindsight(scopedBankId, recallQuery);
  let recalledItems: RecalledMemoryItem[] = liveRecall.items;
  let memorySource = liveRecall.source;

  if (!liveRecall.connected) {
    recalledItems = localRecallFromMemories(recallQuery, data.projectContext?.name, data.localMemories || [], 5);
    memorySource = 'local-demo';
  }

  const analysis = await analyzeProblemWithGroq({
    combinedText,
    pastedText,
    errorLog,
    sourceMeta,
    githubReport,
    projectContext: data.projectContext,
    recalledMemories: recalledItems,
    memorySource,
    model: data.model,
    explanationMode: data.explanationMode || 'beginner',
  });

  logEvent('info', 'problem_analyze', {
    uid: req.user?.uid,
    aiProvider: analysis.aiProvider,
    memorySource: analysis.memorySource,
    hasGithubReport: Boolean(githubReport),
  });

  res.json(analysis);
});

// ============================================================================
// Universal Integration Center, Monitoring, Early Warnings & Notifications
// ============================================================================

const providerEnum = z.enum(['github', 'vercel', 'firebase', 'cloud', 'website', 'api', 'custom']);

const integrationVerifySchema = z.object({
  provider: providerEnum,
  target: z.string().min(1).max(500),
});

const monitoringCheckSchema = z.object({
  integrationId: z.string().min(1).max(128).optional(),
  provider: providerEnum,
  target: z.string().min(1).max(500),
  label: z.string().min(1).max(120).optional(),
});

const warningsEvaluateSchema = z.object({
  checks: z
    .array(
      z.object({
        integrationId: z.string().min(1).max(128),
        label: z.string().min(1).max(120),
        provider: z.string().max(40),
        target: z.string().max(500),
        ok: z.boolean(),
        statusCode: z.number().optional(),
        latencyMs: z.number().optional(),
        sslValid: z.boolean().optional(),
        sslDaysRemaining: z.number().optional(),
        sslIssuer: z.string().max(200).optional(),
        sslValidTo: z.string().max(64).optional(),
        errorMessage: z.string().max(500).optional(),
        recentFailureCount: z.number().optional(),
        dataOrigin: z.enum(['live', 'historical', 'demo', 'unavailable']),
        checkedAtIso: z.string().max(64),
      })
    )
    .max(200)
    .default([]),
  deployments: z
    .array(
      z.object({
        service: z.string().max(120),
        version: z.string().max(64).optional(),
        environment: z.string().max(40).optional(),
        status: z.string().max(40),
        errorMessage: z.string().max(500).optional(),
        createdAtIso: z.string().max(64).optional(),
      })
    )
    .max(100)
    .optional(),
  incidents: z
    .array(
      z.object({
        service: z.string().max(120),
        title: z.string().max(200),
        severity: z.string().max(40),
        status: z.string().max(40).optional(),
        rootCause: z.string().max(500).optional(),
        createdAtIso: z.string().max(64).optional(),
      })
    )
    .max(100)
    .optional(),
});

const notificationSendSchema = z.object({
  channel: z.enum(['email', 'browser', 'mobile_push']).default('email'),
  severity: z.enum(['info', 'warning', 'high', 'critical', 'recovery']),
  title: z.string().min(1).max(200),
  message: z.string().min(1).max(1500),
  dedupKey: z.string().min(1).max(180),
  toEmail: z.string().max(320).optional(),
  preferences: z
    .object({
      emailEnabled: z.boolean().default(false),
      browserEnabled: z.boolean().default(false),
      mobilePushEnabled: z.boolean().default(false),
      minSeverity: z.enum(['warning', 'high', 'critical']).default('warning'),
      cooldownMinutes: z.number().min(5).max(1440).default(60),
      notifyOnRecovery: z.boolean().default(true),
    })
    .optional(),
  recentNotifications: z
    .array(
      z.object({
        dedupKey: z.string().max(180),
        createdAtIso: z.string().max(64),
        deliveryStatus: z.string().max(40).optional(),
      })
    )
    .max(80)
    .optional(),
});

const oauthEnvelopeSchema = z
  .object({
    provider: z.enum(['github', 'vercel']),
    accountLabel: z.string().min(1).max(160),
    providerUserId: z.string().max(128).optional(),
    scopes: z.array(z.string().max(80)).max(20).default([]),
    ciphertext: z.string().min(1).max(8192),
    iv: z.string().min(1).max(128),
    authTag: z.string().min(1).max(128),
    keyVersion: z.string().min(1).max(40),
    expiresAtIso: z.string().max(64).optional(),
    connectedAtIso: z.string().max(64),
    updatedAtIso: z.string().max(64),
  })
  .optional();

function parseOAuthProviderParam(raw: string): OAuthProviderId | null {
  if (raw === 'github' || raw === 'vercel') return raw;
  return null;
}

const scheduleSyncSchema = z.object({
  targets: z
    .array(
      z.object({
        integrationId: z.string().min(1).max(128),
        label: z.string().min(1).max(120),
        provider: providerEnum,
        target: z.string().min(1).max(500),
        intervalMinutes: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(60), z.literal(360)]),
        monitoringEnabled: z.boolean(),
        lastCheckedAtIso: z.string().max(64).optional(),
      })
    )
    .max(25),
  preferences: z.object({
    emailEnabled: z.boolean().default(false),
    browserEnabled: z.boolean().default(false),
    mobilePushEnabled: z.boolean().default(false),
    minSeverity: z.enum(['warning', 'high', 'critical']).default('warning'),
    cooldownMinutes: z.number().min(5).max(1440).default(60),
    notifyOnRecovery: z.boolean().default(true),
  }),
});

// Per-user OAuth connection status (never exposes plaintext tokens)
apiRouter.get('/oauth/connections', (req: AuthenticatedRequest, res) => {
  res.json({
    ...getUserOAuthConnectionStatuses(req.user!.uid),
    rateLimiterBackend: getRateLimiterBackend(),
  });
});

// Restore opaque AES-256-GCM envelopes (AAD-bound to req.user.uid) & return statuses
apiRouter.post('/oauth/connections/sync', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    githubEnvelope: oauthEnvelopeSchema,
    vercelEnvelope: oauthEnvelopeSchema,
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid OAuth envelope payload.' });
    return;
  }
  const statuses = getUserOAuthConnectionStatuses(req.user!.uid, {
    github: (parsed.data.githubEnvelope as EncryptedTokenEnvelope | undefined) ?? null,
    vercel: (parsed.data.vercelEnvelope as EncryptedTokenEnvelope | undefined) ?? null,
  });
  res.json({ ...statuses, rateLimiterBackend: getRateLimiterBackend() });
});

// Start per-user OAuth authorization flow with browser-bound CSRF state cookie
apiRouter.post('/oauth/:provider/start', rateLimitMonitor, (req: AuthenticatedRequest, res) => {
  const provider = parseOAuthProviderParam(req.params.provider);
  if (!provider) {
    res.status(400).json({ error: 'Unsupported OAuth provider. Use github or vercel.' });
    return;
  }
  const session = createOAuthAuthorizationSession(req.user!.uid, provider);
  if (!session.ok) {
    res.status(400).json({
      error: session.error,
      missingEnvVars: session.missingEnvVars,
    });
    return;
  }
  res.setHeader('Set-Cookie', buildOAuthStateCookie(session.nonce, provider));
  logEvent('info', 'oauth_start', { uid: req.user!.uid, provider });
  res.json({
    url: session.url,
    callbackUrl: session.callbackUrl,
    provider,
  });
});

// Return opaque AES-256-GCM envelope so the owner can persist it in their own Firestore oauthVault doc
apiRouter.get('/oauth/:provider/envelope', (req: AuthenticatedRequest, res) => {
  const provider = parseOAuthProviderParam(req.params.provider);
  if (!provider) {
    res.status(400).json({ error: 'Unsupported OAuth provider.' });
    return;
  }
  const envelope = getUserOAuthEnvelope(req.user!.uid, provider);
  if (!envelope) {
    res.status(404).json({ error: `No active ${provider} authorization found for this user.` });
    return;
  }
  res.json({ envelope });
});

// Revoke upstream authorization & delete encrypted local token for this user ONLY
apiRouter.post('/oauth/:provider/disconnect', rateLimitMonitor, async (req: AuthenticatedRequest, res) => {
  const provider = parseOAuthProviderParam(req.params.provider);
  if (!provider) {
    res.status(400).json({ error: 'Unsupported OAuth provider.' });
    return;
  }
  const envelopeParsed = oauthEnvelopeSchema.safeParse(req.body?.envelope);
  const result = await revokeAndDisconnectOAuth(
    req.user!.uid,
    provider,
    envelopeParsed.success ? ((envelopeParsed.data as EncryptedTokenEnvelope | undefined) ?? null) : null
  );
  res.json(result);
});

// Sync active monitoring targets into the scheduled monitoring registry for this authenticated user
apiRouter.post('/monitoring/schedule/sync', rateLimitMonitor, (req: AuthenticatedRequest, res) => {
  const parsed = scheduleSyncSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid schedule sync payload.', details: parsed.error.flatten() });
    return;
  }
  const out = syncUserScheduledTargets(
    req.user!.uid,
    req.user!.email,
    req.user!.emailVerified,
    parsed.data.targets,
    parsed.data.preferences
  );
  logEvent('info', 'monitoring_schedule_sync', {
    uid: req.user!.uid,
    registered: out.registered,
    removed: out.removed,
  });
  res.json({
    ok: true,
    ...out,
    registrySize: getSchedulerRegistrySize(),
    persistenceMode: 'in-memory-registry',
  });
});

apiRouter.post('/monitoring/schedule/clear', (req: AuthenticatedRequest, res) => {
  const removed = clearUserScheduledTargets(req.user!.uid);
  res.json({ ok: true, removed });
});

apiRouter.get('/monitoring/schedule/status', (req: AuthenticatedRequest, res) => {
  const items = getScheduledTargetsForUser(req.user!.uid).map((e) => ({
    integrationId: e.integrationId,
    label: e.label,
    provider: e.provider,
    intervalMinutes: e.intervalMinutes,
    lastCheckedAtIso: e.lastCheckedAtMs ? new Date(e.lastCheckedAtMs).toISOString() : undefined,
    lastProbeOk: e.lastProbeOk,
  }));
  res.json({
    registeredCount: items.length,
    targets: items,
    persistenceMode: 'in-memory-registry',
  });
});

apiRouter.get('/integrations/catalog', (_req, res) => {
  res.json({ providers: getIntegrationCatalog() });
});

apiRouter.post('/integrations/verify', rateLimitMonitor, async (req: AuthenticatedRequest, res) => {
  const parsed = integrationVerifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid integration details.', details: parsed.error.flatten() });
    return;
  }
  let userAccessToken: string | undefined;
  let userOAuthScopes: string[] | undefined;
  if (parsed.data.provider === 'github' || parsed.data.provider === 'vercel') {
    const auth = await getValidUserAccessToken(req.user!.uid, parsed.data.provider);
    userAccessToken = auth.token;
    userOAuthScopes = auth.record?.scopes;
  }
  const result = await verifyIntegrationConnection(parsed.data.provider, parsed.data.target, {
    userAccessToken,
    userOAuthScopes,
  });
  logEvent('info', 'integration_verify', {
    uid: req.user?.uid,
    provider: parsed.data.provider,
    verified: result.verified,
    status: result.status,
  });
  res.json(result);
});

apiRouter.post('/monitoring/check', rateLimitMonitor, async (req: AuthenticatedRequest, res) => {
  const parsed = monitoringCheckSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid monitoring check payload.', details: parsed.error.flatten() });
    return;
  }
  let userAccessToken: string | undefined;
  if (parsed.data.provider === 'github' || parsed.data.provider === 'vercel') {
    const auth = await getValidUserAccessToken(req.user!.uid, parsed.data.provider);
    userAccessToken = auth.token;
  }
  const probe = await runMonitoringProbe(parsed.data.provider, parsed.data.target, { userAccessToken });
  logEvent('info', 'monitoring_check', {
    uid: req.user?.uid,
    provider: parsed.data.provider,
    ok: probe.ok,
    statusCode: probe.statusCode,
  });
  res.json(probe);
});

apiRouter.post('/warnings/evaluate', rateLimitMonitor, (req: AuthenticatedRequest, res) => {
  const parsed = warningsEvaluateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid early warning payload.', details: parsed.error.flatten() });
    return;
  }
  const evaluation = detectEarlyWarnings({
    checks: parsed.data.checks,
    deployments: parsed.data.deployments,
    incidents: parsed.data.incidents,
  });
  logEvent('info', 'early_warnings_evaluate', {
    uid: req.user?.uid,
    warningCount: evaluation.warnings.length,
    analyzedChecks: evaluation.analyzedChecks,
  });
  res.json(evaluation);
});

apiRouter.get('/notifications/channels', (_req, res) => {
  res.json(getNotificationChannelStatus());
});

apiRouter.post('/notifications/send', rateLimitMonitor, async (req: AuthenticatedRequest, res) => {
  const parsed = notificationSendSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid notification payload.', details: parsed.error.flatten() });
    return;
  }
  const data = parsed.data;
  const prefs = data.preferences || {
    emailEnabled: true,
    browserEnabled: false,
    mobilePushEnabled: false,
    minSeverity: 'warning' as const,
    cooldownMinutes: 60,
    notifyOnRecovery: true,
  };

  if (data.channel === 'mobile_push') {
    res.json({
      channel: 'mobile_push',
      deliveryStatus: 'unconfigured_channel',
      deliveryDetail: 'Mobile push notifications are reserved for future configuration and were not sent.',
    });
    return;
  }

  if (data.channel === 'browser') {
    res.json({
      channel: 'browser',
      deliveryStatus: prefs.browserEnabled ? 'delivered' : 'skipped_preference',
      deliveryDetail: prefs.browserEnabled
        ? 'Browser notification handled client-side only when browser permission is granted.'
        : 'Browser notifications are disabled in user preferences.',
    });
    return;
  }

  if (!prefs.emailEnabled) {
    res.json({
      channel: 'email',
      deliveryStatus: 'skipped_preference',
      deliveryDetail: 'Email alerts are turned off in notification preferences.',
    });
    return;
  }

  // Strictly enforce verified account email recipient — never trust arbitrary client toEmail
  const verifiedEmail = (req.user?.email || '').trim().toLowerCase();
  if (!verifiedEmail || !req.user?.emailVerified) {
    res.status(403).json({
      channel: 'email',
      deliveryStatus: 'failed',
      error: 'Email alerts require a verified email address on your signed-in account.',
    });
    return;
  }
  if (data.toEmail && data.toEmail.trim().toLowerCase() !== verifiedEmail) {
    res.status(403).json({
      channel: 'email',
      deliveryStatus: 'failed',
      error: 'Email alerts can only be sent to your verified account email address.',
    });
    return;
  }

  if (!meetsSeverityThreshold(data.severity, prefs)) {
    res.json({
      channel: 'email',
      deliveryStatus: 'skipped_preference',
      deliveryDetail: `Severity "${data.severity}" is below your minimum alert threshold ("${prefs.minSeverity}").`,
    });
    return;
  }

  if (
    shouldSkipDuplicateNotification(
      data.dedupKey,
      data.severity,
      data.recentNotifications || [],
      prefs.cooldownMinutes
    )
  ) {
    res.json({
      channel: 'email',
      deliveryStatus: 'skipped_duplicate',
      deliveryDetail: `Duplicate alert suppressed within ${prefs.cooldownMinutes}-minute cooldown window.`,
    });
    return;
  }

  const result = await dispatchEmailNotification({
    to: verifiedEmail,
    subject: data.title,
    bodyText: data.message,
    severity: data.severity,
    dedupKey: data.dedupKey,
  });

  logEvent('info', 'notification_send', {
    uid: req.user?.uid,
    channel: result.channel,
    severity: data.severity,
    deliveryStatus: result.deliveryStatus,
  });

  res.json(result);
});
