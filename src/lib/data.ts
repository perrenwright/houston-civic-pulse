import type { ItemCategory, Jurisdiction, ParseStatus, PulseItem } from '../types/civic';

export type CategoryFilter = 'all' | ItemCategory;
export type JurisdictionFilter = 'all' | Jurisdiction;

export interface PulseFilterState {
  category: CategoryFilter;
  jurisdiction: JurisdictionFilter;
  query: string;
}

export const CATEGORY_OPTIONS: { value: CategoryFilter; label: string }[] = [
  { value: 'all', label: 'All types' },
  { value: 'ordinance', label: 'Ordinances' },
  { value: 'bill', label: 'State Bills' },
  { value: 'budget', label: 'Budgets' },
  { value: 'grant', label: 'Federal Grants' },
  { value: 'regulation', label: 'Regulations' },
];

export const JURISDICTION_OPTIONS: { value: JurisdictionFilter; label: string; shortLabel: string }[] = [
  { value: 'all', label: 'All jurisdictions', shortLabel: 'All' },
  { value: 'houston', label: 'City of Houston', shortLabel: 'Houston' },
  { value: 'harris-county', label: 'Harris County', shortLabel: 'Harris County' },
  { value: 'texas', label: 'Texas State (90R)', shortLabel: 'Texas 90R' },
  { value: 'federal', label: 'Federal', shortLabel: 'Federal' },
];

export const PARSE_STATUS_LABELS: Record<ParseStatus, { label: string; detail: string }> = {
  'verified-api': {
    label: 'Verified API',
    detail: 'Structured JSON fetched directly from official public government API.',
  },
  'verified-xml': {
    label: 'Verified XML',
    detail: 'Parsed from official Texas Legislative Council bulk XML feed.',
  },
  'pdf-excerpt': {
    label: 'PDF Excerpt',
    detail: 'Verbatim excerpt extracted from official public agenda PDF — verify in source.',
  },
  'xlsx-row': {
    label: 'Budget Sheet Row',
    detail: 'Extracted from official City of Houston FY27 budget workbook.',
  },
};

export function filterPulseItems(items: PulseItem[], filter: PulseFilterState): PulseItem[] {
  const q = filter.query.trim().toLowerCase();

  return items.filter((item) => {
    if (filter.category !== 'all' && item.category !== filter.category) {
      return false;
    }
    if (filter.jurisdiction !== 'all' && item.jurisdiction !== filter.jurisdiction) {
      return false;
    }
    if (q) {
      const haystack = [
        item.title,
        item.officialRef,
        item.summary,
        item.status,
        ...item.impactBullets,
        ...item.citations.map((c) => `${c.sectionRef} ${c.quoteSpan}`),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) {
        return false;
      }
    }
    return true;
  });
}

export function formatUsd(amount: number | null): string | null {
  if (amount === null || !Number.isFinite(amount)) {
    return null;
  }
  if (amount >= 1_000_000_000) {
    return `$${(amount / 1_000_000_000).toFixed(2)}B`;
  }
  if (amount >= 1_000_000) {
    return `$${(amount / 1_000_000).toFixed(1)}M`;
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatExactUsd(amount: number | null): string | null {
  if (amount === null || !Number.isFinite(amount)) {
    return null;
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function formatIsoDate(dateStr: string | null): string {
  if (!dateStr) return 'Date TBD';
  const parsed = new Date(`${dateStr.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(parsed);
}

export function formatTimestamp(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return isoString;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(parsed);
}

export function getJurisdictionLabel(jur: Jurisdiction): string {
  return JURISDICTION_OPTIONS.find((opt) => opt.value === jur)?.shortLabel ?? jur;
}

export function getCategoryLabel(cat: ItemCategory): string {
  const map: Record<ItemCategory, string> = {
    bill: 'State Bill',
    ordinance: 'Ordinance',
    budget: 'Budget',
    grant: 'Federal Grant',
    regulation: 'Regulation',
  };
  return map[cat];
}
