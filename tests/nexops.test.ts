import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import apiApp from '../api/index.ts';
import { resolveUserBankId } from '../server/hindsight.ts';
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



