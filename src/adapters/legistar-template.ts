import type { DistrictHints, Official, PulseSnapshot, RosterFile } from '../types/civic';
import type { CityAdapter } from './types';

export interface LegistarCityConfig {
  id: string;
  displayName: string;
  defaultSampleAddress: string;
  stateCode: string;
  legistarClient: string;
  snapshotUrl?: string;
  rosterUrl?: string;
}

/**
 * Factory illustrating the CityAdapter plug-in boundary.
 * Adding a second Legistar-native municipality (e.g., Austin, Dallas, Chicago)
 * requires only creating an adapter config + static snapshot, with zero UI refactoring.
 */
export function createLegistarCityAdapter(config: LegistarCityConfig): CityAdapter {
  const snapshotUrl = config.snapshotUrl ?? `./data/${config.id}-pulse.json`;
  const rosterUrl = config.rosterUrl ?? `./data/${config.id}-roster.json`;

  return {
    id: config.id,
    displayName: config.displayName,
    defaultSampleAddress: config.defaultSampleAddress,
    stateCode: config.stateCode,
    legistarClient: config.legistarClient,
    snapshotUrl,
    rosterUrl,
    dataSourceNote: `Compiled at build time from https://webapi.legistar.com/v1/${config.legistarClient}/matters plus state & federal public APIs.`,

    async loadSnapshot(): Promise<PulseSnapshot> {
      const res = await fetch(snapshotUrl);
      if (!res.ok) {
        throw new Error(`Failed to load snapshot for ${config.displayName} (${res.status})`);
      }
      return (await res.json()) as PulseSnapshot;
    },

    async loadRoster(): Promise<RosterFile> {
      const res = await fetch(rosterUrl);
      if (!res.ok) {
        throw new Error(`Failed to load roster for ${config.displayName} (${res.status})`);
      }
      return (await res.json()) as RosterFile;
    },

    matchLocalOfficials(districtHints: DistrictHints, roster: Official[]): Official[] {
      const targets = new Set(
        [
          'citywide',
          'countywide',
          `${config.stateCode.toLowerCase()}-statewide`,
          districtHints.cityDistrict,
          districtHints.countyPrecinct,
          districtHints.stateHouse,
          districtHints.stateSenate,
          districtHints.congressional,
        ]
          .filter(Boolean)
          .map((d) => d!.trim().toLowerCase())
      );

      return roster.filter((o) => targets.has(o.district.trim().toLowerCase()));
    },
  };
}

/**
 * Example: Austin, TX plug-in adapter (ready to wire up once ingest/ emits austin-pulse.json).
 */
export const austinExampleAdapter = createLegistarCityAdapter({
  id: 'austin',
  displayName: 'Austin & Travis County, TX',
  defaultSampleAddress: '301 W 2nd St, Austin, TX 78701',
  stateCode: 'TX',
  legistarClient: 'austin',
});
