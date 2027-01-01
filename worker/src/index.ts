/**
 * Houston Civic Pulse — Edge Proxy & Document AI Explainer (Cloudflare Worker)
 *
 * Routes:
 *  - GET  /?q=<address>  -> Hidden-key Geocodio district lookup (Texas-only, 7-day edge cache)
 *  - POST /explain       -> Strict document-grounded plain-English Q&A via Cloudflare Workers AI
 *                           (@cf/meta/llama-3.1-8b-instruct-fp8, zero data retention, 7-day cache)
 *
 * Security & abuse controls:
 *  1. Keeps GEOCODIO_API_KEY 100% server-side; Workers AI uses native binding (no external key).
 *  2. Strict Origin allowlist (blocks unauthorized third-party sites).
 *  3. Per-IP sliding-window rate limiter on cache misses (429 + Retry-After).
 *  4. 7-day Cloudflare Edge Cache per normalized address or (itemId, question).
 */

export interface Env {
  AI: Ai;
  GEOCODIO_API_KEY: string;
  ALLOWED_ORIGINS: string;
  RATE_LIMIT_MAX?: string;
  RATE_LIMIT_WINDOW_SEC?: string;
  CACHE_TTL_SEC?: string;
}

interface ExplainRequestBody {
  itemId?: string;
  officialRef?: string;
  title?: string;
  agency?: string;
  category?: string;
  status?: string;
  dollarAmount?: number | null;
  summary?: string;
  quoteSpan?: string;
  sourceUrl?: string;
  question?: string;
}

interface RateBucket {
  timestamps: number[];
}

const ipBuckets = new Map<string, RateBucket>();
const WORKERS_AI_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const WORKERS_AI_FALLBACK_MODEL = '@cf/ibm-granite/granite-4.0-h-micro';

function parseAllowedOrigins(raw: string): Set<string> {
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

function normalizeKeyText(q: string): string {
  return q
    .trim()
    .toLowerCase()
    .replace(/[.,#?!]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function buildCorsHeaders(origin: string | null, allowed: Set<string>): Record<string, string> {
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
  if (origin && allowed.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...extraHeaders,
    },
  });
}

function checkRateLimit(
  ip: string,
  maxRequests: number,
  windowSec: number
): { allowed: boolean; retryAfter: number } {
  const now = Date.now();
  const cutoff = now - windowSec * 1000;
  const bucket = ipBuckets.get(ip) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfter = Math.max(1, Math.ceil((oldest + windowSec * 1000 - now) / 1000));
    ipBuckets.set(ip, bucket);
    return { allowed: false, retryAfter };
  }

  bucket.timestamps.push(now);
  ipBuckets.set(ip, bucket);

  if (ipBuckets.size > 5000) {
    const firstKey = ipBuckets.keys().next().value;
    if (firstKey) ipBuckets.delete(firstKey);
  }
  return { allowed: true, retryAfter: 0 };
}

