import { scrubSecrets } from './security.ts';
import type {
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationPreferences,
  NotificationSeverity,
} from '../shared/types.ts';

export interface NotificationChannelStatus {
  email: {
    configured: boolean;
    provider: 'resend' | 'none';
    missingEnvVars: string[];
  };
  browser: {
    supported: true;
    note: string;
  };
  mobilePush: {
    configured: false;
    note: string;
  };
}

export function getNotificationChannelStatus(): NotificationChannelStatus {
  const hasResend = Boolean((process.env.RESEND_API_KEY || '').trim());
  const hasFrom = Boolean((process.env.NOTIFICATION_FROM_EMAIL || '').trim());
  const missing: string[] = [];
  if (!hasResend) missing.push('RESEND_API_KEY');
  if (!hasFrom) missing.push('NOTIFICATION_FROM_EMAIL');

  return {
    email: {
      configured: hasResend && hasFrom,
      provider: hasResend && hasFrom ? 'resend' : 'none',
      missingEnvVars: missing,
    },
    browser: {
      supported: true,
      note: 'Browser notifications work when you grant permission in this browser.',
    },
    mobilePush: {
      configured: false,
      note: 'Mobile push delivery is not configured yet (channel reserved for future setup).',
    },
  };
}

const SEVERITY_RANK: Record<NotificationSeverity, number> = {
  info: 0,
  recovery: 2,
  warning: 1,
  high: 2,
  critical: 3,
};

export function meetsSeverityThreshold(
  severity: NotificationSeverity,
  prefs: Pick<NotificationPreferences, 'minSeverity' | 'notifyOnRecovery'>
): boolean {
  if (severity === 'recovery') return prefs.notifyOnRecovery;
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[prefs.minSeverity];
}

export function shouldSkipDuplicateNotification(
  dedupKey: string,
  severity: NotificationSeverity,
  recentLogs: Array<{ dedupKey: string; createdAtIso: string; deliveryStatus?: string }>,
  cooldownMinutes: number
): boolean {
  // Always let recovery alerts notify once state resolves
  if (severity === 'recovery') return false;
  const cooldownMs = Math.max(5, Math.min(1440, cooldownMinutes || 60)) * 60_000;
  const cutoff = Date.now() - cooldownMs;
  return recentLogs.some((item) => {
    if (item.dedupKey !== dedupKey) return false;
    if (item.deliveryStatus === 'failed' || item.deliveryStatus === 'unconfigured_channel') {
      return false;
    }
    const ts = Date.parse(item.createdAtIso);
    return Number.isFinite(ts) && ts >= cutoff;
  });
}

export interface EmailDispatchResult {
  channel: NotificationChannel;
  deliveryStatus: NotificationDeliveryStatus;
  deliveryDetail: string;
  providerMessageId?: string;
}

export async function dispatchEmailNotification(params: {
  to: string;
  subject: string;
  bodyText: string;
  severity: NotificationSeverity;
  dedupKey: string;
}): Promise<EmailDispatchResult> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.NOTIFICATION_FROM_EMAIL || '').trim();

  if (!apiKey || !from) {
    const missing = [
      ...(!apiKey ? ['RESEND_API_KEY'] : []),
      ...(!from ? ['NOTIFICATION_FROM_EMAIL'] : []),
    ].join(', ');
    return {
      channel: 'email',
      deliveryStatus: 'unconfigured_channel',
      deliveryDetail: `Email delivery not sent: missing server secret(s) (${missing}).`,
    };
  }

  const recipient = params.to.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return {
      channel: 'email',
      deliveryStatus: 'failed',
      deliveryDetail: 'Invalid recipient email address.',
    };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [recipient],
        subject: `[NEXOPS ${params.severity.toUpperCase()}] ${params.subject}`.slice(0, 180),
        text: scrubSecrets(params.bodyText).slice(0, 4000),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) {
      return {
        channel: 'email',
        deliveryStatus: 'failed',
        deliveryDetail: scrubSecrets(data.message || `Email provider returned HTTP ${res.status}.`).slice(0, 300),
      };
    }

    return {
      channel: 'email',
      deliveryStatus: 'delivered',
      deliveryDetail: `Accepted by email provider (Resend) for ${recipient}.`,
      providerMessageId: typeof data.id === 'string' ? data.id : undefined,
    };
  } catch (err) {
    return {
      channel: 'email',
      deliveryStatus: 'failed',
      deliveryDetail: err instanceof Error ? scrubSecrets(err.message).slice(0, 300) : 'Network error sending email.',
    };
  }
}
