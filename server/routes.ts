import { Router } from 'express';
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
  resolveBankId,
  retainToHindsight,
} from './hindsight.ts';
import {
  callGroqChat,
  getGroqEnvConfig,
  resolveGroqModel,
  SUPPORTED_GROQ_MODELS,
  testGroqConnection,
} from './groq.ts';
import {
  buildLocalReflection,
  evaluateDeterministicRisk,
  localRecallFromMemories,
} from './riskEngine.ts';
import { fetchPublicSource } from './problemFetcher.ts';
import { analyzeProblemWithGroq } from './problemAnalyzer.ts';
import type {
  IntegrationStatus,
  ProblemSourceMeta,
  RecalledMemoryItem,
  RecommendedMitigation,
  RiskAssessmentResult,
} from '../shared/types.ts';

export const apiRouter = Router();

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
});

const agentChatSchema = z.object({
  bankId: z.string().max(64).optional(),
  model: z.string().max(80).optional(),
  message: z.string().min(1).max(4000),
  deploymentContext: z
    .object({
      service: z.string().max(100).optional(),
      version: z.string().max(64).optional(),
      environment: z.string().max(40).optional(),
      infraChanges: z.string().max(1500).optional(),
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

const problemAnalyzeSchema = z.object({
  url: z.string().max(2048).optional(),
  githubUrl: z.string().max(2048).optional(),
  text: z.string().max(20000).optional(),
  errorLog: z.string().max(20000).optional(),
  bankId: z.string().max(64).optional(),
  model: z.string().max(80).optional(),
  localMemories: z.array(localMemoryItemSchema).max(60).optional(),
});

apiRouter.get('/integrations/status', async (req: AuthenticatedRequest, res) => {
  const bankIdParam = typeof req.query.bankId === 'string' ? req.query.bankId : undefined;
  const hindsightHealth = await checkHindsightHealth(bankIdParam);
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
  };

  res.json(status);
});

apiRouter.post('/integrations/hindsight/test', async (req, res) => {
  const bankId = typeof req.body?.bankId === 'string' ? req.body.bankId : undefined;
  const health = await checkHindsightHealth(bankId);
  res.json(health);
});

apiRouter.post('/integrations/groq/test', async (req, res) => {
  const model = typeof req.body?.model === 'string' ? req.body.model : undefined;
  const result = await testGroqConnection(model);
  res.json(result);
});

apiRouter.post('/hindsight/ensure-bank', async (req, res) => {
  const bankId = typeof req.body?.bankId === 'string' ? req.body.bankId : undefined;
  const result = await ensureNexopsBank(bankId);
  res.json(result);
});

apiRouter.get('/hindsight/memories', async (req, res) => {
  const bankId = typeof req.query.bankId === 'string' ? req.query.bankId : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : undefined;
  const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 30;
  const result = await listHindsightMemories(bankId, { q, limit: Number.isFinite(limitRaw) ? limitRaw : 30 });
  res.json(result);
});

apiRouter.post('/hindsight/retain', async (req, res) => {
  const parsed = retainSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid retain payload.', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const result = await retainToHindsight(data.bankId, {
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

  res.json(result);
});

apiRouter.post('/hindsight/recall', async (req, res) => {
  const parsed = recallSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid recall payload.', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const live = await recallFromHindsight(data.bankId, data.query, { tags: data.tags });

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
    bankId: resolveBankId(data.bankId),
    latencyMs: live.latencyMs,
    items: localItems,
    liveError: live.liveError,
    notice: getHindsightEnvConfig().configured
      ? `Hindsight unreachable (${live.liveError || 'error'}). Showing local demo recall.`
      : 'HINDSIGHT_API_KEY not configured. Showing local demo recall from workspace memories.',
  });
});

apiRouter.post('/hindsight/reflect', async (req, res) => {
  const parsed = reflectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reflect payload.', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  const live = await reflectWithHindsight(data.bankId, data.query, data.context);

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
    bankId: resolveBankId(data.bankId),
    text: fallbackText,
    basedOnCount: (data.localMemories || []).filter((m) => (m.operation || 'retain') === 'retain').length,
    latencyMs: live.latencyMs,
    liveError: live.liveError,
  });
});

