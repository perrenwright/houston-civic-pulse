# Houston Civic Pulse — `SPEC.md`

> Build-ready technical specification for a 1-weekend React + TypeScript vertical slice showing local Houston, Harris County, Texas, and federal civic items with strictly source-cited plain-English summaries and one-click constituent email drafts.
> Verified against live civic API statuses as of **December 2026**.

---

## 1. Project Overview, Scope & Non-Goals

**Goal:** Give Houston residents one fast, zero-login web app that translates **10–15 real civic items** (bills, ordinances, budgets, federal grants, regulations) into plain English with **mandatory verbatim source citations** and a one-click `mailto:` constituent email generator.

**Architecture principle:** **Static-first, build-time ingestion.** All external API calls, PDF parsing, LLM summarization, and citation validation run during a build-time Python script that outputs a single validated `public/data/pulse.json`. The React frontend hydrates instantly with **$0 runtime cost** and **zero cold start**.

### In Scope (v1 — Houston-First)
- **10–15 real civic items** spanning City of Houston, Harris County, Texas State (`90R`), and Federal pass-through grants/rules.
- **Category filtering** (`all | bill | ordinance | budget | grant | regulation`) and **jurisdiction filtering** (`houston | harris-county | texas | federal`).
- **Source-cited item detail view** displaying plain-English summary, dollar impact, status, verbatim quote span, section reference, and direct link to the official source document/PDF.
- **Address → representative lookup** using Geocodio (free tier district append) or a pre-seeded Houston sample address switcher joined against a verified local static roster for Houston City Council & Harris County Commissioners Court.
- **One-click constituent email draft** (`support | oppose | question` stance) generating a deterministic subject, body with bill/ordinance ID and source URL, copy button, and `mailto:` link.

### Strict Non-Goals (Do Not Build)
- **Zero accounts, auth, sessions, or user databases.**
- **Zero social features** (no comments, upvotes, feeds, or sharing walls).
- **Zero politician dashboards** (no scorecards, voting histories, or campaign finance charts).
- **Zero data selling, tracking pixels, or analytics bloat.**
- **Zero runtime LLM calls** (all summaries are pre-computed and verified at build time).
- **Zero aggressive web scraping** of Texas Legislature Online (`capitol.texas.gov`) — use the official anonymous FTP server instead.

---

## 2. Repository & File Structure

Deployable directly to **Vercel** or **GitHub Pages** with zero server infrastructure required (optional `/api` serverless stubs included if live Geocodio proxy is desired later).

```text
houston-civic-pulse/
├── SPEC.md                          # This file
├── README.md                        # Setup, architecture notes, demo GIF
├── package.json
├── tsconfig.json
├── vite.config.ts
├── index.html
├── .env.example                     # Optional: GEOCODIO_API_KEY, LEGISCAN_API_KEY, OPENAI_API_KEY
├── public/
│   └── data/
│       ├── pulse.json               # Compiled, schema-validated snapshot (10–15 items)
│       └── houston-roster.json      # Verified static roster: Mayor, Council Districts A–K, County Judge, Commissioners Pct 1–4
├── src/
│   ├── main.tsx
│   ├── App.tsx
│   ├── types/
│   │   └── civic.ts                 # Normalized PulseItem, Citation, Official, EmailDraftRequest
│   ├── adapters/
│   │   ├── types.ts                 # CityAdapter interface (plug-in boundary for future cities)
│   │   ├── houston.ts               # v1 Houston + Harris County adapter config
│   │   └── legistar-template.ts     # Minimal example adapter showing how to add city #2
│   ├── lib/
│   │   ├── data.ts                  # Load & filter pulse.json snapshot
│   │   ├── representatives.ts       # Geocodio district join + local roster fallback
│   │   └── emailDraft.ts            # Deterministic mailto: + template generator
│   └── components/
│       ├── FilterBar.tsx            # Category & jurisdiction pills + keyword search
│       ├── ItemCard.tsx             # Compact civic item card with parseStatus badge
│       ├── ItemDetail.tsx           # Summary, dollar amount, verbatim quote & citation links
│       ├── RepLookup.tsx            # Address input / sample Houston district selector
│       └── EmailDraftPanel.tsx      # Stance toggle, preview, Copy & mailto: link
├── ingest/
│   ├── requirements.txt             # httpx, pydantic, pypdf, openpyxl
│   ├── ingest.py                    # Orchestrator: fetch -> chunk -> summarize -> validate -> emit JSON
│   ├── sources/
│   │   ├── harris_legistar.py       # Harris County Legistar REST/OData client
│   │   ├── houston_pdfs.py          # Local Granicus/Swagit PDF + FY27 .xlsx parser (graceful fallback)
│   │   ├── texas_tlc_ftp.py         # Anonymous FTP client for ftp://ftp.legis.state.tx.us/bills/
│   │   ├── federal_register.py      # Federal Register v1 REST client
│   │   └── usaspending.py           # USAspending v2 POST award search client
│   ├── validate.py                  # Pydantic schema + verbatim quoteSpan substring verifier
│   └── cache/
│       └── civic_cache.sqlite       # Local raw-artifact cache (gitignored)
└── scripts/
    └── verify_snapshot.mjs          # Build-time gate checking public/data/pulse.json integrity
```

