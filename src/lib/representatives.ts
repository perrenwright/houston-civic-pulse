import type { CityAdapter } from '../adapters/types';
import type { DistrictHints, Official, RosterFile, SampleAddressPreset } from '../types/civic';

export interface RepresentativeLookupResult {
  mode: 'live-geocodio' | 'sample-roster';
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

    // Fallback to Geocodio's current_legislators for outer-ring metro districts outside Harris County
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

    return {
      mode: 'live-geocodio',
      resolvedLabel: top.formatted_address ?? trimmed,
      matchedDistricts,
      officials,
      note: 'Live Geocodio district append (cd + stateleg) joined with verified 2027 Houston & Harris County roster.',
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
