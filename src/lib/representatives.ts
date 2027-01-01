import type { CityAdapter } from '../adapters/types';
import type { DistrictHints, Official, RosterFile, SampleAddressPreset } from '../types/civic';

export interface RepresentativeLookupResult {
  mode: 'live-proxy' | 'live-geocodio' | 'cached-lookup' | 'sample-roster';
  resolvedLabel: string;
  matchedDistricts: DistrictHints;
  officials: Official[];
  note: string;
}

interface GeocodioLegislator {
  type?: string;
  bio?: {
    first_name?: string;
    last_name?: string;
  };
  contact?: {
    url?: string;
    contact_form?: string;
  };
}

interface GeocodioLegislatorField {
  congressional_districts?: Array<{
    district_number?: number;
    current_legislators?: GeocodioLegislator[];
  }>;
  state_legislative_districts?: {
    house?: Array<{
      district_number?: string;
      current_legislators?: GeocodioLegislator[];
    }>;
    senate?: Array<{
      district_number?: string;
      current_legislators?: GeocodioLegislator[];
    }>;
  };
}

interface GeocodioTopResult {
  formatted_address?: string;
  fields?: GeocodioLegislatorField;
}

interface GeocodioResponse {
  results?: GeocodioTopResult[];
  formatted_address?: string;
  fields?: GeocodioLegislatorField;
  error?: string;
}

interface CachedLookupEntry {
  savedAt: number;
  resolvedLabel: string;
  matchedDistricts: DistrictHints;
  officials: Official[];
}

const CACHE_PREFIX = 'hcp:geo:v1:';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const SESSION_COUNT_KEY = 'hcp:geo:session_count';
const SESSION_LAST_TS_KEY = 'hcp:geo:last_ts';
const MAX_LIVE_LOOKUPS_PER_SESSION = 10;
const COOLDOWN_MS = 2000;

export function getRepresentativesProxyUrl(): string | null {
  const url = import.meta.env.VITE_REPRESENTATIVES_PROXY_URL;
  return typeof url === 'string' && url.trim().length > 0 ? url.trim().replace(/\/+$/, '') : null;
}

export function getGeocodioApiKey(): string | null {
  const key = import.meta.env.VITE_GEOCODIO_API_KEY;
  return typeof key === 'string' && key.trim().length > 0 ? key.trim() : null;
}

export function hasLiveLookupConfigured(): boolean {
  return Boolean(getRepresentativesProxyUrl() || getGeocodioApiKey());
}

