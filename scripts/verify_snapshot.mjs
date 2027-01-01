#!/usr/bin/env node
/**
 * Build-time verification gate for public/data/pulse.json & public/data/houston-roster.json.
 * Wired to `npm run prebuild` — exits non-zero if any zero-hallucination invariant fails.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SNAPSHOT_PATH = path.join(REPO_ROOT, 'public', 'data', 'pulse.json');
const ROSTER_PATH = path.join(REPO_ROOT, 'public', 'data', 'houston-roster.json');

const VALID_CATEGORIES = new Set(['bill', 'ordinance', 'budget', 'bond', 'grant', 'regulation']);
const VALID_JURISDICTIONS = new Set(['houston', 'harris-county', 'local-agency', 'texas', 'federal']);
const VALID_TOPICS = new Set([
  'public-safety',
  'flood-water',
  'transit-roads',
  'housing-taxes',
  'schools-colleges',
  'health-environment',
]);
const VALID_PARSE_STATUS = new Set(['verified-api', 'verified-xml', 'pdf-excerpt', 'xlsx-row']);
const VALID_STAGES = new Set(['filed', 'agenda', 'comment', 'funded']);
const ALLOWED_DOMAINS = [
  'legistar.com',
  'granicus.com',
  'houstontx.gov',
  'capitol.texas.gov',
  'legis.state.tx.us',
  'federalregister.gov',
  'usaspending.gov',
  'data.texas.gov',
];

function isAllowedHttpsUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

const errors = [];

if (!fs.existsSync(SNAPSHOT_PATH)) {
  console.error(`FAIL: Missing snapshot file at ${SNAPSHOT_PATH}`);
  process.exit(1);
}

const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));

if (snapshot.schemaVersion !== '1.0') {
  errors.push(`schemaVersion must be "1.0", got ${JSON.stringify(snapshot.schemaVersion)}`);
}
if (!snapshot.cityId || typeof snapshot.cityId !== 'string') {
  errors.push('Missing cityId');
}
if (!snapshot.asOf || Number.isNaN(Date.parse(snapshot.asOf))) {
  errors.push(`Invalid asOf timestamp: ${snapshot.asOf}`);
}
if (!Array.isArray(snapshot.items) || snapshot.items.length === 0) {
  errors.push('items must be a non-empty array');
} else {
  const seenIds = new Set();
  for (const [idx, item] of snapshot.items.entries()) {
    const tag = `items[${idx}] (${item?.id ?? 'unknown'})`;
    if (!item.id || seenIds.has(item.id)) {
      errors.push(`${tag}: missing or duplicate id`);
    }
    seenIds.add(item.id);

    if (!item.officialRef || typeof item.officialRef !== 'string') {
      errors.push(`${tag}: missing officialRef`);
    }
    if (!item.title || typeof item.title !== 'string' || item.title.length < 5) {
      errors.push(`${tag}: invalid title`);
    }
    if (!VALID_CATEGORIES.has(item.category)) {
      errors.push(`${tag}: invalid category "${item.category}"`);
    }
    if (!VALID_JURISDICTIONS.has(item.jurisdiction)) {
      errors.push(`${tag}: invalid jurisdiction "${item.jurisdiction}"`);
    }
    if (!item.agency || typeof item.agency !== 'string' || item.agency.trim().length < 2) {
      errors.push(`${tag}: missing agency`);
    }
    if (!VALID_TOPICS.has(item.topic)) {
      errors.push(`${tag}: invalid topic "${item.topic}"`);
    }
    if (!VALID_STAGES.has(item.stage)) {
      errors.push(`${tag}: invalid stage "${item.stage}"`);
    }
    if (!VALID_PARSE_STATUS.has(item.parseStatus)) {
      errors.push(`${tag}: invalid parseStatus "${item.parseStatus}"`);
    }
    if (typeof item.isExcerptFallback !== 'boolean') {
      errors.push(`${tag}: isExcerptFallback must be boolean`);
    }
    if (item.dollarAmount !== null && (typeof item.dollarAmount !== 'number' || !Number.isFinite(item.dollarAmount) || item.dollarAmount < 0)) {
      errors.push(`${tag}: invalid dollarAmount "${item.dollarAmount}"`);
    }
    if (!Array.isArray(item.impactBullets) || item.impactBullets.length < 1 || item.impactBullets.length > 3) {
      errors.push(`${tag}: impactBullets must have 1 to 3 entries`);
    }
    if (!Array.isArray(item.citations) || item.citations.length < 1) {
      errors.push(`${tag}: must include at least 1 citation`);
    } else {
      for (const [cIdx, cit] of item.citations.entries()) {
        if (!cit.quoteSpan || typeof cit.quoteSpan !== 'string' || cit.quoteSpan.trim().length < 10) {
          errors.push(`${tag}.citations[${cIdx}]: quoteSpan must be >= 10 characters`);
        }
        if (!cit.sectionRef || typeof cit.sectionRef !== 'string') {
          errors.push(`${tag}.citations[${cIdx}]: missing sectionRef`);
        }
        if (!isAllowedHttpsUrl(cit.sourceUrl)) {
          errors.push(`${tag}.citations[${cIdx}]: sourceUrl not on official HTTPS allowlist (${cit.sourceUrl})`);
        }
        if (!cit.fetchedAt || Number.isNaN(Date.parse(cit.fetchedAt))) {
          errors.push(`${tag}.citations[${cIdx}]: invalid fetchedAt (${cit.fetchedAt})`);
        }
      }
    }
  }
}

if (!fs.existsSync(ROSTER_PATH)) {
  errors.push(`Missing roster file at ${ROSTER_PATH}`);
} else {
  const roster = JSON.parse(fs.readFileSync(ROSTER_PATH, 'utf8'));
  if (!Array.isArray(roster.officials) || roster.officials.length < 15) {
    errors.push('houston-roster.json must contain verified local/county/state/federal officials');
  }
  if (!Array.isArray(roster.sampleAddresses) || roster.sampleAddresses.length < 3) {
    errors.push('houston-roster.json must contain at least 3 sampleAddresses');
  }
}

if (errors.length > 0) {
  console.error(`Snapshot verification FAILED (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

const byJurisdiction = snapshot.items.reduce((acc, item) => {
  acc[item.jurisdiction] = (acc[item.jurisdiction] ?? 0) + 1;
  return acc;
}, {});

console.log(
  `Snapshot verification PASSED: ${snapshot.items.length} source-cited items (${Object.entries(byJurisdiction)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ')}) as of ${snapshot.asOf}.`
);