apiRouter.post('/risk/assess', async (req, res) => {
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

  const liveRecall = await recallFromHindsight(data.bankId, recallQuery);
  let recalledItems: RecalledMemoryItem[] = liveRecall.items;
  let memorySource = liveRecall.source;

  if (!liveRecall.connected) {
    recalledItems = localRecallFromMemories(
      recallQuery,
      data.service,
      data.localMemories || [],
      6
    );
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
  });

  // Attempt Groq reasoning layered on top of recalled evidence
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
        content: `Assess upcoming deployment:
Service: ${data.service} ${data.version}
Environment: ${data.environment}
Infra changes: ${data.infraChanges || 'None specified'}
Config changes: ${data.configChanges || 'None specified'}
Error log snippet: ${data.errorLog || 'None'}
Deterministic evidence score: ${det.evidenceScore}/100 (${det.riskLevel})
Without-memory score: ${det.withoutMemoryScore}/100 (${det.withoutMemoryLevel})

Recalled historical incidents:
${memoryDigest}`,
      },
    ],
    { model: modelRequested, jsonMode: true, temperature: 0.2, maxTokens: 700 }
  );

  if (groqRes.ok) {
    try {
      const json = JSON.parse(groqRes.content) as {
        headline?: unknown;
        reasoningSummary?: unknown;
        mitigations?: unknown;
      };
      if (typeof json.headline === 'string' && json.headline.trim()) {
        headline = json.headline.trim().slice(0, 220);
      }
      if (typeof json.reasoningSummary === 'string' && json.reasoningSummary.trim()) {
        reasoningSummary = json.reasoningSummary.trim().slice(0, 1200);
      }
      if (Array.isArray(json.mitigations) && json.mitigations.length > 0) {
        const cleanMits: RecommendedMitigation[] = [];
        for (const item of json.mitigations.slice(0, 5)) {
          if (
            item &&
            typeof item === 'object' &&
            typeof (item as { action?: unknown }).action === 'string' &&
            typeof (item as { whyItMatters?: unknown }).whyItMatters === 'string'
          ) {
            const p = (item as { priority?: unknown }).priority;
            cleanMits.push({
              action: (item as { action: string }).action.slice(0, 320),
              priority: p === 'critical' || p === 'optional' ? p : 'recommended',
              whyItMatters: (item as { whyItMatters: string }).whyItMatters.slice(0, 320),
            });
          }
        }
        if (cleanMits.length > 0) {
          mitigations = cleanMits;
        }
      }
      aiProvider = 'groq';
      modelUsed = groqRes.modelUsed;
    } catch {
      // Keep deterministic reasoning if JSON parse fails
    }
  }

  const assessment: RiskAssessmentResult = {
    evidenceScore: det.evidenceScore,
    riskLevel: det.riskLevel,
    scoreDisclaimer:
      'Evidence-based heuristic risk score (0–100) derived from change signals and recalled incident similarity — not a statistically calibrated failure probability.',
    headline,
    reasoningSummary,
    aiProvider,
    modelUsed,
    memorySource,
    memoryUsedCount: recalledItems.length,
    contributingFactors: det.contributingFactors,
    supportingMemories: recalledItems,
    mitigations,
    withoutMemoryComparison: {
      evidenceScore: det.withoutMemoryScore,
      riskLevel: det.withoutMemoryLevel,
      summary: det.withoutMemorySummary,
      missedInsights: det.missedInsights,
    },
    generatedAtIso: new Date().toISOString(),
  };

  res.json(assessment);
});