async function handleExplain(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  cors: Record<string, string>,
  cacheTtl: number
): Promise<Response> {
  if (!env.AI) {
    return jsonResponse({ error: 'Workers AI binding is not configured on this Worker.' }, 503, cors);
  }

  let body: ExplainRequestBody;
  try {
    body = (await request.json()) as ExplainRequestBody;
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400, cors);
  }

  const itemId = String(body.itemId || '').trim().slice(0, 80);
  const question = String(body.question || '').trim().slice(0, 220);
  const quoteSpan = String(body.quoteSpan || '').trim().slice(0, 600);
  const summary = String(body.summary || '').trim().slice(0, 600);

  if (!itemId || question.length < 4 || (!quoteSpan && !summary)) {
    return jsonResponse(
      { error: 'Provide itemId, question (4-220 chars), and official document quote/summary.' },
      400,
      cors
    );
  }

  // 1. Check 7-day edge cache keyed by (itemId, normalized question)
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = `${itemId}::${normalizeKeyText(question)}`;
  const cacheRequest = new Request(
    `https://cache.houston-civic-pulse.internal/explain?k=${encodeURIComponent(cacheKey)}`,
    { method: 'GET' }
  );
  const cachedRes = await cache.match(cacheRequest);
  if (cachedRes) {
    const cloned = new Response(cachedRes.body, cachedRes);
    for (const [k, v] of Object.entries(cors)) cloned.headers.set(k, v);
    cloned.headers.set('X-Cache', 'HIT');
    return cloned;
  }

  // 2. Enforce per-IP rate limit on cache misses
  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
  const maxReq = Math.max(1, Number(env.RATE_LIMIT_MAX ?? '10') || 10);
  const windowSec = Math.max(10, Number(env.RATE_LIMIT_WINDOW_SEC ?? '60') || 60);
  const limit = checkRateLimit(clientIp, maxReq, windowSec);
  if (!limit.allowed) {
    return jsonResponse(
      { error: 'Rate limit reached. Please wait a moment before asking another question.' },
      429,
      { ...cors, 'Retry-After': String(limit.retryAfter) }
    );
  }

  const dollarText =
    typeof body.dollarAmount === 'number' && Number.isFinite(body.dollarAmount)
      ? `$${body.dollarAmount.toLocaleString('en-US')}`
      : 'Not explicitly stated in excerpt';

  const systemPrompt = [
    'You are a strictly neutral, plain-English civic explainer for Houston & Harris County residents.',
    'Answer the resident question in 2 to 4 concise, clear sentences using ONLY the provided official record.',
    'Rules:',
    '1. Never invent dollar amounts, tax rate percentages, vote dates, or claims not present in the record.',
    '2. If the provided excerpt does not answer part of the question, state clearly what is missing and advise checking the official linked record.',
    '3. Briefly explain any civic, MUD, H-GAC, or municipal bond jargon in everyday language.',
    '4. Refuse questions unrelated to this civic record.',
  ].join('\n');

  const userPrompt = [
    `Official Ref: ${String(body.officialRef || '').slice(0, 80)}`,
    `Title: ${String(body.title || '').slice(0, 180)}`,
    `Governing Body / Agency: ${String(body.agency || '').slice(0, 120)}`,
    `Category & Status: ${String(body.category || '')} — ${String(body.status || '')}`,
    `Cited Funding: ${dollarText}`,
    `Summary: ${summary}`,
    `Verbatim Official Quote: "${quoteSpan}"`,
    '',
    `Resident Question: ${question}`,
  ].join('\n');

  let answer = '';
  let usedModel = WORKERS_AI_MODEL;
  try {
    const aiResult = (await env.AI.run(WORKERS_AI_MODEL, {
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: 260,
      temperature: 0.2,
    })) as {
      response?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    answer = (aiResult?.response || aiResult?.choices?.[0]?.message?.content || '').trim();
  } catch (err) {
    try {
      usedModel = WORKERS_AI_FALLBACK_MODEL;
      const fallbackResult = (await env.AI.run(usedModel as keyof AiModels, {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        max_tokens: 260,
        temperature: 0.2,
      })) as {
        response?: string;
        choices?: Array<{ message?: { content?: string } }>;
      };
      answer = (
        fallbackResult?.response ||
        fallbackResult?.choices?.[0]?.message?.content ||
        ''
      ).trim();
    } catch (fallbackErr) {
      return jsonResponse(
        {
          error: 'AI explanation temporarily unavailable.',
          detail: fallbackErr instanceof Error ? fallbackErr.message : String(err),
        },
        502,
        cors
      );
    }
  }

  if (!answer) {
    return jsonResponse({ error: 'Unable to generate explanation right now.' }, 502, cors);
  }

  const payload = {
    answer,
    model: usedModel,
    groundedTo: String(body.officialRef || itemId),
    sourceUrl: String(body.sourceUrl || ''),
  };

  const responseToCache = jsonResponse(payload, 200, {
    'Cache-Control': `public, max-age=${cacheTtl}`,
  });
  ctx.waitUntil(cache.put(cacheRequest, responseToCache.clone()));

  return jsonResponse(payload, 200, {
    ...cors,
    'Cache-Control': `public, max-age=${cacheTtl}`,
    'X-Cache': 'MISS',
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS || '');
    const origin = request.headers.get('Origin');
    const cors = buildCorsHeaders(origin, allowedOrigins);
    const reqUrl = new URL(request.url);
    const cacheTtl = Math.max(300, Number(env.CACHE_TTL_SEC ?? '604800') || 604800);

    if (request.method === 'OPTIONS') {
      if (!origin || !allowedOrigins.has(origin)) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, { status: 204, headers: cors });
    }

    // Reject cross-origin browser calls from unlisted domains
    if (origin && !allowedOrigins.has(origin)) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, cors);
    }

    // Route 1: Document-grounded AI explainer (POST /explain)
    if (reqUrl.pathname === '/explain') {
      if (request.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed' }, 405, cors);
      }
      return handleExplain(request, env, ctx, cors, cacheTtl);
    }

    // Route 2: Hidden-key Geocodio district lookup (GET /?q=...)
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405, cors);
    }

    if (!env.GEOCODIO_API_KEY) {
      return jsonResponse({ error: 'Proxy missing GEOCODIO_API_KEY secret' }, 503, cors);
    }

    const rawQuery = (reqUrl.searchParams.get('q') || '').trim();
    if (rawQuery.length < 5 || rawQuery.length > 140) {
      return jsonResponse(
        { error: 'Query parameter "q" must be between 5 and 140 characters.' },
        400,
        cors
      );
    }

    const scopedQuery = /\b(tx|texas)\b/i.test(rawQuery) ? rawQuery : `${rawQuery}, Houston, TX`;
    const normalizedKey = normalizeKeyText(scopedQuery);

    const cache = (caches as unknown as { default: Cache }).default;
    const cacheRequest = new Request(
      `https://cache.houston-civic-pulse.internal/rep?q=${encodeURIComponent(normalizedKey)}`,
      { method: 'GET' }
    );
    const cachedRes = await cache.match(cacheRequest);
    if (cachedRes) {
      const cloned = new Response(cachedRes.body, cachedRes);
      for (const [k, v] of Object.entries(cors)) cloned.headers.set(k, v);
      cloned.headers.set('X-Cache', 'HIT');
      return cloned;
    }

    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    const maxReq = Math.max(1, Number(env.RATE_LIMIT_MAX ?? '10') || 10);
    const windowSec = Math.max(10, Number(env.RATE_LIMIT_WINDOW_SEC ?? '60') || 60);
    const limit = checkRateLimit(clientIp, maxReq, windowSec);
    if (!limit.allowed) {
      return jsonResponse(
        { error: 'Rate limit exceeded. Please wait before trying another address.' },
        429,
        { ...cors, 'Retry-After': String(limit.retryAfter) }
      );
    }

    const geocodioUrl = `https://api.geocod.io/v1.7/geocode?q=${encodeURIComponent(
      scopedQuery
    )}&fields=cd,stateleg&api_key=${encodeURIComponent(env.GEOCODIO_API_KEY)}`;

    const upstream = await fetch(geocodioUrl, { headers: { Accept: 'application/json' } });
    if (upstream.status === 403 || upstream.status === 429) {
      return jsonResponse(
        { error: 'Upstream geocoding quota temporarily unavailable.' },
        upstream.status,
        cors
      );
    }
    if (!upstream.ok) {
      return jsonResponse({ error: `Geocoding lookup failed (${upstream.status})` }, 502, cors);
    }

    const payload = (await upstream.json()) as {
      results?: Array<{
        formatted_address?: string;
        address_components?: { state?: string };
        fields?: {
          congressional_districts?: unknown[];
          state_legislative_districts?: unknown;
        };
      }>;
    };

    const top = payload.results?.[0];
    if (!top) {
      return jsonResponse({ error: 'Address not found' }, 404, cors);
    }

    if (top.address_components?.state && top.address_components.state.toUpperCase() !== 'TX') {
      return jsonResponse(
        { error: 'This civic proxy only serves Texas / Houston-area addresses.' },
        400,
        cors
      );
    }

    const projected = {
      formatted_address: top.formatted_address,
      fields: {
        congressional_districts: top.fields?.congressional_districts ?? [],
        state_legislative_districts: top.fields?.state_legislative_districts ?? {},
      },
    };

    const responseToCache = jsonResponse(projected, 200, {
      'Cache-Control': `public, max-age=${cacheTtl}`,
    });
    ctx.waitUntil(cache.put(cacheRequest, responseToCache.clone()));

    return jsonResponse(projected, 200, {
      ...cors,
      'Cache-Control': `public, max-age=${cacheTtl}`,
      'X-Cache': 'MISS',
    });
  },
};
