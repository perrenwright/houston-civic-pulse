import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, Landmark, Mail, MapPin, Moon, ShieldCheck, Sun } from 'lucide-react';
import { houstonAdapter } from './adapters/houston';
import { CivicVisualizations } from './components/CivicVisualizations';
import { EmailDraftPanel } from './components/EmailDraftPanel';
import { FilterBar } from './components/FilterBar';
import { ItemCard } from './components/ItemCard';
import { ItemDetail } from './components/ItemDetail';
import { MyAreaDialog } from './components/MyAreaDialog';
import { RepLookup } from './components/RepLookup';
import {
  filterPulseItems,
  formatTimestamp,
  formatUsd,
  type PulseFilterState,
} from './lib/data';
import {
  lookupRepresentatives,
  resolveSamplePreset,
  type RepresentativeLookupResult,
} from './lib/representatives';
import type { Official, PulseItem, PulseSnapshot, RosterFile } from './types/civic';

const ACTIVE_ADAPTER = houstonAdapter;
const SAVED_AREA_STORAGE_KEY = 'hcp:my_area:v1';

const INITIAL_FILTER: PulseFilterState = {
  topic: 'all',
  category: 'all',
  jurisdiction: 'all',
  stage: 'all',
  agency: 'all',
  query: '',
};

type DetailTab = 'understand' | 'action';

interface SavedAreaPref {
  presetId: string | null;
  addressInput: string;
}

function readSavedArea(): SavedAreaPref | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(SAVED_AREA_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SavedAreaPref) : null;
  } catch {
    return null;
  }
}

function writeSavedArea(pref: SavedAreaPref): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(SAVED_AREA_STORAGE_KEY, JSON.stringify(pref));
  } catch {
    // Ignore storage errors
  }
}

function pickBestOfficialForItem(item: PulseItem, officials: Official[]): Official | null {
  if (officials.length === 0) return null;
  const targetLevel: Official['level'] =
    item.jurisdiction === 'houston'
      ? 'city'
      : item.jurisdiction === 'harris-county' || item.jurisdiction === 'local-agency'
      ? 'county'
      : item.jurisdiction === 'texas'
      ? 'state'
      : 'federal';

  const exactLevel = officials.filter((o) => o.level === targetLevel);
  const districtSpecific = exactLevel.find(
    (o) => !['citywide', 'countywide'].includes(o.district.toLowerCase())
  );
  return districtSpecific ?? exactLevel[0] ?? officials[0] ?? null;
}

function getSystemIsDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function getCurrentRenderedScheme(): 'light' | 'dark' {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  const content = meta?.content;
  if (content === 'light' || content === 'dark') return content;
  return getSystemIsDark() ? 'dark' : 'light';
}

