/**
 * Houston Civic Pulse — Layer 3 Geocodio Proxy (Cloudflare Worker)
 *
 * Security & abuse controls:
 *  1. Keeps GEOCODIO_API_KEY 100% server-side (never exposed in browser bundles).
 *  2. Strict Origin allowlist (blocks unauthorized third-party sites).
 *  3. Per-IP sliding-window rate limiter on cache misses (429 + Retry-After).
 *  4. 7-day Cloudflare Edge Cache per normalized address (caches.default -> 0 quota on repeat hits).
 *  5. Scopes lookups strictly to Texas addresses and returns only minimal district fields.
 */

export interface Env {
  GEOCODIO_API_KEY: string;
  ALLOWED_ORIGINS: string;
  RATE_LIMIT_MAX?: string;
  RATE_LIMIT_WINDOW_SEC?: string;
  CACHE_TTL_SEC?: string;
}

interface RateBucket {
  timestamps: number[];
}

const ipBuckets = new Map<string, RateBucket>();

function parseAllowedOrigins(raw: string): Set<string> {
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

function normalizeQuery(q: string): string {
  return q
    .trim()
    .toLowerCase()
    .replace(/[.,#]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function buildCorsHeaders(origin: string | null, allowed: Set<string>): Record<string, string> {
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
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

function checkRateLimit(ip: string, maxRequests: number, windowSec: number): { allowed: boolean; retryAfter: number } {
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

  // Prevent unbounded isolate memory growth
  if (ipBuckets.size > 5000) {
    const firstKey = ipBuckets.keys().next().value;
    if (firstKey) ipBuckets.delete(firstKey);
  }
  return { allowed: true, retryAfter: 0 };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS || '');
    const origin = request.headers.get('Origin');
    const cors = buildCorsHeaders(origin, allowedOrigins);

    if (request.method === 'OPTIONS') {
      if (!origin || !allowedOrigins.has(origin)) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, { status: 204, headers: cors });
    }

    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405, cors);
    }

    // Reject cross-origin browser calls from unlisted domains
    if (origin && !allowedOrigins.has(origin)) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, cors);
    }

    if (!env.GEOCODIO_API_KEY) {
      return jsonResponse({ error: 'Proxy missing GEOCODIO_API_KEY secret' }, 503, cors);
    }

    const reqUrl = new URL(request.url);
    const rawQuery = (reqUrl.searchParams.get('q') || '').trim();
    if (rawQuery.length < 5 || rawQuery.length > 140) {
      return jsonResponse(
        { error: 'Query parameter "q" must be between 5 and 140 characters.' },
        400,
        cors
      );
    }

    // Bias short street/ZIP queries to Houston, TX so proxy stays scoped to local civic lookup
    const scopedQuery = /\b(tx|texas)\b/i.test(rawQuery) ? rawQuery : `${rawQuery}, Houston, TX`;
    const normalizedKey = normalizeQuery(scopedQuery);
    const cacheTtl = Math.max(300, Number(env.CACHE_TTL_SEC ?? '604800') || 604800);

    // 1. Check Cloudflare Edge Cache first (cache hits consume 0 Geocodio quota)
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

    // 2. Enforce per-IP sliding-window rate limit on cache misses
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

    // 3. Call Geocodio server-side with minimal district fields (cd + stateleg)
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

    // 4. Reject non-Texas addresses to prevent third-party abuse as a generic geocoder
    if (top.address_components?.state && top.address_components.state.toUpperCase() !== 'TX') {
      return jsonResponse(
        { error: 'This civic proxy only serves Texas / Houston-area addresses.' },
        400,
        cors
      );
    }

    // 5. Return minimal projected payload & cache at Cloudflare edge for 7 days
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

    const clientResponse = jsonResponse(projected, 200, {
      ...cors,
      'Cache-Control': `public, max-age=${cacheTtl}`,
      'X-Cache': 'MISS',
    });
    return clientResponse;
  },
};
