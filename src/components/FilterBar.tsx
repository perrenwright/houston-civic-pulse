import { useId } from 'react';
import { Search } from 'lucide-react';
import {
  CATEGORY_OPTIONS,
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
            Search bills, ordinances, grants, or verbatim citations
          </label>
          <div className="search-input-wrap">
            <Search size={16} className="search-icon" aria-hidden="true" />
            <input
              id={searchId}
              type="search"
              className="text-input text-input--search"
              value={filter.query}
              onChange={(e) => onChange({ ...filter, query: e.target.value })}
              placeholder="e.g. parks, housing, HB 108, fire department, disaster..."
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
                onClick={() => onChange({ ...filter, jurisdiction: opt.value })}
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
