import { getFirebaseServerConfig } from './auth.ts';
import { inspectSslCertificate, runMonitoringProbe, type MonitoringProbeResult } from './monitoring.ts';
import { parseGitHubUrl } from './problemFetcher.ts';
import { scrubSecrets } from './security.ts';
import type {
  DataOrigin,
  IntegrationConnectionStatus,
  IntegrationProviderDescriptor,
  IntegrationProviderId,
} from '../shared/types.ts';

export interface IntegrationVerifyResult {
  provider: IntegrationProviderId;
  target: string;
  verified: boolean;
  status: IntegrationConnectionStatus;
  dataOrigin: DataOrigin;
  permissionsGranted: string[];
  statusCode?: number;
  latencyMs?: number;
  sslDaysRemaining?: number;
  sslValid?: boolean;
  sslIssuer?: string;
  sslValidTo?: string;
  signalSummary: string;
  error?: string;
  checkedAtIso: string;
  probe: MonitoringProbeResult;
}

export function getIntegrationCatalog(): IntegrationProviderDescriptor[] {
  const hasGithubOAuth = Boolean(
    (process.env.GITHUB_CLIENT_ID || '').trim() && (process.env.GITHUB_CLIENT_SECRET || '').trim()
  );
  const hasVercelOAuth = Boolean(
    (process.env.VERCEL_CLIENT_ID || '').trim() && (process.env.VERCEL_CLIENT_SECRET || '').trim()
  );
  const firebaseCfg = getFirebaseServerConfig();

  return [
    {
      id: 'website',
      name: 'Websites',
      category: 'endpoint',
      description: 'Live availability, HTTP status codes, response time, and SSL/TLS certificate expiry checks for any public website.',
      authMethod: 'public_probe',
      requiredPermissions: ['Public HTTP GET check (read-only)', 'Public TLS certificate metadata'],
      requiredEnvVars: [],
      configuredOnServer: true,
      supportsMonitoring: true,
      supportsSslCheck: true,
    },
    {
      id: 'api',
      name: 'APIs',
      category: 'endpoint',
      description: 'Monitor public API health endpoints for availability, response latency, HTTP error spikes, and unexpected status changes.',
      authMethod: 'public_probe',
      requiredPermissions: ['Public HTTP GET health check (read-only)'],
      requiredEnvVars: [],
      configuredOnServer: true,
      supportsMonitoring: true,
      supportsSslCheck: true,
    },
    {
      id: 'github',
      name: 'GitHub',
      category: 'code',
      description: 'Monitor repository availability, recent GitHub Actions workflow runs, and authorized private repos via your own GitHub OAuth connection.',
      authMethod: hasGithubOAuth ? 'oauth_ready' : 'public_probe',
      requiredPermissions: hasGithubOAuth
        ? ['Per-user OAuth: read:user, public_repo (or configured GITHUB_OAUTH_SCOPE)']
        : ['Public repositories & Actions runs (read-only) · Set GITHUB_CLIENT_ID/SECRET for per-user OAuth'],
      requiredEnvVars: hasGithubOAuth ? [] : ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
      configuredOnServer: true,
      supportsMonitoring: true,
      supportsSslCheck: false,
    },
    {
      id: 'vercel',
      name: 'Vercel',
      category: 'deployment',
      description: 'Monitor your own Vercel project deployments and build failures using your individual Vercel OAuth authorization.',
      authMethod: 'oauth_ready',
      requiredPermissions: ['Per-user Vercel OAuth (openid, profile, offline_access + deployment read)'],
      requiredEnvVars: hasVercelOAuth ? [] : ['VERCEL_CLIENT_ID', 'VERCEL_CLIENT_SECRET'],
      configuredOnServer: hasVercelOAuth,
      supportsMonitoring: hasVercelOAuth,
      supportsSslCheck: false,
    },
    {
      id: 'firebase',
      name: 'Firebase',
      category: 'cloud',
      description: 'Verify authorized Firebase project wiring (Authentication & Cloud Firestore database configured for this workspace).',
      authMethod: 'firebase_project',
      requiredPermissions: ['Configured project & database metadata only'],
      requiredEnvVars: firebaseCfg.projectId ? [] : ['FIREBASE_PROJECT_ID'],
      configuredOnServer: Boolean(firebaseCfg.projectId),
      supportsMonitoring: Boolean(firebaseCfg.projectId),
      supportsSslCheck: false,
    },
    {
      id: 'cloud',
      name: 'Cloud Services',
      category: 'cloud',
      description: 'Monitor public cloud health endpoints or Statuspage JSON feeds for outages and degraded service notices.',
      authMethod: 'public_probe',
      requiredPermissions: ['Public HTTPS status/health endpoint (read-only)'],
      requiredEnvVars: [],
      configuredOnServer: true,
      supportsMonitoring: true,
      supportsSslCheck: true,
    },
    {
      id: 'custom',
      name: 'Custom Service',
      category: 'endpoint',
      description: 'Extensible adapter for any additional public HTTP/HTTPS health endpoint or future integration connector.',
      authMethod: 'public_probe',
      requiredPermissions: ['Public HTTP GET check (read-only)'],
      requiredEnvVars: [],
      configuredOnServer: true,
      supportsMonitoring: true,
      supportsSslCheck: true,
    },
  ];
}

