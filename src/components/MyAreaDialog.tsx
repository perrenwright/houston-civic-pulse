import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { MapPin, X } from 'lucide-react';
import type { CityAdapter } from '../adapters/types';
import {
  hasLiveLookupConfigured,
  lookupRepresentatives,
  resolveSamplePreset,
  type RepresentativeLookupResult,
} from '../lib/representatives';
import type { RosterFile, SampleAddressPreset } from '../types/civic';

interface MyAreaDialogProps {
  open: boolean;
  onClose: () => void;
  roster: RosterFile;
  adapter: CityAdapter;
  activePresetId: string | null;
  onResolved: (result: RepresentativeLookupResult, presetId: string | null, savedInput: string) => void;
}

export function MyAreaDialog({
  open,
  onClose,
  roster,
  adapter,
  activePresetId,
  onResolved,
}: MyAreaDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputId = useId();
  const hintId = useId();
  const [addressQuery, setAddressQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const hasLive = hasLiveLookupConfigured();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handlePresetClick = (preset: SampleAddressPreset) => {
    setErrorMsg(null);
    const result = resolveSamplePreset(preset, roster, adapter);
    onResolved(result, preset.id, preset.address);
    onClose();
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
      onResolved(result, null, addressQuery.trim());
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to resolve address.');
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="area-dialog"
      aria-labelledby="area-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="area-dialog-inner">
        <div className="area-dialog-header">
          <h2 id="area-dialog-title" className="panel-title">
            <MapPin size={18} aria-hidden="true" />
            Set Your Houston Area
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close area selector"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <p className="field-hint" style={{ marginBottom: '0.85rem' }}>
          Saved privately in your browser so every civic item automatically targets your City
          Council Member, County Commissioner, Texas legislators, and U.S. Representative.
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
              <span className="preset-sub">
                {preset.neighborhood} · {preset.zip}
              </span>
            </button>
          ))}
        </div>

        <form className="address-form" onSubmit={handleSubmit}>
          <div className="address-form-field">
            <label htmlFor={inputId} className="field-label">
              Or enter your Houston street address / ZIP
            </label>
            <span id={hintId} className="field-hint">
              {hasLive
                ? 'Live address match active via secure Houston edge proxy.'
                : 'Enter a sample ZIP (77030, 77008, 77002, 77079) or neighborhood.'}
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
          <button type="submit" className="btn-primary" disabled={isSearching}>
            {isSearching ? 'Matching…' : 'Save area'}
          </button>
        </form>

        {errorMsg && (
          <div role="alert" className="error-banner" style={{ marginBottom: 0 }}>
            {errorMsg}
          </div>
        )}
      </div>
    </dialog>
  );
}
