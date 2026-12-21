import tls from 'node:tls';
import { getFirebaseServerConfig } from './auth.ts';
import { parseGitHubUrl, readBodyWithCap, safeFetchPublic, validatePublicHttpUrl } from './problemFetcher.ts';
import { scrubSecrets } from './security.ts';
import type { DataOrigin, IntegrationProviderId, SslCertificateInfo } from '../shared/types.ts';

const PROBE_TIMEOUT_MS = 10_000;
const MAX_STATUS_BYTES = 128 * 1024;

export interface MonitoringProbeResult {
  provider: IntegrationProviderId;
  target: string;
  ok: boolean;
  statusCode?: number;
  latencyMs?: number;
  dataOrigin: DataOrigin;
  sslValid?: boolean;
  sslDaysRemaining?: number;
  sslIssuer?: string;
  sslValidTo?: string;
  signalSummary: string;
  errorMessage?: string;
  recentFailureCount?: number;
  checkedAtIso: string;
}

export function calculateDaysUntil(dateString?: string): number | undefined {
  if (!dateString) return undefined;
  const targetMs = Date.parse(dateString);
  if (!Number.isFinite(targetMs)) return undefined;
  return Math.floor((targetMs - Date.now()) / (24 * 60 * 60 * 1000));
}

/**
 * Real TLS/SSL certificate inspection for public HTTPS endpoints.
 * Validates the URL against SSRF/private IP rules before opening a TLS socket.
 */
export async function inspectSslCertificate(rawUrl: string): Promise<SslCertificateInfo> {
  const check = await validatePublicHttpUrl(rawUrl);
  if (!check.ok) {
    return { valid: false, error: check.reason };
  }
  if (check.url.protocol !== 'https:') {
    return { valid: false, error: 'Endpoint uses plain HTTP (no TLS/SSL certificate).' };
  }

  const host = check.url.hostname.replace(/^\[|\]$/g, '');
  const port = check.url.port ? Number(check.url.port) : 443;

  return new Promise<SslCertificateInfo>((resolve) => {
    let settled = false;
    const finish = (info: SslCertificateInfo) => {
      if (settled) return;
      settled = true;
      resolve(info);
    };

    const socket = tls.connect(
      {
        host,
        port,
        servername: host,
        rejectUnauthorized: false, // Allow reading expired/invalid cert details to report them clearly
        timeout: 6000,
      },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          const protocol = socket.getProtocol() || undefined;
          const authorized = socket.authorized;
          const authError = socket.authorizationError
            ? String(socket.authorizationError)
            : undefined;
          socket.end();

          if (!cert || Object.keys(cert).length === 0) {
            finish({ valid: false, protocol, error: 'No TLS certificate was presented by the server.' });
            return;
          }

          const issuerOrg =
            (cert.issuer && (cert.issuer.O || cert.issuer.CN)) || undefined;
          const subjectCN = cert.subject && cert.subject.CN ? String(cert.subject.CN) : undefined;
          const validFrom = cert.valid_from || undefined;
          const validTo = cert.valid_to || undefined;
          const daysRemaining = calculateDaysUntil(validTo);

          finish({
            valid: Boolean(authorized && (daysRemaining === undefined || daysRemaining >= 0)),
            subject: subjectCN,
            issuer: issuerOrg ? String(issuerOrg) : undefined,
            validFrom,
            validTo,
            daysRemaining,
            protocol,
            error: !authorized
              ? authError || 'TLS certificate could not be verified as trusted.'
              : daysRemaining !== undefined && daysRemaining < 0
                ? 'TLS certificate has expired.'
                : undefined,
          });
        } catch (err) {
          socket.destroy();
          finish({
            valid: false,
            error: err instanceof Error ? scrubSecrets(err.message) : 'Failed reading TLS certificate.',
          });
        }
      }
    );

    socket.setTimeout(6000, () => {
      socket.destroy();
      finish({ valid: false, error: 'TLS handshake timed out (6s).' });
    });

    socket.on('error', (err) => {
      socket.destroy();
      finish({ valid: false, error: scrubSecrets(err.message) });
    });
  });
}

