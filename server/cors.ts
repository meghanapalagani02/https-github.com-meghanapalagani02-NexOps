import type { Request, Response, NextFunction } from 'express';

function getAllowedOrigins(): Set<string> {
  const raw = (process.env.ALLOWED_ORIGINS || '').trim();
  const appUrl = (process.env.APP_URL || '').trim();
  const origins = new Set<string>();

  for (const entry of raw.split(',')) {
    const cleaned = entry.trim().replace(/\/+$/, '');
    if (cleaned && cleaned !== '*') {
      origins.add(cleaned);
    }
  }

  if (appUrl) {
    try {
      origins.add(new URL(appUrl).origin);
    } catch {
      // Ignore malformed APP_URL values
    }
  }

  return origins;
}

function isSameOriginRequest(req: Request, origin: string): boolean {
  const host = req.get('x-forwarded-host') || req.get('host');
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function apiCorsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.get('origin');
  if (!origin) {
    next();
    return;
  }

  const allowedOrigins = getAllowedOrigins();
  const allowed = isSameOriginRequest(req, origin) || allowedOrigins.has(origin);

  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
  } else if (req.method === 'OPTIONS') {
    res.status(403).json({ error: 'Cross-origin request denied.' });
    return;
  }

  next();
}
