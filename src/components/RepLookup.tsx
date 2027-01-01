import { Building2, Droplets, ExternalLink, MapPin } from 'lucide-react';
import type { RepresentativeLookupResult } from '../lib/representatives';
import type { Official } from '../types/civic';

interface RepLookupProps {
  lookupResult: RepresentativeLookupResult;
  selectedOfficialId: string | null;
  onSelectOfficial: (official: Official) => void;
  onOpenAreaDialog: () => void;
}

const LEVEL_BADGE_LABEL: Record<Official['level'], string> = {
  city: 'City',
  county: 'County',
  state: 'TX State',
  federal: 'Federal',
};

export function RepLookup({
  lookupResult,
  selectedOfficialId,
  onSelectOfficial,
  onOpenAreaDialog,
}: RepLookupProps) {
  return (
    <section id="rep-lookup-section" className="card-panel" aria-labelledby="rep-lookup-heading">
      <div className="panel-header-row">
        <h2 id="rep-lookup-heading" className="panel-title">
          <MapPin size={18} aria-hidden="true" />
          Choose Who to Contact
        </h2>
        <button type="button" className="btn-secondary btn-compact" onClick={onOpenAreaDialog}>
          Change address
        </button>
      </div>

      <div className="saved-area-summary">
        <Building2 size={14} aria-hidden="true" />
        <span>
          Matched for <strong>{lookupResult.resolvedLabel}</strong>
        </span>
      </div>

      <ul className="officials-list">
        {lookupResult.officials.map((official) => (
          <li key={official.id}>
            <button
              type="button"
              className="official-btn"
              aria-pressed={selectedOfficialId === official.id}
              onClick={() => onSelectOfficial(official)}
            >
              <span className="official-top">
                <span className="official-name">{official.name}</span>
                <span className="badge badge--neutral">{LEVEL_BADGE_LABEL[official.level]}</span>
              </span>
              <span className="official-office">{official.office}</span>
              <span className="official-email">
                {official.email ? official.email : 'Official web contact form'}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className="mud-callout" role="note" aria-label="Municipal Utility District lookup guide">
        <div className="mud-callout-head">
          <Droplets size={16} aria-hidden="true" />
          <strong>Live in a MUD (Municipal Utility District)?</strong>
        </div>
        <p className="mud-callout-text">
          Over 300 Harris County MUDs manage local water, sewer, drainage, and separate MUD property
          tax rates. Look up your exact MUD board and tax rate:
        </p>
        <div className="mud-links-row">
          <a
            href="https://www.tceq.texas.gov/gis/water-districts-map-viewer"
            target="_blank"
            rel="noopener noreferrer"
            className="mud-link-btn"
          >
            <span>TCEQ Water Districts Map</span>
            <ExternalLink size={13} aria-hidden="true" />
          </a>
          <a
            href="https://hcad.org/property-search/property-search/"
            target="_blank"
            rel="noopener noreferrer"
            className="mud-link-btn"
          >
            <span>HCAD Property Taxing MUDs</span>
            <ExternalLink size={13} aria-hidden="true" />
          </a>
        </div>
      </div>
    </section>
  );
}