export function App() {
  const [snapshot, setSnapshot] = useState<PulseSnapshot | null>(null);
  const [roster, setRoster] = useState<RosterFile | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [filter, setFilter] = useState<PulseFilterState>(INITIAL_FILTER);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>('understand');

  const [areaDialogOpen, setAreaDialogOpen] = useState(false);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<RepresentativeLookupResult | null>(null);
  const [selectedOfficialId, setSelectedOfficialId] = useState<string | null>(null);

  const [renderedScheme, setRenderedScheme] = useState<'light' | 'dark'>(() =>
    typeof document !== 'undefined' ? getCurrentRenderedScheme() : 'light'
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const syncScheme = () => setRenderedScheme(getCurrentRenderedScheme());
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'color-scheme') {
        const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
        if (meta) {
          meta.content = e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'light dark';
        }
        syncScheme();
      }
    };
    mq.addEventListener('change', syncScheme);
    window.addEventListener('storage', handleStorage);
    return () => {
      mq.removeEventListener('change', syncScheme);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const handleToggleColorScheme = () => {
    const current = getCurrentRenderedScheme();
    const target: 'light' | 'dark' = current === 'dark' ? 'light' : 'dark';
    const systemPref: 'light' | 'dark' = getSystemIsDark() ? 'dark' : 'light';
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');

    try {
      if (target === systemPref) {
        localStorage.removeItem('color-scheme');
        if (meta) meta.content = 'light dark';
      } else {
        localStorage.setItem('color-scheme', target);
        if (meta) meta.content = target;
      }
    } catch {
      if (meta) meta.content = target;
    }
    setRenderedScheme(target);
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([ACTIVE_ADAPTER.loadSnapshot(), ACTIVE_ADAPTER.loadRoster()])
      .then(async ([snap, rost]) => {
        if (cancelled) return;
        setSnapshot(snap);
        setRoster(rost);

        const hashMatch = window.location.hash.match(/^#item=(.+)$/);
        const hashItemId = hashMatch?.[1] ? decodeURIComponent(hashMatch[1]) : null;
        const hashItem = hashItemId ? snap.items.find((i) => i.id === hashItemId) : null;
        const initialItem = hashItem ?? snap.items[0] ?? null;

        if (initialItem) {
          setSelectedItemId(initialItem.id);
          if (hashItem) {
            setMobileDetailOpen(true);
          }
        }

        // Restore saved Houston area from localStorage if available
        const saved = readSavedArea();
        const savedPreset = saved?.presetId
          ? rost.sampleAddresses.find((p) => p.id === saved.presetId)
          : null;

        let initialLookup: RepresentativeLookupResult | null = null;
        if (savedPreset) {
          setActivePresetId(savedPreset.id);
          initialLookup = resolveSamplePreset(savedPreset, rost, ACTIVE_ADAPTER);
        } else if (saved?.addressInput) {
          try {
            initialLookup = await lookupRepresentatives(saved.addressInput, rost, ACTIVE_ADAPTER);
          } catch {
            initialLookup = null;
          }
        }

        if (!initialLookup && rost.sampleAddresses[0]) {
          setActivePresetId(rost.sampleAddresses[0].id);
          initialLookup = resolveSamplePreset(rost.sampleAddresses[0], rost, ACTIVE_ADAPTER);
        }

        if (!cancelled && initialLookup) {
          setLookupResult(initialLookup);
          if (initialItem) {
            const best = pickBestOfficialForItem(initialItem, initialLookup.officials);
            setSelectedOfficialId(best?.id ?? null);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load civic data.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredItems = useMemo(() => {
    if (!snapshot) return [];
    return filterPulseItems(snapshot.items, filter);
  }, [snapshot, filter]);

  const selectedItem = useMemo(() => {
    if (filteredItems.length === 0) return null;
    return filteredItems.find((i) => i.id === selectedItemId) ?? filteredItems[0] ?? null;
  }, [filteredItems, selectedItemId]);

  const selectedOfficial = useMemo(() => {
    if (!lookupResult || lookupResult.officials.length === 0) return null;
    return (
      lookupResult.officials.find((o) => o.id === selectedOfficialId) ??
      (selectedItem ? pickBestOfficialForItem(selectedItem, lookupResult.officials) : null) ??
      lookupResult.officials[0] ??
      null
    );
  }, [lookupResult, selectedOfficialId, selectedItem]);

  const totalVisibleDollars = useMemo(() => {
    const sum = filteredItems.reduce((acc, item) => acc + (item.dollarAmount ?? 0), 0);
    return sum > 0 ? formatUsd(sum) : '$0';
  }, [filteredItems]);

  const uniqueAgencyCount = useMemo(() => {
    if (!snapshot) return 0;
    return new Set(snapshot.items.map((i) => i.agency)).size;
  }, [snapshot]);

  useEffect(() => {
    const onHashChange = () => {
      const hashMatch = window.location.hash.match(/^#item=(.+)$/);
      if (hashMatch?.[1]) {
        const id = decodeURIComponent(hashMatch[1]);
        setSelectedItemId(id);
        setMobileDetailOpen(true);
      } else if (!window.location.hash) {
        setMobileDetailOpen(false);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const handleSelectItem = (item: PulseItem) => {
    setSelectedItemId(item.id);
    setDetailTab('understand');
    setMobileDetailOpen(true);
    if (lookupResult) {
      const best = pickBestOfficialForItem(item, lookupResult.officials);
      if (best) setSelectedOfficialId(best.id);
    }
    if (window.matchMedia('(max-width: 1023px)').matches) {
      const nextHash = `#item=${encodeURIComponent(item.id)}`;
      if (window.location.hash !== nextHash) {
        window.history.pushState(null, '', nextHash);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
      window.requestAnimationFrame(() => {
        document.getElementById('selected-item-heading')?.focus({ preventScroll: true });
      });
    }
  };

  const handleMobileBackToList = () => {
    setMobileDetailOpen(false);
    if (window.location.hash.startsWith('#item=')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleAreaResolved = (
    result: RepresentativeLookupResult,
    presetId: string | null,
    savedInput: string
  ) => {
    setLookupResult(result);
    setActivePresetId(presetId);
    writeSavedArea({ presetId, addressInput: savedInput });
    if (selectedItem) {
      const best = pickBestOfficialForItem(selectedItem, result.officials);
      setSelectedOfficialId(best?.id ?? null);
    } else {
      setSelectedOfficialId(result.officials[0]?.id ?? null);
    }
  };

  const activePreset = roster?.sampleAddresses.find((p) => p.id === activePresetId);
  const activePresetZip = activePreset?.zip ?? '77030';
  const shortAreaLabel =
    activePreset?.label.split('/')[0]?.trim() ||
    lookupResult?.resolvedLabel.split(',')[0]?.trim() ||
    'Set Houston Area';

  return (
    <div className="app-shell">
      <a href="#main-heading" className="skip-link visually-hidden">
        Skip to civic records
      </a>

      <header className="site-header">
        <div className="container header-inner">
          <div className="brand-block">
            <span className="brand-kicker">
              <Landmark size={15} aria-hidden="true" />
              {ACTIVE_ADAPTER.displayName} · Civic Action Tracker
            </span>
            <h1 id="main-heading" tabIndex={-1} className="site-title">
              Houston Civic Pulse
            </h1>
            <p className="site-subtitle">
              Track votes, public safety, schools &amp; colleges, MUDs, H-GAC, and municipal bonds —
              all source-cited with 1-click constituent emails.
            </p>
          </div>

          <div className="header-actions">
            {roster && (
              <button
                type="button"
                className="area-pill-btn"
                onClick={() => setAreaDialogOpen(true)}
              >
                <MapPin size={14} aria-hidden="true" />
                <span>My Area: {shortAreaLabel}</span>
                <span className="area-pill-change">Change</span>
              </button>
            )}

            {snapshot && (
              <span className="snapshot-pill">
                <ShieldCheck size={14} aria-hidden="true" />
                Updated {formatTimestamp(snapshot.asOf)}
              </span>
            )}

            <button
              type="button"
              className="icon-btn"
              onClick={handleToggleColorScheme}
              aria-label={
                renderedScheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
              }
            >
              {renderedScheme === 'dark' ? (
                <>
                  <Sun size={15} aria-hidden="true" />
                  Light
                </>
              ) : (
                <>
                  <Moon size={15} aria-hidden="true" />
                  Dark
                </>
              )}
            </button>
          </div>
        </div>

        <div className="trust-strip">
          <div className="container trust-grid">
            <div className="trust-stat">
              <span className="trust-label">Verified Civic Records</span>
              <span className="trust-value">
                {snapshot ? `${snapshot.items.length} · 100% source-cited` : 'Loading…'}
              </span>
            </div>
            <div className="trust-stat">
              <span className="trust-label">Agencies, Colleges &amp; Districts</span>
              <span className="trust-value">{uniqueAgencyCount} bodies (incl. MUDs &amp; H-GAC)</span>
            </div>
            <div className="trust-stat">
              <span className="trust-label">Public Funding Tracked</span>
              <span className="trust-value">{totalVisibleDollars}</span>
            </div>
            <div className="trust-stat">
              <span className="trust-label">Data Refresh</span>
              <span className="trust-value">Daily · 6:00 AM Houston CT</span>
            </div>
          </div>
        </div>
      </header>

      <main className="main-content container">
        {loadError && (
          <div role="alert" className="error-banner">
            {loadError}
          </div>
        )}

        {snapshot && (
          <>
            <div
              className={
                mobileDetailOpen ? 'filter-bar-wrap filter-bar-wrap--mobile-hidden' : 'filter-bar-wrap'
              }
            >
              <CivicVisualizations
                items={snapshot.items}
                filter={filter}
                onChangeFilter={setFilter}
              />

              <FilterBar
                allItems={snapshot.items}
                filteredCount={filteredItems.length}
                filter={filter}
                onChange={setFilter}
              />
            </div>

            <div className="workspace-grid" data-mobile-view={mobileDetailOpen ? 'detail' : 'list'}>
              <section className="docket-column" aria-labelledby="items-list-heading">
                <div className="section-heading-row">
                  <h2 id="items-list-heading" className="section-heading">
                    Civic Docket ({filteredItems.length})
                  </h2>
                  <span className="mobile-tap-hint">Tap an item to understand &amp; act</span>
                </div>

                {filteredItems.length === 0 ? (
                  <div className="empty-state">
                    <p style={{ margin: '0 0 0.75rem' }}>
                      No civic items match your current filters.
                    </p>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setFilter(INITIAL_FILTER)}
                    >
                      Reset all filters
                    </button>
                  </div>
                ) : (
                  <ul className="item-list" role="list">
                    {filteredItems.map((item) => (
                      <ItemCard
                        key={item.id}
                        item={item}
                        isSelected={selectedItem?.id === item.id}
                        onSelect={handleSelectItem}
                      />
                    ))}
                  </ul>
                )}
              </section>

              <div className="detail-column">
                {selectedItem && (
                  <>
                    <div className="detail-nav-bar">
                      <button
                        type="button"
                        className="mobile-back-btn"
                        onClick={handleMobileBackToList}
                      >
                        <ArrowLeft size={16} aria-hidden="true" />
                        <span>Docket ({filteredItems.length})</span>
                      </button>

                      <div className="detail-tabs" role="tablist" aria-label="Civic item views">
                        <button
                          id="tab-understand"
                          type="button"
                          role="tab"
                          aria-selected={detailTab === 'understand'}
                          aria-controls="panel-understand"
                          className="detail-tab-btn"
                          onClick={() => setDetailTab('understand')}
                        >
                          <BookOpen size={15} aria-hidden="true" />
                          <span>1. Understand</span>
                        </button>
                        <button
                          id="tab-action"
                          type="button"
                          role="tab"
                          aria-selected={detailTab === 'action'}
                          aria-controls="panel-action"
                          className="detail-tab-btn"
                          onClick={() => setDetailTab('action')}
                        >
                          <Mail size={15} aria-hidden="true" />
                          <span>2. Take Action</span>
                        </button>
                      </div>
                    </div>

                    {detailTab === 'understand' ? (
                      <div id="panel-understand" role="tabpanel" aria-labelledby="tab-understand">
                        <ItemDetail
                          item={selectedItem}
                          onTakeAction={() => {
                            setDetailTab('action');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                        />
                      </div>
                    ) : (
                      <div
                        id="panel-action"
                        role="tabpanel"
                        aria-labelledby="tab-action"
                        className="action-tab-stack"
                      >
                        {lookupResult && (
                          <RepLookup
                            lookupResult={lookupResult}
                            selectedOfficialId={selectedOfficial?.id ?? null}
                            onSelectOfficial={(official) => setSelectedOfficialId(official.id)}
                            onOpenAreaDialog={() => setAreaDialogOpen(true)}
                          />
                        )}

                        {selectedOfficial && (
                          <EmailDraftPanel
                            item={selectedItem}
                            official={selectedOfficial}
                            defaultZip={activePresetZip}
                          />
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </main>

      {roster && (
        <MyAreaDialog
          open={areaDialogOpen}
          onClose={() => setAreaDialogOpen(false)}
          roster={roster}
          adapter={ACTIVE_ADAPTER}
          activePresetId={activePresetId}
          onResolved={handleAreaResolved}
        />
      )}

      <footer className="site-footer">
        <div className="container footer-grid">
          <div>
            <h2 className="footer-heading">Data Provenance &amp; Automated Refresh</h2>
            <p className="footer-text">{ACTIVE_ADAPTER.dataSourceNote}</p>
            <p className="footer-text">
              Includes special-purpose Houston agencies, public safety, community colleges, regional
              bodies, and bonds (HPD/HFD/Sheriff/Constables, HCC, Lone Star College, HISD, H-GAC,
              Municipal Bonds, Harris County MUDs, METRO, HCFCD, Port of Houston, and HCTRA).
              Refreshed daily via GitHub Actions with grounded AI Q&amp;A on Cloudflare Workers AI.
            </p>
          </div>
          <div>
            <h2 className="footer-heading">Representative Lookup Architecture</h2>
            <p className="footer-text">
              Following the April 2025 retirement of Google Civic Information API&apos;s
              Representatives endpoint, Houston Civic Pulse pairs a rate-limited Cloudflare Worker
              Geocodio proxy with a verified 2027 local roster covering all Houston City Council
              districts, Harris County precincts, and Harris County state/federal delegations.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
