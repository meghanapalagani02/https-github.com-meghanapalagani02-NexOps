import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import apiApp from '../api/index.ts';
import { resolveUserBankId } from '../server/hindsight.ts';
import {
  containsCredentialMaterial,
  getIntegrationCatalog,
  normalizeIntegrationTarget,
  verifyIntegrationConnection,
} from '../server/integrations.ts';
import { calculateDaysUntil } from '../server/monitoring.ts';
import { detectEarlyWarnings } from '../server/earlyWarning.ts';
import {
  dispatchEmailNotification,
  getNotificationChannelStatus,
  meetsSeverityThreshold,
  shouldSkipDuplicateNotification,
} from '../server/notifications.ts';
import {
  deleteUserOAuthToken,
  decryptTokenPayload,
  encryptTokenPayload,
  getUserOAuthToken,
  saveUserOAuthToken,
} from '../server/tokenVault.ts';
import {
  consumeOAuthState,
  createOAuthAuthorizationSession,
  getOAuthCallbackUrl,
  revokeAndDisconnectOAuth,
} from '../server/oauth.ts';
import {
  clearUserScheduledTargets,
  runScheduledMonitoringCycle,
  syncUserScheduledTargets,
} from '../server/scheduler.ts';
import { analyzeProblemWithGroq } from '../server/problemAnalyzer.ts';
import { isBlockedIpAddress, parseGitHubUrl, validatePublicHttpUrl } from '../server/problemFetcher.ts';
import { evaluateDeterministicRisk, localRecallFromMemories } from '../server/riskEngine.ts';
import { formatLearningTopic, LEARNING_TOPICS, matchLearningTopic } from '../server/learningTopics.ts';
import { scrubSecrets } from '../server/security.ts';
import {
  detectAuthProvider,
  getPasswordChecks,
  isPasswordUserUnverified,
  mapFirebaseAuthError,
  normalizeEmail,
  normalizeFullName,
  validateConfirmPassword,
  validateEmail,
  validateFullName,
  validateStrongPassword,
} from '../src/lib/authValidation.ts';

test('scrubSecrets redacts API keys, tokens, DB credentials, and private keys', () => {
  const raw = [
    'GROQ_API_KEY=gsk_1234567890abcdefghijklmnop',
    'GITHUB=ghp_12345678901234567890123456',
    'OPENAI=sk-proj-1234567890abcdefghij',
    'GOOGLE=AIzaSyA12345678901234567890123456789',
    'Authorization: Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.abc.def',
    'postgres://admin:supersecretpw@db.internal:5432/nexops',
    '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkq\n-----END PRIVATE KEY-----',
  ].join('\n');

  const cleaned = scrubSecrets(raw);

  assert.doesNotMatch(cleaned, /gsk_1234567890/);
  assert.doesNotMatch(cleaned, /ghp_1234567890/);
  assert.doesNotMatch(cleaned, /sk-proj-1234567890/);
  assert.doesNotMatch(cleaned, /AIzaSyA1234567890/);
  assert.doesNotMatch(cleaned, /eyJhbGciOiJSUzI1Ni/);
  assert.doesNotMatch(cleaned, /supersecretpw/);
  assert.doesNotMatch(cleaned, /MIIEvQIBADANBgkq/);
  assert.match(cleaned, /\[REDACTED_GROQ_KEY\]/);
  assert.match(cleaned, /\[REDACTED_GITHUB_TOKEN\]/);
  assert.match(cleaned, /\[REDACTED_API_KEY\]/);
  assert.match(cleaned, /\[REDACTED_GOOGLE_KEY\]/);
  assert.match(cleaned, /\[REDACTED_TOKEN\]/);
  assert.match(cleaned, /\[REDACTED\]/);
  assert.match(cleaned, /\[REDACTED_PRIVATE_KEY\]/);
});

