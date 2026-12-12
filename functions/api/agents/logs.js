/**
 * Cloudflare Pages Function: GET /api/agents/logs
 *
 * Validates the operator Bearer token (env.RFD_CONSOLE_TOKEN) and proxies live
 * task logs from https://redfeatherdynasty.com/api/agents/logs using
 * env.RFD_AGENT_SECRET so no shared backend secret ever enters browser code.
 */

const VULTR_LOGS_URL = 'https://redfeatherdynasty.com/api/agents/logs';
const ALLOWED_AGENTS = new Set(['cos', 'dev', 'commerce', 'ops']);
const ALLOWED_STATUSES = new Set([
  'queued',
  'running',
  'completed',
  'handed_off',
  'blocked_max_depth',
  'failed',
]);
const ALLOWED_ORIGINS = new Set([
  'https://redfeatherdynasty.com',
  'https://www.redfeatherdynasty.com',
  'https://tag.redfeatherdynasty.com',
]);
const AUTHORIZED_OPERATOR_EMAIL = 'antownwilliams1978@gmail.com';

function buildCorsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const requestUrl = new URL(request.url);
  const sameOrigin = origin === requestUrl.origin;
  const isPagesPreview = /^https:\/\/[a-z0-9-]+\.redfeatherdynasty\.pages\.dev$/i.test(origin);
  const allowOrigin =
    sameOrigin || ALLOWED_ORIGINS.has(origin) || isPagesPreview ? origin : 'https://redfeatherdynasty.com';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}

function jsonResponse(payload, status, request) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildCorsHeaders(request),
    },
  });
}

async function sha256Bytes(value) {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return new Uint8Array(digest);
}

async function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) {
    return false;
  }
  const [hashA, hashB] = await Promise.all([sha256Bytes(a), sha256Bytes(b)]);
  let diff = 0;
  for (let i = 0; i < hashA.length; i += 1) {
    diff |= hashA[i] ^ hashB[i];
  }
  return diff === 0;
}

function extractBearerToken(request) {
  const authHeader = request.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

async function verifyFirebaseOperatorToken(idToken, env) {
  const apiKey = (env.RFD_FIREBASE_WEB_API_KEY || '').trim();
  if (!apiKey || !idToken || idToken.split('.').length !== 3) {
    return { valid: false, email: null };
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!lookupRes.ok) {
      return { valid: false, email: null };
    }
    const data = await lookupRes.json();
    const user = Array.isArray(data?.users) ? data.users[0] : null;
    const email = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
    const verified = Boolean(user?.emailVerified);
    if (verified && email === AUTHORIZED_OPERATOR_EMAIL) {
      return { valid: true, email };
    }
    return { valid: false, email: null };
  } catch {
    return { valid: false, email: null };
  }
}

async function authenticateOperator(request, env) {
  const token = extractBearerToken(request);
  if (!token) {
    return { ok: false, status: 401, error: 'Unauthorized operator: missing Authorization Bearer token.' };
  }

  const expectedConsoleToken = (env.RFD_CONSOLE_TOKEN || env.RFD_OPERATOR_SESSION_TOKEN || '').trim();
  const hasFirebaseVerify = Boolean((env.RFD_FIREBASE_WEB_API_KEY || '').trim());

  if (!expectedConsoleToken && !hasFirebaseVerify) {
    return {
      ok: false,
      status: 401,
      error: 'Unauthorized operator: RFD_CONSOLE_TOKEN is not configured in Cloudflare Pages secrets.',
    };
  }

  if (expectedConsoleToken && (await constantTimeEqual(token, expectedConsoleToken))) {
    return { ok: true, operator: AUTHORIZED_OPERATOR_EMAIL };
  }

  if (hasFirebaseVerify) {
    const fb = await verifyFirebaseOperatorToken(token, env);
    if (fb.valid) {
      return { ok: true, operator: fb.email };
    }
  }

  return { ok: false, status: 401, error: 'Unauthorized operator' };
}

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: buildCorsHeaders(context.request),
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const agentSecret = (env.RFD_AGENT_SECRET || '').trim();
  if (!agentSecret) {
    return jsonResponse(
      {
        ok: false,
        error: 'Edge logs bridge is missing RFD_AGENT_SECRET in Cloudflare Pages environment secrets.',
      },
      503,
      request
    );
  }

  const auth = await authenticateOperator(request, env);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, request);
  }

  const incomingUrl = new URL(request.url);
  const query = new URLSearchParams();

  const limitParam = Number.parseInt(incomingUrl.searchParams.get('limit') || '50', 10);
  const clampedLimit = Number.isFinite(limitParam) ? Math.min(Math.max(limitParam, 1), 200) : 50;
  query.set('limit', String(clampedLimit));

  const agentParam = (incomingUrl.searchParams.get('agent') || '').trim().toLowerCase();
  if (ALLOWED_AGENTS.has(agentParam)) {
    query.set('agent', agentParam);
  }

  const statusParam = (incomingUrl.searchParams.get('status') || '').trim().toLowerCase();
  if (ALLOWED_STATUSES.has(statusParam)) {
    query.set('status', statusParam);
  }

  const rootTaskId = (incomingUrl.searchParams.get('root_task_id') || '').trim();
  if (/^[a-zA-Z0-9_-]{4,80}$/.test(rootTaskId)) {
    query.set('root_task_id', rootTaskId);
  }

  try {
    const upstreamRes = await fetch(`${VULTR_LOGS_URL}?${query.toString()}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-RFD-Agent-Secret': agentSecret,
        'X-RFD-Operator-Email': auth.operator,
        'X-RFD-Edge-Origin': 'cloudflare-pages',
      },
    });

    const rawText = await upstreamRes.text();
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = {
        ok: upstreamRes.ok,
        status: upstreamRes.status,
        detail: rawText.slice(0, 600),
      };
    }

    return jsonResponse(parsed, upstreamRes.status, request);
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: 'Unable to fetch task logs from Vultr Sovereign Agent Bus.',
        detail: err instanceof Error ? err.message : 'Upstream fetch error',
      },
      502,
      request
    );
  }
}
