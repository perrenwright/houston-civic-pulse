import { BarChart3, Building2, DollarSign, GitBranch, RotateCcw } from 'lucide-react';
import {
  aggregateByJurisdiction,
  aggregateLocalAgencies,
  formatUsd,
  STAGE_OPTIONS,
  type PulseFilterState,
} from '../lib/data';
import type { CivicStage, Jurisdiction, PulseItem } from '../types/civic';

interface CivicVisualizationsProps {
  items: PulseItem[];
  filter: PulseFilterState;
  onChangeFilter: (next: PulseFilterState) => void;
}

const RADIUS = 44;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function CivicVisualizations({
  items,
  filter,
  onChangeFilter,
}: CivicVisualizationsProps) {
  const metrics = aggregateByJurisdiction(items);
  const localAgencies = aggregateLocalAgencies(items);
  const totalItems = items.length || 1;
  const totalDollars = metrics.reduce((sum, m) => sum + m.dollars, 0);

  const fundedMetrics = [...metrics]
    .filter((m) => m.dollars > 0)
    .sort((a, b) => b.dollars - a.dollars);
  const maxDollars = fundedMetrics[0]?.dollars || 1;

  // Build SVG donut chart stroke segments
  let runningOffset = 0;
  const donutSegments = metrics
    .filter((m) => m.count > 0)
    .map((m) => {
      const fraction = m.count / totalItems;
      const length = fraction * CIRCUMFERENCE;
      const segment = {
        ...m,
        dasharray: `${Math.max(0, length - 2)} ${CIRCUMFERENCE}`,
        dashoffset: -runningOffset,
      };
      runningOffset += length;
      return segment;
    });

  const stageCounts = STAGE_OPTIONS.map((stage) => ({
    ...stage,
    count: items.filter((i) => i.stage === stage.value).length,
  }));

  const hasActiveVizFilter =
    filter.jurisdiction !== 'all' || filter.stage !== 'all' || filter.agency !== 'all';

  const toggleJurisdiction = (jur: Jurisdiction) => {
    onChangeFilter({
      ...filter,
      jurisdiction: filter.jurisdiction === jur ? 'all' : jur,
      agency: 'all',
    });
  };

  const toggleStage = (stage: CivicStage) => {
    onChangeFilter({
      ...filter,
      stage: filter.stage === stage ? 'all' : stage,
    });
  };

  const toggleAgency = (agency: string) => {
    const isSame = filter.agency === agency;
    onChangeFilter({
      ...filter,
      jurisdiction: isSame ? 'all' : 'local-agency',
      agency: isSame ? 'all' : agency,
    });
  };

  return (
    <section className="viz-section" aria-labelledby="viz-overview-heading">
      <div className="viz-section-header">
        <h2 id="viz-overview-heading" className="section-heading">
          <BarChart3 size={15} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 6 }} />
          At-a-Glance Overview — Click Any Chart to Filter
        </h2>
        {hasActiveVizFilter && (
          <button
            type="button"
            className="viz-reset-btn"
            onClick={() =>
              onChangeFilter({
                ...filter,
                jurisdiction: 'all',
                stage: 'all',
                agency: 'all',
              })
            }
          >
            <RotateCcw size={13} aria-hidden="true" />
            Clear chart filter
          </button>
        )}
      </div>

      <div className="viz-grid">
        {/* Card 1: Funding Flow Bar Chart */}
        <div className="viz-card">
          <div className="viz-card-head">
            <span className="viz-card-title">
              <DollarSign size={15} aria-hidden="true" />
              Tracked Funding Flow
            </span>
            <span className="viz-kpi-big">{formatUsd(totalDollars) ?? '$0'}</span>
          </div>

          <ul className="viz-bar-list" role="list">
            {fundedMetrics.map((m) => {
              const pct = Math.max(8, Math.round((m.dollars / maxDollars) * 100));
              const sharePct = totalDollars > 0 ? Math.round((m.dollars / totalDollars) * 100) : 0;
              const isSelected = filter.jurisdiction === m.jurisdiction;
              return (
                <li key={m.jurisdiction}>
                  <button
                    type="button"
                    className="viz-bar-btn"
                    aria-pressed={isSelected}
                    onClick={() => toggleJurisdiction(m.jurisdiction)}
                  >
                    <span className="viz-bar-meta">
                      <span className="viz-bar-label">{m.label}</span>
                      <span className="viz-bar-val">
                        {formatUsd(m.dollars)} <span className="viz-bar-share">({sharePct}%)</span>
                      </span>
                    </span>
                    <span className="viz-bar-track" aria-hidden="true">
                      <span
                        className="viz-bar-fill"
                        style={{ width: `${pct}%`, backgroundColor: m.colorVar }}
                      />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Card 2: Jurisdiction Mix SVG Donut */}
        <div className="viz-card">
          <div className="viz-card-head">
            <span className="viz-card-title">
              <Building2 size={15} aria-hidden="true" />
              Jurisdiction &amp; Agency Mix
            </span>
            <span className="viz-card-sub">{items.length} verified records</span>
          </div>

          <div className="viz-donut-layout">
            <svg
              viewBox="0 0 120 120"
              className="viz-donut-svg"
              role="img"
              aria-label={`Distribution of ${items.length} civic items across jurisdictions`}
            >
              <title>{`${items.length} civic records across Houston jurisdictions and local agencies`}</title>
              <circle
                cx="60"
                cy="60"
                r={RADIUS}
                fill="none"
                stroke="var(--border)"
                strokeWidth="14"
              />
              {donutSegments.map((seg) => (
                <circle
                  key={seg.jurisdiction}
                  cx="60"
                  cy="60"
                  r={RADIUS}
                  fill="none"
                  stroke={seg.colorVar}
                  strokeWidth={filter.jurisdiction === seg.jurisdiction ? '17' : '14'}
                  strokeDasharray={seg.dasharray}
                  strokeDashoffset={seg.dashoffset}
                  transform="rotate(-90 60 60)"
                  opacity={
                    filter.jurisdiction === 'all' || filter.jurisdiction === seg.jurisdiction
                      ? 1
                      : 0.35
                  }
                />
              ))}
              <text x="60" y="57" textAnchor="middle" className="viz-donut-num">
                {items.length}
              </text>
              <text x="60" y="72" textAnchor="middle" className="viz-donut-caption">
                CITED
              </text>
            </svg>

            <ul className="viz-legend-list" role="list">
              {metrics.map((m) => (
                <li key={m.jurisdiction}>
                  <button
                    type="button"
                    className="viz-legend-btn"
                    aria-pressed={filter.jurisdiction === m.jurisdiction}
                    onClick={() => toggleJurisdiction(m.jurisdiction)}
                  >
                    <span
                      className="viz-dot"
                      style={{ backgroundColor: m.colorVar }}
                      aria-hidden="true"
                    />
                    <span className="viz-legend-label">{m.label}</span>
                    <span className="viz-legend-count">{m.count}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Card 3: Civic Actionability Pipeline + Local Agencies */}
        <div className="viz-card">
          <div className="viz-card-head">
            <span className="viz-card-title">
              <GitBranch size={15} aria-hidden="true" />
              Policy Stage Pipeline
            </span>
            <span className="viz-card-sub">Tap a stage</span>
          </div>

          <div className="viz-stage-grid" role="group" aria-label="Filter by policy stage">
            {stageCounts.map((st) => (
              <button
                key={st.value}
                type="button"
                className="viz-stage-tile"
                aria-pressed={filter.stage === st.value}
                onClick={() => toggleStage(st.value)}
              >
                <span className="viz-stage-step">0{st.step}</span>
                <span className="viz-stage-num">{st.count}</span>
                <span className="viz-stage-name">{st.shortLabel}</span>
              </button>
            ))}
          </div>

          {localAgencies.length > 0 && (
            <div className="viz-agency-strip">
              <span className="viz-agency-heading">Local Agencies &amp; MUDs</span>
              <div className="viz-agency-chips" role="group" aria-label="Filter by Houston local public agency">
                {localAgencies.map((ag) => (
                  <button
                    key={ag.agency}
                    type="button"
                    className="viz-agency-chip"
                    aria-pressed={filter.agency === ag.agency}
                    onClick={() => toggleAgency(ag.agency)}
                  >
                    <span>{ag.agency.replace(/\s*\([^)]*\)/, '')}</span>
                    <span className="viz-chip-meta">
                      {ag.dollars > 0 ? formatUsd(ag.dollars) : `${ag.count}`}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
