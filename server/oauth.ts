import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import {
  deleteUserOAuthToken,
  getUserOAuthEnvelope,
  getUserOAuthToken,
  isEncryptionKeyPersistent,
  saveUserOAuthToken,
  toPublicConnectionStatus,
  type EncryptedTokenEnvelope,
  type OAuthConnectionPublicStatus,
  type OAuthProviderId,
  type StoredOAuthTokenRecord,
} from './tokenVault.ts';
import { logEvent, scrubSecrets } from './security.ts';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;

export const GITHUB_OAUTH_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
export const GITHUB_OAUTH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_DEFAULT_SCOPE = 'read:user public_repo';

export const VERCEL_OAUTH_AUTHORIZE_URL = 'https://vercel.com/oauth/authorize';
export const VERCEL_OAUTH_TOKEN_URL = 'https://api.vercel.com/v2/oauth/access_token';
export const VERCEL_OAUTH_REVOKE_URL = 'https://api.vercel.com/login/oauth/token/revoke';
export const VERCEL_OAUTH_USERINFO_URL = 'https://api.vercel.com/login/oauth/userinfo';
export const VERCEL_DEFAULT_SCOPE = 'openid profile offline_access';

export const STATE_COOKIE_NAME = 'nexops_oauth_state_nonce';

interface PendingOAuthState {
  uid: string;
  provider: OAuthProviderId;
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

const globalOAuth = globalThis as typeof globalThis & {
  __nexopsPendingOAuthStates?: Map<string, PendingOAuthState>;
};

const pendingStates = (globalOAuth.__nexopsPendingOAuthStates ??= new Map());

export function getAppUrl(): string {
  const raw = (process.env['APP_URL'] || 'http://localhost:3000').trim();
  return raw.replace(/\/+$/, '');
}

export function getOAuthCallbackUrl(provider: OAuthProviderId): string {
  return `${getAppUrl()}/auth/callback/${provider}`;
}

export function getOAuthProviderCredentials(provider: OAuthProviderId): {
  configured: boolean;
  clientId: string;
  clientSecret: string;
  scope: string;
  missingEnvVars: string[];
  callbackUrl: string;
} {
  if (provider === 'github') {
    const clientId = (process.env['GITHUB_CLIENT_ID'] || '').trim();
    const clientSecret = (process.env['GITHUB_CLIENT_SECRET'] || '').trim();
    const scope = (process.env['GITHUB_OAUTH_SCOPE'] || GITHUB_DEFAULT_SCOPE).trim();
    const missingEnvVars: string[] = [];
    if (!clientId) missingEnvVars.push('GITHUB_CLIENT_ID');
    if (!clientSecret) missingEnvVars.push('GITHUB_CLIENT_SECRET');
    return {
      configured: Boolean(clientId && clientSecret),
      clientId,
      clientSecret,
      scope,
      missingEnvVars,
      callbackUrl: getOAuthCallbackUrl('github'),
    };
  }

  const clientId = (process.env['VERCEL_CLIENT_ID'] || '').trim();
  const clientSecret = (process.env['VERCEL_CLIENT_SECRET'] || '').trim();
  const scope = (process.env['VERCEL_OAUTH_SCOPE'] || VERCEL_DEFAULT_SCOPE).trim();
  const missingEnvVars: string[] = [];
  if (!clientId) missingEnvVars.push('VERCEL_CLIENT_ID');
  if (!clientSecret) missingEnvVars.push('VERCEL_CLIENT_SECRET');
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    scope,
    missingEnvVars,
    callbackUrl: getOAuthCallbackUrl('vercel'),
  };
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      result[name] = decodeURIComponent(rawVal);
    } catch {
      result[name] = rawVal;
    }
  }
  return result;
}

export function buildOAuthStateCookie(nonce: string, provider: OAuthProviderId): string {
  const isHttps = getAppUrl().startsWith('https://');
  const attrs = [
    `${STATE_COOKIE_NAME}=${encodeURIComponent(nonce)}`,
    'HttpOnly',
    `Path=/auth/callback/${provider}`,
    'Max-Age=600',
    isHttps ? 'Secure' : '',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ].filter(Boolean);
  return attrs.join('; ');
}

export function clearOAuthStateCookie(provider: OAuthProviderId): string {
  const isHttps = getAppUrl().startsWith('https://');
  const attrs = [
    `${STATE_COOKIE_NAME}=`,
    'HttpOnly',
    `Path=/auth/callback/${provider}`,
    'Max-Age=0',
    isHttps ? 'Secure' : '',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ].filter(Boolean);
  return attrs.join('; ');
}