test('isBlockedIpAddress rejects loopback, private, link-local, and mapped IPv6 addresses', () => {
  assert.equal(isBlockedIpAddress('127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('10.0.0.1'), true);
  assert.equal(isBlockedIpAddress('172.16.5.4'), true);
  assert.equal(isBlockedIpAddress('192.168.1.10'), true);
  assert.equal(isBlockedIpAddress('::1'), true);
  assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('93.184.216.34'), false);
});

test('validatePublicHttpUrl blocks localhost, private IPs, and non-http schemes', async () => {
  assert.equal((await validatePublicHttpUrl('http://localhost:3000/api/health')).ok, false);
  assert.equal((await validatePublicHttpUrl('http://127.0.0.1/secret')).ok, false);
  assert.equal((await validatePublicHttpUrl('http://169.254.169.254/latest/meta-data/')).ok, false);
  assert.equal((await validatePublicHttpUrl('file:///etc/passwd')).ok, false);
  assert.equal((await validatePublicHttpUrl('https://user:pass@93.184.216.34/')).ok, false);
  assert.equal((await validatePublicHttpUrl('https://93.184.216.34/status')).ok, true);
});

test('parseGitHubUrl parses repo and issue URLs and rejects non-GitHub URLs', () => {
  assert.deepEqual(parseGitHubUrl('https://github.com/vercel/next.js'), {
    type: 'repo',
    owner: 'vercel',
    repo: 'next.js',
  });
  assert.deepEqual(parseGitHubUrl('https://github.com/vercel/next.js.git'), {
    type: 'repo',
    owner: 'vercel',
    repo: 'next.js',
  });
  assert.deepEqual(parseGitHubUrl('https://github.com/vercel/next.js/issues/12345'), {
    type: 'issue',
    owner: 'vercel',
    repo: 'next.js',
    number: '12345',
  });
  assert.equal(parseGitHubUrl('https://example.com/vercel/next.js'), null);
  assert.equal(parseGitHubUrl('https://github.com/only-owner'), null);
});

test('evaluateDeterministicRisk is deterministic and reflects evidence, history, and incidents', () => {
  const bareInput = {
    service: 'billing-worker',
    version: 'v1.0.0',
    environment: 'staging',
    recalledMemories: [],
    memorySource: 'local-demo' as const,
  };
  const bareA = evaluateDeterministicRisk(bareInput);
  const bareB = evaluateDeterministicRisk(bareInput);
  assert.equal(bareA.evidenceScore, bareB.evidenceScore);
  assert.equal(bareA.limitedAssessment, true);
  assert.ok(bareA.calculationBreakdown.length > 0);

  const rich = evaluateDeterministicRisk({
    service: 'payments-api',
    version: 'v2.14.0',
    environment: 'production',
    infraChanges: 'PgBouncer pool size change and database migration backfill',
    configChanges: 'TIMEOUT_MS lowered from 5000 to 1200',
    errorLog: 'FATAL: remaining connection slots are reserved for non-replication superuser',
    recalledMemories: [
      {
        id: 'mem-1',
        text: 'payments-api v2.11.4 failed in production due to PgBouncer connection pool exhaustion',
        type: 'experience',
        source: 'local-demo',
        relevanceLabel: 'High Match',
        score: 0.88,
        service: 'payments-api',
        environment: 'production',
        rootCause: 'PgBouncer max_client_conn exhausted during migration lock',
        resolution: 'Raised pool cap and drained queue',
      },
    ],
    memorySource: 'local-demo',
    pastDeployments: [
      { service: 'payments-api', environment: 'production', status: 'failed' },
      { service: 'payments-api', environment: 'production', status: 'rolled_back' },
    ],
    recentIncidents: [
      { service: 'payments-api', environment: 'production', severity: 'critical', status: 'open' },
    ],
  });

  assert.equal(rich.limitedAssessment, false);
  assert.ok(rich.evidenceScore > bareA.evidenceScore);
  assert.ok(rich.calculationBreakdown.length >= 3);
  assert.ok(rich.evidenceScore >= 52);
});

test('localRecallFromMemories ranks matching service memories and ignores unrelated queries', () => {
  const memories = [
    {
      id: 'm1',
      service: 'payments-api',
      environment: 'production',
      summary: 'PgBouncer pool exhaustion after migration',
      rootCause: 'max_client_conn too low',
      tags: ['pgbouncer', 'postgres'],
    },
    {
      id: 'm2',
      service: 'email-worker',
      environment: 'staging',
      summary: 'SMTP relay rate limit spike',
      rootCause: 'Missing exponential backoff',
      tags: ['smtp', 'queue'],
    },
  ];

  const hits = localRecallFromMemories('pgbouncer migration failure', 'payments-api', memories);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'm1');

  const none = localRecallFromMemories('kubernetes ingress tls certificate renewal', 'cdn-edge', memories);
  assert.equal(none.length, 0);
});

