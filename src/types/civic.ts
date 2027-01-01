export type ItemCategory = 'bill' | 'ordinance' | 'budget' | 'bond' | 'grant' | 'regulation';
export type Jurisdiction = 'houston' | 'harris-county' | 'local-agency' | 'texas' | 'federal';
export type CivicTopic =
  | 'public-safety'
  | 'flood-water'
  | 'transit-roads'
  | 'housing-taxes'
  | 'schools-colleges'
  | 'health-environment';
export type ParseStatus = 'verified-api' | 'verified-xml' | 'pdf-excerpt' | 'xlsx-row';
export type CivicStage = 'filed' | 'agenda' | 'comment' | 'funded';
export type Stance = 'support' | 'oppose' | 'question';

export interface GlossaryTerm {
  term: string;
  definition: string;
}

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
  id: string;
  cityId: string;
  officialRef: string;
  title: string;
  jurisdiction: Jurisdiction;
  /** Specific public governmental agency or governing body (e.g., METRO, HCFCD, Port Houston, HISD, HCC, HPD). */
  agency: string;
  /** Resident-first topic lens for intuitive discovery. */
  topic: CivicTopic;
  category: ItemCategory;
  status: string;
  /** Normalized lifecycle stage powering the visual pipeline & stepper. */
  stage: CivicStage;
  actionDate: string | null;
  dollarAmount: number | null;
  summary: string;
  impactBullets: string[];
  /** Plain-English definitions for civic, legal, and bond jargon found in this item. */
  glossary?: GlossaryTerm[];
  /** True when summary was refined by build-time AI and passed verbatim citation verification. */
  aiEnhanced?: boolean;
  parseStatus: ParseStatus;
  /** True when PDF/OCR noise prevented clean structured extraction; UI renders raw caption + PDF badge. */
  isExcerptFallback: boolean;
  citations: Citation[];
}

export interface Official {
  id: string;
  name: string;
  office: string;
  level: 'city' | 'county' | 'state' | 'federal';
  district: string;
  email: string | null;
  sourceUrl: string;
}

export interface SampleAddressPreset {
  id: string;
  label: string;
  neighborhood: string;
  address: string;
  zip: string;
  districts: DistrictHints;
}

export interface DistrictHints {
  cityDistrict?: string;
  countyPrecinct?: string;
  stateHouse?: string;
  stateSenate?: string;
  congressional?: string;
}

export interface RosterFile {
  schemaVersion: '1.0';
  cityId: string;
  verifiedAt: string;
  verificationNote: string;
  sampleAddresses: SampleAddressPreset[];
  officials: Official[];
}

export interface PulseSnapshot {
  schemaVersion: '1.0';
  cityId: string;
  asOf: string;
  items: PulseItem[];
}

export interface EmailDraftRequest {
  item: PulseItem;
  official: Official;
  stance: Stance;
  constituentZip?: string;
  constituentName?: string;
}

export interface EmailDraftResult {
  subject: string;
  body: string;
  mailtoUrl: string;
}
