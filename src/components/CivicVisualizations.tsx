import { BarChart3, DollarSign, GitBranch, RotateCcw } from 'lucide-react';
import {
  aggregateByTopic,
  aggregateLocalAgencies,
  formatUsd,
  STAGE_OPTIONS,
  type PulseFilterState,
} from '../lib/data';
import type { CivicStage, CivicTopic, PulseItem } from '../types/civic';

interface CivicVisualizationsProps {
  items: PulseItem[];
  filter: PulseFilterState;
  onChangeFilter: (next: PulseFilterState) => void;
}

export function CivicVisualizations({
  items,
  filter,
  onChangeFilter,
}: CivicVisualizationsProps) {
  const topicMetrics = aggregateByTopic(items);
  const localAgencies = aggregateLocalAgencies(items);
  const totalDollars = topicMetrics.reduce((sum, m) => sum + m.dollars, 0);

  const sortedByImpact = [...topicMetrics]
    .filter((m) => m.count > 0)
    .sort((a, b) => b.dollars - a.dollars || b.count - a.count);
  const maxDollars = sortedByImpact[0]?.dollars || 1;

  const stageCounts = STAGE_OPTIONS.map((stage) => ({
    ...stage,
    count: items.filter((i) => i.stage === stage.value).length,
  }));

  const hasActiveVizFilter =
    filter.topic !== 'all' || filter.stage !== 'all' || filter.agency !== 'all';

  const toggleTopic = (topic: CivicTopic) => {
    onChangeFilter({
      ...filter,
      topic: filter.topic === topic ? 'all' : topic,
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
          At-a-Glance Overview — Tap Any Bar, Stage, or Agency to Filter
        </h2>
        {hasActiveVizFilter && (
          <button
            type="button"
            className="viz-reset-btn"
            onClick={() =>
              onChangeFilter({
                ...filter,
                topic: 'all',
                stage: 'all',
                agency: 'all',
                jurisdiction: 'all',
              })
            }
          >
            <RotateCcw size={13} aria-hidden="true" />
            Clear chart filter
          </button>
        )}
      </div>

      <div className="viz-grid viz-grid--two">
        {/* Card 1: Public Funding & Activity by Resident Topic */}
        <div className="viz-card">
          <div className="viz-card-head">
            <span className="viz-card-title">
              <DollarSign size={15} aria-hidden="true" />
              Funding &amp; Items by Topic
            </span>
            <span className="viz-kpi-big">{formatUsd(totalDollars) ?? '$0'}</span>
          </div>

          <ul className="viz-bar-list" role="list">
            {sortedByImpact.map((m) => {
              const barPct =
                m.dollars > 0 ? Math.max(8, Math.round((m.dollars / maxDollars) * 100)) : 5;
              const isSelected = filter.topic === m.topic;
              return (
                <li key={m.topic}>
                  <button
                    type="button"
                    className="viz-bar-btn"
                    aria-pressed={isSelected}
                    onClick={() => toggleTopic(m.topic)}
                  >
                    <span className="viz-bar-meta">
                      <span className="viz-bar-label">
                        {m.label} <span className="viz-bar-share">({m.count})</span>
                      </span>
                      <span className="viz-bar-val">
                        {m.dollars > 0 ? formatUsd(m.dollars) : 'Policy'}
                      </span>
                    </span>
                    <span className="viz-bar-track" aria-hidden="true">
                      <span
                        className="viz-bar-fill"
                        style={{ width: `${barPct}%`, backgroundColor: m.colorVar }}
                      />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Card 2: Actionability Pipeline + Local Agencies & Special Districts */}
        <div className="viz-card">
          <div className="viz-card-head">
            <span className="viz-card-title">
              <GitBranch size={15} aria-hidden="true" />
              Action Pipeline &amp; Local Agencies
            </span>
            <span className="viz-card-sub">{items.length} verified records</span>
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
              <span className="viz-agency-heading">
                Houston Agencies, Colleges, Safety &amp; MUDs
              </span>
              <div
                className="viz-agency-chips"
                role="group"
                aria-label="Filter by Houston local public agency"
              >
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
