import { useId } from 'react';
import { Search, X } from 'lucide-react';
import {
  CATEGORY_OPTIONS,
  getStageLabel,
  JURISDICTION_OPTIONS,
  type CategoryFilter,
  type JurisdictionFilter,
  type PulseFilterState,
} from '../lib/data';
import type { PulseItem } from '../types/civic';

interface FilterBarProps {
  allItems: PulseItem[];
  filteredCount: number;
  filter: PulseFilterState;
  onChange: (next: PulseFilterState) => void;
}

export function FilterBar({ allItems, filteredCount, filter, onChange }: FilterBarProps) {
  const searchId = useId();

  const countByJurisdiction = (jur: JurisdictionFilter): number =>
    jur === 'all' ? allItems.length : allItems.filter((i) => i.jurisdiction === jur).length;

  const countByCategory = (cat: CategoryFilter): number =>
    cat === 'all' ? allItems.length : allItems.filter((i) => i.category === cat).length;

  return (
    <section aria-label="Filter civic records" className="filter-panel">
      <div className="filter-top-row">
        <div className="search-field">
          <label htmlFor={searchId} className="field-label">
            Search agencies, bills, ordinances, grants, or citations
          </label>
          <div className="search-input-wrap">
            <Search size={16} className="search-icon" aria-hidden="true" />
            <input
              id={searchId}
              type="search"
              className="text-input text-input--search"
              value={filter.query}
              onChange={(e) => onChange({ ...filter, query: e.target.value })}
              placeholder="e.g. METRO, flood control, Port Houston, parks, HB 108..."
            />
            {filter.query && (
              <button
                type="button"
                className="clear-search-btn"
                onClick={() => onChange({ ...filter, query: '' })}
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="filter-count" aria-live="polite" aria-atomic="true">
          Showing <strong>{filteredCount}</strong> of {allItems.length} verified items
        </div>
      </div>

      {(filter.stage !== 'all' || filter.agency !== 'all') && (
        <div className="active-chip-row">
          {filter.agency !== 'all' && (
            <button
              type="button"
              className="active-filter-chip"
              onClick={() => onChange({ ...filter, agency: 'all' })}
            >
              <span>Agency: {filter.agency}</span>
              <X size={13} aria-hidden="true" />
            </button>
          )}
          {filter.stage !== 'all' && (
            <button
              type="button"
              className="active-filter-chip"
              onClick={() => onChange({ ...filter, stage: 'all' })}
            >
              <span>Stage: {getStageLabel(filter.stage)}</span>
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <div className="pill-groups">
        <div className="pill-row">
          <span className="pill-row-label">Jurisdiction</span>
          <div className="pill-scroll-rail" role="group" aria-label="Filter by jurisdiction">
            {JURISDICTION_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className="pill-btn"
                aria-pressed={filter.jurisdiction === opt.value}
                onClick={() => onChange({ ...filter, jurisdiction: opt.value, agency: 'all' })}
              >
                <span>{opt.shortLabel}</span>
                <span className="pill-count">{countByJurisdiction(opt.value)}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="pill-row">
          <span className="pill-row-label">Category</span>
          <div className="pill-scroll-rail" role="group" aria-label="Filter by category">
            {CATEGORY_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className="pill-btn"
                aria-pressed={filter.category === opt.value}
                onClick={() => onChange({ ...filter, category: opt.value })}
              >
                <span>{opt.label}</span>
                <span className="pill-count">{countByCategory(opt.value)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
