export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const FULL_NAME_MIN = 2;
export const FULL_NAME_MAX = 80;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export interface PasswordChecks {
  minLength: boolean;
  upper: boolean;
  lower: boolean;
  number: boolean;
  special: boolean;
  allPassed: boolean;
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeFullName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export function validateFullName(raw: string): string | null {
  const cleaned = normalizeFullName(raw);
  if (!cleaned) return 'Full name is required.';
  if (cleaned.length < FULL_NAME_MIN) return `Full name must be at least ${FULL_NAME_MIN} characters.`;
  if (cleaned.length > FULL_NAME_MAX) return `Full name must be ${FULL_NAME_MAX} characters or fewer.`;
  if (/[<>]/.test(cleaned)) return 'Full name contains invalid characters.';
  return null;
}

export function validateEmail(raw: string): string | null {
  const cleaned = normalizeEmail(raw);
  if (!cleaned) return 'Email address is required.';
  if (cleaned.length > 320) return 'Email address is too long.';
  if (!EMAIL_PATTERN.test(cleaned)) return 'Enter a valid email address (for example, name@example.com).';
  return null;
}

export function getPasswordChecks(password: string): PasswordChecks {
  const minLength = password.length >= PASSWORD_MIN;
  const upper = /[A-Z]/.test(password);
  const lower = /[a-z]/.test(password);
  const number = /\d/.test(password);
  const special = /[^A-Za-z0-9]/.test(password);
  return {
    minLength,
    upper,
    lower,
    number,
    special,
    allPassed: minLength && upper && lower && number && special,
  };
}

export function validateStrongPassword(password: string): string | null {
  if (!password) return 'Password is required.';
  if (password.length > PASSWORD_MAX) return `Password must be ${PASSWORD_MAX} characters or fewer.`;
  const checks = getPasswordChecks(password);
  if (!checks.minLength) return `Password must be at least ${PASSWORD_MIN} characters.`;
  if (!checks.upper) return 'Password must include at least one uppercase letter.';
  if (!checks.lower) return 'Password must include at least one lowercase letter.';
  if (!checks.number) return 'Password must include at least one number.';
  if (!checks.special) return 'Password must include at least one special character.';
  return null;
}

export function validateConfirmPassword(password: string, confirmPassword: string): string | null {
  if (!confirmPassword) return 'Please confirm your password.';
  if (password !== confirmPassword) return 'Passwords do not match.';
  return null;
}

export interface ProviderSummary {
  authProvider: 'google' | 'password' | 'linked';
  googleProviderId?: string;
}

export function detectAuthProvider(user: {
  providerData?: Array<{ providerId?: string; uid?: string }>;
}): ProviderSummary {
  const providers = user.providerData || [];
  const google = providers.find((p) => p.providerId === 'google.com');
  const hasPassword = providers.some((p) => p.providerId === 'password');
  if (google && hasPassword) {
    return { authProvider: 'linked', googleProviderId: google.uid || 'google.com' };
  }
  if (google) {
    return { authProvider: 'google', googleProviderId: google.uid || 'google.com' };
  }
  return { authProvider: 'password' };
}

export function isPasswordUserUnverified(user: {
  emailVerified?: boolean;
  providerData?: Array<{ providerId?: string }>;
}): boolean {
  if (user.emailVerified) return false;
  const providers = user.providerData || [];
  const hasGoogle = providers.some((p) => p.providerId === 'google.com');
  if (hasGoogle) return false;
  return true;
}

export function mapFirebaseAuthError(err: unknown, hostname?: string): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const host =
    hostname || (typeof window !== 'undefined' ? window.location.hostname : 'current host');

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Double-check your details or reset your password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/missing-email':
      return 'Please enter your email address first.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/weak-password':
      return 'Password does not meet security requirements. Use at least 8 characters with uppercase, lowercase, number, and symbol.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email. Sign in instead, or use Forgot Password.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact support for assistance.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was cancelled before completing.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google pop-up. Allow pop-ups for this site and try again.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in window is already open. Complete or close it and try again.';
    case 'auth/unauthorized-domain':
      return `This domain (${host}) is not authorized for sign-in. Add it in Firebase Console → Authentication → Settings → Authorized domains.`;
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using another sign-in method. Sign in with your existing method to link Google securely.';
    case 'auth/credential-already-in-use':
      return 'This sign-in credential is already linked to another NEXOPS account.';
    case 'auth/provider-already-linked':
      return 'This sign-in provider is already linked to your account.';
    case 'auth/requires-recent-login':
      return 'For security, please sign out and sign back in before linking or updating credentials.';
    case 'auth/expired-action-code':
      return 'This link has expired. Request a new verification or password reset email.';
    case 'auth/invalid-action-code':
      return 'This link is invalid or has already been used. Request a fresh link.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes before trying again.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled yet. Enable it in Firebase Console → Authentication → Sign-in method.';
    case 'auth/network-request-failed':
      return 'Network unavailable. Check your internet connection and try again.';
    case 'permission-denied':
      return 'Unable to reach your workspace profile right now. Please try again in a moment.';
    default:
      return 'Unable to complete authentication right now. Please try again.';
  }
}
