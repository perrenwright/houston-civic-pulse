import type {
  CivicStage,
  CivicTopic,
  ItemCategory,
  Jurisdiction,
  ParseStatus,
  PulseItem,
} from '../types/civic';

export type CategoryFilter = 'all' | ItemCategory;
export type JurisdictionFilter = 'all' | Jurisdiction;
export type StageFilter = 'all' | CivicStage;
export type TopicFilter = 'all' | CivicTopic;

export interface PulseFilterState {
  topic: TopicFilter;
  category: CategoryFilter;
  jurisdiction: JurisdictionFilter;
  stage: StageFilter;
  agency: string;
  query: string;
}

export const TOPIC_OPTIONS: {
  value: TopicFilter;
  label: string;
  shortLabel: string;
  colorVar: string;
}[] = [
  { value: 'all', label: 'All topics', shortLabel: 'All Topics', colorVar: 'var(--brand)' },
  { value: 'public-safety', label: 'Public Safety (Police · Fire · Courts)', shortLabel: 'Public Safety', colorVar: 'var(--viz-safety)' },
  { value: 'flood-water', label: 'Flooding & Water (HCFCD · MUDs)', shortLabel: 'Flood & Water', colorVar: 'var(--viz-agency)' },
  { value: 'schools-colleges', label: 'Schools & Colleges (HISD · HCC · Lone Star)', shortLabel: 'Schools & Colleges', colorVar: 'var(--viz-texas)' },
  { value: 'transit-roads', label: 'Transit & Roads (METRO · H-GAC · Port)', shortLabel: 'Transit & Roads', colorVar: 'var(--viz-federal)' },
  { value: 'housing-taxes', label: 'Housing, Parks & Taxes', shortLabel: 'Housing & Taxes', colorVar: 'var(--viz-houston)' },
  { value: 'health-environment', label: 'Health, Energy & Environment', shortLabel: 'Health & Energy', colorVar: 'var(--viz-county)' },
];

export const CATEGORY_OPTIONS: { value: CategoryFilter; label: string }[] = [
  { value: 'all', label: 'All types' },
  { value: 'ordinance', label: 'Ordinances' },
  { value: 'bill', label: 'State Bills' },
  { value: 'budget', label: 'Budgets' },
  { value: 'bond', label: 'Municipal Bonds' },
  { value: 'grant', label: 'Grants' },
  { value: 'regulation', label: 'Regulations' },
];

export const JURISDICTION_OPTIONS: {
  value: JurisdictionFilter;
  label: string;
  shortLabel: string;
  colorVar: string;
}[] = [
  { value: 'all', label: 'All jurisdictions', shortLabel: 'All', colorVar: 'var(--brand)' },
  { value: 'houston', label: 'City of Houston', shortLabel: 'Houston', colorVar: 'var(--viz-houston)' },
  { value: 'harris-county', label: 'Harris County', shortLabel: 'Harris County', colorVar: 'var(--viz-county)' },
  { value: 'local-agency', label: 'Local Agencies & MUDs', shortLabel: 'Agencies & MUDs', colorVar: 'var(--viz-agency)' },
  { value: 'texas', label: 'Texas State (90R)', shortLabel: 'Texas 90R', colorVar: 'var(--viz-texas)' },
  { value: 'federal', label: 'Federal', shortLabel: 'Federal', colorVar: 'var(--viz-federal)' },
];

export const STAGE_OPTIONS: { value: CivicStage; label: string; shortLabel: string; step: number }[] = [
  { value: 'filed', label: 'Filed / Proposed', shortLabel: 'Filed', step: 1 },
  { value: 'agenda', label: 'On Agenda', shortLabel: 'On Agenda', step: 2 },
  { value: 'comment', label: 'Open Comment', shortLabel: 'Comment', step: 3 },
  { value: 'funded', label: 'Funded / Final', shortLabel: 'Funded / Final', step: 4 },
];

export const PARSE_STATUS_LABELS: Record<ParseStatus, { label: string; detail: string }> = {
  'verified-api': {
    label: 'Official API',
    detail: 'Structured record pulled directly from an official government API.',
  },
  'verified-xml': {
    label: 'Texas Legislature XML',
    detail: 'Parsed from the official Texas Legislative Council bill archive.',
  },
  'pdf-excerpt': {
    label: 'Agenda PDF Excerpt',
    detail: 'Verbatim caption from the official public agenda PDF — open the PDF for full text.',
  },
  'xlsx-row': {
    label: 'City Budget Sheet',
    detail: 'Extracted from the official City of Houston FY27 budget workbook.',
  },
};

export function filterPulseItems(items: PulseItem[], filter: PulseFilterState): PulseItem[] {
  const q = filter.query.trim().toLowerCase();

  return items.filter((item) => {
    if (filter.topic !== 'all' && item.topic !== filter.topic) {
      return false;
    }
    if (filter.category !== 'all' && item.category !== filter.category) {
      return false;
    }
    if (filter.jurisdiction !== 'all' && item.jurisdiction !== filter.jurisdiction) {
      return false;
    }
    if (filter.stage !== 'all' && item.stage !== filter.stage) {
      return false;
    }
    if (filter.agency && filter.agency !== 'all' && item.agency !== filter.agency) {
      return false;
    }
    if (q) {
      const haystack = [
        item.title,
        item.officialRef,
        item.agency,
        item.summary,
        item.status,
        getTopicLabel(item.topic),
        ...item.impactBullets,
        ...(item.glossary ?? []).map((g) => `${g.term} ${g.definition}`),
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

export interface TopicMetric {
  topic: CivicTopic;
  label: string;
  count: number;
  dollars: number;
  colorVar: string;
}

export function aggregateByTopic(items: PulseItem[]): TopicMetric[] {
  return TOPIC_OPTIONS.filter((opt): opt is typeof opt & { value: CivicTopic } => opt.value !== 'all').map(
    (opt) => {
      const matching = items.filter((i) => i.topic === opt.value);
      const dollars = matching.reduce((sum, i) => sum + (i.dollarAmount ?? 0), 0);
      return {
        topic: opt.value,
        label: opt.shortLabel,
        count: matching.length,
        dollars,
        colorVar: opt.colorVar,
      };
    }
  );
}

export interface AgencyMetric {
  agency: string;
  jurisdiction: Jurisdiction;
  count: number;
  dollars: number;
}

export function aggregateLocalAgencies(items: PulseItem[]): AgencyMetric[] {
  const map = new Map<string, AgencyMetric>();
  for (const item of items) {
    if (item.jurisdiction !== 'local-agency') continue;
    const prev = map.get(item.agency);
    if (prev) {
      prev.count += 1;
      prev.dollars += item.dollarAmount ?? 0;
    } else {
      map.set(item.agency, {
        agency: item.agency,
        jurisdiction: item.jurisdiction,
        count: 1,
        dollars: item.dollarAmount ?? 0,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.dollars - a.dollars || b.count - a.count);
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
  if (amount >= 1_000) {
    return `$${Math.round(amount / 1_000)}K`;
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
    bond: 'Municipal Bond',
    grant: 'Grant',
    regulation: 'Regulation',
  };
  return map[cat];
}

export function getTopicLabel(topic: CivicTopic): string {
  return TOPIC_OPTIONS.find((t) => t.value === topic)?.shortLabel ?? topic;
}

export function getStageLabel(stage: CivicStage): string {
  return STAGE_OPTIONS.find((s) => s.value === stage)?.label ?? stage;
}