async function probeHttpEndpoint(
  provider: IntegrationProviderId,
  target: string
): Promise<MonitoringProbeResult> {
  const checkedAtIso = new Date().toISOString();
  const started = Date.now();
  const fetched = await safeFetchPublic(target, {
    Accept: 'application/json,text/html,text/plain;q=0.9,*/*;q=0.1',
  });
  const latencyMs = Date.now() - started;

  if (!fetched.ok) {
    return {
      provider,
      target,
      ok: false,
      latencyMs,
      dataOrigin: fetched.fetchStatus === 'invalid_url' ? 'unavailable' : 'live',
      signalSummary: fetched.message,
      errorMessage: fetched.message,
      checkedAtIso,
    };
  }

  const res = fetched.response;
  const statusCode = res.status;
  let ok = statusCode >= 200 && statusCode < 400;
  let signalSummary = `HTTP ${statusCode} in ${latencyMs}ms`;
  let errorMessage: string | undefined;

  if (!ok) {
    errorMessage = `Endpoint returned HTTP ${statusCode} (${res.statusText || 'error'}) after ${latencyMs}ms.`;
    signalSummary = errorMessage;
  }

  // Optional Statuspage JSON enrichment for cloud status endpoints
  if (provider === 'cloud' && (res.headers.get('content-type') || '').includes('application/json')) {
    try {
      const body = await readBodyWithCap(res, MAX_STATUS_BYTES);
      const parsed = JSON.parse(body.text) as {
        status?: { indicator?: string; description?: string };
      };
      if (parsed?.status?.description) {
        const indicator = parsed.status.indicator || 'unknown';
        signalSummary = `Cloud status: ${parsed.status.description} (${indicator}) · ${latencyMs}ms`;
        if (indicator === 'major' || indicator === 'critical') {
          ok = false;
          errorMessage = `Upstream status reports ${indicator} outage: ${parsed.status.description}`;
        }
      }
    } catch {
      // Non-statuspage JSON is fine; keep HTTP status result
    }
  } else {
    // Release body cleanly
    await res.body?.cancel().catch(() => {});
  }

  // Real TLS/SSL check for HTTPS targets
  let sslInfo: SslCertificateInfo | undefined;
  if (fetched.finalUrl.startsWith('https://')) {
    sslInfo = await inspectSslCertificate(fetched.finalUrl);
    if (sslInfo.daysRemaining !== undefined) {
      signalSummary += ` · SSL ${sslInfo.daysRemaining >= 0 ? `${sslInfo.daysRemaining}d left` : 'EXPIRED'}`;
    } else if (!sslInfo.valid && sslInfo.error) {
      signalSummary += ` · SSL warning`;
    }
  }

  return {
    provider,
    target: fetched.finalUrl,
    ok,
    statusCode,
    latencyMs,
    dataOrigin: 'live',
    sslValid: sslInfo?.valid,
    sslDaysRemaining: sslInfo?.daysRemaining,
    sslIssuer: sslInfo?.issuer,
    sslValidTo: sslInfo?.validTo,
    signalSummary,
    errorMessage,
    checkedAtIso,
  };
}