export function normalizeIntegrationTarget(provider: IntegrationProviderId, rawTarget: string): string {
  const trimmed = rawTarget.trim();
  if (provider === 'github') {
    const parsed = parseGitHubUrl(trimmed);
    if (parsed) return `${parsed.owner}/${parsed.repo}`;
    // Allow shorthand owner/repo
    const shortMatch = /^([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/.exec(trimmed);
    if (shortMatch) return `${shortMatch[1]}/${shortMatch[2].replace(/\.git$/i, '')}`;
  }
  return trimmed;
}

export function containsCredentialMaterial(rawTarget: string): boolean {
  const trimmed = rawTarget.trim();
  if (/(password|passwd|secret|api[_-]?key|access[_-]?token)=/i.test(trimmed)) return true;
  if (/^(gsk_|ghp_|gho_|github_pat_|sk-|AIza)/i.test(trimmed)) return true;
  if (/^https?:\/\/[^/\s:@]+:[^/\s@]+@/i.test(trimmed)) return true;
  return false;
}

export async function verifyIntegrationConnection(
  provider: IntegrationProviderId,
  rawTarget: string,
  options?: { userAccessToken?: string; userOAuthScopes?: string[] }
): Promise<IntegrationVerifyResult> {
  const checkedAtIso = new Date().toISOString();
  const target = normalizeIntegrationTarget(provider, rawTarget);

  if (containsCredentialMaterial(rawTarget)) {
    const msg = 'Do not enter passwords, API keys, or tokens into the target field. Use OAuth connect buttons or server secrets.';
    return {
      provider,
      target: '[REDACTED]',
      verified: false,
      status: 'error',
      dataOrigin: 'unavailable',
      permissionsGranted: [],
      signalSummary: msg,
      error: msg,
      checkedAtIso,
      probe: {
        provider,
        target: '[REDACTED]',
        ok: false,
        dataOrigin: 'unavailable',
        signalSummary: msg,
        errorMessage: msg,
        checkedAtIso,
      },
    };
  }

  const userToken = (options?.userAccessToken || '').trim();
  const probe = await runMonitoringProbe(provider, target, { userAccessToken: userToken || undefined });

  if (provider === 'vercel' && !userToken) {
    return {
      provider,
      target,
      verified: false,
      status: 'unconfigured',
      dataOrigin: 'unavailable',
      permissionsGranted: [],
      signalSummary: probe.signalSummary,
      error: probe.errorMessage,
      checkedAtIso,
      probe,
    };
  }

  let permissionsGranted: string[] = [];
  if (probe.ok) {
    if (provider === 'website' || provider === 'api' || provider === 'cloud' || provider === 'custom') {
      permissionsGranted = target.startsWith('https://')
        ? ['http:read', 'tls:cert_metadata']
        : ['http:read'];
    } else if (provider === 'github') {
      permissionsGranted = userToken
        ? (options?.userOAuthScopes && options.userOAuthScopes.length > 0
            ? options.userOAuthScopes
            : ['github:user_oauth'])
        : ['github:public_read'];
    } else if (provider === 'vercel') {
      permissionsGranted = options?.userOAuthScopes && options.userOAuthScopes.length > 0
        ? options.userOAuthScopes
        : ['vercel:user_oauth'];
    } else if (provider === 'firebase') {
      permissionsGranted = ['firebase:project_metadata'];
    }
  }

  const isAuthRevoked = probe.statusCode === 401 || probe.statusCode === 403;
  const status: IntegrationConnectionStatus = probe.ok
    ? 'connected'
    : isAuthRevoked && (provider === 'vercel' || provider === 'github')
      ? 'revoked'
      : 'error';

  return {
    provider,
    target,
    verified: probe.ok,
    status,
    dataOrigin: probe.dataOrigin,
    permissionsGranted,
    statusCode: probe.statusCode,
    latencyMs: probe.latencyMs,
    sslDaysRemaining: probe.sslDaysRemaining,
    sslValid: probe.sslValid,
    sslIssuer: probe.sslIssuer,
    sslValidTo: probe.sslValidTo,
    signalSummary: scrubSecrets(probe.signalSummary),
    error: probe.errorMessage ? scrubSecrets(probe.errorMessage) : undefined,
    checkedAtIso,
    probe,
  };
}

export { inspectSslCertificate };