apiRouter.post('/agent/chat', async (req, res) => {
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
    data.deploymentContext?.failureLog?.slice(0, 260) || '',
  ]
    .filter(Boolean)
    .join(' ');

  const liveRecall = await recallFromHindsight(data.bankId, searchQuery);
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
    ? `Active Deployment Context: ${data.deploymentContext.service} ${data.deploymentContext.version || ''} (${data.deploymentContext.environment || 'production'})\nInfra Changes: ${data.deploymentContext.infraChanges || 'None'}\nFailure Log: ${data.deploymentContext.failureLog || 'None'}`
    : 'No specific deployment record attached.';

  const systemPrompt = `You are NEXOPS, an intelligent DevOps Pipeline Agent.
Your core job is to remember past deployment failures, retrieve historical evidence, explain root causes, predict risks before production, and recommend concrete preventive actions with why each action matters.
Strict grounding rules:
- Distinguish clearly between evidence recalled from past incidents and general engineering advice.
- Never invent past incident IDs, fake metrics, or guaranteed probabilities.
- Keep responses concise, structured, and directly actionable for an SRE / release engineer.`;

  const messages = [
    { role: 'system' as const, content: systemPrompt },
    ...(data.history || []).slice(-6).map((h) => ({
      role: h.role as 'user' | 'assistant',
      content: h.content,
    })),
    {
      role: 'user' as const,
      content: `${data.message}\n\n---\n${deploymentBlock}\n\nRecalled Historical Incidents (${memorySource === 'local-demo' ? 'Local Demo Memory' : 'Hindsight'}):\n${memoryContextBlock}`,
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

  // Transparent deterministic fallback when Groq key is missing or unreachable
  const det = evaluateDeterministicRisk({
    service: data.deploymentContext?.service || 'target-service',
    version: data.deploymentContext?.version || 'upcoming',
    environment: data.deploymentContext?.environment || 'production',
    infraChanges: `${data.message} ${data.deploymentContext?.infraChanges || ''}`,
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

  const fallbackContent = [
    `*(Deterministic fallback active — ${groqRes.error || 'GROQ_API_KEY not configured'}. Add GROQ_API_KEY in server secrets for full conversational LLM reasoning.)*`,
    `### Evidence-Based Assessment\n${det.headline}\n\n${det.reasoningSummary}`,
    `### Recalled Memory Evidence (${memorySource === 'local-demo' ? 'Local Demo' : 'Hindsight'})\n${evidenceLines}`,
    `### Preventive Actions\n${mitigationLines}`,
  ].join('\n\n');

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

apiRouter.post('/problem/analyze', async (req, res) => {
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
  let sourceMeta: ProblemSourceMeta = {
    inputTypes,
    sourceKind: errorLog && !pastedText ? 'error_log' : 'pasted_text',
    fetchStatus: 'not_requested',
    extractedCharCount: 0,
    technicalDetails: [],
  };

  if (fetchTarget) {
    const fetched = await fetchPublicSource(fetchTarget, preferGitHub);
    if (!fetched.ok) {
      // Never pretend inaccessible content was analyzed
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

  const combinedParts = [
    fetchedText ? `[Fetched Source Content]\n${fetchedText}` : '',
    pastedText ? `[Pasted Problem Statement]\n${pastedText}` : '',
    errorLog ? `[Pasted Error / Build Log]\n${errorLog}` : '',
  ].filter(Boolean);

  const combinedText = combinedParts.join('\n\n').slice(0, 18000);
  if (!sourceMeta.extractedCharCount) {
    sourceMeta.extractedCharCount = combinedText.length;
  }

  // Recall relevant historical incidents BEFORE generating recommendations
  const recallQuery = [
    sourceMeta.sourceTitle || '',
    pastedText.slice(0, 400),
    errorLog.slice(0, 400),
    fetchedText.slice(0, 400),
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 900);

  const liveRecall = await recallFromHindsight(data.bankId, recallQuery);
  let recalledItems: RecalledMemoryItem[] = liveRecall.items;
  let memorySource = liveRecall.source;

  if (!liveRecall.connected) {
    recalledItems = localRecallFromMemories(
      recallQuery,
      undefined,
      data.localMemories || [],
      5
    );
    memorySource = 'local-demo';
  }

  const analysis = await analyzeProblemWithGroq({
    combinedText,
    pastedText,
    errorLog,
    sourceMeta,
    recalledMemories: recalledItems,
    memorySource,
    model: data.model,
  });

  res.json(analysis);
});

