import { AlertTriangle, Calendar, ChevronRight, FileCheck2 } from 'lucide-react';
import {
  formatIsoDate,
  formatUsd,
  getCategoryLabel,
  getJurisdictionLabel,
  PARSE_STATUS_LABELS,
} from '../lib/data';
import type { PulseItem } from '../types/civic';

interface ItemCardProps {
  item: PulseItem;
  isSelected: boolean;
  onSelect: (item: PulseItem) => void;
}

export function ItemCard({ item, isSelected, onSelect }: ItemCardProps) {
  const formattedMoney = formatUsd(item.dollarAmount);
  const parseMeta = PARSE_STATUS_LABELS[item.parseStatus];

  return (
    <li>
      <button
        type="button"
        className="item-card-btn"
        aria-current={isSelected ? 'true' : undefined}
        onClick={() => onSelect(item)}
      >
        <div className="card-meta-row">
          <span className="ref-code">{item.officialRef}</span>
          <span className={`badge badge--${item.jurisdiction}`}>
            {getJurisdictionLabel(item.jurisdiction)}
          </span>
          <span className="badge badge--neutral">{getCategoryLabel(item.category)}</span>
          {formattedMoney && <span className="badge badge--money">{formattedMoney}</span>}
          {item.isExcerptFallback && (
            <span className="badge badge--pdf-warning">
              <AlertTriangle size={13} aria-hidden="true" />
              PDF excerpt
            </span>
          )}
        </div>

        <h3 className="card-title">{item.title}</h3>

        <div className="card-footer-row">
          <span>
            <Calendar size={13} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 4 }} />
            {formatIsoDate(item.actionDate)} · {item.status}
          </span>
          <span className="card-footer-right">
            <span>
              <FileCheck2 size={13} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 4 }} />
              {parseMeta.label}
            </span>
            <ChevronRight size={16} aria-hidden="true" className="mobile-card-chevron" />
          </span>
        </div>
      </button>
    </li>
  );
}
