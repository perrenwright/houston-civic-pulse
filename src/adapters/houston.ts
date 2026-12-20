import type { DistrictHints, Official, PulseSnapshot, RosterFile } from '../types/civic';
import type { CityAdapter } from './types';

function normalizeToken(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export const houstonAdapter: CityAdapter = {
  id: 'houston',
  displayName: 'Houston & Harris County, TX',
  defaultSampleAddress: '5555 Hermann Park Dr, Houston, TX 77030',
  stateCode: 'TX',
  legistarClient: 'harriscountytx',
  snapshotUrl: './data/pulse.json',
  rosterUrl: './data/houston-roster.json',
  dataSourceNote:
    'Compiled at build time from Harris County Legistar API, City of Houston Council Agendas & FY27 Budget Portal, Texas Legislature Bulk FTP (90R), Federal Register API v1, and USAspending.gov API v2.',

  async loadSnapshot(): Promise<PulseSnapshot> {
    const res = await fetch(this.snapshotUrl);
    if (!res.ok) {
      throw new Error(`Failed to load civic snapshot (${res.status})`);
    }
    const data = (await res.json()) as PulseSnapshot;
    return data;
  },

  async loadRoster(): Promise<RosterFile> {
    const res = await fetch(this.rosterUrl);
    if (!res.ok) {
      throw new Error(`Failed to load representative roster (${res.status})`);
    }
    return (await res.json()) as RosterFile;
  },

  matchLocalOfficials(districtHints: DistrictHints, roster: Official[]): Official[] {
    const cityDistrict = normalizeToken(districtHints.cityDistrict);
    const countyPrecinct = normalizeToken(districtHints.countyPrecinct);
    const stateHouse = normalizeToken(districtHints.stateHouse);
    const stateSenate = normalizeToken(districtHints.stateSenate);
    const congressional = normalizeToken(districtHints.congressional);

    const matched = roster.filter((official) => {
      const dist = normalizeToken(official.district);

      // City-wide & county-wide executive offices always apply to Houston residents
      if (dist === 'citywide' || dist === 'countywide') {
        return true;
      }

      if (official.level === 'city' && cityDistrict && dist === cityDistrict) {
        return true;
      }

      if (official.level === 'county' && countyPrecinct && dist === countyPrecinct) {
        return true;
      }

      if (official.level === 'state') {
        if (stateHouse && dist === stateHouse) return true;
        if (stateSenate && dist === stateSenate) return true;
      }

      if (official.level === 'federal') {
        if (dist === 'tx-statewide') return true;
        if (congressional && dist === congressional) return true;
      }

      return false;
    });

    const levelOrder: Record<Official['level'], number> = {
      city: 0,
      county: 1,
      state: 2,
      federal: 3,
    };

    return matched.sort((a, b) => levelOrder[a.level] - levelOrder[b.level]);
  },
};
