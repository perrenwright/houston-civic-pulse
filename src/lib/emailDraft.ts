import type { EmailDraftRequest, EmailDraftResult, Stance } from '../types/civic';
import { formatExactUsd } from './data';

const STANCE_SUBJECT_VERB: Record<Stance, string> = {
  support: 'Support for',
  oppose: 'Concerns regarding',
  question: 'Constituent question regarding',
};

const STANCE_PARAGRAPH: Record<Stance, (ref: string) => string> = {
  support: (ref) =>
    `I am writing as a constituent to express my support for ${ref} and encourage your office to back moving this measure forward with clear public accountability.`,
  oppose: (ref) =>
    `I am writing as a constituent to express my opposition to ${ref} as currently written and urge your office to reconsider or amend this proposal before final action.`,
  question: (ref) =>
    `I am writing as a constituent to request clarification on ${ref}, including its expected timeline, local resident impact, and any upcoming opportunities for public comment.`,
};

function firstSentence(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const match = clean.match(/^(.+?[.!?])(\s|$)/);
  if (match?.[1] && match[1].length >= 25) {
    return match[1];
  }
  return clean.length > 220 ? `${clean.slice(0, 217).trimEnd()}...` : clean;
}

/**
 * Pure deterministic constituent email generator — zero runtime LLM calls.
 * Always embeds the official reference ID, 1-sentence source summary, chosen stance,
 * and the primary verified official source URL.
 */
export function generateEmailDraft(request: EmailDraftRequest): EmailDraftResult {
  const { item, official, stance, constituentZip, constituentName } = request;
  const primaryCitation = item.citations[0];
  const sourceUrl = primaryCitation?.sourceUrl ?? 'https://www.houstontx.gov/';
  const sectionRef = primaryCitation?.sectionRef ?? item.officialRef;

  const subject = `${STANCE_SUBJECT_VERB[stance]} ${item.officialRef}: ${item.title.slice(0, 72)}`;

  const summarySentence = firstSentence(item.summary);
  const dollarLine =
    item.dollarAmount !== null
      ? `Cited funding amount: ${formatExactUsd(item.dollarAmount)}\n`
      : '';

  const locationTag = constituentZip?.trim()
    ? `Houston-area resident (ZIP ${constituentZip.trim()})`
    : 'Houston-area constituent';

  const signOffName = constituentName?.trim() || 'A Constituent';

  const bodyLines = [
    `Dear ${official.office} (${official.name}),`,
    '',
    STANCE_PARAGRAPH[stance](item.officialRef),
    '',
    `Summary of item (${item.officialRef} — ${item.status}):`,
    summarySentence,
    '',
    `${dollarLine}Official public record (${sectionRef}):`,
    sourceUrl,
    '',
    'Thank you for your time and public service. I would appreciate a brief update on your position regarding this item.',
    '',
    'Sincerely,',
    signOffName,
    locationTag,
  ];

  const body = bodyLines.join('\n');
  const recipient = official.email ?? '';
  const mailtoUrl = `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(body)}`;

  return { subject, body, mailtoUrl };
}