---

## 3. Normalized Schema & `CityAdapter` Interface

Keep all UI components decoupled from Houston-specific URLs, PDF quirks, and district names by routing city config through `CityAdapter`.

### `src/types/civic.ts`

```ts
export type ItemCategory = 'bill' | 'ordinance' | 'budget' | 'grant' | 'regulation';
export type Jurisdiction = 'houston' | 'harris-county' | 'texas' | 'federal';
export type ParseStatus = 'verified-api' | 'verified-xml' | 'pdf-excerpt' | 'xlsx-row';
export type Stance = 'support' | 'oppose' | 'question';

export interface Citation {
  /** Exact verbatim substring copied from the ingested source text chunk. */
  quoteSpan: string;
  /** Human-readable anchor (e.g., "Item 19", "FY27-Tab-GF Row 42", "Sec. 2(a)"). */
  sectionRef: string;
  /** Direct HTTPS link to the official public record or PDF. */
  sourceUrl: string;
  /** ISO-8601 timestamp when the source artifact was fetched. */
  fetchedAt: string;
}

export interface PulseItem {
  id: string;                        // e.g., "hc-26-7529", "tx-90r-hb101", "hou-fy27-hpd-cip"
  cityId: string;                    // Matches CityAdapter.id ("houston")
  officialRef: string;               // Display identifier (e.g., "File #26-7529", "HB 101")
  title: string;
  jurisdiction: Jurisdiction;
  category: ItemCategory;
  status: string;                    // e.g., "On Agenda", "Prefiled", "Adopted FY27", "Open Comment"
  actionDate: string | null;         // ISO date YYYY-MM-DD
  dollarAmount: number | null;       // Raw USD value when explicitly stated in source
  summary: string;                   // 2–3 sentences, plain English, zero unsupported claims
  impactBullets: string[];           // Max 3 concise resident-facing takeaways
  parseStatus: ParseStatus;
  /** True when PDF/OCR noise prevented clean structured extraction; UI renders raw caption + PDF badge. */
  isExcerptFallback: boolean;
  citations: Citation[];             // Minimum 1 required
}

export interface Official {
  id: string;
  name: string;
  office: string;                    // e.g., "Houston City Council, District D"
  level: 'city' | 'county' | 'state' | 'federal';
  district: string;                  // e.g., "District D", "Precinct 1", "TX-HD-147"
  email: string | null;
  sourceUrl: string;
}

export interface PulseSnapshot {
  schemaVersion: '1.0';
  cityId: string;
  asOf: string;                      // ISO-8601 build timestamp
  items: PulseItem[];
}
```

### `src/adapters/types.ts`

```ts
import { Official, PulseItem } from '../types/civic';

export interface CityAdapter {
  id: string;                        // e.g., "houston"
  displayName: string;               // e.g., "Houston & Harris County, TX"
  defaultSampleAddress: string;
  stateCode: string;                 // "TX"
  /** Optional Legistar client slug for counties/cities that expose webapi.legistar.com. */
  legistarClient?: string;
  /** Human-readable note surfaced in the UI provenance footer. */
  dataSourceNote: string;
  /** Load normalized items from the compiled static snapshot. */
  loadSnapshot(): Promise<PulseItem[]>;
  /** Resolve an address or sample district key to relevant local/state/federal officials. */
  matchLocalOfficials(
    districtHints: { stateHouse?: string; stateSenate?: string; congressional?: string; cityDistrict?: string; countyPrecinct?: string },
    roster: Official[]
  ): Official[];
}
```

