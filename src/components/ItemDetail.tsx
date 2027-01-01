import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Building2,
  Calendar,
  CheckCircle2,
  DollarSign,
  ExternalLink,
  FileSearch,
  ShieldCheck,
} from 'lucide-react';
import { AskDocumentPanel } from './AskDocumentPanel';
import {
  formatExactUsd,
  formatIsoDate,
  formatTimestamp,
  getCategoryLabel,
  getJurisdictionLabel,
  getTopicLabel,
  PARSE_STATUS_LABELS,
  STAGE_OPTIONS,
} from '../lib/data';
import type { PulseItem } from '../types/civic';

interface ItemDetailProps {
  item: PulseItem;
  onTakeAction?: () => void;
}

function getDisplayHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function ItemDetail({ item, onTakeAction }: ItemDetailProps) {
  const exactMoney = formatExactUsd(item.dollarAmount);
  const parseMeta = PARSE_STATUS_LABELS[item.parseStatus];
  const primaryCitation = item.citations[0];
  const activeStep = STAGE_OPTIONS.find((s) => s.value === item.stage)?.step ?? 1;

  return (
    <article id="item-summary-section" className="card-panel" aria-labelledby="selected-item-heading">
      <div className="detail-header">
        <div className="card-meta-row">
          <span className={`badge badge--${item.jurisdiction}`}>
            {getTopicLabel(item.topic)}
          </span>
          <span className="badge badge--neutral">{getJurisdictionLabel(item.jurisdiction)}</span>
          <span className="badge badge--neutral">{getCategoryLabel(item.category)}</span>
          <span className="ref-code">{item.officialRef}</span>
        </div>

        <h2 id="selected-item-heading" tabIndex={-1} className="detail-title">
          {item.title}
        </h2>

        {/* Visual KPI Tiles */}
        <div className="detail-kpi-grid">
          <div className={`detail-kpi-tile ${exactMoney ? 'detail-kpi-tile--money' : ''}`}>
            <span className="detail-kpi-label">
              <DollarSign size={13} aria-hidden="true" />
              Funding Impact
            </span>
            <span className="detail-kpi-value">{exactMoney ?? 'Policy / Non-monetary'}</span>
          </div>

          <div className="detail-kpi-tile">
            <span className="detail-kpi-label">
              <Building2 size={13} aria-hidden="true" />
              Governing Body
            </span>
            <span className="detail-kpi-value">{item.agency}</span>
          </div>

          <div className="detail-kpi-tile">
            <span className="detail-kpi-label">
              <Calendar size={13} aria-hidden="true" />
              Action Date
            </span>
            <span className="detail-kpi-value">{formatIsoDate(item.actionDate)}</span>
          </div>

          <div className="detail-kpi-tile">
            <span className="detail-kpi-label">
              <ShieldCheck size={13} aria-hidden="true" />
              Record Source
            </span>
            <span className="detail-kpi-value">{parseMeta.label}</span>
          </div>
        </div>

        {/* Visual 4-Step Policy Stage Stepper */}
        <div className="stage-stepper" aria-label={`Policy stage: ${item.status}`}>
          {STAGE_OPTIONS.map((st) => {
            const state =
              st.step < activeStep ? 'done' : st.step === activeStep ? 'current' : 'upcoming';
            return (
              <div key={st.value} className={`stage-step stage-step--${state}`}>
                <span className="stage-dot" aria-hidden="true">
                  {state === 'done' || state === 'current' ? (
                    <CheckCircle2 size={13} />
                  ) : (
                    st.step
                  )}
                </span>
                <span className="stage-step-label">{st.shortLabel}</span>
              </div>
            );
          })}
        </div>
      </div>

      {item.isExcerptFallback && primaryCitation && (
        <div className="pdf-fallback-banner" role="note">
          <strong>
            <AlertTriangle size={16} aria-hidden="true" />
            PDF excerpt — verify in official agenda
          </strong>
          <span>
            Verbatim agenda caption extracted directly from the official public PDF.{' '}
            <a href={primaryCitation.sourceUrl} target="_blank" rel="noopener noreferrer">
              Open official PDF ({getDisplayHost(primaryCitation.sourceUrl)})
            </a>
          </span>
        </div>
      )}

      <div className="detail-section">
        <h3>Key Takeaways</h3>
        <ul className="impact-list">
          {item.impactBullets.map((bullet, index) => (
            <li key={index}>{bullet}</li>
          ))}
        </ul>
      </div>

      <div className="detail-section">
        <h3>Plain-English Summary</h3>
        <p className="summary-prose">{item.summary}</p>
      </div>

      {item.glossary && item.glossary.length > 0 && (
        <div className="detail-section">
          <h3>
            <BookOpen size={14} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 5 }} />
            Civic Terms Explained
          </h3>
          <dl className="glossary-list">
            {item.glossary.map((entry) => (
              <div key={entry.term} className="glossary-item">
                <dt className="glossary-term">{entry.term}</dt>
                <dd className="glossary-def">{entry.definition}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      <div className="detail-section">
        <AskDocumentPanel item={item} />
      </div>

      <div className="detail-section">
        <div className="citation-header-row">
          <h3>Official Source Proof ({item.citations.length})</h3>
          {primaryCitation && (
            <a
              href={primaryCitation.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="source-link"
            >
              Open on {getDisplayHost(primaryCitation.sourceUrl)}
              <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
        </div>

        <details className="citation-disclosure" open={item.isExcerptFallback}>
          <summary className="citation-disclosure-summary">
            <FileSearch size={15} aria-hidden="true" />
            <span>
              Read verbatim quote from official record ({primaryCitation?.sectionRef ?? item.officialRef})
            </span>
          </summary>

          <div className="citation-disclosure-body">
            {item.citations.map((citation, idx) => (
              <div key={idx} className="citation-card">
                <blockquote className="citation-quote">“{citation.quoteSpan}”</blockquote>
                <div className="citation-meta">
                  <span className="citation-anchor">
                    {citation.sectionRef} · Fetched {formatTimestamp(citation.fetchedAt)}
                  </span>
                  <a
                    href={citation.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="source-link"
                  >
                    Verify official record
                    <ExternalLink size={14} aria-hidden="true" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        </details>
      </div>

      {onTakeAction && (
        <div className="take-action-cta-wrap">
          <button type="button" className="btn-primary take-action-cta" onClick={onTakeAction}>
            <span>Take Action: Email Your Representative</span>
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </article>
  );
}
