/**
 * Cloudflare Pages Function: POST /api/agents/dispatch
 *
 * Validates the operator session token and forwards authenticated multi-agent
 * dispatch payloads to the Vultr Sovereign Agent Bus at:
 *   https://redfeatherdynasty.com/api/agents/dispatch
 *
 * Required Cloudflare Pages Secrets (Environment Variables — Encrypted):
 *   - RFD_CONSOLE_TOKEN  (operator Bearer token verified at the edge)
 *   - RFD_AGENT_SECRET   (shared server-to-server secret sent as X-RFD-Agent-Secret)
 *
 * Optional:
 *   - RFD_FIREBASE_WEB_API_KEY (if also validating Firebase ID tokens for antownwilliams1978@gmail.com)
 */

const VULTR_DISPATCH_URL = 'https://redfeatherdynasty.com/api/agents/dispatch';
const ALLOWED_AGENTS = new Set(['cos', 'dev', 'commerce', 'ops']);
const ALLOWED_ORIGINS = new Set([
  'https://redfeatherdynasty.com',
  'https://www.redfeatherdynasty.com',
  'https://tag.redfeatherdynasty.com',
]);
const AUTHORIZED_OPERATOR_EMAIL = 'antownwilliams1978@gmail.com';
const MAX_TASK_CHARS = 8000;
const MAX_CONTEXT_BYTES = 16384;

function buildCorsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const requestUrl = new URL(request.url);
  const sameOrigin = origin === requestUrl.origin;
  const isPagesPreview = /^https:\/\/[a-z0-9-]+\.redfeatherdynasty\.pages\.dev$/i.test(origin);
  const allowOrigin =
    sameOrigin || ALLOWED_ORIGINS.has(origin) || isPagesPreview ? origin : 'https://redfeatherdynasty.com';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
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
    return { ok: true, operator: AUTHORIZED_OPERATOR_EMAIL, authMode: 'console_token' };
  }

  if (hasFirebaseVerify) {
    const fb = await verifyFirebaseOperatorToken(token, env);
    if (fb.valid) {
      return { ok: true, operator: fb.email, authMode: 'firebase_id_token' };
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

export async function onRequestPost(context) {
  const { request, env } = context;

  const agentSecret = (env.RFD_AGENT_SECRET || '').trim();
  if (!agentSecret) {
    return jsonResponse(
      {
        ok: false,
        error: 'Edge dispatch bridge is missing RFD_AGENT_SECRET in Cloudflare Pages environment secrets.',
      },
      503,
      request
    );
  }

  const auth = await authenticateOperator(request, env);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, request);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'Request body must be valid JSON.' }, 400, request);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: 'Payload must be a JSON object.' }, 400, request);
  }

  const rawAgent =
    typeof body.target_agent === 'string'
      ? body.target_agent
      : typeof body.agent_id === 'string'
        ? body.agent_id
        : '';
  const targetAgent = rawAgent.trim().toLowerCase();
  if (!ALLOWED_AGENTS.has(targetAgent)) {
    return jsonResponse(
      { ok: false, error: 'target_agent (or agent_id) must be one of: cos, dev, commerce, ops.' },
      400,
      request
    );
  }

  const rawTask =
    typeof body.task === 'string'
      ? body.task
      : typeof body.message === 'string'
        ? body.message
        : '';
  const task = rawTask.trim();
  if (!task || task.length > MAX_TASK_CHARS) {
    return jsonResponse(
      { ok: false, error: `task (or message) must be a non-empty string up to ${MAX_TASK_CHARS} characters.` },
      400,
      request
    );
  }

  const rawContext =
    body.context && typeof body.context === 'object' && !Array.isArray(body.context) ? body.context : {};
  const contextSerialized = JSON.stringify(rawContext);
  if (contextSerialized.length > MAX_CONTEXT_BYTES) {
    return jsonResponse(
      { ok: false, error: `context exceeds ${MAX_CONTEXT_BYTES} byte limit.` },
      400,
      request
    );
  }

  const allowHandoffs = body.allow_handoffs !== false;
  const forwardPayload = {
    target_agent: targetAgent,
    agent_id: targetAgent,
    source_agent: 'operator_edge',
    source: 'cloudflare_edge',
    task,
    message: task,
    ...(typeof body.model === 'string' && body.model.trim() ? { model: body.model.trim() } : {}),
    context: rawContext,
    allow_handoffs: allowHandoffs,
    depth: 0,
    operator_email: auth.operator,
  };

  try {
    const upstreamRes = await fetch(VULTR_DISPATCH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-RFD-Agent-Secret': agentSecret,
        'X-RFD-Operator-Email': auth.operator,
        'X-RFD-Edge-Origin': 'cloudflare-pages',
      },
      body: JSON.stringify(forwardPayload),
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
        error: 'Unable to reach Vultr Sovereign Agent Bus at redfeatherdynasty.com.',
        detail: err instanceof Error ? err.message : 'Upstream fetch error',
      },
      502,
      request
    );
  }
}