async function probeGitHub(target: string, userAccessToken?: string): Promise<MonitoringProbeResult> {
  const checkedAtIso = new Date().toISOString();
  const parsedUrl = parseGitHubUrl(target);
  const shortMatch = /^([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/.exec(target.trim());
  const owner = parsedUrl?.owner || shortMatch?.[1];
  const repo = parsedUrl?.repo || shortMatch?.[2]?.replace(/\.git$/i, '');

  if (!owner || !repo) {
    const msg = 'Enter a GitHub repository URL or owner/repo (e.g. vercel/next.js).';
    return {
      provider: 'github',
      target,
      ok: false,
      dataOrigin: 'unavailable',
      signalSummary: msg,
      errorMessage: msg,
      checkedAtIso,
    };
  }

  // Strictly use ONLY the authenticated user's own GitHub OAuth token (never a shared global token).
  const token = (userAccessToken || '').trim();
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'NEXOPS-Monitor/1.0',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const started = Date.now();
  try {
    const repoRes = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      { headers, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }
    );
    const latencyMs = Date.now() - started;

    if (repoRes.status === 401) {
      const msg = 'Your GitHub authorization expired or was revoked (HTTP 401). Please reconnect your GitHub account.';
      return {
        provider: 'github',
        target: `${owner}/${repo}`,
        ok: false,
        statusCode: 401,
        latencyMs,
        dataOrigin: 'live',
        signalSummary: msg,
        errorMessage: msg,
        checkedAtIso,
      };
    }
    if (repoRes.status === 403 || repoRes.status === 429) {
      const msg = `GitHub API rate limit or permission restriction (HTTP ${repoRes.status}).`;
      return {
        provider: 'github',
        target: `${owner}/${repo}`,
        ok: false,
        statusCode: repoRes.status,
        latencyMs,
        dataOrigin: 'live',
        signalSummary: msg,
        errorMessage: msg,
        checkedAtIso,
      };
    }
    if (repoRes.status === 404) {
      const msg = token
        ? `Repository ${owner}/${repo} was not found or your GitHub account lacks access to it.`
        : `Repository ${owner}/${repo} was not found or is private. Connect your own GitHub account via OAuth to access private repositories.`;
      return {
        provider: 'github',
        target: `${owner}/${repo}`,
        ok: false,
        statusCode: 404,
        latencyMs,
        dataOrigin: 'live',
        signalSummary: msg,
        errorMessage: msg,
        checkedAtIso,
      };
    }
    if (!repoRes.ok) {
      const msg = `GitHub returned HTTP ${repoRes.status}.`;
      return {
        provider: 'github',
        target: `${owner}/${repo}`,
        ok: false,
        statusCode: repoRes.status,
        latencyMs,
        dataOrigin: 'live',
        signalSummary: msg,
        errorMessage: msg,
        checkedAtIso,
      };
    }

    const repoData = (await repoRes.json()) as {
      full_name?: string;
      open_issues_count?: number;
      default_branch?: string;
    };

    // Check recent GitHub Actions runs (read-only)
    let failedRuns = 0;
    let totalRuns = 0;
    let latestRunSummary = '';
    try {
      const runsRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs?per_page=5`,
        { headers, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) }
      );
      if (runsRes.ok) {
        const runsJson = (await runsRes.json()) as {
          workflow_runs?: Array<{ name?: string; status?: string; conclusion?: string | null }>;
        };
        const runs = Array.isArray(runsJson.workflow_runs) ? runsJson.workflow_runs : [];
        totalRuns = runs.length;
        failedRuns = runs.filter((r) => r.conclusion === 'failure' || r.conclusion === 'timed_out').length;
        if (runs[0]) {
          latestRunSummary = ` · Latest CI: ${runs[0].name || 'workflow'} (${runs[0].conclusion || runs[0].status || 'unknown'})`;
        }
      }
    } catch {
      // Non-fatal; repo check still succeeded
    }

    return {
      provider: 'github',
      target: repoData.full_name || `${owner}/${repo}`,
      ok: true,
      statusCode: repoRes.status,
      latencyMs,
      dataOrigin: 'live',
      recentFailureCount: failedRuns,
      signalSummary: `${repoData.full_name || `${owner}/${repo}`} reachable (${repoData.default_branch || 'main'}, ${repoData.open_issues_count ?? 0} open issues)${latestRunSummary}${totalRuns > 0 ? ` · ${failedRuns}/${totalRuns} recent runs failed` : ''}`,
      checkedAtIso,
    };
  } catch (err) {
    const msg = err instanceof Error ? scrubSecrets(err.message) : 'Network error reaching GitHub API.';
    return {
      provider: 'github',
      target: `${owner}/${repo}`,
      ok: false,
      latencyMs: Date.now() - started,
      dataOrigin: 'unavailable',
      signalSummary: msg,
      errorMessage: msg,
      checkedAtIso,
    };
  }
}

async function probeVercel(target: string, userAccessToken?: string): Promise<MonitoringProbeResult> {
  const checkedAtIso = new Date().toISOString();
  // Strictly use ONLY the authenticated user's own Vercel OAuth token (never a shared global token).
  const token = (userAccessToken || '').trim();
  if (!token) {
    const msg = 'Connect your own Vercel account via OAuth to verify and monitor your projects and deployments.';
    return {
      provider: 'vercel',
      target,
      ok: false,
      dataOrigin: 'unavailable',
      signalSummary: msg,
      errorMessage: msg,
      checkedAtIso,
    };
  }

  const started = Date.now();
  try {
    const qs = new URLSearchParams({ limit: '5' });
    if (target.trim() && target.trim().toLowerCase() !== 'all') {
      qs.set('app', target.trim());
    }
    const res = await fetch(`https://api.vercel.com/v6/deployments?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const latencyMs = Date.now() - started;

    if (res.status === 401 || res.status === 403) {
      const msg = `Your Vercel authorization expired or was revoked (HTTP ${res.status}). Please reconnect your Vercel account.`;
      return {
        provider: 'vercel',
        target,
        ok: false,
        statusCode: res.status,
        latencyMs,
        dataOrigin: 'live',
        signalSummary: msg,
        errorMessage: msg,
        checkedAtIso,
      };
    }
    if (!res.ok) {
      const msg = `Vercel API returned HTTP ${res.status}.`;
      return {
        provider: 'vercel',
        target,
        ok: false,
        statusCode: res.status,
        latencyMs,
        dataOrigin: 'live',
        signalSummary: msg,
        errorMessage: msg,
        checkedAtIso,
      };
    }

    const body = (await res.json()) as {
      deployments?: Array<{ name?: string; state?: string; readyState?: string; url?: string }>;
    };
    const deps = Array.isArray(body.deployments) ? body.deployments : [];
    const failed = deps.filter((d) => (d.readyState || d.state) === 'ERROR').length;
    const latest = deps[0];
    const latestState = latest ? latest.readyState || latest.state || 'UNKNOWN' : 'none';

    return {
      provider: 'vercel',
      target,
      ok: true,
      statusCode: res.status,
      latencyMs,
      dataOrigin: 'live',
      recentFailureCount: failed,
      signalSummary: latest
        ? `Vercel reachable · Latest: ${latest.name || target} (${latestState}) · ${failed}/${deps.length} recent errors`
        : 'Vercel reachable · No deployments returned for this filter',
      checkedAtIso,
    };
  } catch (err) {
    const msg = err instanceof Error ? scrubSecrets(err.message) : 'Network error reaching Vercel API.';
    return {
      provider: 'vercel',
      target,
      ok: false,
      latencyMs: Date.now() - started,
      dataOrigin: 'unavailable',
      signalSummary: msg,
      errorMessage: msg,
      checkedAtIso,
    };
  }
}

function probeFirebase(target: string): MonitoringProbeResult {
  const checkedAtIso = new Date().toISOString();
  const cfg = getFirebaseServerConfig();
  if (!cfg.projectId) {
    const msg = 'Firebase project ID is not configured on the server.';
    return {
      provider: 'firebase',
      target,
      ok: false,
      dataOrigin: 'unavailable',
      signalSummary: msg,
      errorMessage: msg,
      checkedAtIso,
    };
  }

  const normalized = target.trim() || cfg.projectId;
  if (normalized !== cfg.projectId) {
    const msg = `Server is authorized only for workspace project "${cfg.projectId}", not "${normalized}". External Firebase projects require separate OAuth/IAM authorization.`;
    return {
      provider: 'firebase',
      target: normalized,
      ok: false,
      dataOrigin: 'unavailable',
      signalSummary: msg,
      errorMessage: msg,
      checkedAtIso,
    };
  }

  return {
    provider: 'firebase',
    target: cfg.projectId,
    ok: true,
    dataOrigin: 'live',
    signalSummary: `Authorized workspace Firebase project (${cfg.projectId} · DB: ${cfg.firestoreDatabaseId}) verified for Auth & Firestore isolation.`,
    checkedAtIso,
  };
}

export async function runMonitoringProbe(
  provider: IntegrationProviderId,
  target: string,
  options?: { userAccessToken?: string }
): Promise<MonitoringProbeResult> {
  switch (provider) {
    case 'github':
      return probeGitHub(target, options?.userAccessToken);
    case 'vercel':
      return probeVercel(target, options?.userAccessToken);
    case 'firebase':
      return probeFirebase(target);
    case 'website':
    case 'api':
    case 'cloud':
    case 'custom':
    default:
      return probeHttpEndpoint(provider, target);
  }
}
