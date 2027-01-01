import type { PulseItem } from '../types/civic';
import { getRepresentativesProxyUrl } from './representatives';

export interface AiExplainResult {
  answer: string;
  model: string;
  groundedTo: string;
  fromCache: boolean;
}

interface CachedAiAnswer {
  savedAt: number;
  answer: string;
  model: string;
  groundedTo: string;
}

const AI_CACHE_PREFIX = 'hcp:ai:v1:';
const AI_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const AI_SESSION_COUNT_KEY = 'hcp:ai:session_count';
const AI_SESSION_LAST_KEY = 'hcp:ai:last_ts';
const MAX_AI_QUESTIONS_PER_SESSION = 12;
const AI_COOLDOWN_MS = 1800;

export function getAiExplainEndpoint(): string | null {
  const base = getRepresentativesProxyUrl();
  return base ? `${base}/explain` : null;
}

export function getQuickQuestionsForItem(item: PulseItem): string[] {
  if (item.category === 'bond') {
    return [
      'How is this bond repaid and could it affect property taxes?',
      'Explain the municipal bond terms in plain English.',
      'What happens next for Harris County residents?',
    ];
  }
  if (item.agency.includes('Municipal Utility')) {
    return [
      'What does this MUD agreement do for local water or utilities?',
      'How do MUDs differ from City of Houston services?',
      'What happens next before this takes effect?',
    ];
  }
  if (item.agency.includes('H-GAC')) {
    return [
      'How does H-GAC use this funding across Greater Houston?',
      'Who represents Houston residents on H-GAC?',
      'Explain any planning or federal grant jargon here.',
    ];
  }
  return [
    'How could this affect Houston residents in plain English?',
    'Explain any legal or government terms used here.',
    item.dollarAmount !== null
      ? 'Who receives this funding and what is it for?'
      : 'What happens next and how can residents weigh in?',
  ];
}

function normalizeQuestionKey(itemId: string, question: string): string {
  const normQ = question
    .trim()
    .toLowerCase()
    .replace(/[.,#?!]+/g, ' ')
    .replace(/\s+/g, ' ');
  return `${itemId}::${normQ}`;
}

function readCachedAnswer(key: string): CachedAiAnswer | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${AI_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedAiAnswer;
    if (!parsed.savedAt || Date.now() - parsed.savedAt > AI_CACHE_TTL_MS) {
      window.localStorage.removeItem(`${AI_CACHE_PREFIX}${key}`);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedAnswer(key: string, entry: CachedAiAnswer): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(`${AI_CACHE_PREFIX}${key}`, JSON.stringify(entry));
  } catch {
    // Ignore storage quota errors
  }
}

function checkAiThrottle(): string | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const count = Number(window.sessionStorage.getItem(AI_SESSION_COUNT_KEY) ?? '0');
    if (count >= MAX_AI_QUESTIONS_PER_SESSION) {
      return `Session limit reached (${MAX_AI_QUESTIONS_PER_SESSION} AI questions) to protect free Workers AI quota.`;
    }
    const lastTs = Number(window.sessionStorage.getItem(AI_SESSION_LAST_KEY) ?? '0');
    if (lastTs && Date.now() - lastTs < AI_COOLDOWN_MS) {
      return 'Please wait a second before asking another question.';
    }
  } catch {
    return null;
  }
  return null;
}

function recordAiQuestion(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const count = Number(window.sessionStorage.getItem(AI_SESSION_COUNT_KEY) ?? '0');
    window.sessionStorage.setItem(AI_SESSION_COUNT_KEY, String(count + 1));
    window.sessionStorage.setItem(AI_SESSION_LAST_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors
  }
}

export async function askAiAboutItem(
  item: PulseItem,
  questionInput: string
): Promise<AiExplainResult> {
  const question = questionInput.trim();
  if (question.length < 4 || question.length > 220) {
    throw new Error('Ask a short question (4–220 characters) about this civic record.');
  }

  const cacheKey = normalizeQuestionKey(item.id, question);
  const cached = readCachedAnswer(cacheKey);
  if (cached) {
    return {
      answer: cached.answer,
      model: cached.model,
      groundedTo: cached.groundedTo,
      fromCache: true,
    };
  }

  const endpoint = getAiExplainEndpoint();
  if (!endpoint) {
    throw new Error(
      'Live AI Q&A requires VITE_REPRESENTATIVES_PROXY_URL pointing to the Cloudflare Worker.'
    );
  }

  const throttleErr = checkAiThrottle();
  if (throttleErr) {
    throw new Error(throttleErr);
  }

  recordAiQuestion();

  const primaryCitation = item.citations[0];
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      itemId: item.id,
      officialRef: item.officialRef,
      title: item.title,
      agency: item.agency,
      category: item.category,
      status: item.status,
      dollarAmount: item.dollarAmount,
      summary: item.summary,
      quoteSpan: primaryCitation?.quoteSpan ?? '',
      sourceUrl: primaryCitation?.sourceUrl ?? '',
      question,
    }),
  });

  if (res.status === 429) {
    throw new Error('Rate limit reached — please wait a minute before asking another AI question.');
  }

  const data = (await res.json()) as {
    answer?: string;
    model?: string;
    groundedTo?: string;
    error?: string;
  };

  if (!res.ok || !data.answer) {
    throw new Error(data.error || `AI explanation unavailable (HTTP ${res.status}).`);
  }

  const result: AiExplainResult = {
    answer: data.answer,
    model: data.model ?? 'Cloudflare Workers AI',
    groundedTo: data.groundedTo ?? item.officialRef,
    fromCache: res.headers.get('X-Cache') === 'HIT',
  };

  writeCachedAnswer(cacheKey, {
    savedAt: Date.now(),
    answer: result.answer,
    model: result.model,
    groundedTo: result.groundedTo,
  });

  return result;
}
