import { useId, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, Mail } from 'lucide-react';
import { generateEmailDraft } from '../lib/emailDraft';
import type { Official, PulseItem, Stance } from '../types/civic';

interface EmailDraftPanelProps {
  item: PulseItem;
  official: Official;
  defaultZip?: string;
}

const STANCE_OPTIONS: { value: Stance; label: string }[] = [
  { value: 'support', label: 'Support' },
  { value: 'oppose', label: 'Oppose' },
  { value: 'question', label: 'Ask a Question' },
];

export function EmailDraftPanel({ item, official, defaultZip = '' }: EmailDraftPanelProps) {
  const nameId = useId();
  const zipId = useId();
  const [stance, setStance] = useState<Stance>('question');
  const [constituentName, setConstituentName] = useState('');
  const [constituentZip, setConstituentZip] = useState(defaultZip);
  const [copied, setCopied] = useState(false);

  const draft = useMemo(
    () =>
      generateEmailDraft({
        item,
        official,
        stance,
        constituentName,
        constituentZip: constituentZip || defaultZip,
      }),
    [item, official, stance, constituentName, constituentZip, defaultZip]
  );

  const handleCopy = async () => {
    const fullText = `To: ${official.email ?? official.sourceUrl}\nSubject: ${draft.subject}\n\n${draft.body}`;
    try {
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback for restricted clipboard permissions
      const textarea = document.createElement('textarea');
      textarea.value = fullText;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <section id="email-draft-section" className="card-panel" aria-labelledby="email-draft-heading">
      <div className="panel-header-row">
        <h2 id="email-draft-heading" className="panel-title">
          <Mail size={18} aria-hidden="true" />
          One-Click Constituent Draft
        </h2>
        <span className="badge badge--neutral">Private · Sent from your email app</span>
      </div>

      <p className="field-hint" style={{ marginBottom: '0.75rem' }}>
        Addressing <strong>{official.name}</strong> ({official.office}) regarding{' '}
        <strong>{item.officialRef}</strong>. Nothing you type leaves your browser.
      </p>

      <div className="stance-row" role="group" aria-label="Choose your stance">
        {STANCE_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            className="stance-btn"
            data-stance={opt.value}
            aria-pressed={stance === opt.value}
            onClick={() => setStance(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div className="draft-inputs-row">
        <div className="address-form-field">
          <label htmlFor={nameId} className="field-label">
            Your name (optional)
          </label>
          <input
            id={nameId}
            type="text"
            className="text-input"
            autoComplete="name"
            value={constituentName}
            onChange={(e) => setConstituentName(e.target.value)}
            placeholder="Alex Rivera"
          />
        </div>

        <div className="address-form-field">
          <label htmlFor={zipId} className="field-label">
            ZIP code (optional)
          </label>
          <input
            id={zipId}
            type="text"
            inputMode="numeric"
            className="text-input"
            autoComplete="postal-code"
            maxLength={10}
            value={constituentZip}
            onChange={(e) => setConstituentZip(e.target.value)}
            placeholder={defaultZip || '77030'}
          />
        </div>
      </div>

      <div className="draft-preview" aria-label="Generated email draft preview">
        <div className="draft-subject">
          <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>Subject: </span>
          {draft.subject}
        </div>
        <pre className="draft-body">{draft.body}</pre>
      </div>

      <div className="draft-actions">
        {official.email ? (
          <a href={draft.mailtoUrl} className="btn-primary">
            <Mail size={16} aria-hidden="true" />
            <span>Open in Email App</span>
          </a>
        ) : (
          <a
            href={official.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-primary"
          >
            <ExternalLink size={16} aria-hidden="true" />
            <span>Open Official Contact Form</span>
          </a>
        )}

        <button type="button" className="btn-secondary" onClick={handleCopy}>
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          <span>{copied ? 'Copied Draft' : 'Copy Draft'}</span>
        </button>

        {official.email && (
          <span className="draft-recipient-note">To: {official.email}</span>
        )}

        <span className="status-inline" role="status" aria-live="polite">
          {copied ? 'Copied subject & message to clipboard.' : ''}
        </span>
      </div>
    </section>
  );
}
