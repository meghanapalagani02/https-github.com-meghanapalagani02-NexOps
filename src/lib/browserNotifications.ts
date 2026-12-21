export type BrowserNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    return await window.Notification.requestPermission();
  } catch {
    return getBrowserNotificationPermission();
  }
}

export function showBrowserNotification(
  title: string,
  body: string
): { delivered: boolean; detail: string } {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      delivered: false,
      detail: 'Browser notifications are not supported in this browser.',
    };
  }
  if (window.Notification.permission !== 'granted') {
    return {
      delivered: false,
      detail: `Browser notification permission is "${window.Notification.permission}".`,
    };
  }
  try {
    new window.Notification(title, {
      body: body.slice(0, 240),
      tag: 'nexops-alert',
    });
    return {
      delivered: true,
      detail: 'Displayed in this browser (permission granted).',
    };
  } catch {
    return {
      delivered: false,
      detail: 'Browser blocked notification display.',
    };
  }
}
