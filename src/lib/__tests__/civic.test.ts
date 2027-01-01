import { describe, expect, it } from 'vitest';
import rosterJson from '../../../public/data/houston-roster.json';
import { houstonAdapter } from '../../adapters/houston';
import { austinExampleAdapter } from '../../adapters/legistar-template';
import { aggregateByTopic, filterPulseItems, formatExactUsd, formatUsd, getCategoryLabel } from '../data';
import { getQuickQuestionsForItem } from '../aiExplain';
import { generateEmailDraft } from '../emailDraft';
import { lookupRepresentatives, normalizeAddressKey } from '../representatives';
import type { Official, PulseItem, RosterFile } from '../../types/civic';

const SAMPLE_ITEMS: PulseItem[] = [
  {
    id: 'hou-item-17',
    cityId: 'houston',
    officialRef: 'Council Agenda Item 17',
    title: 'Houston Fire Department Equipment & Construction Appropriation',
    jurisdiction: 'houston',
    agency: 'City of Houston',
    category: 'budget',
    topic: 'public-safety',
    status: 'On Council Agenda',
    stage: 'agenda',
    actionDate: '2026-12-09',
    dollarAmount: 1046000,
    summary: 'Appropriates $1,046,000.00 out of Equipment Acquisition Consolidated Fund for HFD projects.',
    impactBullets: ['Explicitly stated funding figure: $1,046,000.00.'],
    parseStatus: 'pdf-excerpt',
    isExcerptFallback: true,
    citations: [
      {
        quoteSpan: 'Item 17. ORDINANCE appropriating $1,046,000.00 out of Equipment Acquisition Consolidated Fund',
        sectionRef: 'Houston Council Agenda Item 17',
        sourceUrl: 'https://swagit-attachments.granicus.com/uploads/video/agenda_file/411997/Meetings737Agenda_20261208220042457.pdf',
        fetchedAt: '2026-12-20T18:22:49Z',
      },
    ],
  },
  {
    id: 'tx-90r-hb108',
    cityId: 'houston',
    officialRef: 'HB 108 (90R)',
    title: 'Relating to a study by the Public Utility Commission of Texas on electric utility monopolies',
    jurisdiction: 'texas',
    agency: 'Texas Legislature (90R)',
    category: 'bill',
    topic: 'health-environment',
    status: 'Filed',
    stage: 'filed',
    actionDate: '2026-11-09',
    dollarAmount: null,
    summary: 'Proposes a PUC study examining effects of electric utility monopolies in Texas.',
    impactBullets: ['Prefiled for the 90th Texas Regular Session.'],
    parseStatus: 'verified-xml',
    isExcerptFallback: false,
    citations: [
      {
        quoteSpan: 'Relating to a study by the Public Utility Commission of Texas on the effects of certain electric utility monopolies.',
        sectionRef: 'Texas 90R HB 108 Bill Caption (TLC XML)',
        sourceUrl: 'https://capitol.texas.gov/BillLookup/History.aspx?LegSess=90R&Bill=HB108',
        fetchedAt: '2026-12-20T18:22:25Z',
      },
    ],
  },
];

const SAMPLE_OFFICIALS: Official[] = [
  {
    id: 'hou-mayor',
    name: 'John Whitmire',
    office: 'Mayor of Houston',
    level: 'city',
    district: 'Citywide',
    email: 'mayor@houstontx.gov',
    sourceUrl: 'https://www.houstontx.gov/mayor/',
  },
  {
    id: 'hou-dist-d',
    name: 'Carolyn Evans-Shabazz',
    office: 'Houston City Council, District D',
    level: 'city',
    district: 'District D',
    email: 'districtd@houstontx.gov',
    sourceUrl: 'https://www.houstontx.gov/council/d/',
  },
  {
    id: 'hou-dist-c',
    name: 'Joe Panzarella',
    office: 'Houston City Council, District C',
    level: 'city',
    district: 'District C',
    email: 'districtc@houstontx.gov',
    sourceUrl: 'https://www.houstontx.gov/council/c/',
  },
  {
    id: 'hc-pct-1',
    name: 'Rodney Ellis',
    office: 'Harris County Commissioner, Precinct 1',
    level: 'county',
    district: 'Precinct 1',
    email: 'Comm_Ellis@cp1.hctx.net',
    sourceUrl: 'https://www.hcp1.net/',
  },
];

describe('filterPulseItems', () => {
  it('filters by jurisdiction, category, and topic', () => {
    const houstonOnly = filterPulseItems(SAMPLE_ITEMS, {
      topic: 'all',
      jurisdiction: 'houston',
      category: 'all',
      stage: 'all',
      agency: 'all',
      query: '',
    });
    expect(houstonOnly).toHaveLength(1);
    expect(houstonOnly[0]?.id).toBe('hou-item-17');

    const billsOnly = filterPulseItems(SAMPLE_ITEMS, {
      topic: 'all',
      jurisdiction: 'all',
      category: 'bill',
      stage: 'all',
      agency: 'all',
      query: '',
    });
    expect(billsOnly).toHaveLength(1);
    expect(billsOnly[0]?.id).toBe('tx-90r-hb108');

    const publicSafetyOnly = filterPulseItems(SAMPLE_ITEMS, {
      topic: 'public-safety',
      jurisdiction: 'all',
      category: 'all',
      stage: 'all',
      agency: 'all',
      query: '',
    });
    expect(publicSafetyOnly).toHaveLength(1);
    expect(publicSafetyOnly[0]?.id).toBe('hou-item-17');
  });

  it('aggregates counts and dollars by resident topic', () => {
    const metrics = aggregateByTopic(SAMPLE_ITEMS);
    const safety = metrics.find((m) => m.topic === 'public-safety');
    const health = metrics.find((m) => m.topic === 'health-environment');
    expect(safety?.count).toBe(1);
    expect(safety?.dollars).toBe(1046000);
    expect(health?.count).toBe(1);
    expect(health?.dollars).toBe(0);
  });

  it('matches keywords inside verbatim quoteSpan citations', () => {
    const matches = filterPulseItems(SAMPLE_ITEMS, {
      topic: 'all',
      jurisdiction: 'all',
      category: 'all',
      stage: 'all',
      agency: 'all',
      query: 'Equipment Acquisition',
    });
    expect(matches).toHaveLength(1);
    expect(matches[0]?.id).toBe('hou-item-17');
  });
});

