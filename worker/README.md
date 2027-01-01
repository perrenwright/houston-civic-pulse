# Houston Civic Pulse — Secure Geocodio Proxy (Cloudflare Worker)

Optional **$0/month** Cloudflare Worker proxy that keeps `GEOCODIO_API_KEY` completely hidden server-side while adding:

- **Strict `Origin` allowlist** (`https://perrenwright.github.io`, `localhost`)
- **Per-IP rate limiting** (`10` live uncached lookups / 60s per IP, returning `429` + `Retry-After`)
- **7-day Cloudflare Edge Caching** per normalized address (repeat lookups across *all* users consume **0 Geocodio quota**)
- **Texas-only scope check** so the proxy cannot be abused as a generic nationwide geocoder

## Deploy in 4 Commands (Free Tier: 100,000 req/day)

```bash
cd worker

# 1. Authenticate with Cloudflare
npx wrangler login

# 2. Store your Geocodio API key as an encrypted Worker secret (never in git or client JS)
npx wrangler secret put GEOCODIO_API_KEY

# 3. Deploy the Worker
npx wrangler deploy
```

Copy the deployed Worker URL (e.g. `https://houston-civic-pulse-rep-proxy.<your-subdomain>.workers.dev`).

## Connect to GitHub Pages

1. In GitHub **Settings → Secrets and variables → Actions**, add:
   - `VITE_REPRESENTATIVES_PROXY_URL` = `https://houston-civic-pulse-rep-proxy.<your-subdomain>.workers.dev`
2. Remove `VITE_GEOCODIO_API_KEY` from your GitHub Actions secrets (the frontend no longer needs any API key!).
3. Re-run **Deploy to GitHub Pages** — the app will automatically route address lookups through your rate-limited Worker proxy.

> **Optional multi-region WAF hardening:** For distributed multi-PoP rate limiting beyond per-isolate memory, add a free Cloudflare WAF Rate Limiting Rule on your Worker route (e.g., 20 requests/min per IP -> Block/429).
