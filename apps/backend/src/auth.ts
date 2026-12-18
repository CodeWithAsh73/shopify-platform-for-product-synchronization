import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { RequestHandler } from 'express';
import type { ServerConfig } from '@relay/config';

export type Identity = { userId: string };
declare global {
  // Express extends the global Request namespace.
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { identity?: Identity }
  }
}

export function createAuthenticator(config: ServerConfig): RequestHandler {
  const issuer = config.SUPABASE_URL?.replace(/\/$/, '') + '/auth/v1';
  const keys = config.SUPABASE_URL
    ? createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'))
    : undefined;
  return async (req, res, next) => {
    if (!keys) { res.status(503).json({ code: 'AUTH_UNCONFIGURED', message: 'Authentication is not configured.' }); return; }
    const match = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '');
    if (!match?.[1]) { res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Sign in required.' }); return; }
    try {
      const { payload } = await jwtVerify(match[1], keys, {
        issuer, audience: config.SUPABASE_JWT_AUDIENCE, algorithms: ['ES256', 'RS256'], requiredClaims: ['exp', 'sub'],
      });
      if (!payload.sub || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.sub)) throw new Error('Invalid subject');
      req.identity = { userId: payload.sub };
    } catch {
      res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Invalid or expired session.' }); return;
    }
    next();
  };
}