export function createOAuthAuthorizationSession(
  uid: string,
  provider: OAuthProviderId
):
  | { ok: true; url: string; nonce: string; state: string; callbackUrl: string }
  | { ok: false; error: string; missingEnvVars: string[] } {
  const creds = getOAuthProviderCredentials(provider);
  if (!creds.configured) {
    return {
      ok: false,
      error: `${provider === 'github' ? 'GitHub' : 'Vercel'} OAuth is not configured on the server yet.`,
      missingEnvVars: creds.missingEnvVars,
    };
  }

  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());

  pendingStates.set(state, {
    uid,
    provider,
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });

  const params = new URLSearchParams({
    client_id: creds.clientId,
    redirect_uri: creds.callbackUrl,
    state,
    scope: creds.scope,
  });

  if (provider === 'vercel') {
    params.set('response_type', 'code');
    params.set('code_challenge', codeChallenge);
    params.set('code_challenge_method', 'S256');
  } else {
    params.set('allow_signup', 'true');
  }

  const baseUrl = provider === 'github' ? GITHUB_OAUTH_AUTHORIZE_URL : VERCEL_OAUTH_AUTHORIZE_URL;
  return {
    ok: true,
    url: `${baseUrl}?${params.toString()}`,
    nonce,
    state,
    callbackUrl: creds.callbackUrl,
  };
}

export function consumeOAuthState(
  provider: OAuthProviderId,
  incomingState: string | undefined,
  cookieNonce: string | undefined
): PendingOAuthState | null {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use strictly enforced

  if (entry.provider !== provider) return null;
  if (entry.expiresAt <= Date.now()) return null;

  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }
  return entry;
}

async function exchangeGitHubCode(code: string, redirectUri: string): Promise<StoredOAuthTokenRecord & { uid: string }> {
  const creds = getOAuthProviderCredentials('github');
  if (!creds.configured) {
    throw new Error('GitHub OAuth credentials are not configured on the server.');
  }

  const tokenRes = await fetch(GITHUB_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    token_type?: string;
    scope?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(scrubSecrets(tokenJson.error_description || tokenJson.error || `GitHub token exchange failed (${tokenRes.status}).`));
  }

  const userRes = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'NEXOPS-OAuth/1.0',
    },
    signal: AbortSignal.timeout(10_000),
  });

  const userJson = (await userRes.json().catch(() => ({}))) as {
    id?: number;
    login?: string;
  };

  const nowIso = new Date().toISOString();
  const scopes = (tokenJson.scope || creds.scope)
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    provider: 'github',
    uid: '',
    accessToken: tokenJson.access_token,
    tokenType: tokenJson.token_type || 'bearer',
    scopes,
    providerUserId: userJson.id ? String(userJson.id) : undefined,
    accountLabel: userJson.login ? `@${userJson.login}` : 'GitHub account',
    connectedAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

async function exchangeVercelCode(
  code: string,
  redirectUri: string,
  codeVerifier: string
): Promise<StoredOAuthTokenRecord> {
  const creds = getOAuthProviderCredentials('vercel');
  if (!creds.configured) {
    throw new Error('Vercel OAuth credentials are not configured on the server.');
  }

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });

  const tokenRes = await fetch(VERCEL_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
    signal: AbortSignal.timeout(10_000),
  });

  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    expires_in?: number;
    scope?: string;
    user_id?: string;
    team_id?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(scrubSecrets(tokenJson.error_description || tokenJson.error || `Vercel token exchange failed (${tokenRes.status}).`));
  }

  let accountLabel = 'Vercel account';
  let providerUserId = tokenJson.user_id || tokenJson.team_id || undefined;
  try {
    const userRes = await fetch(VERCEL_OAUTH_USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokenJson.access_token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(8_000),
    });
    if (userRes.ok) {
      const info = (await userRes.json()) as { sub?: string; email?: string; preferred_username?: string; name?: string };
      providerUserId = providerUserId || info.sub;
      accountLabel = info.preferred_username || info.email || info.name || accountLabel;
    }
  } catch {
    // Non-fatal: still store the valid token record
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const scopes = (tokenJson.scope || creds.scope)
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    provider: 'vercel',
    uid: '',
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token,
    tokenType: tokenJson.token_type || 'Bearer',
    scopes,
    providerUserId,
    accountLabel,
    expiresAtMs: typeof tokenJson.expires_in === 'number' ? nowMs + tokenJson.expires_in * 1000 : undefined,
    connectedAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

export async function refreshVercelAccessToken(
  record: StoredOAuthTokenRecord
): Promise<StoredOAuthTokenRecord | null> {
  if (!record.refreshToken) return null;
  const creds = getOAuthProviderCredentials('vercel');
  if (!creds.configured) return null;

  try {
    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: record.refreshToken,
    });

    const res = await fetch(VERCEL_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });

    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!res.ok || !data.access_token) {
      return null;
    }

    const updated: StoredOAuthTokenRecord = {
      ...record,
      accessToken: data.access_token,
      refreshToken: data.refresh_token || record.refreshToken,
      scopes: data.scope
        ? data.scope.split(/[,\s]+/).filter(Boolean)
        : record.scopes,
      expiresAtMs: typeof data.expires_in === 'number' ? Date.now() + data.expires_in * 1000 : undefined,
      updatedAtIso: new Date().toISOString(),
      lastError: undefined,
    };
    saveUserOAuthToken(updated);
    return updated;
  } catch {
    return null;
  }
}

