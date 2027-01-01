import { AlertTriangle, Calendar, DollarSign, ExternalLink, ShieldCheck } from 'lucide-react';
import {
  formatExactUsd,
  formatIsoDate,
  formatTimestamp,
  getCategoryLabel,
  getJurisdictionLabel,
  PARSE_STATUS_LABELS,
} from '../lib/data';
import type { PulseItem } from '../types/civic';

interface ItemDetailProps {
  item: PulseItem;
}

function getDisplayHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function ItemDetail({ item }: ItemDetailProps) {
  const exactMoney = formatExactUsd(item.dollarAmount);
  const parseMeta = PARSE_STATUS_LABELS[item.parseStatus];
  const primaryCitation = item.citations[0];

  return (
    <article id="item-summary-section" className="card-panel" aria-labelledby="selected-item-heading">
      <div className="detail-header">
        <div className="card-meta-row">
          <span className="ref-code">{item.officialRef}</span>
          <span className={`badge badge--${item.jurisdiction}`}>
            {getJurisdictionLabel(item.jurisdiction)}
          </span>
          <span className="badge badge--neutral">{getCategoryLabel(item.category)}</span>
          <span className="badge badge--neutral">
            <ShieldCheck size={13} aria-hidden="true" />
            {parseMeta.label}
          </span>
        </div>

        <h2 id="selected-item-heading" tabIndex={-1} className="detail-title">
          {item.title}
        </h2>

        <div className="detail-meta-grid">
          <span className="detail-meta-item">
            <Calendar size={15} aria-hidden="true" />
            Action date: <strong>{formatIsoDate(item.actionDate)}</strong>
          </span>
          <span className="detail-meta-item">
            Status: <strong>{item.status}</strong>
          </span>
        </div>

        {exactMoney && (
          <div className="dollar-callout">
            <span className="detail-meta-item">
              <DollarSign size={16} aria-hidden="true" />
              Source-cited funding amount
            </span>
            <span className="dollar-callout-amount">{exactMoney}</span>
          </div>
        )}
      </div>

      {item.isExcerptFallback && primaryCitation && (
        <div className="pdf-fallback-banner" role="note">
          <strong>
            <AlertTriangle size={16} aria-hidden="true" />
            PDF excerpt — verify in official agenda
          </strong>
          <span>
            The City of Houston publishes agendas as PDFs without a JSON API. Rather than
            paraphrasing noisy PDF text, Houston Civic Pulse displays the verbatim agenda caption
            below.{' '}
            <a
              href={primaryCitation.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open official agenda PDF ({getDisplayHost(primaryCitation.sourceUrl)})
            </a>
          </span>
        </div>
      )}

      <div className="detail-section">
        <h3>Plain-English Summary</h3>
        <p className="summary-prose">{item.summary}</p>
      </div>

      <div className="detail-section">
        <h3>Key Takeaways</h3>
        <ul className="impact-list">
          {item.impactBullets.map((bullet, index) => (
            <li key={index}>{bullet}</li>
          ))}
        </ul>
      </div>

      <div className="detail-section">
        <h3>Verbatim Source Citations ({item.citations.length})</h3>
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
                Verify on {getDisplayHost(citation.sourceUrl)}
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            </div>
          </div>
        ))}
      </div>
    </article>
  );
}
