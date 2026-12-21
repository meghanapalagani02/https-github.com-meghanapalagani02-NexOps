import type {
  DataOrigin,
  EarlyWarningCategory,
  IncidentSeverity,
} from '../shared/types.ts';

export interface CheckSignalInput {
  integrationId: string;
  label: string;
  provider: string;
  target: string;
  ok: boolean;
  statusCode?: number;
  latencyMs?: number;
  sslValid?: boolean;
  sslDaysRemaining?: number;
  sslIssuer?: string;
  sslValidTo?: string;
  errorMessage?: string;
  recentFailureCount?: number;
  dataOrigin: DataOrigin;
  checkedAtIso: string;
}

export interface DeploymentSignalInput {
  service: string;
  version?: string;
  environment?: string;
  status: string;
  errorMessage?: string;
  createdAtIso?: string;
}

export interface IncidentSignalInput {
  service: string;
  title: string;
  severity: string;
  status?: string;
  rootCause?: string;
  createdAtIso?: string;
}

export interface DetectedEarlyWarning {
  integrationId?: string;
  service: string;
  category: EarlyWarningCategory;
  severity: IncidentSeverity;
  title: string;
  whatDetected: string;
  whyItMightHappen: string;
  supportingEvidence: string[];
  impactIfIgnored: string;
  whatToDoNow: string[];
  howToPrevent: string[];
  dataOrigin: DataOrigin;
  dedupKey: string;
}

export interface EarlyWarningEvaluationResult {
  warnings: DetectedEarlyWarning[];
  basisNotice: string;
  analyzedChecks: number;
  analyzedDeployments: number;
  analyzedIncidents: number;
  evaluatedAtIso: string;
}