---

## 4. Verified 2026 Data Sources & Ingestion Pipeline

### Primary MVP Sources (Use These in v1)

| Source | Scope | Endpoint / URL | Auth & Free Tier / Limits | Implementation Note / Gotcha |
| --- | --- | --- | --- | --- |
| **Harris County Legistar** | County agendas & minutes | `https://webapi.legistar.com/v1/harriscountytx/matters` (portal: `https://harriscountytx.legistar.com/`) | Public REST/OData JSON; **1,000 rows/call** max | Paginate with `$top` / `$skip`; some Legistar clients require a token. |
| **Houston Council Agendas** | City ordinances & RFCAs | Backup: `https://www.houstontx.gov/citysec/backup` (`houston.novusagenda.com/agendapublic/`); sample PDF: `https://swagit-attachments.granicus.com/uploads/video/agenda_file/411997/Meetings737Agenda_20261208220042457.pdf` | Free public downloads; **no official JSON API** | Houston does **not** use Legistar. Treat agendas as `pdf-excerpt` fallback artifacts. |
| **Houston Budget Portal** | FY2027 Operating Budget | `https://www.houstontx.gov/budget` | Free raw `.xlsx` & PDF downloads | No live JSON API; parse selected summary rows with `openpyxl` at build time. |
| **Texas TLC Bulk FTP** | TX State bills (`90R`) | `ftp://ftp.legis.state.tx.us/bills/` (docs: `https://capitol.texas.gov/billlookup/filedownloads.aspx`) | **Anonymous keyless FTP**, daily updates | Use `billhistory/history.xml` for incremental sync. Do **not** scrape `capitol.texas.gov` HTML at volume; TLC blocks scrapers. Lacks member roster & structured floor votes. |
| **Federal Register API** | Federal rules & comment windows | `https://www.federalregister.gov/developers/documentation/api/v1` | Free REST JSON/CSV, **no API key**, 2,000 results/query cap | Narrow by `publication_date` range past 2,000 hits. Federal only. |
| **USAspending.gov API** | Local Houston federal grants | `POST https://api.usaspending.gov/api/v2/search/spending_by_award/` (docs: `https://api.usaspending.gov/docs/endpoints`) | Free REST JSON, **no API key**, 100 records/page | Filter `award_type_codes: ["02", "03", "04", "05"]` for grants/cooperative agreements. Shows funded awards only; lags monthly/quarterly. |
| **Geocodio API** | Address → TX/US districts | `https://www.geocod.io/free-geocoding` | **2,500 lookups/day free**, no credit card | Each data append (e.g., Congressional + State Legislative) counts as **+1 lookup**. Stops above City Council / Commissioners Court — join with `houston-roster.json`. |

### Secondary / Deferred / Retired Sources (Documented for Reference)
- **Google Civic Information API (Representatives) — RETIRED April 30, 2025:** `representativeInfoByAddress` and `representativeInfoByDivision` are shut down (`https://groups.google.com/g/google-civicinfo-api/c/9fwFn-dhktA`). Do **not** call them. Only Divisions (OCD-IDs) and Elections remain.
- **LegiScan Public API (`https://legiscan.com/legiscan`):** Free key with **30,000 queries/month** (CC BY 4.0) + weekly ZIP datasets. Good optional supplement for TX bill roll calls; has no address-to-official lookup.
- **Open States API v3 (`https://docs.openstates.org/api-v3/`):** Free key required (`X-API-KEY` header) for `https://v3.openstates.org/`; rate limits apply, exact free quota is unpublished in v3 overview docs.
- **City of Houston Open Data CKAN (`https://data.houstontx.gov/`):** Free Datastore API for checkbook, payroll, and Council District jurisdiction tables. Lacks ordinances; some budget CSVs lag (e.g., fund list last updated 2023).
- **Texas Comptroller Open Data (`https://data.texas.gov/d/2zpi-yjjs`):** Free Socrata portal for annual state expenditures by county (FY24 updated Oct 2025).
- **Cicero API (`https://www.cicerodata.com/pricing/`):** Paid local-to-federal official resolver (1,000 free trial credits for 90 days; then **$298 commercial / $268 nonprofit** per 5,000 credits). Deferred to keep v1 at $0.

