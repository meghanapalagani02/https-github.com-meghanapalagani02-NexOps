import { runMonitoringProbe, type MonitoringProbeResult } from './monitoring.ts';
import { detectEarlyWarnings, type DetectedEarlyWarning } from './earlyWarning.ts';
import { getValidUserAccessToken } from './oauth.ts';
import {
  dispatchEmailNotification,
  meetsSeverityThreshold,
  shouldSkipDuplicateNotification,
} from './notifications.ts';
import { logEvent, scrubSecrets } from './security.ts';
import type {
  IntegrationProviderId,
  MonitoringIntervalMinutes,
  NotificationDeliveryStatus,
  NotificationPreferences,
  NotificationSeverity,
} from '../shared/types.ts';

export interface ScheduledTargetEntry {
  uid: string;
  userEmail?: string;
  userEmailVerified: boolean;
  integrationId: string;
  label: string;
  provider: IntegrationProviderId;
  target: string;
  intervalMinutes: MonitoringIntervalMinutes;
  monitoringEnabled: boolean;
  preferences: NotificationPreferences;
  lastCheckedAtMs?: number;
  lastProbeOk?: boolean;
  recentHistory: Array<{
    ok: boolean;
    statusCode?: number;
    latencyMs?: number;
    sslValid?: boolean;
    sslDaysRemaining?: number;
    sslIssuer?: string;
    sslValidTo?: string;
    errorMessage?: string;
    recentFailureCount?: number;
    dataOrigin: 'live' | 'historical' | 'demo' | 'unavailable';
    checkedAtIso: string;
  }>;
  recentNotifications: Array<{
    dedupKey: string;
    createdAtIso: string;
    deliveryStatus?: string;
  }>;
  updatedAtIso: string;
}

export interface ScheduledCycleSummary {
  executedAtIso: string;
  totalRegistered: number;
  checkedCount: number;
  skippedNotDueCount: number;
  failedProbeCount: number;
  recoveredCount: number;
  warningsGenerated: number;
  notificationsAttempted: number;
  notificationsDelivered: number;
  results: Array<{
    uid: string;
    integrationId: string;
    provider: IntegrationProviderId;
    ok: boolean;
    retried: boolean;
    warningCount: number;
    notificationStatus?: NotificationDeliveryStatus;
    error?: string;
  }>;
  persistenceMode: 'in-memory-registry';
  note: string;
}

const MAX_USERS = 1000;
const MAX_TARGETS_PER_USER = 25;
const MAX_HISTORY_PER_TARGET = 12;

const globalScheduler = globalThis as typeof globalThis & {
  __nexopsScheduleRegistry?: Map<string, ScheduledTargetEntry>;
  __nexopsBgTimer?: ReturnType<typeof setInterval>;
};

const scheduleRegistry = (globalScheduler.__nexopsScheduleRegistry ??= new Map());

function registryKey(uid: string, integrationId: string): string {
  return `${uid}:${integrationId}`;
}

export function syncUserScheduledTargets(
  uid: string,
  userEmail: string | undefined,
  userEmailVerified: boolean,
  targets: Array<{
    integrationId: string;
    label: string;
    provider: IntegrationProviderId;
    target: string;
    intervalMinutes: MonitoringIntervalMinutes;
    monitoringEnabled: boolean;
    lastCheckedAtIso?: string;
  }>,
  preferences: NotificationPreferences
): { registered: number; removed: number } {
  // Remove existing entries for this user that are no longer enabled/present
  const keepIds = new Set(targets.slice(0, MAX_TARGETS_PER_USER).filter((t) => t.monitoringEnabled).map((t) => t.integrationId));
  let removed = 0;
  for (const [k, entry] of scheduleRegistry.entries()) {
    if (entry.uid === uid && !keepIds.has(entry.integrationId)) {
      scheduleRegistry.delete(k);
      removed += 1;
    }
  }

  let registered = 0;
  const nowIso = new Date().toISOString();
  for (const item of targets.slice(0, MAX_TARGETS_PER_USER)) {
    if (!item.monitoringEnabled) continue;
    const k = registryKey(uid, item.integrationId);
    const prev = scheduleRegistry.get(k);
    if (!prev && scheduleRegistry.size >= MAX_USERS * 5) {
      const oldest = scheduleRegistry.keys().next().value;
      if (oldest) scheduleRegistry.delete(oldest);
    }
    const parsedLast = item.lastCheckedAtIso ? Date.parse(item.lastCheckedAtIso) : NaN;
    scheduleRegistry.set(k, {
      uid,
      userEmail: userEmailVerified ? userEmail : undefined,
      userEmailVerified,
      integrationId: item.integrationId,
      label: item.label,
      provider: item.provider,
      target: item.target,
      intervalMinutes: item.intervalMinutes,
      monitoringEnabled: true,
      preferences,
      lastCheckedAtMs: prev?.lastCheckedAtMs ?? (Number.isFinite(parsedLast) ? parsedLast : undefined),
      lastProbeOk: prev?.lastProbeOk,
      recentHistory: prev?.recentHistory || [],
      recentNotifications: prev?.recentNotifications || [],
      updatedAtIso: nowIso,
    });
    registered += 1;
  }

  return { registered, removed };
}