export function detectEarlyWarnings(input: {
  checks: CheckSignalInput[];
  deployments?: DeploymentSignalInput[];
  incidents?: IncidentSignalInput[];
}): EarlyWarningEvaluationResult {
  const warnings: DetectedEarlyWarning[] = [];
  const checks = input.checks || [];
  const deployments = input.deployments || [];
  const incidents = input.incidents || [];

  // Group monitoring checks by integrationId (newest first)
  const byIntegration = new Map<string, CheckSignalInput[]>();
  for (const c of checks) {
    const arr = byIntegration.get(c.integrationId) || [];
    arr.push(c);
    byIntegration.set(c.integrationId, arr);
  }

  for (const [integrationId, rawHistory] of byIntegration.entries()) {
    const history = [...rawHistory].sort(
      (a, b) => Date.parse(b.checkedAtIso) - Date.parse(a.checkedAtIso)
    );
    const latest = history[0];
    if (!latest) continue;

    // 1. SSL Certificate Expiry / Invalid TLS
    if (latest.sslDaysRemaining !== undefined && latest.sslDaysRemaining <= 30) {
      const expired = latest.sslDaysRemaining < 0;
      const severity: IncidentSeverity = expired || latest.sslDaysRemaining <= 7
        ? 'critical'
        : latest.sslDaysRemaining <= 14
          ? 'high'
          : 'medium';
      warnings.push({
        integrationId,
        service: latest.label,
        category: 'ssl_expiry',
        severity,
        title: expired
          ? `SSL certificate expired for ${latest.label}`
          : `SSL certificate expiring in ${latest.sslDaysRemaining} day(s) for ${latest.label}`,
        whatDetected: expired
          ? `The security certificate (HTTPS/SSL) for ${latest.target} has expired.`
          : `The security certificate (HTTPS/SSL) for ${latest.target} expires in ${latest.sslDaysRemaining} day(s).`,
        whyItMightHappen:
          'Automated certificate renewal (such as Let’s Encrypt, Vercel, or Cloudflare renewal) may have stopped, DNS verification may have changed, or a manually uploaded certificate is nearing its end date.',
        supportingEvidence: [
          `Target: ${latest.target}`,
          `Days remaining: ${latest.sslDaysRemaining}`,
          ...(latest.sslValidTo ? [`Expiry date: ${latest.sslValidTo}`] : []),
          ...(latest.sslIssuer ? [`Issuer: ${latest.sslIssuer}`] : []),
          `Checked: ${latest.checkedAtIso}`,
        ],
        impactIfIgnored:
          'Browsers will display full-screen security warnings blocking visitors, API clients will reject connections, and customer trust or uptime will drop immediately when it expires.',
        whatToDoNow: [
          'Open your hosting provider or domain dashboard (Vercel, Cloudflare, Nginx, or Certbot) and check TLS/SSL renewal status.',
          'Verify DNS records still point to your active host so automatic renewal checks succeed.',
          'Renew or reissue the certificate, then re-run a live check in NEXOPS to confirm validity.',
        ],
        howToPrevent: [
          'Enable automatic SSL certificate renewal through your hosting platform or Certbot timer.',
          'Keep active monitoring turned on so NEXOPS flags certificates 30, 14, and 7 days before expiry.',
        ],
        dataOrigin: latest.dataOrigin,
        dedupKey: `ssl:${integrationId}:${severity}`,
      });
    } else if (latest.sslValid === false && latest.target.startsWith('https://')) {
      warnings.push({
        integrationId,
        service: latest.label,
        category: 'ssl_expiry',
        severity: 'high',
        title: `TLS/SSL trust issue detected on ${latest.label}`,
        whatDetected: `The HTTPS certificate for ${latest.target} failed standard trust verification.`,
        whyItMightHappen:
          'The certificate may be self-signed, mismatched with the domain name, missing an intermediate chain certificate, or revoked.',
        supportingEvidence: [
          `Target: ${latest.target}`,
          `SSL valid: false`,
          ...(latest.errorMessage ? [`Error: ${latest.errorMessage}`] : []),
          `Checked: ${latest.checkedAtIso}`,
        ],
        impactIfIgnored:
          'Users and automated services may be unable to connect securely over HTTPS.',
        whatToDoNow: [
          'Confirm the certificate Common Name / SAN matches the exact domain name.',
          'Check that your server or CDN serves the full certificate chain.',
        ],
        howToPrevent: [
          'Use managed HTTPS certificates from your host or CDN and verify SSL after DNS changes.',
        ],
        dataOrigin: latest.dataOrigin,
        dedupKey: `ssl-invalid:${integrationId}`,
      });
    }

    // 2. Repeated errors / endpoint unavailable
    const recentWindow = history.slice(0, 5);
    const failedChecks = recentWindow.filter((c) => !c.ok);
    if (failedChecks.length >= 2) {
      const severity: IncidentSeverity = failedChecks.length >= 3 ? 'critical' : 'high';
      warnings.push({
        integrationId,
        service: latest.label,
        category: 'repeated_errors',
        severity,
        title: `Repeated failures detected on ${latest.label} (${failedChecks.length}/${recentWindow.length} checks)`,
        whatDetected: `${latest.label} (${latest.provider}) failed ${failedChecks.length} of the last ${recentWindow.length} monitoring checks.`,
        whyItMightHappen:
          'A recent deployment, server crash, expired API token, DNS issue, rate limit, or upstream outage may be interrupting responses.',
        supportingEvidence: failedChecks.slice(0, 4).map(
          (f) => `${f.checkedAtIso}: ${f.statusCode ? `HTTP ${f.statusCode}` : 'unreachable'}${f.errorMessage ? ` — ${f.errorMessage.slice(0, 120)}` : ''}`
        ),
        impactIfIgnored:
          'Users or dependent apps hitting this service are likely experiencing errors, timeouts, or complete downtime.',
        whatToDoNow: [
          'Check the latest HTTP status or error message above and inspect recent deployments or server logs.',
          'If this is a connected GitHub/Vercel service returning 401/403, refresh the server authorization token.',
          'Test the target directly in a browser or curl to verify whether recovery is complete.',
        ],
        howToPrevent: [
          'Configure automated health checks and staged rollouts before sending production traffic.',
          'Retain the confirmed root cause in Hindsight once resolved so future similar failures are recognized faster.',
        ],
        dataOrigin: latest.dataOrigin,
        dedupKey: `errors:${integrationId}`,
      });
    }

    // 3. GitHub CI / Vercel build failures reported inside probe
    if (
      (latest.provider === 'github' || latest.provider === 'vercel') &&
      typeof latest.recentFailureCount === 'number' &&
      latest.recentFailureCount >= 1
    ) {
      const isBuild = latest.provider === 'github';
      warnings.push({
        integrationId,
        service: latest.label,
        category: isBuild ? 'build_failure' : 'deployment_failure',
        severity: latest.recentFailureCount >= 2 ? 'high' : 'medium',
        title: isBuild
          ? `${latest.recentFailureCount} recent failed CI build(s) in ${latest.label}`
          : `${latest.recentFailureCount} recent failed Vercel deployment(s) in ${latest.label}`,
        whatDetected: `NEXOPS observed ${latest.recentFailureCount} recent failed ${isBuild ? 'workflow run(s)' : 'deployment(s)'} on ${latest.target}.`,
        whyItMightHappen:
          'Common causes include failing tests, missing environment variables, dependency version mismatches, syntax/type errors, or build-time API timeouts.',
        supportingEvidence: [
          `Source: ${latest.provider} (${latest.target})`,
          `Recent failed runs/deployments: ${latest.recentFailureCount}`,
          `Checked: ${latest.checkedAtIso}`,
        ],
        impactIfIgnored:
          'New updates and bug fixes may be blocked from reaching users, or broken builds may accumulate.',
        whatToDoNow: [
          `Open the failed ${isBuild ? 'GitHub Actions run' : 'Vercel deployment'} log to copy the first error message.`,
          'Paste that error log into NEXOPS Problem Analyzer for a plain-language breakdown and fix checklist.',
        ],
        howToPrevent: [
          'Run type-checking, linting, and unit tests locally or on pull requests before merging to the main branch.',
          'Document required environment variables in .env.example and verify hosting settings after dependency changes.',
        ],
        dataOrigin: latest.dataOrigin,
        dedupKey: `ci:${integrationId}:${latest.recentFailureCount}`,
      });
    }

    // 4. Gradual response-time degradation (requires >= 4 real latency samples)
    const latencySamples = history
      .filter((c) => c.ok && typeof c.latencyMs === 'number' && c.latencyMs > 0)
      .slice(0, 8);
    if (latencySamples.length >= 4) {
      const recent = latencySamples.slice(0, 2);
      const baseline = latencySamples.slice(2);
      const recentAvg = Math.round(
        recent.reduce((sum, x) => sum + (x.latencyMs || 0), 0) / recent.length
      );
      const baselineAvg = Math.round(
        baseline.reduce((sum, x) => sum + (x.latencyMs || 0), 0) / baseline.length
      );
      if (baselineAvg > 0 && recentAvg >= baselineAvg * 1.6 && recentAvg - baselineAvg >= 250) {
        warnings.push({
          integrationId,
          service: latest.label,
          category: 'latency_degradation',
          severity: recentAvg >= 2500 ? 'high' : 'medium',
          title: `Response time slowed down on ${latest.label} (${baselineAvg}ms → ${recentAvg}ms)`,
          whatDetected: `Average response latency increased from ${baselineAvg}ms to ${recentAvg}ms across the latest checks.`,
          whyItMightHappen:
            'Traffic spikes, slow database queries, memory pressure, cold starts, or degraded upstream APIs often show up as slower responses before outright failures.',
          supportingEvidence: [
            `Baseline avg (${baseline.length} checks): ${baselineAvg}ms`,
            `Recent avg (${recent.length} checks): ${recentAvg}ms`,
            `Increase: +${recentAvg - baselineAvg}ms (${Math.round(((recentAvg - baselineAvg) / baselineAvg) * 100)}%)`,
            `Latest check: ${latest.checkedAtIso}`,
          ],
          impactIfIgnored:
            'Visitors experience slower loading times and continued slowdown can eventually trigger HTTP timeouts (502/504).',
          whatToDoNow: [
            'Check server CPU, memory, and database query times around the timestamp of the slowdown.',
            'Confirm whether a recent release or external dependency change coincided with the latency jump.',
          ],
          howToPrevent: [
            'Set response-time budgets, cache slow read queries, and review latency trends after each deployment.',
          ],
          dataOrigin: latest.dataOrigin,
          dedupKey: `latency:${integrationId}`,
        });
      }
    }
  }

  // 5. Deployment failure streaks from user's real deployment records
  const depFailuresByService = new Map<string, DeploymentSignalInput[]>();
  for (const d of deployments) {
    if (d.status === 'failed' || d.status === 'rolled_back') {
      const list = depFailuresByService.get(d.service) || [];
      list.push(d);
      depFailuresByService.set(d.service, list);
    }
  }
  for (const [service, failures] of depFailuresByService.entries()) {
    if (failures.length >= 2) {
      warnings.push({
        service,
        category: 'deployment_failure',
        severity: failures.length >= 3 ? 'critical' : 'high',
        title: `Recurring deployment failures on ${service} (${failures.length} recorded)`,
        whatDetected: `${service} has ${failures.length} failed or rolled-back deployments recorded in your workspace.`,
        whyItMightHappen:
          'Repeated failures on the same service often point to a recurring configuration gap, fragile migration, or missing pre-deployment check.',
        supportingEvidence: failures.slice(0, 4).map(
          (f) => `${f.service} ${f.version || ''} (${f.environment || 'env'}) — ${f.status}${f.errorMessage ? `: ${f.errorMessage.slice(0, 90)}` : ''}`
        ),
        impactIfIgnored:
          'Future releases on this service carry elevated risk of downtime or emergency rollbacks.',
        whatToDoNow: [
          'Run a pre-deployment Risk Analysis for the next release of this service.',
          'Review the previous root causes and confirm preventive steps are verified in staging.',
        ],
        howToPrevent: [
          'Retain each confirmed failure and fix into Hindsight and add automated checks in CI.',
        ],
        dataOrigin: 'historical',
        dedupKey: `deploy-streak:${service.toLowerCase()}`,
      });
    }
  }

  // 6. Recurring incidents by service
  const incByService = new Map<string, IncidentSignalInput[]>();
  for (const inc of incidents) {
    const list = incByService.get(inc.service) || [];
    list.push(inc);
    incByService.set(inc.service, list);
  }
  for (const [service, list] of incByService.entries()) {
    if (list.length >= 2) {
      const openCount = list.filter((i) => i.status !== 'resolved').length;
      warnings.push({
        service,
        category: 'recurring_incident',
        severity: openCount > 0 ? 'high' : 'medium',
        title: `Recurring incident pattern on ${service} (${list.length} incidents)`,
        whatDetected: `${service} appears in ${list.length} recorded incidents (${openCount} still open/investigating).`,
        whyItMightHappen:
          'Underlying causes may have been patched temporarily without addressing the root architectural or configuration trigger.',
        supportingEvidence: list.slice(0, 4).map(
          (i) => `${i.title} [${i.severity}/${i.status || 'unknown'}]${i.rootCause ? ` — ${i.rootCause.slice(0, 90)}` : ''}`
        ),
        impactIfIgnored:
          'Similar disruptions are more likely to repeat during future traffic spikes or updates.',
        whatToDoNow: [
          'Use Hindsight Reflect in Memory Center to summarize shared patterns across these incidents.',
          'Close open items only after monitoring confirms normal health.',
        ],
        howToPrevent: [
          'Convert each recurring lesson into a checklist item, automated test, or monitoring alert.',
        ],
        dataOrigin: 'historical',
        dedupKey: `recurring-inc:${service.toLowerCase()}`,
      });
    }
  }

  return {
    warnings,
    basisNotice:
      'Early warnings are derived strictly from recorded monitoring checks, deployment outcomes, and incident history. Not every problem can be predicted in advance.',
    analyzedChecks: checks.length,
    analyzedDeployments: deployments.length,
    analyzedIncidents: incidents.length,
    evaluatedAtIso: new Date().toISOString(),
  };
}
