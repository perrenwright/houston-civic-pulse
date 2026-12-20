import type { DistrictHints, Official, PulseSnapshot, RosterFile } from '../types/civic';

export interface CityAdapter {
  id: string;
  displayName: string;
  defaultSampleAddress: string;
  stateCode: string;
  /** Optional Legistar client slug for counties/cities that expose webapi.legistar.com. */
  legistarClient?: string;
  /** Human-readable note surfaced in the UI provenance footer. */
  dataSourceNote: string;
  /** Relative URLs to static compiled JSON artifacts. */
  snapshotUrl: string;
  rosterUrl: string;
  /** Load normalized items from the compiled static snapshot. */
  loadSnapshot(): Promise<PulseSnapshot>;
  /** Load verified local/state/federal representative roster + sample districts. */
  loadRoster(): Promise<RosterFile>;
  /** Resolve an address or sample district key to relevant local/state/federal officials. */
  matchLocalOfficials(districtHints: DistrictHints, roster: Official[]): Official[];
}
