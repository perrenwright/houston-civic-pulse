import { useEffect, useId, useState, type FormEvent } from 'react';
import { Send, Sparkles } from 'lucide-react';
import {
  askAiAboutItem,
  getAiExplainEndpoint,
  getQuickQuestionsForItem,
  type AiExplainResult,
} from '../lib/aiExplain';
import type { PulseItem } from '../types/civic';

interface AskDocumentPanelProps {
  item: PulseItem;
}

export function AskDocumentPanel({ item }: AskDocumentPanelProps) {
  const inputId = useId();
  const [question, setQuestion] = useState('');
  const [activeQuestion, setActiveQuestion] = useState<string | null>(null);
  const [result, setResult] = useState<AiExplainResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const endpointAvailable = Boolean(getAiExplainEndpoint());
  const quickQuestions = getQuickQuestionsForItem(item);

  // Reset displayed Q&A when switching to a different civic item
  useEffect(() => {
    setQuestion('');
    setActiveQuestion(null);
    setResult(null);
    setErrorMsg(null);
    setLoading(false);
  }, [item.id]);

  const runQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setErrorMsg(null);
    setActiveQuestion(trimmed);
    setLoading(true);
    try {
      const res = await askAiAboutItem(item, trimmed);
      setResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to explain this record right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runQuestion(question);
  };

  if (!endpointAvailable) {
    return null;
  }

  return (
    <div className="ai-panel" aria-labelledby="ask-ai-heading">
      <div className="ai-panel-head">
        <span id="ask-ai-heading" className="ai-panel-title">
          <Sparkles size={15} aria-hidden="true" />
          Ask AI About This Record
        </span>
        <span className="badge badge--neutral">Grounded to {item.officialRef}</span>
      </div>

      <div className="ai-chip-row" role="group" aria-label="Suggested questions">
        {quickQuestions.map((q) => (
          <button
            key={q}
            type="button"
            className="ai-chip"
            disabled={loading}
            aria-pressed={activeQuestion === q}
            onClick={() => {
              setQuestion(q);
              void runQuestion(q);
            }}
          >
            {q}
          </button>
        ))}
      </div>

      <form className="ai-form" onSubmit={handleSubmit}>
        <div className="ai-input-wrap">
          <label htmlFor={inputId} className="visually-hidden">
            Ask a question about {item.officialRef}
          </label>
          <input
            id={inputId}
            type="text"
            className="text-input"
            maxLength={220}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask anything about this item (e.g., who pays, what jargon means)..."
          />
        </div>
        <button type="submit" className="btn-secondary" disabled={loading || question.trim().length < 4}>
          <Send size={14} aria-hidden="true" />
          <span>{loading ? 'Explaining…' : 'Ask'}</span>
        </button>
      </form>

      {errorMsg && (
        <div role="alert" className="error-banner" style={{ marginTop: '0.625rem', marginBottom: 0 }}>
          {errorMsg}
        </div>
      )}

      {result && (
        <div className="ai-answer-box" aria-live="polite">
          <p className="ai-answer-text">{result.answer}</p>
          <p className="ai-answer-footnote">
            Grounded strictly to <strong>{result.groundedTo}</strong>
            {result.fromCache ? ' · Served from cache' : ''} — always verify full terms in the
            official linked record below.
          </p>
        </div>
      )}
    </div>
  );
}
