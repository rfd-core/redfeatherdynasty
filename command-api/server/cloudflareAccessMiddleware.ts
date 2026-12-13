import { createPublicKey, JsonWebKey as NodeJsonWebKey, verify } from 'crypto';
import { NextFunction, Request, Response } from 'express';

export interface VerifiedOperator {
  uid: string;
  email: string;
  emailVerified: true;
}

declare module 'express-serve-static-core' {
  interface Request {
    operator?: VerifiedOperator;
  }
}

interface AccessJwtPayload {
  aud?: string | string[];
  email?: string;
  exp?: number;
  iat?: number;
  iss?: string;
  nbf?: number;
  sub?: string;
}

interface AccessCertificateSet {
  keys: Array<NodeJsonWebKey & { kid?: string }>;
}

let cachedCertificates: { issuer: string; expiresAt: number; keys: AccessCertificateSet['keys'] } | undefined;
let certificateRequest: Promise<AccessCertificateSet['keys']> | undefined;

function getAccessConfiguration(): { issuer: string; audience: string } {
  const teamDomain = process.env.CF_ACCESS_TEAM_DOMAIN?.trim();
  const audience = process.env.CF_ACCESS_AUD?.trim();
  if (!teamDomain || !audience) {
    throw new Error('Server missing CF_ACCESS_TEAM_DOMAIN or CF_ACCESS_AUD.');
  }

  const issuer = teamDomain.startsWith('https://') ? teamDomain : `https://${teamDomain}`;
  let issuerUrl: URL;
  try {
    issuerUrl = new URL(issuer);
  } catch {
    throw new Error('CF_ACCESS_TEAM_DOMAIN must be a Cloudflare Access team domain.');
  }
  if (
    issuerUrl.protocol !== 'https:' ||
    issuerUrl.pathname !== '/' ||
    issuerUrl.search ||
    issuerUrl.hash ||
    !issuerUrl.hostname.endsWith('.cloudflareaccess.com')
  ) {
    throw new Error('CF_ACCESS_TEAM_DOMAIN must be a Cloudflare Access team domain.');
  }

  return { issuer: issuerUrl.origin, audience };
}

async function loadAccessCertificates(
  issuer: string,
  forceRefresh = false
): Promise<AccessCertificateSet['keys']> {
  if (
    !forceRefresh &&
    cachedCertificates &&
    cachedCertificates.issuer === issuer &&
    cachedCertificates.expiresAt > Date.now()
  ) {
    return cachedCertificates.keys;
  }
  if (certificateRequest) return certificateRequest;

  certificateRequest = (async () => {
    let response: globalThis.Response;
    try {
      response = await fetch(`${issuer}/cdn-cgi/access/certs`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Cloudflare Access certificate request failed: ${message}`);
    }
    if (!response.ok) {
      throw new Error(`Cloudflare Access certificate request failed (${response.status}).`);
    }

    const certificateSet = (await response.json()) as AccessCertificateSet;
    if (!Array.isArray(certificateSet.keys) || certificateSet.keys.length === 0) {
      throw new Error('Cloudflare Access returned no signing certificates.');
    }

    cachedCertificates = {
      issuer,
      keys: certificateSet.keys as AccessCertificateSet['keys'],
      expiresAt: Date.now() + 60 * 60 * 1000,
    };
    return certificateSet.keys;
  })();

  try {
    return await certificateRequest;
  } finally {
    certificateRequest = undefined;
  }
}

function getAccessCookie(req: Request): string | undefined {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return undefined;

  for (const cookie of cookieHeader.split(';')) {
    const separator = cookie.indexOf('=');
    if (separator < 0 || cookie.slice(0, separator).trim() !== 'CF_Authorization') continue;
    const value = cookie.slice(separator + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}

async function verifyAccessSession(
  token: string,
  issuer: string,
  audience: string
): Promise<AccessJwtPayload> {
  const segments = token.split('.');
  if (segments.length !== 3) throw new Error('Invalid Cloudflare Access token.');

  const header = JSON.parse(Buffer.from(segments[0], 'base64url').toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Cloudflare Access token signature.');
  }

  let certificates = await loadAccessCertificates(issuer);
  let jwk = certificates.find((candidate) => candidate.kid === header.kid);
  if (!jwk) {
    certificates = await loadAccessCertificates(issuer, true);
    jwk = certificates.find((candidate) => candidate.kid === header.kid);
  }
  if (!jwk) throw new Error('Cloudflare Access token signing key was not found.');

  const validSignature = verify(
    'RSA-SHA256',
    Buffer.from(`${segments[0]}.${segments[1]}`),
    createPublicKey({ key: jwk, format: 'jwk' }),
    Buffer.from(segments[2], 'base64url')
  );
  if (!validSignature) throw new Error('Invalid Cloudflare Access token signature.');

  const payload = JSON.parse(
    Buffer.from(segments[1], 'base64url').toString('utf8')
  ) as AccessJwtPayload;
  const now = Math.floor(Date.now() / 1000);
  const tokenAudiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (
    payload.iss !== issuer ||
    !tokenAudiences.includes(audience) ||
    !payload.exp ||
    payload.exp <= now ||
    (payload.nbf !== undefined && payload.nbf > now) ||
    !payload.email
  ) {
    throw new Error('Cloudflare Access token claims are invalid or expired.');
  }

  return payload;
}

export async function requireVerifiedOperator(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { issuer, audience } = getAccessConfiguration();
    const token = getAccessCookie(req);
    const headerEmail = req.header('CF-Access-Authenticated-User-Email')?.trim().toLowerCase();
    if (!token || !headerEmail) {
      res.status(401).json({ ok: false, error: 'A Cloudflare Access session is required.' });
      return;
    }

    const payload = await verifyAccessSession(token, issuer, audience);
    const email = payload.email!.trim().toLowerCase();
    if (email !== headerEmail) {
      res.status(401).json({ ok: false, error: 'Cloudflare Access identity mismatch.' });
      return;
    }

    req.operator = {
      uid: payload.sub || email,
      email,
      emailVerified: true,
    };
    next();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const configurationError =
      message.startsWith('Server missing') || message.startsWith('CF_ACCESS_');
    const certificateError = message.startsWith('Cloudflare Access certificate request failed');
    const status = configurationError ? 500 : certificateError ? 503 : 401;
    if (status !== 401) console.error('[Cloudflare Access Middleware]', message);
    res.status(status).json({
      ok: false,
      error:
        status === 500
          ? message
          : status === 503
            ? 'Cloudflare Access identity verification is temporarily unavailable.'
            : 'Invalid Cloudflare Access session.',
    });
  }
}