test('api/index Express handler enforces health, auth, and strict CORS', async () => {
  const server = http.createServer(apiApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as { ok: boolean; service?: string };
    assert.equal(healthBody.ok, true);

    const statusUnauth = await fetch(`${baseUrl}/api/integrations/status`);
    assert.equal(statusUnauth.status, 401);

    const ghUnauth = await fetch(`${baseUrl}/api/github/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoUrl: 'https://github.com/vercel/next.js' }),
    });
    assert.equal(ghUnauth.status, 401);

    const badCors = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil-untrusted-origin.example',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.equal(badCors.status, 403);

    const sameOriginCors = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: `http://127.0.0.1:${port}`,
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.equal(sameOriginCors.status, 204);

    const unknownRes = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(unknownRes.status, 401);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

test('resolveUserBankId produces deterministic, valid, strictly isolated per-user bank IDs', () => {
  const alphaA = resolveUserBankId('user-alpha', 'shared-bank');
  const alphaB = resolveUserBankId('user-alpha', 'shared-bank');
  const beta = resolveUserBankId('user-beta', 'shared-bank');
  const longName = resolveUserBankId('user-gamma', 'a'.repeat(80));

  assert.equal(alphaA, alphaB);
  assert.notEqual(alphaA, beta);
  assert.match(alphaA, /^[a-zA-Z0-9_-]{3,64}$/);
  assert.match(beta, /^[a-zA-Z0-9_-]{3,64}$/);
  assert.match(longName, /^[a-zA-Z0-9_-]{3,64}$/);
  assert.ok(alphaA.length <= 64);
  assert.ok(beta.length <= 64);
  assert.ok(longName.length <= 64);
});

test('analyzeProblemWithGroq fallback populates both beginner and advanced explanations honestly', async () => {
  const prevKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    const result = await analyzeProblemWithGroq({
      combinedText:
        'Production Docker container exits with CrashLoopBackOff and OOMKilled after deployment migration to Kubernetes.',
      errorLog: 'Back-off restarting failed container payments-api: OOMKilled (exit code 137)',
      sourceMeta: {
        inputTypes: ['text', 'error_log'],
        sourceKind: 'pasted_text',
        fetchStatus: 'not_requested',
        extractedCharCount: 168,
      },
      recalledMemories: [],
      memorySource: 'local-demo',
      explanationMode: 'beginner',
    });

    assert.equal(result.aiProvider, 'deterministic-fallback');
    assert.equal(result.explanationModeUsed, 'beginner');
    assert.ok(result.beginnerExplanation, 'beginnerExplanation should be present');
    assert.ok(result.beginnerExplanation!.simpleSummary.length > 0);
    assert.ok(result.beginnerExplanation!.keyTerms.length > 0);
    assert.ok(result.beginnerExplanation!.stepByStep.length > 0);
    assert.ok(result.beginnerExplanation!.practicalExample.length > 0);
    assert.ok(result.beginnerExplanation!.whatToDoNext.length > 0);

    assert.ok(result.advancedExplanation, 'advancedExplanation should be present');
    assert.ok(result.advancedExplanation!.technicalSummary.length > 0);
    assert.ok(result.advancedExplanation!.architectureNotes.length > 0);
    assert.ok(result.advancedExplanation!.technicalRecommendations.length > 0);
  } finally {
    if (prevKey !== undefined) {
      process.env.GROQ_API_KEY = prevKey;
    }
  }
});

test('auth validation enforces full name, email normalization, strong password, and confirmation rules', () => {
  assert.ok(validateFullName('   '));
  assert.ok(validateFullName('A'));
  assert.ok(validateFullName('<script>'));
  assert.ok(validateFullName('A'.repeat(81)));
  assert.equal(validateFullName('  Alex   Morgan  '), null);
  assert.equal(normalizeFullName('  Alex   Morgan  '), 'Alex Morgan');

  assert.ok(validateEmail(''));
  assert.ok(validateEmail('not-an-email'));
  assert.ok(validateEmail('alice@localhost'));
  assert.equal(normalizeEmail('  Alice.Dev@Example.COM  '), 'alice.dev@example.com');
  assert.equal(validateEmail('  Alice.Dev@Example.COM  '), null);

  assert.equal(validateStrongPassword('short1!A'), null);
  assert.ok(validateStrongPassword('Ab1!'));
  assert.ok(validateStrongPassword('alllower123!'));
  assert.ok(validateStrongPassword('ALLUPPER123!'));
  assert.ok(validateStrongPassword('NoNumbers!!Aa'));
  assert.ok(validateStrongPassword('NoSpecial123Aa'));
  assert.equal(getPasswordChecks('NexOps!2026').allPassed, true);

  assert.ok(validateConfirmPassword('NexOps!2026', ''));
  assert.ok(validateConfirmPassword('NexOps!2026', 'NexOps!2025'));
  assert.equal(validateConfirmPassword('NexOps!2026', 'NexOps!2026'), null);
});

test('provider detection, unverified password gating, and Firebase error mapping behave safely', () => {
  assert.deepEqual(detectAuthProvider({ providerData: [{ providerId: 'password' }] }), {
    authProvider: 'password',
  });
  assert.deepEqual(
    detectAuthProvider({ providerData: [{ providerId: 'google.com', uid: 'g-123' }] }),
    { authProvider: 'google', googleProviderId: 'g-123' }
  );
  assert.deepEqual(
    detectAuthProvider({
      providerData: [{ providerId: 'password' }, { providerId: 'google.com', uid: 'g-123' }],
    }),
    { authProvider: 'linked', googleProviderId: 'g-123' }
  );

  assert.equal(
    isPasswordUserUnverified({ emailVerified: false, providerData: [{ providerId: 'password' }] }),
    true
  );
  assert.equal(
    isPasswordUserUnverified({ emailVerified: true, providerData: [{ providerId: 'password' }] }),
    false
  );
  assert.equal(
    isPasswordUserUnverified({ emailVerified: false, providerData: [{ providerId: 'google.com' }] }),
    false
  );

  assert.match(mapFirebaseAuthError({ code: 'auth/popup-blocked' }), /blocked/i);
  assert.match(
    mapFirebaseAuthError({ code: 'auth/unauthorized-domain' }, 'nexops.vercel.app'),
    /nexops\.vercel\.app/
  );
  assert.match(mapFirebaseAuthError({ code: 'auth/user-disabled' }), /disabled/i);
  assert.match(mapFirebaseAuthError({ code: 'auth/expired-action-code' }), /expired/i);
  assert.match(
    mapFirebaseAuthError({ code: 'auth/account-exists-with-different-credential' }),
    /link Google/i
  );
  assert.match(mapFirebaseAuthError({ code: 'auth/too-many-requests' }), /Too many attempts/i);
  assert.doesNotMatch(
    mapFirebaseAuthError(new Error('INTERNAL_STACK_SECRET_12345')),
    /INTERNAL_STACK_SECRET_12345/
  );
});

test('learningTopics covers all 15 core student concepts with beginner and advanced explanations', () => {
  assert.equal(LEARNING_TOPICS.length, 15);
  const questions = [
    'What is DevOps?',
    'What is CI/CD?',
    'What is Git?',
    'What is GitHub?',
    'What is an API?',
    'What is a backend?',
    'What is a frontend?',
    'What is cloud deployment?',
    'What is Firebase?',
    'What is authentication?',
    'What is a server?',
    'What are environment variables?',
    'What is a build error?',
    'What is a deployment failure?',
    'What is persistent AI memory?',
  ];
  for (const q of questions) {
    const topic = matchLearningTopic(q);
    assert.ok(topic, `Expected match for: ${q}`);
    const beginner = formatLearningTopic(topic!, 'beginner');
    const advanced = formatLearningTopic(topic!, 'advanced');
    assert.match(beginner, /Simple Definition/);
    assert.match(beginner, /Practical Example/);
    assert.match(advanced, /Advanced Technical Note/);
  }
  assert.equal(matchLearningTopic('Production pod CrashLoopBackOff with exit 137'), null);
});

test('integration catalog, target normalization, credential blocking, and unconfigured vercel check', async () => {
  const catalog = getIntegrationCatalog();
  const ids = catalog.map((p) => p.id);
  for (const required of ['website', 'api', 'github', 'vercel', 'firebase', 'cloud', 'custom']) {
    assert.ok(ids.includes(required as (typeof ids)[number]), `Missing provider ${required}`);
  }

  assert.equal(normalizeIntegrationTarget('github', 'https://github.com/vercel/next.js'), 'vercel/next.js');
  assert.equal(normalizeIntegrationTarget('github', 'vercel/next.js.git'), 'vercel/next.js');

  assert.equal(containsCredentialMaterial('https://user:pass@example.com/health'), true);
  assert.equal(containsCredentialMaterial('https://example.com?api_key=abc123'), true);
  assert.equal(containsCredentialMaterial('ghp_1234567890abcdef'), true);
  assert.equal(containsCredentialMaterial('https://example.com/health'), false);

  const blocked = await verifyIntegrationConnection('website', 'https://user:secret@example.com');
  assert.equal(blocked.verified, false);
  assert.equal(blocked.status, 'error');
  assert.equal(blocked.target, '[REDACTED]');

  const prevVercel = process.env.VERCEL_TOKEN;
  delete process.env.VERCEL_TOKEN;
  try {
    const vercelCheck = await verifyIntegrationConnection('vercel', 'my-app');
    assert.equal(vercelCheck.verified, false);
    assert.equal(vercelCheck.status, 'unconfigured');
    assert.equal(vercelCheck.dataOrigin, 'unavailable');
  } finally {
    if (prevVercel !== undefined) process.env.VERCEL_TOKEN = prevVercel;
  }

  const future = new Date(Date.now() + 10.5 * 24 * 60 * 60 * 1000).toISOString();
  const days = calculateDaysUntil(future);
  assert.ok(typeof days === 'number' && days >= 10 && days <= 11);
});

test('detectEarlyWarnings emits evidence-backed warnings across all signal categories', () => {
  const now = Date.now();
  const iso = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();

  const result = detectEarlyWarnings({
    checks: [
      {
        integrationId: 'web-1',
        label: 'Main Site',
        provider: 'website',
        target: 'https://example.com',
        ok: true,
        statusCode: 200,
        latencyMs: 900,
        sslValid: true,
        sslDaysRemaining: 5,
        sslIssuer: "Let's Encrypt",
        dataOrigin: 'live',
        checkedAtIso: iso(5),
      },
      {
        integrationId: 'web-1',
        label: 'Main Site',
        provider: 'website',
        target: 'https://example.com',
        ok: true,
        statusCode: 200,
        latencyMs: 850,
        dataOrigin: 'live',
        checkedAtIso: iso(15),
      },
      {
        integrationId: 'web-1',
        label: 'Main Site',
        provider: 'website',
        target: 'https://example.com',
        ok: true,
        statusCode: 200,
        latencyMs: 250,
        dataOrigin: 'live',
        checkedAtIso: iso(25),
      },
      {
        integrationId: 'web-1',
        label: 'Main Site',
        provider: 'website',
        target: 'https://example.com',
        ok: true,
        statusCode: 200,
        latencyMs: 260,
        dataOrigin: 'live',
        checkedAtIso: iso(35),
      },
      {
        integrationId: 'api-1',
        label: 'Orders API',
        provider: 'api',
        target: 'https://api.example.com/health',
        ok: false,
        statusCode: 503,
        errorMessage: 'Service Unavailable',
        dataOrigin: 'live',
        checkedAtIso: iso(5),
      },
      {
        integrationId: 'api-1',
        label: 'Orders API',
        provider: 'api',
        target: 'https://api.example.com/health',
        ok: false,
        statusCode: 502,
        errorMessage: 'Bad Gateway',
        dataOrigin: 'live',
        checkedAtIso: iso(10),
      },
      {
        integrationId: 'gh-1',
        label: 'Core Repo',
        provider: 'github',
        target: 'acme/core',
        ok: true,
        recentFailureCount: 2,
        dataOrigin: 'live',
        checkedAtIso: iso(5),
      },
    ],
    deployments: [
      { service: 'checkout-svc', version: 'v1.1', environment: 'production', status: 'failed' },
      { service: 'checkout-svc', version: 'v1.2', environment: 'production', status: 'rolled_back' },
    ],
    incidents: [
      { service: 'auth-svc', title: 'Token timeout', severity: 'high', status: 'open' },
      { service: 'auth-svc', title: 'Token timeout again', severity: 'high', status: 'resolved' },
    ],
  });

  const categories = new Set(result.warnings.map((w) => w.category));
  assert.ok(categories.has('ssl_expiry'));
  assert.ok(categories.has('latency_degradation'));
  assert.ok(categories.has('repeated_errors'));
  assert.ok(categories.has('build_failure'));
  assert.ok(categories.has('deployment_failure'));
  assert.ok(categories.has('recurring_incident'));
  assert.match(result.basisNotice, /Not every problem can be predicted/i);

  for (const w of result.warnings) {
    assert.ok(w.whatDetected.length > 0);
    assert.ok(w.whyItMightHappen.length > 0);
    assert.ok(w.supportingEvidence.length > 0);
    assert.ok(w.impactIfIgnored.length > 0);
    assert.ok(w.whatToDoNow.length > 0);
    assert.ok(w.howToPrevent.length > 0);
  }
});

test('notification thresholds, cooldown dedup, and unconfigured email handling behave honestly', async () => {
  assert.equal(meetsSeverityThreshold('info', { minSeverity: 'high', notifyOnRecovery: true }), false);
  assert.equal(meetsSeverityThreshold('warning', { minSeverity: 'high', notifyOnRecovery: true }), false);
  assert.equal(meetsSeverityThreshold('high', { minSeverity: 'high', notifyOnRecovery: true }), true);
  assert.equal(meetsSeverityThreshold('critical', { minSeverity: 'high', notifyOnRecovery: true }), true);
  assert.equal(meetsSeverityThreshold('recovery', { minSeverity: 'critical', notifyOnRecovery: true }), true);
  assert.equal(meetsSeverityThreshold('recovery', { minSeverity: 'warning', notifyOnRecovery: false }), false);

  const recent = [
    {
      dedupKey: 'ssl:web-1:critical',
      createdAtIso: new Date(Date.now() - 5 * 60_000).toISOString(),
      deliveryStatus: 'delivered',
    },
    {
      dedupKey: 'err:api-1',
      createdAtIso: new Date(Date.now() - 5 * 60_000).toISOString(),
      deliveryStatus: 'unconfigured_channel',
    },
  ];
  assert.equal(shouldSkipDuplicateNotification('ssl:web-1:critical', 'critical', recent, 60), true);
  assert.equal(shouldSkipDuplicateNotification('ssl:web-1:critical', 'recovery', recent, 60), false);
  assert.equal(shouldSkipDuplicateNotification('err:api-1', 'high', recent, 60), false);

  const prevKey = process.env.RESEND_API_KEY;
  const prevFrom = process.env.NOTIFICATION_FROM_EMAIL;
  delete process.env.RESEND_API_KEY;
  delete process.env.NOTIFICATION_FROM_EMAIL;
  try {
    const channels = getNotificationChannelStatus();
    assert.equal(channels.email.configured, false);
    assert.equal(channels.mobilePush.configured, false);

    const res = await dispatchEmailNotification({
      to: 'user@example.com',
      subject: 'Test alert',
      bodyText: 'Details',
      severity: 'warning',
      dedupKey: 'test:1',
    });
    assert.equal(res.deliveryStatus, 'unconfigured_channel');
  } finally {
    if (prevKey !== undefined) process.env.RESEND_API_KEY = prevKey;
    if (prevFrom !== undefined) process.env.NOTIFICATION_FROM_EMAIL = prevFrom;
  }
});

test('new integration, monitoring, warning, notification, and cron routes enforce auth & CRON_SECRET', async () => {
  const server = http.createServer(apiApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const prevCron = process.env.CRON_SECRET;

  try {
    const protectedEndpoints: Array<{ method: string; path: string; body?: object }> = [
      { method: 'GET', path: '/api/integrations/catalog' },
      { method: 'POST', path: '/api/integrations/verify', body: { provider: 'website', target: 'https://example.com' } },
      { method: 'POST', path: '/api/monitoring/check', body: { provider: 'website', target: 'https://example.com' } },
      { method: 'POST', path: '/api/warnings/evaluate', body: { checks: [] } },
      { method: 'GET', path: '/api/notifications/channels' },
      { method: 'POST', path: '/api/notifications/send', body: { severity: 'warning', title: 't', body: 'b', dedupKey: 'k' } },
    ];

    for (const ep of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${ep.method} ${ep.path}`);
    }

    delete process.env.CRON_SECRET;
    const unsetRes = await fetch(`${baseUrl}/api/cron/monitor`);
    assert.equal(unsetRes.status, 503);

    process.env.CRON_SECRET = 'super-secret-cron-token-123';
    const wrongRes = await fetch(`${baseUrl}/api/cron/monitor`, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    assert.equal(wrongRes.status, 401);

    const okRes = await fetch(`${baseUrl}/api/cron/monitor`, {
      headers: { Authorization: 'Bearer super-secret-cron-token-123' },
    });
    assert.equal(okRes.status, 200);
  } finally {
    if (prevCron !== undefined) process.env.CRON_SECRET = prevCron;
    else delete process.env.CRON_SECRET;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

test('encrypted OAuth token vault enforces AES-256-GCM AAD isolation across users and providers', () => {
  const prevKey = process.env.TOKEN_ENCRYPTION_KEY;
  process.env.TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
  try {
    const nowIso = new Date().toISOString();
    const envA = encryptTokenPayload({
      provider: 'github',
      uid: 'uid-alice',
      accessToken: 'gho_alice_secret_token_123456',
      scopes: ['read:user', 'public_repo'],
      accountLabel: '@alice',
      connectedAtIso: nowIso,
      updatedAtIso: nowIso,
    });

    // Envelope itself contains zero plaintext token
    assert.doesNotMatch(JSON.stringify(envA), /gho_alice_secret_token/);

    // Owner decrypts cleanly
    const ok = decryptTokenPayload('uid-alice', 'github', envA);
    assert.ok(ok);
    assert.equal(ok!.accessToken, 'gho_alice_secret_token_123456');

    // Cross-user decryption MUST fail (AAD bound to uid)
    assert.equal(decryptTokenPayload('uid-bob', 'github', envA), null);

    // Cross-provider decryption MUST fail (AAD bound to provider)
    assert.equal(decryptTokenPayload('uid-alice', 'vercel', envA), null);

    // Tampered ciphertext MUST fail (GCM auth tag)
    const tampered = { ...envA, ciphertext: envA.ciphertext.slice(0, -2) + 'AA' };
    assert.equal(decryptTokenPayload('uid-alice', 'github', tampered), null);
  } finally {
    if (prevKey !== undefined) process.env.TOKEN_ENCRYPTION_KEY = prevKey;
    else delete process.env.TOKEN_ENCRYPTION_KEY;
  }
});

test('GitHub and Vercel OAuth sessions enforce APP_URL callback, PKCE, single-use CSRF state, and revocation', async () => {
  const prevEnv = {
    APP_URL: process.env.APP_URL,
    GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET,
    VERCEL_CLIENT_ID: process.env.VERCEL_CLIENT_ID,
    VERCEL_CLIENT_SECRET: process.env.VERCEL_CLIENT_SECRET,
    TOKEN_ENCRYPTION_KEY: process.env.TOKEN_ENCRYPTION_KEY,
  };
  const origFetch = globalThis.fetch;

  process.env.APP_URL = 'https://nexops.example.run.app';
  process.env.GITHUB_CLIENT_ID = 'gh-client-test';
  process.env.GITHUB_CLIENT_SECRET = 'gh-secret-test';
  process.env.VERCEL_CLIENT_ID = 'vc-client-test';
  process.env.VERCEL_CLIENT_SECRET = 'vc-secret-test';
  process.env.TOKEN_ENCRYPTION_KEY = 'b'.repeat(64);

  try {
    assert.equal(getOAuthCallbackUrl('github'), 'https://nexops.example.run.app/auth/callback/github');
    assert.equal(getOAuthCallbackUrl('vercel'), 'https://nexops.example.run.app/auth/callback/vercel');

    const gh = createOAuthAuthorizationSession('uid-alice', 'github');
    assert.equal(gh.ok, true);
    if (!gh.ok) throw new Error('expected ok');
    assert.match(gh.url, /^https:\/\/github\.com\/login\/oauth\/authorize\?/);
    assert.match(gh.url, /redirect_uri=https%3A%2F%2Fnexops\.example\.run\.app%2Fauth%2Fcallback%2Fgithub/);

    // Wrong browser cookie nonce rejected
    assert.equal(consumeOAuthState('github', gh.state, 'wrong-nonce'), null);
    // Replay after consumption rejected (single-use)
    const gh2 = createOAuthAuthorizationSession('uid-alice', 'github');
    assert.equal(gh2.ok, true);
    if (!gh2.ok) throw new Error('expected ok');
    const consumed = consumeOAuthState('github', gh2.state, gh2.nonce);
    assert.equal(consumed?.uid, 'uid-alice');
    assert.equal(consumeOAuthState('github', gh2.state, gh2.nonce), null);

    // Vercel includes PKCE S256
    const vc = createOAuthAuthorizationSession('uid-bob', 'vercel');
    assert.equal(vc.ok, true);
    if (!vc.ok) throw new Error('expected ok');
    assert.match(vc.url, /^https:\/\/vercel\.com\/oauth\/authorize\?/);
    assert.match(vc.url, /code_challenge_method=S256/);

    // Disconnect & upstream revocation prevents stale envelope resurrection
    const nowIso = new Date().toISOString();
    const ghEnvelope = saveUserOAuthToken({
      provider: 'github',
      uid: 'uid-revoke-test',
      accessToken: 'gho_revoke_me_123456',
      scopes: ['read:user'],
      accountLabel: '@revokeuser',
      connectedAtIso: nowIso,
      updatedAtIso: nowIso,
    });
    let revokeCalledUrl = '';
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      revokeCalledUrl = String(input);
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    const disc = await revokeAndDisconnectOAuth('uid-revoke-test', 'github', ghEnvelope);
    assert.equal(disc.disconnected, true);
    assert.equal(disc.revokedUpstream, true);
    assert.match(revokeCalledUrl, /api\.github\.com\/applications\/gh-client-test\/grant/);
    // Stale envelope cannot resurrect revoked connection
    assert.equal(getUserOAuthToken('uid-revoke-test', 'github', ghEnvelope), null);
    deleteUserOAuthToken('uid-revoke-test', 'github');
  } finally {
    globalThis.fetch = origFetch;
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    }
  }
});

test('monitoring probes never leak global VERCEL_TOKEN across users', async () => {
  const prevVercel = process.env.VERCEL_TOKEN;
  process.env.VERCEL_TOKEN = 'should-never-be-used-globally';
  try {
    const check = await verifyIntegrationConnection('vercel', 'my-app');
    assert.equal(check.verified, false);
    assert.equal(check.status, 'unconfigured');
    assert.equal(check.dataOrigin, 'unavailable');
  } finally {
    if (prevVercel !== undefined) process.env.VERCEL_TOKEN = prevVercel;
    else delete process.env.VERCEL_TOKEN;
  }
});

test('scheduled monitoring isolates user tokens, retries transient 5xx, alerts once, and notifies recovery', async () => {
  const uidA = 'sched-user-a';
  const uidB = 'sched-user-b';
  const sentEmails: Array<{ to: string; subject: string; severity: string }> = [];
  const seenTokens: Record<string, string | undefined> = {};
  let webCalls = 0;

  clearUserScheduledTargets(uidA);
  clearUserScheduledTargets(uidB);

  const prefs = {
    emailEnabled: true,
    browserEnabled: false,
    mobilePushEnabled: false,
    minSeverity: 'warning' as const,
    cooldownMinutes: 60,
    notifyOnRecovery: true,
  };

  syncUserScheduledTargets(
    uidA,
    'alice@example.com',
    true,
    [
      {
        integrationId: 'web-a',
        label: 'Alice Web',
        provider: 'website',
        target: 'https://alice.example.com',
        intervalMinutes: 15,
        monitoringEnabled: true,
      },
      {
        integrationId: 'gh-a',
        label: 'Alice Repo',
        provider: 'github',
        target: 'alice/private-app',
        intervalMinutes: 15,
        monitoringEnabled: true,
      },
    ],
    prefs
  );
  syncUserScheduledTargets(
    uidB,
    'bob@example.com',
    true,
    [
      {
        integrationId: 'gh-b',
        label: 'Bob Repo',
        provider: 'github',
        target: 'bob/private-app',
        intervalMinutes: 15,
        monitoringEnabled: true,
      },
    ],
    prefs
  );

  const baseNow = Date.now();
  const cycle1 = await runScheduledMonitoringCycle({
    nowMs: baseNow,
    force: true,
    tokenResolver: async (uid) => ({
      status: 'connected',
      token: uid === uidA ? 'tok-alice' : 'tok-bob',
    }),
    probeFn: async (provider, target, opts) => {
      if (provider === 'github') {
        seenTokens[target] = opts?.userAccessToken;
        return {
          provider,
          target,
          ok: true,
          statusCode: 200,
          dataOrigin: 'live',
          signalSummary: 'ok',
          checkedAtIso: new Date(baseNow).toISOString(),
        };
      }
      webCalls += 1;
      return {
        provider,
        target,
        ok: false,
        statusCode: 503,
        errorMessage: 'Down',
        dataOrigin: 'live',
        signalSummary: 'HTTP 503',
        checkedAtIso: new Date(baseNow).toISOString(),
      };
    },
    emailSender: async (p) => {
      sentEmails.push({ to: p.to, subject: p.subject, severity: p.severity });
      return { channel: 'email', deliveryStatus: 'delivered', deliveryDetail: 'ok' };
    },
  });

  // Strict per-user token isolation
  assert.equal(seenTokens['alice/private-app'], 'tok-alice');
  assert.equal(seenTokens['bob/private-app'], 'tok-bob');
  // Transient 503 retried once (2 calls total)
  assert.equal(webCalls, 2);
  assert.equal(cycle1.checkedCount, 3);

  // Not-due targets skipped
  const skipped = await runScheduledMonitoringCycle({ nowMs: baseNow + 60_000 });
  assert.equal(skipped.checkedCount, 0);
  assert.equal(skipped.skippedNotDueCount, 3);

  // Second failure triggers early warning email to Alice ONLY
  await runScheduledMonitoringCycle({
    nowMs: baseNow + 16 * 60_000,
    tokenResolver: async (uid) => ({ status: 'connected', token: uid === uidA ? 'tok-alice' : 'tok-bob' }),
    probeFn: async (provider, target) => ({
      provider,
      target,
      ok: provider !== 'website',
      statusCode: provider === 'website' ? 503 : 200,
      dataOrigin: 'live',
      signalSummary: 'probe',
      checkedAtIso: new Date(baseNow + 16 * 60_000).toISOString(),
    }),
    emailSender: async (p) => {
      sentEmails.push({ to: p.to, subject: p.subject, severity: p.severity });
      return { channel: 'email', deliveryStatus: 'delivered', deliveryDetail: 'ok' };
    },
  });
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, 'alice@example.com');

  // Third failure within cooldown is suppressed as duplicate
  await runScheduledMonitoringCycle({
    nowMs: baseNow + 32 * 60_000,
    tokenResolver: async (uid) => ({ status: 'connected', token: uid === uidA ? 'tok-alice' : 'tok-bob' }),
    probeFn: async (provider, target) => ({
      provider,
      target,
      ok: provider !== 'website',
      statusCode: provider === 'website' ? 503 : 200,
      dataOrigin: 'live',
      signalSummary: 'probe',
      checkedAtIso: new Date(baseNow + 32 * 60_000).toISOString(),
    }),
    emailSender: async (p) => {
      sentEmails.push({ to: p.to, subject: p.subject, severity: p.severity });
      return { channel: 'email', deliveryStatus: 'delivered', deliveryDetail: 'ok' };
    },
  });
  assert.equal(sentEmails.length, 1);

  // Recovery sends recovery notification
  const rec = await runScheduledMonitoringCycle({
    nowMs: baseNow + 48 * 60_000,
    tokenResolver: async (uid) => ({ status: 'connected', token: uid === uidA ? 'tok-alice' : 'tok-bob' }),
    probeFn: async (provider, target) => ({
      provider,
      target,
      ok: true,
      statusCode: 200,
      dataOrigin: 'live',
      signalSummary: 'recovered',
      checkedAtIso: new Date(baseNow + 48 * 60_000).toISOString(),
    }),
    emailSender: async (p) => {
      sentEmails.push({ to: p.to, subject: p.subject, severity: p.severity });
      return { channel: 'email', deliveryStatus: 'delivered', deliveryDetail: 'ok' };
    },
  });
  assert.equal(rec.recoveredCount, 1);
  assert.equal(sentEmails.length, 2);
  assert.equal(sentEmails[1].severity, 'recovery');

  clearUserScheduledTargets(uidA);
  clearUserScheduledTargets(uidB);
});

test('new OAuth and schedule API routes enforce auth and callback CSRF state rejection', async () => {
  const server = http.createServer(apiApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const authRequired: Array<{ method: string; path: string; body?: object }> = [
      { method: 'GET', path: '/api/oauth/connections' },
      { method: 'POST', path: '/api/oauth/connections/sync', body: {} },
      { method: 'POST', path: '/api/oauth/github/start', body: {} },
      { method: 'POST', path: '/api/oauth/vercel/start', body: {} },
      { method: 'GET', path: '/api/oauth/github/envelope' },
      { method: 'POST', path: '/api/oauth/github/disconnect', body: {} },
      { method: 'POST', path: '/api/monitoring/schedule/sync', body: { targets: [], preferences: {} } },
      { method: 'GET', path: '/api/monitoring/schedule/status' },
    ];
    for (const ep of authRequired) {
      const res = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${ep.method} ${ep.path}`);
    }

    for (const path of [
      '/auth/callback/github?code=fake&state=bad',
      '/auth/callback/github/?code=fake&state=bad',
      '/auth/callback/vercel?code=fake&state=bad',
      '/auth/callback/vercel/?code=fake&state=bad',
    ]) {
      const cb = await fetch(`${baseUrl}${path}`);
      assert.equal(cb.status, 400);
      const html = await cb.text();
      assert.match(html, /OAUTH_AUTH_ERROR/);
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
});

