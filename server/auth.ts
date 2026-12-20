import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';

const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface CachedJwks {
  keys: Array<Record<string, unknown> & { kid?: string }>;
  expiresAt: number;
}

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  signInProvider?: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

let cachedProjectId: string | null = null;
let cachedJwks: CachedJwks | null = null;

export function getFirebaseServerConfig(): { projectId: string; firestoreDatabaseId: string } {
  const envProjectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const envDatabaseId = (process.env.FIREBASE_DATABASE_ID || '').trim();

  if (envProjectId) {
    return {
      projectId: envProjectId,
      firestoreDatabaseId: envDatabaseId || '(default)',
    };
  }

  if (cachedProjectId) {
    try {
      const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
      const parsed = JSON.parse(raw) as { projectId?: string; firestoreDatabaseId?: string };
      return {
        projectId: parsed.projectId || cachedProjectId,
        firestoreDatabaseId: envDatabaseId || parsed.firestoreDatabaseId || '(default)',
      };
    } catch {
      return {
        projectId: cachedProjectId,
        firestoreDatabaseId: envDatabaseId || '(default)',
      };
    }
  }
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string; firestoreDatabaseId?: string };
    cachedProjectId = parsed.projectId || '';
    return {
      projectId: cachedProjectId,
      firestoreDatabaseId: envDatabaseId || parsed.firestoreDatabaseId || '(default)',
    };
  } catch {
    return { projectId: '', firestoreDatabaseId: envDatabaseId || '(default)' };
  }
}

async function fetchJwks(forceRefresh = false): Promise<Array<Record<string, unknown> & { kid?: string }>> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }

  const res = await fetch(GOOGLE_JWKS_URL, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    throw new Error(`Failed to load Firebase signing keys (${res.status})`);
  }

  const data = (await res.json()) as { keys?: Array<Record<string, unknown> & { kid?: string }> };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;

  cachedJwks = { keys, expiresAt: now + ttlMs };
  return keys;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const buf = Buffer.from(padded, 'base64');
  return JSON.parse(buf.toString('utf8')) as T;
}

function base64UrlToBuffer(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64');
}

export async function verifyFirebaseIdToken(token: string): Promise<AuthenticatedUser> {
  const { projectId } = getFirebaseServerConfig();
  if (!projectId) {
    throw new Error('Firebase project ID is not configured on the server.');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed authentication token.');
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerSeg);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signing algorithm.');
  }

  let keys = await fetchJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('Token signing key not found.');
  }

  const publicKey = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerSeg}.${payloadSeg}`);
  verifier.end();
  const isValidSig = verifier.verify(publicKey, base64UrlToBuffer(sigSeg));
  if (!isValidSig) {
    throw new Error('Invalid token signature.');
  }

  const payload = decodeBase64UrlJson<{
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    firebase?: { sign_in_provider?: string };
  }>(payloadSeg);

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.iss !== expectedIssuer) {
    throw new Error('Invalid token issuer.');
  }
  if (payload.aud !== projectId) {
    throw new Error('Invalid token audience.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Invalid token subject.');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Authentication token has expired.');
  }
  if (!payload.iat || payload.iat > nowSec + 300) {
    throw new Error('Authentication token issued-at time is invalid.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: Boolean(payload.email_verified),
    name: typeof payload.name === 'string' ? payload.name : undefined,
    signInProvider:
      typeof payload.firebase?.sign_in_provider === 'string'
        ? payload.firebase.sign_in_provider
        : undefined,
  };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in to access NEXOPS APIs.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Empty authentication token.' });
    return;
  }

  try {
    const user = await verifyFirebaseIdToken(token);
    if (user.signInProvider === 'password' && !user.emailVerified) {
      res.status(403).json({
        error: 'Please verify your email address before accessing NEXOPS APIs.',
        code: 'EMAIL_NOT_VERIFIED',
      });
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid authentication token.';
    res.status(401).json({ error: message });
  }
}
