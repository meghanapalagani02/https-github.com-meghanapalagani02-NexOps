import crypto from 'node:crypto';

export type OAuthProviderId = 'github' | 'vercel';

export interface StoredOAuthTokenRecord {
  provider: OAuthProviderId;
  uid: string;
  accessToken: string;
  refreshToken?: string;
  tokenType?: string;
  scopes: string[];
  providerUserId?: string;
  accountLabel: string;
  expiresAtMs?: number;
  connectedAtIso: string;
  updatedAtIso: string;
  lastError?: string;
  revoked?: boolean;
}

export interface EncryptedTokenEnvelope {
  provider: OAuthProviderId;
  accountLabel: string;
  providerUserId?: string;
  scopes: string[];
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: string;
  expiresAtIso?: string;
  connectedAtIso: string;
  updatedAtIso: string;
}

export interface OAuthConnectionPublicStatus {
  provider: OAuthProviderId;
  connected: boolean;
  status: 'connected' | 'disconnected' | 'expired' | 'revoked' | 'error';
  accountLabel?: string;
  providerUserId?: string;
  scopes: string[];
  expiresAtIso?: string;
  connectedAtIso?: string;
  updatedAtIso?: string;
  lastError?: string;
  encryptionKeyPersistent: boolean;
}

const MAX_VAULT_ENTRIES = 5000;
const KEY_VERSION = 'v1-aes256gcm';

const globalVault = globalThis as typeof globalThis & {
  __nexopsTokenVault?: Map<string, EncryptedTokenEnvelope>;
  __nexopsEphemeralVaultKey?: Buffer;
  __nexopsRevokedMarkers?: Map<string, number>;
};

const vaultMap = (globalVault.__nexopsTokenVault ??= new Map());
const revokedMarkers = (globalVault.__nexopsRevokedMarkers ??= new Map());

function vaultKey(uid: string, provider: OAuthProviderId): string {
  return `${provider}:${uid}`;
}

function getEncryptionKey(): { key: Buffer; persistent: boolean } {
  const configured = (process.env['TOKEN_ENCRYPTION_KEY'] || '').trim();
  if (configured) {
    // Support 64-char hex or base64 or arbitrary high-entropy passphrase derived via SHA-256
    if (/^[0-9a-fA-F]{64}$/.test(configured)) {
      return { key: Buffer.from(configured, 'hex'), persistent: true };
    }
    const derived = crypto.createHash('sha256').update(configured, 'utf8').digest();
    return { key: derived, persistent: true };
  }
  if (!globalVault.__nexopsEphemeralVaultKey) {
    globalVault.__nexopsEphemeralVaultKey = crypto.randomBytes(32);
  }
  return { key: globalVault.__nexopsEphemeralVaultKey, persistent: false };
}

export function isEncryptionKeyPersistent(): boolean {
  return Boolean((process.env['TOKEN_ENCRYPTION_KEY'] || '').trim());
}

function buildAad(uid: string, provider: OAuthProviderId): Buffer {
  return Buffer.from(`nexops-oauth:${KEY_VERSION}:${uid}:${provider}`, 'utf8');
}