export async function getValidUserAccessToken(
  uid: string,
  provider: OAuthProviderId,
  fallbackEnvelope?: EncryptedTokenEnvelope | null
): Promise<{
  token?: string;
  record?: StoredOAuthTokenRecord;
  error?: string;
  status: 'connected' | 'disconnected' | 'expired' | 'revoked';
}> {
  const record = getUserOAuthToken(uid, provider, fallbackEnvelope);
  if (!record) {
    return { status: 'disconnected', error: `${provider} account is not connected for this user.` };
  }
  if (record.revoked) {
    return { status: 'revoked', error: `${provider} authorization was revoked. Please reconnect.` };
  }
  if (typeof record.expiresAtMs === 'number' && record.expiresAtMs <= Date.now() + 60_000) {
    if (provider === 'vercel' && record.refreshToken) {
      const refreshed = await refreshVercelAccessToken(record);
      if (refreshed) {
        return { status: 'connected', token: refreshed.accessToken, record: refreshed };
      }
    }
    return {
      status: 'expired',
      record,
      error: `${provider} authorization expired. Please reconnect your account.`,
    };
  }
  return { status: 'connected', token: record.accessToken, record };
}

export function getUserOAuthConnectionStatuses(
  uid: string,
  envelopes?: Partial<Record<OAuthProviderId, EncryptedTokenEnvelope | null>>
): {
  github: OAuthConnectionPublicStatus & { configuredOnServer: boolean; callbackUrl: string; missingEnvVars: string[] };
  vercel: OAuthConnectionPublicStatus & { configuredOnServer: boolean; callbackUrl: string; missingEnvVars: string[] };
  encryptionKeyPersistent: boolean;
} {
  const ghCreds = getOAuthProviderCredentials('github');
  const vcCreds = getOAuthProviderCredentials('vercel');
  const ghRecord = getUserOAuthToken(uid, 'github', envelopes?.github);
  const vcRecord = getUserOAuthToken(uid, 'vercel', envelopes?.vercel);

  return {
    github: {
      ...toPublicConnectionStatus('github', ghRecord),
      configuredOnServer: ghCreds.configured,
      callbackUrl: ghCreds.callbackUrl,
      missingEnvVars: ghCreds.missingEnvVars,
    },
    vercel: {
      ...toPublicConnectionStatus('vercel', vcRecord),
      configuredOnServer: vcCreds.configured,
      callbackUrl: vcCreds.callbackUrl,
      missingEnvVars: vcCreds.missingEnvVars,
    },
    encryptionKeyPersistent: isEncryptionKeyPersistent(),
  };
}