describe('currency formatters', () => {
  it('formats compact and exact USD values', () => {
    expect(formatUsd(314645000)).toBe('$314.6M');
    expect(formatUsd(1046000)).toBe('$1.0M');
    expect(formatUsd(null)).toBeNull();
    expect(formatExactUsd(146554.07)).toBe('$146,554.07');
  });
});

describe('generateEmailDraft', () => {
  it('produces deterministic mailto links containing officialRef and verified sourceUrl', () => {
    const item = SAMPLE_ITEMS[0]!;
    const official = SAMPLE_OFFICIALS[1]!;
    const draft = generateEmailDraft({
      item,
      official,
      stance: 'support',
      constituentZip: '77030',
      constituentName: 'Jordan Lee',
    });

    expect(draft.subject).toContain('Support for Council Agenda Item 17');
    expect(draft.body).toContain('Carolyn Evans-Shabazz');
    expect(draft.body).toContain('77030');
    expect(draft.body).toContain('Jordan Lee');
    expect(draft.body).toContain(item.citations[0]!.sourceUrl);
    expect(draft.mailtoUrl.startsWith('mailto:districtd%40houstontx.gov?subject=')).toBe(true);
    expect(draft.mailtoUrl).toContain(encodeURIComponent(item.citations[0]!.sourceUrl));
  });
});

describe('CityAdapter boundary', () => {
  it('matches Houston district + citywide/countywide officials without cross-district leakage', () => {
    const matched = houstonAdapter.matchLocalOfficials(
      { cityDistrict: 'District D', countyPrecinct: 'Precinct 1' },
      SAMPLE_OFFICIALS
    );
    const ids = matched.map((o) => o.id);
    expect(ids).toContain('hou-mayor');
    expect(ids).toContain('hou-dist-d');
    expect(ids).toContain('hc-pct-1');
    expect(ids).not.toContain('hou-dist-c');
  });

  it('supports Legistar-native plug-in city adapters', () => {
    expect(austinExampleAdapter.id).toBe('austin');
    expect(austinExampleAdapter.legistarClient).toBe('austin');
    expect(austinExampleAdapter.dataSourceNote).toContain('webapi.legistar.com/v1/austin/matters');
  });

  it('matches full 2027 Harris County roster across city, county, TX House/Senate, and federal levels', () => {
    const roster = rosterJson as RosterFile;

    const matched = houstonAdapter.matchLocalOfficials(
      {
        cityDistrict: 'District G',
        countyPrecinct: 'Precinct 4',
        stateHouse: 'TX-HD-133',
        stateSenate: 'TX-SD-7',
        congressional: 'TX-38',
      },
      roster.officials
    );
    const names = matched.map((o) => o.name);
    expect(names).toContain('John Whitmire');
    expect(names).toContain('Mary Nan Huffman');
    expect(names).toContain('Letitia Plummer');
    expect(names).toContain('Lesley Briones');
    expect(names).toContain('Mano DeAyala');
    expect(names).toContain('Paul Bettencourt');
    expect(names).toContain('Jon Bonck');
    expect(names).toContain('Ted Cruz');
    expect(names).toContain('James Talarico');
  });
});

describe('representative lookup abuse & quota guards', () => {
  it('normalizes equivalent addresses to a single cache key', () => {
    expect(normalizeAddressKey('  901 Bagby St., Houston, TX 77002 ')).toBe(
      normalizeAddressKey('901 bagby st houston tx 77002')
    );
  });

  it('short-circuits exact sample ZIP codes locally with zero network calls', async () => {
    const roster = rosterJson as RosterFile;
    const result = await lookupRepresentatives('77008', roster, houstonAdapter);
    expect(result.mode).toBe('sample-roster');
    expect(result.matchedDistricts.cityDistrict).toBe('District C');
  });

  it('rejects malformed overly short queries before hitting any API', async () => {
    const roster = rosterJson as RosterFile;
    await expect(lookupRepresentatives('ab', roster, houstonAdapter)).rejects.toThrow(
      /3–140 characters/
    );
  });

  it('tailors quick AI prompts for municipal bonds and H-GAC records', () => {
    expect(getCategoryLabel('bond')).toBe('Municipal Bond');
    const bondItem: PulseItem = {
      ...SAMPLE_ITEMS[0]!,
      id: 'bond-hc-26-8258',
      category: 'bond',
      agency: 'Harris Health System (Bond Program)',
    };
    const prompts = getQuickQuestionsForItem(bondItem);
    expect(prompts.some((p) => p.toLowerCase().includes('bond'))).toBe(true);
  });
});
