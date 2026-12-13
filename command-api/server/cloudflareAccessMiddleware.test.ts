import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { Request, Response } from 'express';
import { requireVerifiedOperator } from './cloudflareAccessMiddleware.ts';

const issuer = 'https://rfd-team.cloudflareaccess.com';
const audience = 'command-api-audience';
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const signingKey = { ...publicKey.export({ format: 'jwk' }), kid: 'test-key' };
const originalFetch = globalThis.fetch;
const originalTeamDomain = process.env.CF_ACCESS_TEAM_DOMAIN;
const originalAudience = process.env.CF_ACCESS_AUD;

function createToken(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', kid: 'test-key' });
  const payload = encode(claims);
  const signature = sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString(
    'base64url'
  );
  return `${header}.${payload}.${signature}`;
}

function invokeMiddleware(options: {
  token?: string;
  headerEmail?: string;
}): Promise<{ statusCode: number; body?: unknown; nextCalled: boolean; operator?: unknown }> {
  let statusCode = 200;
  let body: unknown;
  let nextCalled = false;
  const req = {
    headers: {
      cookie: options.token ? `CF_Authorization=${options.token}` : undefined,
    },
    header: (name: string) =>
      name.toLowerCase() === 'cf-access-authenticated-user-email'
        ? options.headerEmail
        : undefined,
  } as unknown as Request;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(value: unknown) {
      body = value;
      return this;
    },
  } as unknown as Response;

  return requireVerifiedOperator(req, res, () => {
    nextCalled = true;
  }).then(() => ({
    statusCode,
    body,
    nextCalled,
    operator: req.operator,
  }));
}

before(() => {
  process.env.CF_ACCESS_TEAM_DOMAIN = issuer;
  process.env.CF_ACCESS_AUD = audience;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ keys: [signingKey] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
});

after(() => {
  globalThis.fetch = originalFetch;
  if (originalTeamDomain === undefined) delete process.env.CF_ACCESS_TEAM_DOMAIN;
  else process.env.CF_ACCESS_TEAM_DOMAIN = originalTeamDomain;
  if (originalAudience === undefined) delete process.env.CF_ACCESS_AUD;
  else process.env.CF_ACCESS_AUD = originalAudience;
});

test('accepts a signed Cloudflare Access session with matching identity', async () => {
  const token = createToken({
    iss: issuer,
    aud: [audience],
    sub: 'operator-id',
    email: 'operator@example.com',
    exp: Math.floor(Date.now() / 1000) + 60,
  });

  const result = await invokeMiddleware({
    token,
    headerEmail: 'operator@example.com',
  });

  assert.equal(result.statusCode, 200);
  assert.equal(result.nextCalled, true);
  assert.deepEqual(result.operator, {
    uid: 'operator-id',
    email: 'operator@example.com',
    emailVerified: true,
  });
});

test('rejects a spoofed identity header that does not match the signed token', async () => {
  const token = createToken({
    iss: issuer,
    aud: audience,
    email: 'operator@example.com',
    exp: Math.floor(Date.now() / 1000) + 60,
  });

  const result = await invokeMiddleware({
    token,
    headerEmail: 'attacker@example.com',
  });

  assert.equal(result.statusCode, 401);
  assert.equal(result.nextCalled, false);
});

test('rejects the Cloudflare email header without its signed session cookie', async () => {
  const result = await invokeMiddleware({ headerEmail: 'operator@example.com' });
  assert.equal(result.statusCode, 401);
  assert.equal(result.nextCalled, false);
});

test('rejects a valid signature issued for a different Access application', async () => {
  const token = createToken({
    iss: issuer,
    aud: 'different-audience',
    email: 'operator@example.com',
    exp: Math.floor(Date.now() / 1000) + 60,
  });

  const result = await invokeMiddleware({
    token,
    headerEmail: 'operator@example.com',
  });

  assert.equal(result.statusCode, 401);
  assert.equal(result.nextCalled, false);
});
