import type { CityAdapter } from '../adapters/types';
import type { DistrictHints, Official, RosterFile, SampleAddressPreset } from '../types/civic';

export interface RepresentativeLookupResult {
  mode: 'live-geocodio' | 'sample-roster';
  resolvedLabel: string;
  matchedDistricts: DistrictHints;
  officials: Official[];
  note: string;
}

interface GeocodioLegislatorField {
  congressional_districts?: Array<{ district_number?: number }>;
  state_legislative_districts?: {
    house?: Array<{ district_number?: string }>;
    senate?: Array<{ district_number?: string }>;
  };
}

interface GeocodioResponse {
  results?: Array<{
    formatted_address?: string;
    fields?: GeocodioLegislatorField;
  }>;
  error?: string;
}

export function getGeocodioApiKey(): string | null {
  const key = import.meta.env.VITE_GEOCODIO_API_KEY;
  return typeof key === 'string' && key.trim().length > 0 ? key.trim() : null;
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
    note: 'Static sample district mode (zero API keys). Joined against verified local Houston & Harris County roster.',
  };
}

/**
 * Resolve a free-form Houston address to local, county, state, and federal representatives.
 * - With VITE_GEOCODIO_API_KEY: calls Geocodio (fields=cd,stateleg -> 3 lookups/call on free tier)
 *   and merges state/federal districts with the verified local Houston & Harris County roster.
 * - Without an API key: matches built-in Houston sample neighborhoods/ZIPs cleanly without network calls.
 */
export async function lookupRepresentatives(
  addressInput: string,
  roster: RosterFile,
  adapter: CityAdapter,
  fallbackCityDistrict?: string,
  fallbackCountyPrecinct?: string
): Promise<RepresentativeLookupResult> {
  const trimmed = addressInput.trim();
  const apiKey = getGeocodioApiKey();

  if (apiKey && trimmed.length >= 5) {
    const endpoint = `https://api.geocod.io/v1.7/geocode?q=${encodeURIComponent(
      trimmed
    )}&fields=cd,stateleg&api_key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(endpoint);
    if (!res.ok) {
      throw new Error(`Geocodio lookup failed (HTTP ${res.status}). Falling back to sample districts.`);
    }

    const data = (await res.json()) as GeocodioResponse;
    const top = data.results?.[0];
    if (!top) {
      throw new Error('Address not found in Geocodio. Try including city and ZIP (e.g., Houston, TX 77030).');
    }

    const cdNum = top.fields?.congressional_districts?.[0]?.district_number;
    const houseNum = top.fields?.state_legislative_districts?.house?.[0]?.district_number;
    const senateNum = top.fields?.state_legislative_districts?.senate?.[0]?.district_number;

    const matchedDistricts: DistrictHints = {
      cityDistrict: fallbackCityDistrict,
      countyPrecinct: fallbackCountyPrecinct,
      congressional: cdNum ? `TX-${String(cdNum).padStart(2, '0')}` : undefined,
      stateHouse: houseNum ? `TX-HD-${houseNum}` : undefined,
      stateSenate: senateNum ? `TX-SD-${senateNum}` : undefined,
    };

    const officials = adapter.matchLocalOfficials(matchedDistricts, roster.officials);
    return {
      mode: 'live-geocodio',
      resolvedLabel: top.formatted_address ?? trimmed,
      matchedDistricts,
      officials,
      note: 'Live Geocodio district append (cd + stateleg) joined with static Houston City Council & Harris County roster.',
    };
  }

  // Zero-key static demo mode: match by ZIP, neighborhood keyword, or district code
  const q = trimmed.toLowerCase();
  const matchedPreset =
    roster.sampleAddresses.find(
      (preset) =>
        preset.zip === trimmed ||
        preset.address.toLowerCase().includes(q) ||
        preset.label.toLowerCase().includes(q) ||
        preset.neighborhood.toLowerCase().includes(q) ||
        (preset.districts.cityDistrict?.toLowerCase() ?? '') === q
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