export function normalizeAddressKey(address: string): string {
  return address
    .trim()
    .toLowerCase()
    .replace(/[.,#]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function readCachedLookup(key: string): CachedLookupEntry | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedLookupEntry;
    if (!parsed.savedAt || Date.now() - parsed.savedAt > CACHE_TTL_MS) {
      window.localStorage.removeItem(`${CACHE_PREFIX}${key}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedLookup(key: string, entry: CachedLookupEntry): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(entry));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

function checkSessionThrottle(): string | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const count = Number(window.sessionStorage.getItem(SESSION_COUNT_KEY) ?? '0');
    if (count >= MAX_LIVE_LOOKUPS_PER_SESSION) {
      return `Session limit reached (${MAX_LIVE_LOOKUPS_PER_SESSION} live lookups) to protect free API quota. Select a Houston sample neighborhood above or refresh later.`;
    }
    const lastTs = Number(window.sessionStorage.getItem(SESSION_LAST_TS_KEY) ?? '0');
    if (lastTs && Date.now() - lastTs < COOLDOWN_MS) {
      return 'Please wait a moment before running another address lookup.';
    }
  } catch {
    return null;
  }
  return null;
}

function recordSessionLookup(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const count = Number(window.sessionStorage.getItem(SESSION_COUNT_KEY) ?? '0');
    window.sessionStorage.setItem(SESSION_COUNT_KEY, String(count + 1));
    window.sessionStorage.setItem(SESSION_LAST_TS_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors
  }
}

export function resolveSamplePreset(
  preset: SampleAddressPreset,
  roster: RosterFile,
  adapter: CityAdapter
): RepresentativeLookupResult {
  const officials = adapter.matchLocalOfficials(preset.districts, roster.officials);
  return {
    mode: 'sample-roster',
    resolvedLabel: `${preset.label} (${preset.address})`,
    matchedDistricts: preset.districts,
    officials,
    note: 'Static sample district mode (0 API calls). Joined against verified 2027 Houston & Harris County roster.',
  };
}

function findExactSamplePreset(query: string, roster: RosterFile): SampleAddressPreset | null {
  const norm = normalizeAddressKey(query);
  if (!norm) return null;
  return (
    roster.sampleAddresses.find((preset) => {
      const zip = preset.zip.toLowerCase();
      const addr = normalizeAddressKey(preset.address);
      const label = normalizeAddressKey(preset.label);
      const dist = normalizeAddressKey(preset.districts.cityDistrict ?? '');
      return norm === zip || norm === addr || norm === label || (dist.length > 0 && norm === dist);
    }) ?? null
  );
}

function mapGeocodioFieldsToOfficials(
  top: GeocodioTopResult,
  roster: RosterFile,
  adapter: CityAdapter,
  fallbackCityDistrict?: string,
  fallbackCountyPrecinct?: string
): { matchedDistricts: DistrictHints; officials: Official[] } {
  const cdEntry = top.fields?.congressional_districts?.[0];
  const houseEntry = top.fields?.state_legislative_districts?.house?.[0];
  const senateEntry = top.fields?.state_legislative_districts?.senate?.[0];

  const cdNum = cdEntry?.district_number;
  const houseNum = houseEntry?.district_number;
  const senateNum = senateEntry?.district_number;

  const matchedDistricts: DistrictHints = {
    cityDistrict: fallbackCityDistrict,
    countyPrecinct: fallbackCountyPrecinct,
    congressional: cdNum ? `TX-${String(cdNum).padStart(2, '0')}` : undefined,
    stateHouse: houseNum ? `TX-HD-${houseNum}` : undefined,
    stateSenate: senateNum ? `TX-SD-${senateNum}` : undefined,
  };

  const officials = adapter.matchLocalOfficials(matchedDistricts, roster.officials);
  const matchedDistrictSet = new Set(officials.map((o) => o.district.toLowerCase()));

  const appendGeocodioFallback = (
    districtCode: string | undefined,
    level: Official['level'],
    officeLabel: string,
    legislators: GeocodioLegislator[] | undefined,
    fallbackUrl: string
  ) => {
    if (!districtCode || matchedDistrictSet.has(districtCode.toLowerCase())) return;
    const rep = legislators?.find((l) => l.type !== 'senator') ?? legislators?.[0];
    const fullName = [rep?.bio?.first_name, rep?.bio?.last_name].filter(Boolean).join(' ').trim();
    if (!fullName) return;
    officials.push({
      id: `geocodio-${districtCode.toLowerCase()}`,
      name: fullName,
      office: officeLabel,
      level,
      district: districtCode,
      email: null,
      sourceUrl: rep?.contact?.contact_form || rep?.contact?.url || fallbackUrl,
    });
    matchedDistrictSet.add(districtCode.toLowerCase());
  };

  appendGeocodioFallback(
    matchedDistricts.stateHouse,
    'state',
    `Texas State Representative, District ${houseNum}`,
    houseEntry?.current_legislators,
    `https://house.texas.gov/members/member-page/?district=${houseNum}`
  );
  appendGeocodioFallback(
    matchedDistricts.stateSenate,
    'state',
    `Texas State Senator, District ${senateNum}`,
    senateEntry?.current_legislators,
    `https://senate.texas.gov/member.php?d=${senateNum}`
  );
  appendGeocodioFallback(
    matchedDistricts.congressional,
    'federal',
    `U.S. Representative, ${matchedDistricts.congressional}`,
    cdEntry?.current_legislators,
    'https://www.house.gov/representatives'
  );

  return { matchedDistricts, officials };
}

/**
 * Resolve a Houston address to local, county, state, and federal representatives.
 * Layer 2 + Layer 3 abuse & quota protections:
 *  1. Exact sample ZIP/preset short-circuit -> 0 network calls.
 *  2. 7-day localStorage cache per normalized address -> 0 repeat network calls.
 *  3. Input validation + 2s cooldown + 10 live lookups/session throttle.
 *  4. Prefers server-side Cloudflare Worker proxy (VITE_REPRESENTATIVES_PROXY_URL) so no key ships to browsers.
 *  5. Graceful fallback to local sample districts on HTTP 429/403 rate limits.
 */
export async function lookupRepresentatives(
  addressInput: string,
  roster: RosterFile,
  adapter: CityAdapter,
  fallbackCityDistrict?: string,
  fallbackCountyPrecinct?: string
): Promise<RepresentativeLookupResult> {
  const trimmed = addressInput.trim();
  if (trimmed.length < 3 || trimmed.length > 140) {
    throw new Error('Enter a Houston street address or 5-digit ZIP code (3–140 characters).');
  }

  // 1. Short-circuit exact built-in Houston sample presets / ZIPs (0 API calls)
  const exactPreset = findExactSamplePreset(trimmed, roster);
  if (exactPreset) {
    return resolveSamplePreset(exactPreset, roster, adapter);
  }

  const proxyUrl = getRepresentativesProxyUrl();
  const apiKey = getGeocodioApiKey();

  if (proxyUrl || apiKey) {
    // Basic sanity guard: require at least a digit (street number or ZIP) or Houston/TX keyword
    if (!/\d/.test(trimmed) && !/houston|texas|\btx\b/i.test(trimmed)) {
      throw new Error('Include a street number or 5-digit Houston ZIP code (e.g., 901 Bagby St, Houston, TX 77002).');
    }

    const cacheKey = normalizeAddressKey(trimmed);

    // 2. Serve repeat lookups from 7-day browser cache (0 API quota)
    const cached = readCachedLookup(cacheKey);
    if (cached) {
      return {
        mode: 'cached-lookup',
        resolvedLabel: cached.resolvedLabel,
        matchedDistricts: cached.matchedDistricts,
        officials: cached.officials,
        note: 'Served from 7-day browser cache (0 API lookups used). Joined with verified 2027 Houston roster.',
      };
    }

    // 3. Client-side cooldown & per-session lookup cap
    const throttleError = checkSessionThrottle();
    if (throttleError) {
      throw new Error(throttleError);
    }

    recordSessionLookup();

    const endpoint = proxyUrl
      ? `${proxyUrl}?q=${encodeURIComponent(trimmed)}`
      : `https://api.geocod.io/v1.7/geocode?q=${encodeURIComponent(
          trimmed
        )}&fields=cd,stateleg&api_key=${encodeURIComponent(apiKey!)}`;

    const res = await fetch(endpoint);

    // 5. Graceful degradation when rate-limited (429) or quota exhausted (403)
    if (res.status === 429 || res.status === 403) {
      const fallbackPreset = roster.sampleAddresses[0];
      if (fallbackPreset) {
        const fallback = resolveSamplePreset(fallbackPreset, roster, adapter);
        return {
          ...fallback,
          note:
            res.status === 429
              ? 'Rate limit reached — showing Houston sample district fallback so you can still draft emails.'
              : 'Live geocoding quota temporarily unavailable — showing Houston sample district fallback.',
        };
      }
    }

    if (!res.ok) {
      throw new Error(`Address lookup failed (HTTP ${res.status}). Try a Houston sample neighborhood above.`);
    }

    const data = (await res.json()) as GeocodioResponse;
    const top: GeocodioTopResult | undefined = data.results?.[0] ?? (data.fields ? data : undefined);
    if (!top || !top.fields) {
      throw new Error('Address not found. Try including city and ZIP (e.g., Houston, TX 77030).');
    }

    const resolvedLabel = top.formatted_address ?? trimmed;
    const { matchedDistricts, officials } = mapGeocodioFieldsToOfficials(
      top,
      roster,
      adapter,
      fallbackCityDistrict,
      fallbackCountyPrecinct
    );

    writeCachedLookup(cacheKey, {
      savedAt: Date.now(),
      resolvedLabel,
      matchedDistricts,
      officials,
    });

    return {
      mode: proxyUrl ? 'live-proxy' : 'live-geocodio',
      resolvedLabel,
      matchedDistricts,
      officials,
      note: proxyUrl
        ? 'Live rate-limited proxy lookup (key hidden server-side, cached 7 days) + verified 2027 Houston roster.'
        : 'Live Geocodio district append (cached 7 days locally) + verified 2027 Houston roster.',
    };
  }

  // Zero-key static demo mode: fuzzy match neighborhood keyword or fall back cleanly
  const q = trimmed.toLowerCase();
  const matchedPreset =
    roster.sampleAddresses.find(
      (preset) =>
        preset.address.toLowerCase().includes(q) ||
        preset.label.toLowerCase().includes(q) ||
        preset.neighborhood.toLowerCase().includes(q)
    ) ?? roster.sampleAddresses[0];

  if (!matchedPreset) {
    return {
      mode: 'sample-roster',
      resolvedLabel: 'Houston, TX (Citywide & Countywide)',
      matchedDistricts: {},
      officials: adapter.matchLocalOfficials({}, roster.officials),
      note: 'Showing citywide and countywide Houston officials.',
    };
  }

  return resolveSamplePreset(matchedPreset, roster, adapter);
}