---

## 5. Zero-Hallucination Summary & Verbatim Citation Validation Rules

Every item committed to `public/data/pulse.json` **must** pass `ingest/validate.py` before build succeeds.

1. **Chunk with immutable anchors.**
   Split raw JSON/XML/PDF/XLSX records into ~400-token chunks carrying `{ chunkText, sectionRef, sourceUrl, fetchedAt }`.
2. **Structured LLM output (build time only).**
   Request strict JSON matching `PulseItem` fields: `summary`, `impactBullets` (max 3), `dollarAmount` (number or `null`), and `citations[]`.
3. **Mandatory substring verification (`validate.py`).**
   - Every `PulseItem` must have `citations.length >= 1`.
   - Normalize whitespace on both `quoteSpan` and `chunkText`, then assert:
     `normalize(citation.quoteSpan) in normalize(source_chunk.chunkText)`
   - Assert `citation.sourceUrl` starts with `https://` and matches an allowlisted official domain (`legistar.com`, `granicus.com`, `houstontx.gov`, `capitol.texas.gov`, `legis.state.tx.us`, `federalregister.gov`, `usaspending.gov`, `data.texas.gov`).
   - If `dollarAmount` is non-null, assert its formatted value or numeric equivalent appears verbatim inside at least one `citation.quoteSpan` or source chunk.
4. **Graceful PDF fallback rule.**
   If a Houston agenda PDF yields garbled text, low alphanumeric ratio (`< 0.70`), or fails `quoteSpan` verification:
   - Do **not** retry with fabricated prose.
   - Emit the verbatim agenda caption text directly as `summary`.
   - Set `parseStatus: "pdf-excerpt"` and `isExcerptFallback: true`.
   - Render a visible `"PDF excerpt — verify in official agenda"` badge with a direct link to the official PDF.
5. **Failure policy.**
   `scripts/verify_snapshot.mjs` exits non-zero if `pulse.json` fails schema, URL allowlist, or minimum-citation checks, blocking deployment of unverified claims.

---

## 6. Minimal API / Data Contracts

In v1, the frontend executes all filtering and email drafting client-side against `pulse.json`. The contracts below mirror optional serverless routes (`/api/*`) if you ever promote v1 to live traffic.

### `GET /items?category={cat}&jurisdiction={jur}&q={str}`
- **Client implementation:** `src/lib/data.ts` filters `public/data/pulse.json`.
- **Response:** `{ asOf: string, total: number, items: PulseItem[] }`.

### `GET /representatives?address={str}`
- **Client implementation:** `src/lib/representatives.ts`.
  - If `VITE_GEOCODIO_API_KEY` is absent (default static demo mode): match one of 3–4 built-in sample Houston addresses/districts (e.g., Museum District / District D, Heights / District C, Downtown / District I) against `public/data/houston-roster.json`.
  - If `VITE_GEOCODIO_API_KEY` is set: call Geocodio with `fields=cd,stateleg` (counts as 3 lookups/call on the 2,500/day free tier), then merge matched federal/TX districts with the static local Houston roster.
- **Response:** `{ mode: 'live-geocodio' | 'sample-roster', matchedDistricts: object, officials: Official[] }`.

### `POST /email-draft`
- **Client implementation:** `src/lib/emailDraft.ts` (pure deterministic template — zero LLM call).
- **Input:** `{ itemId: string, officialId: string, stance: 'support' | 'oppose' | 'question', constituentZip?: string }`.
- **Output:** `{ subject: string, body: string, mailtoUrl: string }`.
- **Template rules:** Always include the official item reference (`officialRef`), 1-sentence summary, chosen stance statement, and the primary verified `sourceUrl`. Encode `subject` and `body` with `encodeURIComponent` for safe `mailto:` links.

---

## 7. Phased Build Checklist for Antigravity

Execute in order. Do not skip verification gates.

- [ ] **Phase 1 — Scaffold & Types**
- [ ] **Phase 2 — Seed Verified Local Roster & Real Snapshot**
- [ ] **Phase 3 — Build-Time Verification Gate**
- [ ] **Phase 4 — Core React UI Vertical Slice**
- [ ] **Phase 5 — Quality & Static Deployment Check**