export function clearUserScheduledTargets(uid: string): number {
  let removed = 0;
  for (const [k, entry] of scheduleRegistry.entries()) {
    if (entry.uid === uid) {
      scheduleRegistry.delete(k);
      removed += 1;
    }
  }
  return removed;
}

export function getScheduledTargetsForUser(uid: string): ScheduledTargetEntry[] {
  const out: ScheduledTargetEntry[] = [];
  for (const entry of scheduleRegistry.values()) {
    if (entry.uid === uid) out.push(entry);
  }
  return out;
}

export function getSchedulerRegistrySize(): number {
  return scheduleRegistry.size;
}

function warningSeverityToNotification(severity: DetectedEarlyWarning['severity']): NotificationSeverity {
  if (severity === 'critical') return 'critical';
  if (severity === 'high') return 'high';
  return 'warning';
}

export interface RunCycleOptions {
  nowMs?: number;
  force?: boolean;
  probeFn?: (provider: IntegrationProviderId, target: string, opts?: { userAccessToken?: string }) => Promise<MonitoringProbeResult>;
  tokenResolver?: (uid: string, provider: 'github' | 'vercel') => Promise<{ token?: string; status: string; error?: string }>;
  emailSender?: typeof dispatchEmailNotification;
}

export async function runScheduledMonitoringCycle(options?: RunCycleOptions): Promise<ScheduledCycleSummary> {
  const nowMs = options?.nowMs ?? Date.now();
  const force = Boolean(options?.force);
  const probeFn = options?.probeFn ?? runMonitoringProbe;
  const tokenResolver = options?.tokenResolver ?? ((uid, provider) => getValidUserAccessToken(uid, provider));
  const emailSender = options?.emailSender ?? dispatchEmailNotification;

  const summary: ScheduledCycleSummary = {
    executedAtIso: new Date(nowMs).toISOString(),
    totalRegistered: scheduleRegistry.size,
    checkedCount: 0,
    skippedNotDueCount: 0,
    failedProbeCount: 0,
    recoveredCount: 0,
    warningsGenerated: 0,
    notificationsAttempted: 0,
    notificationsDelivered: 0,
    results: [],
    persistenceMode: 'in-memory-registry',
    note: 'Executed against targets registered in the active server registry. On serverless cold starts without IAM-backed server Firestore access, re-sync occurs when users open their session.',
  };

  for (const entry of scheduleRegistry.values()) {
    if (!entry.monitoringEnabled) continue;
    const dueMs = entry.intervalMinutes * 60_000;
    if (!force && typeof entry.lastCheckedAtMs === 'number' && nowMs - entry.lastCheckedAtMs < dueMs) {
      summary.skippedNotDueCount += 1;
      continue;
    }

    summary.checkedCount += 1;
    let userAccessToken: string | undefined;
    if (entry.provider === 'github' || entry.provider === 'vercel') {
      const auth = await tokenResolver(entry.uid, entry.provider);
      userAccessToken = auth.token;
      if (entry.provider === 'vercel' && !userAccessToken) {
        summary.failedProbeCount += 1;
        entry.lastCheckedAtMs = nowMs;
        summary.results.push({
          uid: entry.uid,
          integrationId: entry.integrationId,
          provider: entry.provider,
          ok: false,
          retried: false,
          warningCount: 0,
          error: auth.error || 'Vercel OAuth not connected for this user.',
        });
        continue;
      }
    }

    // Execute probe with 1 bounded retry on transient network/5xx failure
    let retried = false;
    let probe = await probeFn(entry.provider, entry.target, { userAccessToken });
    if (!probe.ok && (!probe.statusCode || probe.statusCode >= 500)) {
      retried = true;
      probe = await probeFn(entry.provider, entry.target, { userAccessToken });
    }

    const wasDown = entry.lastProbeOk === false;
    const isRecovered = wasDown && probe.ok;
    if (isRecovered) summary.recoveredCount += 1;
    if (!probe.ok) summary.failedProbeCount += 1;

    entry.lastCheckedAtMs = nowMs;
    entry.lastProbeOk = probe.ok;
    entry.recentHistory.unshift({
      ok: probe.ok,
      statusCode: probe.statusCode,
      latencyMs: probe.latencyMs,
      sslValid: probe.sslValid,
      sslDaysRemaining: probe.sslDaysRemaining,
      sslIssuer: probe.sslIssuer,
      sslValidTo: probe.sslValidTo,
      errorMessage: probe.errorMessage ? scrubSecrets(probe.errorMessage) : undefined,
      recentFailureCount: probe.recentFailureCount,
      dataOrigin: probe.dataOrigin,
      checkedAtIso: probe.checkedAtIso,
    });
    if (entry.recentHistory.length > MAX_HISTORY_PER_TARGET) {
      entry.recentHistory.length = MAX_HISTORY_PER_TARGET;
    }

    const evaluation = detectEarlyWarnings({
      checks: entry.recentHistory.map((h: ScheduledTargetEntry['recentHistory'][number]) => ({
        integrationId: entry.integrationId,
        label: entry.label,
        provider: entry.provider,
        target: entry.target,
        ...h,
      })),
    });

    summary.warningsGenerated += evaluation.warnings.length;
    let notificationStatus: NotificationDeliveryStatus | undefined;

    // Recovery notification
    if (isRecovered && entry.preferences.emailEnabled && entry.preferences.notifyOnRecovery && entry.userEmail && entry.userEmailVerified) {
      const dedupKey = `recovery:${entry.integrationId}`;
      summary.notificationsAttempted += 1;
      const sent = await emailSender({
        to: entry.userEmail,
        subject: `Service recovered: ${entry.label}`,
        bodyText: `${entry.label} (${entry.provider}) is healthy again.\nTarget: ${entry.target}\nSummary: ${probe.signalSummary}`,
        severity: 'recovery',
        dedupKey,
      });
      notificationStatus = sent.deliveryStatus;
      if (sent.deliveryStatus === 'delivered') summary.notificationsDelivered += 1;
      entry.recentNotifications.unshift({
        dedupKey,
        createdAtIso: new Date(nowMs).toISOString(),
        deliveryStatus: sent.deliveryStatus,
      });
    } else if (evaluation.warnings.length > 0 && entry.preferences.emailEnabled && entry.userEmail && entry.userEmailVerified) {
      const topWarning = evaluation.warnings[0];
      const severity = warningSeverityToNotification(topWarning.severity);
      if (
        meetsSeverityThreshold(severity, entry.preferences) &&
        !shouldSkipDuplicateNotification(
          topWarning.dedupKey,
          severity,
          entry.recentNotifications,
          entry.preferences.cooldownMinutes
        )
      ) {
        summary.notificationsAttempted += 1;
        const sent = await emailSender({
          to: entry.userEmail,
          subject: topWarning.title,
          bodyText: `${topWarning.whatDetected}\n\nWhy: ${topWarning.whyItMightHappen}\nImpact: ${topWarning.impactIfIgnored}\n\nWhat to do now:\n- ${topWarning.whatToDoNow.join('\n- ')}`,
          severity,
          dedupKey: topWarning.dedupKey,
        });
        notificationStatus = sent.deliveryStatus;
        if (sent.deliveryStatus === 'delivered') summary.notificationsDelivered += 1;
        entry.recentNotifications.unshift({
          dedupKey: topWarning.dedupKey,
          createdAtIso: new Date(nowMs).toISOString(),
          deliveryStatus: sent.deliveryStatus,
        });
        if (entry.recentNotifications.length > 20) entry.recentNotifications.length = 20;
      } else {
        notificationStatus = meetsSeverityThreshold(severity, entry.preferences)
          ? 'skipped_duplicate'
          : 'skipped_preference';
      }
    }

    logEvent('info', 'scheduled_monitor_probe', {
      uid: entry.uid,
      provider: entry.provider,
      ok: probe.ok,
      retried,
      warningCount: evaluation.warnings.length,
    });

    summary.results.push({
      uid: entry.uid,
      integrationId: entry.integrationId,
      provider: entry.provider,
      ok: probe.ok,
      retried,
      warningCount: evaluation.warnings.length,
      notificationStatus,
      error: probe.errorMessage ? scrubSecrets(probe.errorMessage).slice(0, 200) : undefined,
    });
  }

  return summary;
}

export function startBackgroundMonitor(): void {
  const enabled = (process.env['ENABLE_BACKGROUND_MONITOR'] || 'true').trim().toLowerCase() !== 'false';
  if (!enabled || globalScheduler.__nexopsBgTimer) return;
  const intervalMs = Math.max(60_000, Number(process.env['MONITOR_TICK_INTERVAL_MS'] || 5 * 60_000));
  globalScheduler.__nexopsBgTimer = setInterval(() => {
    if (scheduleRegistry.size === 0) return;
    void runScheduledMonitoringCycle().catch((err) => {
      logEvent('error', 'background_monitor_error', {
        error: err instanceof Error ? scrubSecrets(err.message) : 'Unknown scheduler error',
      });
    });
  }, intervalMs);
  if (typeof globalScheduler.__nexopsBgTimer.unref === 'function') {
    globalScheduler.__nexopsBgTimer.unref();
  }
}
