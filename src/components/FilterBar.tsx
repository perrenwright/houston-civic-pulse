import { useId } from 'react';
import { Search, X } from 'lucide-react';
import {
  CATEGORY_OPTIONS,
  getStageLabel,
  JURISDICTION_OPTIONS,
  TOPIC_OPTIONS,
  type CategoryFilter,
  type JurisdictionFilter,
  type PulseFilterState,
  type TopicFilter,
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
  const jurId = useId();
  const catId = useId();

  const countByTopic = (topic: TopicFilter): number =>
    topic === 'all' ? allItems.length : allItems.filter((i) => i.topic === topic).length;

  return (
    <section aria-label="Filter civic records" className="filter-panel">
      <div className="filter-top-row">
        <div className="search-field">
          <label htmlFor={searchId} className="field-label">
            Search bills, agencies, bonds, colleges, MUDs, or citations
          </label>
          <div className="search-input-wrap">
            <Search size={16} className="search-icon" aria-hidden="true" />
            <input
              id={searchId}
              type="search"
              className="text-input text-input--search"
              value={filter.query}
              onChange={(e) => onChange({ ...filter, query: e.target.value })}
              placeholder="e.g. HCC, police, MUD, H-GAC, bond, parks, HB 108..."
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

        <div className="filter-selects">
          <div className="compact-select-field">
            <label htmlFor={jurId} className="field-label">
              Government Level
            </label>
            <select
              id={jurId}
              className="select-input"
              value={filter.jurisdiction}
              onChange={(e) =>
                onChange({
                  ...filter,
                  jurisdiction: e.target.value as JurisdictionFilter,
                  agency: 'all',
                })
              }
            >
              {JURISDICTION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="compact-select-field">
            <label htmlFor={catId} className="field-label">
              Record Type
            </label>
            <select
              id={catId}
              className="select-input"
              value={filter.category}
              onChange={(e) =>
                onChange({
                  ...filter,
                  category: e.target.value as CategoryFilter,
                })
              }
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="pill-row">
        <span className="pill-row-label">Topics</span>
        <div className="pill-scroll-rail" role="group" aria-label="Filter by resident topic">
          {TOPIC_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className="pill-btn"
              aria-pressed={filter.topic === opt.value}
              onClick={() => onChange({ ...filter, topic: opt.value })}
            >
              <span>{opt.shortLabel}</span>
              <span className="pill-count">{countByTopic(opt.value)}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="filter-footer-row">
        <div className="filter-count" aria-live="polite" aria-atomic="true">
          Showing <strong>{filteredCount}</strong> of {allItems.length} verified records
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
      </div>
    </section>
  );
}