export async function revokeAndDisconnectOAuth(
  uid: string,
  provider: OAuthProviderId,
  fallbackEnvelope?: EncryptedTokenEnvelope | null
): Promise<{
  provider: OAuthProviderId;
  disconnected: true;
  revokedUpstream: boolean;
  detail: string;
}> {
  const record = getUserOAuthToken(uid, provider, fallbackEnvelope);
  let revokedUpstream = false;
  let detail = 'Local encrypted session removed.';

  if (record) {
    const creds = getOAuthProviderCredentials(provider);
    if (provider === 'github' && creds.configured) {
      try {
        const auth = Buffer.from(`${creds.clientId}:${creds.clientSecret}`, 'utf8').toString('base64');
        const res = await fetch(`https://api.github.com/applications/${encodeURIComponent(creds.clientId)}/grant`, {
          method: 'DELETE',
          headers: {
            Authorization: `Basic ${auth}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'User-Agent': 'NEXOPS-OAuth/1.0',
          },
          body: JSON.stringify({ access_token: record.accessToken }),
          signal: AbortSignal.timeout(8_000),
        });
        revokedUpstream = res.status === 204 || res.status === 200 || res.status === 404;
        detail = revokedUpstream
          ? 'GitHub authorization grant revoked and local encrypted token deleted.'
          : `Local token deleted. GitHub revocation returned HTTP ${res.status}.`;
      } catch (err) {
        detail = `Local token deleted. GitHub revocation request failed: ${err instanceof Error ? scrubSecrets(err.message) : 'network error'}.`;
      }
    } else if (provider === 'vercel' && creds.configured) {
      try {
        const form = new URLSearchParams({
          token: record.accessToken,
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
        });
        const res = await fetch(VERCEL_OAUTH_REVOKE_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
          signal: AbortSignal.timeout(8_000),
        });
        revokedUpstream = res.ok;
        detail = revokedUpstream
          ? 'Vercel authorization token revoked and local encrypted token deleted.'
          : `Local token deleted. Vercel revocation returned HTTP ${res.status}.`;
      } catch (err) {
        detail = `Local token deleted. Vercel revocation request failed: ${err instanceof Error ? scrubSecrets(err.message) : 'network error'}.`;
      }
    }
  }

  deleteUserOAuthToken(uid, provider);
  logEvent('info', 'oauth_disconnect', {
    uid,
    provider,
    revokedUpstream,
  });

  return { provider, disconnected: true, revokedUpstream, detail };
}

export function renderOAuthCallbackHtml(params: {
  provider: OAuthProviderId;
  success: boolean;
  accountLabel?: string;
  error?: string;
}): string {
  const payload = params.success
    ? {
        type: 'OAUTH_AUTH_SUCCESS',
        provider: params.provider,
        accountLabel: params.accountLabel,
      }
    : {
        type: 'OAUTH_AUTH_ERROR',
        provider: params.provider,
        error: params.error || 'Authorization failed.',
      };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const titleText = params.success
    ? `${params.provider === 'github' ? 'GitHub' : 'Vercel'} connected`
    : `${params.provider === 'github' ? 'GitHub' : 'Vercel'} connection failed`;
  const bodyText = params.success
    ? 'Authorization succeeded. This window will close automatically.'
    : 'Authorization could not be completed. You can close this window and try again.';

  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>${titleText}</title></head>
  <body style="font-family:sans-serif;padding:24px;color:#111;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${bodyText}</p>
  </body>
</html>`;
}

export function createOAuthCallbackRouter(): Router {
  const router = Router();

  const handleCallback = async (provider: OAuthProviderId, req: Request, res: Response) => {
    res.setHeader('Set-Cookie', clearOAuthStateCookie(provider));
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');

    const errorParam = typeof req.query.error === 'string' ? req.query.error : undefined;
    const errorDesc = typeof req.query.error_description === 'string' ? req.query.error_description : undefined;
    if (errorParam) {
      res.status(400).send(
        renderOAuthCallbackHtml({
          provider,
          success: false,
          error: scrubSecrets(errorDesc || errorParam).slice(0, 200),
        })
      );
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : undefined;
    const state = typeof req.query.state === 'string' ? req.query.state : undefined;
    const cookies = parseCookies(req.get('cookie'));
    const nonce = cookies[STATE_COOKIE_NAME];

    const stateEntry = consumeOAuthState(provider, state, nonce);
    if (!stateEntry || !code) {
      logEvent('warn', 'oauth_callback_invalid_state', { provider, hasCode: Boolean(code), hasNonce: Boolean(nonce) });
      res.status(400).send(
        renderOAuthCallbackHtml({
          provider,
          success: false,
          error: 'OAuth state verification failed or expired. Please close this window and try again.',
        })
      );
      return;
    }

    try {
      const redirectUri = getOAuthCallbackUrl(provider);
      const tokenRecord =
        provider === 'github'
          ? await exchangeGitHubCode(code, redirectUri)
          : await exchangeVercelCode(code, redirectUri, stateEntry.codeVerifier);

      tokenRecord.uid = stateEntry.uid;
      saveUserOAuthToken(tokenRecord);

      logEvent('info', 'oauth_connected', {
        uid: stateEntry.uid,
        provider,
        hasExpiry: Boolean(tokenRecord.expiresAtMs),
      });

      res.status(200).send(
        renderOAuthCallbackHtml({
          provider,
          success: true,
          accountLabel: tokenRecord.accountLabel,
        })
      );
    } catch (err) {
      const msg = err instanceof Error ? scrubSecrets(err.message) : 'OAuth token exchange failed.';
      logEvent('error', 'oauth_exchange_failed', { uid: stateEntry.uid, provider, error: msg });
      // Never return 502/503/504 from callback so proxy never intercepts Set-Cookie
      res.status(500).send(
        renderOAuthCallbackHtml({
          provider,
          success: false,
          error: msg.slice(0, 200),
        })
      );
    }
  };

  router.get('/github', (req, res) => void handleCallback('github', req, res));
  router.get('/github/', (req, res) => void handleCallback('github', req, res));
  router.get('/vercel', (req, res) => void handleCallback('vercel', req, res));
  router.get('/vercel/', (req, res) => void handleCallback('vercel', req, res));

  return router;
}

export { getUserOAuthEnvelope };
