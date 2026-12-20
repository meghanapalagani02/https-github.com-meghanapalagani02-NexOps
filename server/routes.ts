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
import { createSimpleRateLimiter, logEvent, scrubSecrets } from './security.ts';
import type {
  GitHubRepoReport,
  IntegrationStatus,
  ProblemSourceMeta,
  RecalledMemoryItem,
  RecommendedMitigation,
  RiskAssessmentResult,
} from '../shared/types.ts';

export const apiRouter = Router();
const aiRateLimiter = createSimpleRateLimiter(30, 60_000);

function rateLimitAi(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const key = req.user?.uid || req.ip || 'anon';
  const check = aiRateLimiter(key);
  if (!check.allowed) {
    res.setHeader('Retry-After', String(check.retryAfterSec));
    res.status(429).json({ error: `Rate limit exceeded. Retry in ${check.retryAfterSec}s.` });
    return;
  }
  next();
}

// Minimal public liveness endpoint (exposes no secrets or config)
apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'nexops-api' });
});

// Protect all other API routes with verified Firebase ID tokens
apiRouter.use(requireAuth);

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
  const result = await analyzeGitHubRepo(parsed.data.githubUrl);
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

  const isBeginner = (data.explanationMode || 'beginner') === 'beginner';
  const systemPrompt = isBeginner
    ? `You are NEXOPS, an intelligent DevOps Pipeline Agent & Student Learning Assistant.
Mode: BEGINNER-FRIENDLY.
For every explanation:
1. Start with a simple plain-English definition.
2. Explain why the concept or issue matters.
3. Give one short practical example.
4. Show clear step-by-step guidance.
5. Add a brief technical note for learners who want to dig deeper.
Strict grounding rules:
- Distinguish clearly between confirmed evidence from recalled incidents/attached reports and general learning advice.
- Never invent past incident IDs, fake metrics, or guaranteed probabilities.`
    : `You are NEXOPS, an intelligent DevOps Pipeline Agent.
Mode: ADVANCED TECHNICAL.
Provide concise, architecture-level SRE reasoning grounded in recalled historical incidents, active deployment context, and any attached analysis report.
Strict grounding rules:
- Distinguish clearly between confirmed evidence and hypotheses.
- Never invent past incident IDs, fake metrics, or guaranteed probabilities.
- Keep responses structured and directly actionable.`;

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
      content: formatLearningTopic(learningTopic, isBeginner ? 'beginner' : 'advanced'),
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

  const fallbackContent = isBeginner
    ? [
        `*(Beginner Learning Mode · Deterministic fallback — ${groqRes.error || 'GROQ_API_KEY not configured'}. Add GROQ_API_KEY for full live LLM tutoring.)*`,
        reportLine,
        `### Simple Explanation\n${det.headline}\n\n${det.reasoningSummary}`,
        `### Why It Matters & What To Check First\n${mitigationLines}`,
        `### Matching Past Incidents (${memorySource === 'local-demo' ? 'Local Workspace' : 'Hindsight'})\n${evidenceLines}`,
        `### Technical Note\nEvidence score: ${det.evidenceScore}/100 (${det.riskLevel}) · Without-memory baseline: ${det.withoutMemoryScore}/100.`,
      ]
        .filter(Boolean)
        .join('\n\n')
    : [
        `*(Deterministic fallback active — ${groqRes.error || 'GROQ_API_KEY not configured'}. Add GROQ_API_KEY in server secrets for full conversational LLM reasoning.)*`,
        reportLine,
        `### Evidence-Based Assessment\n${det.headline}\n\n${det.reasoningSummary}`,
        `### Recalled Memory Evidence (${memorySource === 'local-demo' ? 'Local Workspace' : 'Hindsight'})\n${evidenceLines}`,
        `### Preventive Actions\n${mitigationLines}`,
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
