import { useId, useState, type FormEvent } from 'react';
import { MapPin, Building2 } from 'lucide-react';
import type { CityAdapter } from '../adapters/types';
import {
  hasLiveLookupConfigured,
  lookupRepresentatives,
  resolveSamplePreset,
  type RepresentativeLookupResult,
} from '../lib/representatives';
import type { Official, RosterFile, SampleAddressPreset } from '../types/civic';

interface RepLookupProps {
  roster: RosterFile;
  adapter: CityAdapter;
  lookupResult: RepresentativeLookupResult;
  selectedOfficialId: string | null;
  onLookupChange: (result: RepresentativeLookupResult, activePresetId: string | null) => void;
  onSelectOfficial: (official: Official) => void;
  activePresetId: string | null;
}

const LEVEL_BADGE_LABEL: Record<Official['level'], string> = {
  city: 'City',
  county: 'County',
  state: 'TX State',
  federal: 'Federal',
};

export function RepLookup({
  roster,
  adapter,
  lookupResult,
  selectedOfficialId,
  onLookupChange,
  onSelectOfficial,
  activePresetId,
}: RepLookupProps) {
  const inputId = useId();
  const hintId = useId();
  const [addressQuery, setAddressQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const hasLiveKey = hasLiveLookupConfigured();

  const handlePresetClick = (preset: SampleAddressPreset) => {
    setErrorMsg(null);
    setAddressQuery(preset.address);
    const result = resolveSamplePreset(preset, roster, adapter);
    onLookupChange(result, preset.id);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!addressQuery.trim()) return;
    setErrorMsg(null);
    setIsSearching(true);
    try {
      const currentPreset = roster.sampleAddresses.find((p) => p.id === activePresetId);
      const result = await lookupRepresentatives(
        addressQuery,
        roster,
        adapter,
        currentPreset?.districts.cityDistrict,
        currentPreset?.districts.countyPrecinct
      );
      onLookupChange(result, null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to resolve address.');
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <section id="rep-lookup-section" className="card-panel" aria-labelledby="rep-lookup-heading">
      <div className="panel-header-row">
        <h2 id="rep-lookup-heading" className="panel-title">
          <MapPin size={18} aria-hidden="true" />
          Find Your Representatives
        </h2>
        <span className="badge badge--neutral">
          {lookupResult.mode === 'live-proxy'
            ? 'Live Secure Proxy + Local Roster'
            : lookupResult.mode === 'live-geocodio'
            ? 'Live Geocodio + Local Roster'
            : lookupResult.mode === 'cached-lookup'
            ? 'Cached District Match (0 API Calls)'
            : 'Sample District Mode ($0 Static)'}
        </span>
      </div>

      <p className="field-hint" style={{ marginBottom: '0.75rem' }}>
        {lookupResult.note}
      </p>

      <div className="preset-grid" role="group" aria-label="Sample Houston neighborhoods">
        {roster.sampleAddresses.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="preset-btn"
            aria-pressed={activePresetId === preset.id}
            onClick={() => handlePresetClick(preset)}
          >
            <span className="preset-name">{preset.label}</span>
            <span className="preset-sub">{preset.neighborhood} · {preset.zip}</span>
          </button>
        ))}
      </div>

      <form className="address-form" onSubmit={handleSubmit}>
        <div className="address-form-field">
          <label htmlFor={inputId} className="field-label">
            Houston street address or ZIP code
          </label>
          <span id={hintId} className="field-hint">
            {hasLiveKey
              ? 'Geocodio API key detected — resolves live Congressional & Texas Legislative districts.'
              : 'Try a sample ZIP (77030, 77008, 77002, 77079) or add VITE_GEOCODIO_API_KEY for any address.'}
          </span>
          <input
            id={inputId}
            type="text"
            className="text-input"
            aria-describedby={hintId}
            autoComplete="street-address"
            value={addressQuery}
            onChange={(e) => setAddressQuery(e.target.value)}
            placeholder={adapter.defaultSampleAddress}
          />
        </div>
        <button type="submit" className="btn-secondary" disabled={isSearching}>
          {isSearching ? 'Looking up…' : 'Match districts'}
        </button>
      </form>

      {errorMsg && (
        <div role="alert" className="error-banner">
          {errorMsg}
        </div>
      )}

      <div style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
        <Building2 size={14} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 5 }} />
        Matched area: <strong>{lookupResult.resolvedLabel}</strong> — select an official to
        personalize your email draft:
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
    </section>
  );
}
