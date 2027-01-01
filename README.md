# Houston Civic Pulse

> **Static-first, source-cited civic policy tracker** for Houston, Harris County, Texas (`90R`), and Federal grants & regulations — built with React, TypeScript, Vite, and a zero-hallucination Python ingestion pipeline.

**Live Demo:** https://perrenwright.github.io/houston-civic-pulse/

![Zero Runtime LLM](https://img.shields.io/badge/Runtime_Cost-%240_Static-145c39)
![Citation Verified](https://img.shields.io/badge/Citations-100%25_Verbatim_Verified-16499e)
![TypeScript Strict](https://img.shields.io/badge/TypeScript-Strict-3178c6)

---

## Why I Built This

Civic records for a single Houston resident are scattered across incompatible government portals: Granicus PDF agendas for City Council, Legistar OData JSON for Harris County Commissioners Court, anonymous FTP XML archives for the Texas Legislature, and separate federal REST APIs.

**Houston Civic Pulse** unifies these into one fast, zero-login web application with four core engineering guarantees:

1. **Interactive Visual-First Civic Dashboard (`CivicVisualizations.tsx`)**  
   Leads with click-to-filter SVG charts — Tracked Funding Flow bars, Jurisdiction & Agency Mix donut chart, 4-stage Policy Actionability Pipeline, and per-item KPI tiles + stage stepper — while keeping verbatim official quotes one tap away.
2. **Zero-Hallucination Build Gate (`ingest/validate.py` + `scripts/verify_snapshot.mjs`)**  
   Every civic item committed to `public/data/pulse.json` must pass Pydantic schema validation, official HTTPS domain allowlisting, verbatim `quoteSpan` substring matching against the raw fetched source chunk, and numeric grounding for any cited `dollarAmount`. Noisy City of Houston PDF agendas automatically fall back to verbatim `pdf-excerpt` mode with a visible warning badge rather than fabricating prose.
3. **Daily Auto-Refreshing Static Pipeline + Grounded Edge AI**  
   A scheduled GitHub Actions workflow (`.github/workflows/refresh-data.yml`) refreshes live data daily at 6:00 AM CT across City of Houston, Harris County, **H-GAC**, **Municipal Bonds**, **Harris County MUDs**, **METRO, HCFCD, Port of Houston, HISD, HCTRA**, Texas `90R`, and Federal APIs — with an automatic **Civic Jargon Glossary**, optional build-time AI refinement gated by `validate.py`, and an on-demand **"Ask AI About This Record"** panel backed by Cloudflare Workers AI (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) with 7-day edge caching and per-IP rate limiting.
4. **Pluggable `CityAdapter` Boundary (`src/adapters/`)**  
   UI components never hardcode Houston URLs or district conventions. Adding a second Legistar-native city (see `src/adapters/legistar-template.ts` for an Austin example) requires only an adapter config and compiled JSON snapshot — zero UI refactoring.

---

## Architecture Overview

```mermaid
flowchart LR
    subgraph BuildTime["Build-Time Python Ingestion (ingest/)"]
        S1["City of Houston\nGranicus Agenda PDF"] --> C["SQLite Raw Cache\n(civic_cache.sqlite)"]
        S2["Harris County\nLegistar OData API"] --> C
        S3["Texas Legislature 90R\nAnonymous TLC FTP XML"] --> C
        S4["Federal Register v1\n& USAspending.gov v2"] --> C
        C --> V["validate.py\nVerbatim quoteSpan +\nAllowlist + USD Check"]
        V --> J["public/data/pulse.json"]
    end

    subgraph Gate["CI / Prebuild Gate"]
        J --> G["scripts/verify_snapshot.mjs\n(blocks bad deploys)"]
    end

    subgraph Frontend["$0 Static React + TypeScript App"]
        G --> A["CityAdapter\n(houston.ts)"]
        A --> UI["FilterBar · ItemCard\nItemDetail · Citations"]
        R["houston-roster.json\n(+ optional Geocodio)"] --> REP["RepLookup"]
        UI --> DRAFT["Deterministic\nEmailDraftPanel\n(mailto: + Copy)"]
        REP --> DRAFT
    end
```

---

## Live 2026 Data Sources & Engineering Tradeoffs

| Jurisdiction | Source | Protocol / Auth | Notable Engineering Detail |
| --- | --- | --- | --- |
| **City of Houston** | Granicus / Swagit Council Agenda PDF | Public HTTPS PDF (no JSON API) | Houston does not use Legistar; parsed via `pypdf` with automatic `pdf-excerpt` fallback & direct official PDF link. |
| **Harris County** | `webapi.legistar.com/v1/harriscountytx/matters` | Public REST/OData JSON | Paginated via `$top`, filtered to substantive Commissioners Court items (grants, housing subsidies, contracts). |
| **Texas State (`90R`)** | `ftp://ftp.legis.state.tx.us/bills/` | Anonymous keyless FTP XML | Avoids scraping `capitol.texas.gov` HTML (which blocks scrapers) by reading official TLC `billhistory` XML directly. |
| **Federal Rules** | `federalregister.gov/api/v1/documents.json` | Public REST JSON (no key) | Filters recent 2026 Texas-relevant proposed & final rules. |
| **Federal Grants** | `api.usaspending.gov/api/v2/search/spending_by_award/` | Public POST JSON (no key) | Queries active grant/cooperative awards (`02–05`) to City of Houston & Harris County. |
| **Representative Lookup** | Static `houston-roster.json` + optional Geocodio API | $0 default / 2,500 free lookups/day | **Why hybrid?** Google retired the Civic Information API Representatives endpoint on **April 30, 2025**. Geocodio resolves federal & Texas legislative districts, while our verified local JSON roster supplies Houston City Council (`A–K`) & Harris County Commissioners Court (`Pct 1–4`). |

---

## Quick Start

### 1. Run the Frontend Locally

```bash
npm install
npm run dev
```

Open the local Vite URL in your browser. Zero API keys are required — the app boots immediately using the compiled, verified snapshot in `public/data/pulse.json` and sample Houston districts in `public/data/houston-roster.json`.

### 2. Run Verification Gates & Tests

```bash
# Verify compiled snapshot schema, official URL allowlist, and citations
npm run verify:snapshot

# Strict TypeScript check + Vitest suite
npm run typecheck
npm test

# Production build (automatically runs prebuild snapshot verification gate)
npm run build
```

### 3. Refresh Live Civic Data (Python Ingestion Pipeline)

```bash
python3 -m venv .venv
.venv/bin/pip install -r ingest/requirements.txt

# Re-fetch all 5 official public sources and rebuild public/data/pulse.json
.venv/bin/python ingest/ingest.py --refresh

# Or rebuild deterministically offline from local SQLite cache
.venv/bin/python ingest/ingest.py --offline

# Run Python zero-hallucination validator unit tests
PYTHONPATH=ingest .venv/bin/python -m unittest discover -s ingest -p "test_*.py" -v
```

### 4. Optional: Enable Live Address Lookup (With Abuse & Quota Protection)

- **Layer 2 (built-in):** `src/lib/representatives.ts` automatically caches address lookups in `localStorage` for 7 days, short-circuits built-in Houston sample ZIPs locally (0 calls), enforces a 2-second cooldown + 10 live lookups/session cap, and falls back gracefully on HTTP `429`/`403`.
- **Layer 3 (recommended for production, $0/mo):** Deploy the included Cloudflare Worker proxy in `worker/` (`worker/README.md`) to keep `GEOCODIO_API_KEY` 100% server-side with strict `Origin` allowlisting, per-IP rate limiting, Texas-only query scoping, and 7-day Cloudflare Edge caching, then set `VITE_REPRESENTATIVES_PROXY_URL` in `.env.local` or GitHub Actions Secrets.

```bash
cp .env.example .env.local
# Preferred (key stays hidden server-side):
# VITE_REPRESENTATIVES_PROXY_URL=https://houston-civic-pulse-rep-proxy.<subdomain>.workers.dev
# Or direct key for local testing:
# VITE_GEOCODIO_API_KEY=your_key_here
```

---

## Deployment

### Vercel (Zero Config)
`vercel.json` is pre-configured to run `npm run build` (which triggers `prebuild` snapshot verification) and serve `dist/`.

```bash
npx vercel --prod
```

### GitHub Pages
`vite.config.ts` uses `base: './'` so static assets and `./data/pulse.json` resolve cleanly under both root domains and repository subpaths.

---

## Repository Structure

```text
houston-civic-pulse/
├── SPEC.md                          # Original engineering specification
├── public/data/
│   ├── pulse.json                   # Verified 14-item civic snapshot
│   └── houston-roster.json          # Verified Dec 2026 Houston & Harris County roster
├── src/
│   ├── adapters/                    # CityAdapter interface + Houston + Legistar template
│   ├── components/                  # FilterBar, ItemCard, ItemDetail, RepLookup, EmailDraftPanel
│   ├── lib/                         # Filtering, Geocodio/roster resolver, deterministic mailto:, tests
│   └── types/civic.ts               # Strict normalized TypeScript schema
├── ingest/
│   ├── ingest.py                    # Fetch -> cache -> normalize -> validate -> emit JSON
│   ├── validate.py                  # Pydantic schema + verbatim quoteSpan & USD grounding verifier
│   ├── test_validate.py             # Unit tests for anti-hallucination guards
│   └── sources/                     # 5 official public source clients
└── scripts/verify_snapshot.mjs      # Node.js prebuild deployment gate
```