export function encryptTokenPayload(record: StoredOAuthTokenRecord): EncryptedTokenEnvelope {
  const { key } = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(buildAad(record.uid, record.provider));

  const secretPayload = JSON.stringify({
    accessToken: record.accessToken,
    refreshToken: record.refreshToken,
    tokenType: record.tokenType,
    expiresAtMs: record.expiresAtMs,
    lastError: record.lastError,
  });

  const ciphertext = Buffer.concat([cipher.update(secretPayload, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    provider: record.provider,
    accountLabel: record.accountLabel,
    providerUserId: record.providerUserId,
    scopes: record.scopes,
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion: KEY_VERSION,
    expiresAtIso: record.expiresAtMs ? new Date(record.expiresAtMs).toISOString() : undefined,
    connectedAtIso: record.connectedAtIso,
    updatedAtIso: record.updatedAtIso,
  };
}

export function decryptTokenPayload(
  uid: string,
  provider: OAuthProviderId,
  envelope: EncryptedTokenEnvelope
): StoredOAuthTokenRecord | null {
  try {
    if (!envelope || envelope.provider !== provider || envelope.keyVersion !== KEY_VERSION) {
      return null;
    }
    const { key } = getEncryptionKey();
    const iv = Buffer.from(envelope.iv, 'base64');
    const authTag = Buffer.from(envelope.authTag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
      return null;
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(buildAad(uid, provider));
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as {
      accessToken?: string;
      refreshToken?: string;
      tokenType?: string;
      expiresAtMs?: number;
      lastError?: string;
    };

    if (!parsed.accessToken || typeof parsed.accessToken !== 'string') {
      return null;
    }

    return {
      provider,
      uid,
      accessToken: parsed.accessToken,
      refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : undefined,
      tokenType: typeof parsed.tokenType === 'string' ? parsed.tokenType : undefined,
      scopes: Array.isArray(envelope.scopes) ? envelope.scopes : [],
      providerUserId: envelope.providerUserId,
      accountLabel: envelope.accountLabel,
      expiresAtMs: typeof parsed.expiresAtMs === 'number' ? parsed.expiresAtMs : undefined,
      connectedAtIso: envelope.connectedAtIso,
      updatedAtIso: envelope.updatedAtIso,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : undefined,
    };
  } catch {
    return null;
  }
}

export function saveUserOAuthToken(record: StoredOAuthTokenRecord): EncryptedTokenEnvelope {
  const envelope = encryptTokenPayload(record);
  const key = vaultKey(record.uid, record.provider);
  revokedMarkers.delete(key);

  if (vaultMap.size >= MAX_VAULT_ENTRIES && !vaultMap.has(key)) {
    const oldest = vaultMap.keys().next().value;
    if (oldest) vaultMap.delete(oldest);
  }
  vaultMap.set(key, envelope);
  return envelope;
}

export function getUserOAuthEnvelope(
  uid: string,
  provider: OAuthProviderId
): EncryptedTokenEnvelope | null {
  return vaultMap.get(vaultKey(uid, provider)) || null;
}

export function getUserOAuthToken(
  uid: string,
  provider: OAuthProviderId,
  fallbackEnvelope?: EncryptedTokenEnvelope | null
): StoredOAuthTokenRecord | null {
  const key = vaultKey(uid, provider);
  const inMemory = vaultMap.get(key);
  if (inMemory) {
    return decryptTokenPayload(uid, provider, inMemory);
  }
  if (fallbackEnvelope) {
    const revokedAt = revokedMarkers.get(key);
    const updatedMs = Date.parse(fallbackEnvelope.updatedAtIso || '');
    if (revokedAt && Number.isFinite(updatedMs) && updatedMs <= revokedAt) {
      return null;
    }
    const decoded = decryptTokenPayload(uid, provider, fallbackEnvelope);
    if (decoded) {
      vaultMap.set(key, fallbackEnvelope);
      return decoded;
    }
  }
  return null;
}

export function deleteUserOAuthToken(uid: string, provider: OAuthProviderId): void {
  const key = vaultKey(uid, provider);
  vaultMap.delete(key);
  revokedMarkers.set(key, Date.now());
  if (revokedMarkers.size > MAX_VAULT_ENTRIES) {
    const oldest = revokedMarkers.keys().next().value;
    if (oldest) revokedMarkers.delete(oldest);
  }
}

export function listConnectedUsersForVault(): Array<{ uid: string; provider: OAuthProviderId }> {
  const out: Array<{ uid: string; provider: OAuthProviderId }> = [];
  for (const key of vaultMap.keys()) {
    const idx = key.indexOf(':');
    if (idx <= 0) continue;
    const provider = key.slice(0, idx) as OAuthProviderId;
    const uid = key.slice(idx + 1);
    if ((provider === 'github' || provider === 'vercel') && uid) {
      out.push({ uid, provider });
    }
  }
  return out;
}

export function toPublicConnectionStatus(
  provider: OAuthProviderId,
  record: StoredOAuthTokenRecord | null
): OAuthConnectionPublicStatus {
  const persistent = isEncryptionKeyPersistent();
  if (!record) {
    return {
      provider,
      connected: false,
      status: 'disconnected',
      scopes: [],
      encryptionKeyPersistent: persistent,
    };
  }
  const isExpired = typeof record.expiresAtMs === 'number' && record.expiresAtMs <= Date.now();
  return {
    provider,
    connected: !isExpired && !record.revoked,
    status: record.revoked ? 'revoked' : isExpired ? 'expired' : record.lastError ? 'error' : 'connected',
    accountLabel: record.accountLabel,
    providerUserId: record.providerUserId,
    scopes: record.scopes,
    expiresAtIso: record.expiresAtMs ? new Date(record.expiresAtMs).toISOString() : undefined,
    connectedAtIso: record.connectedAtIso,
    updatedAtIso: record.updatedAtIso,
    lastError: record.lastError,
    encryptionKeyPersistent: persistent,
  };
}
