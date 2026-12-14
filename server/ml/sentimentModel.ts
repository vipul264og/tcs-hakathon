import type { DatabaseSync } from 'node:sqlite';
import type { SentimentLabel } from '../../src/types/banking.ts';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'was', 'were', 'that', 'this', 'from', 'have', 'had',
  'are', 'but', 'not', 'you', 'your', 'our', 'their', 'they', 'them', 'very', 'just',
  'into', 'over', 'about', 'after', 'before', 'during', 'through', 'because', 'when',
  'what', 'which', 'would', 'could', 'should', 'there', 'here', 'been', 'being',
]);

const TOPIC_KEYWORDS: Record<string, string[]> = {
  'Waiting time': ['wait', 'waited', 'waiting', 'queue', 'line', 'slow', 'delay', 'delays', 'minutes', 'long', 'bottleneck', 'rush', 'peak', 'fast', 'quick'],
  'Staff behavior': ['staff', 'polite', 'helpful', 'rude', 'courteous', 'patiently', 'attitude', 'rushed', 'overwhelmed', 'officer', 'teller', 'friendly'],
  'Service quality': ['service', 'smooth', 'accurate', 'accurately', 'clear', 'thorough', 'resolved', 'process', 'turnaround', 'efficient', 'paperwork', 'understaffed'],
  'Branch facilities': ['lobby', 'seating', 'clean', 'organized', 'crowded', 'signage', 'desk', 'counter', 'counters', 'branch', 'space'],
  'Digital banking': ['digital', 'app', 'kiosk', 'online', 'self-service', 'mobile', 'transfer', 'limit', 'portal'],
  'Loan processing': ['loan', 'credit', 'mortgage', 'documentation', 'approval', 'enquiry', 'checklist', 'rate', 'fee'],
};

const LEXICON_POSITIVE = new Set([
  'helpful', 'polite', 'smooth', 'quick', 'excellent', 'courteous', 'clean', 'organized',
  'fast', 'friendly', 'patiently', 'transparent', 'accurate', 'resolved', 'great', 'good',
  'professional', 'efficient', 'rapidly', 'clear', 'pleased', 'satisfied', 'easy',
]);

const LEXICON_NEGATIVE = new Set([
  'slow', 'long', 'waited', 'delay', 'delays', 'frustrating', 'understaffed', 'bottleneck',
  'overwhelmed', 'rushed', 'severe', 'failed', 'unclear', 'poor', 'bad', 'terrible',
  'horrible', 'excessive', 'crowded', 'unstaffed', 'rude', 'worst', 'annoying', 'broken',
]);

const CLASSES: SentimentLabel[] = ['Positive', 'Neutral', 'Negative'];

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

// Strip accidental sensitive patterns (emails, phone numbers, 8+ digit account numbers)
export function sanitizeFeedbackText(raw: string): { sanitized: string; piiRedacted: boolean } {
  let text = raw.trim();
  let redacted = false;

  const patterns = [
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    /\b\d{3}[-.\s]?\d{2}[-.\s]?\d{4}\b/g,
    /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g,
    /\b\d{8,19}\b/g,
  ];

  for (const pat of patterns) {
    if (pat.test(text)) {
      redacted = true;
      text = text.replace(pat, '[REDACTED]');
    }
  }

  return { sanitized: text, piiRedacted: redacted };
}

export function extractTopics(text: string): string[] {
  const lower = text.toLowerCase();
  const detected: string[] = [];
  for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      detected.push(topic);
    }
  }
  return detected.length > 0 ? detected : ['Service quality'];
}

interface TrainedSentimentModel {
  vocab: Map<string, number>;
  idf: number[];
  classPriors: Record<SentimentLabel, number>;
  classTokenLogProbs: Record<SentimentLabel, number[]>;
  accuracy: number;
  macroF1: number;
  trainSize: number;
  testSize: number;
  trainedAt: string;
}

let cachedSentimentModel: TrainedSentimentModel | null = null;

export function trainSentimentModel(db: DatabaseSync): TrainedSentimentModel {
  const rows = db
    .prepare(`
      SELECT feedback_text, sentiment_label
      FROM customer_feedback
      ORDER BY feedback_date ASC, feedback_id ASC
    `)
    .all() as Array<{ feedback_text: string; sentiment_label: SentimentLabel }>;

  // Stratified 80/20 split by class
  const byClass: Record<SentimentLabel, string[]> = {
    Positive: [],
    Neutral: [],
    Negative: [],
  };

  for (const r of rows) {
    if (byClass[r.sentiment_label]) {
      byClass[r.sentiment_label].push(r.feedback_text);
    }
  }

  const trainDocs: Array<{ text: string; label: SentimentLabel }> = [];
  const testDocs: Array<{ text: string; label: SentimentLabel }> = [];

  for (const cls of CLASSES) {
    const docs = byClass[cls];
    const splitAt = Math.max(1, Math.floor(docs.length * 0.8));
    docs.forEach((text, idx) => {
      if (idx < splitAt) trainDocs.push({ text, label: cls });
      else testDocs.push({ text, label: cls });
    });
  }

  // Build vocabulary & IDF on training documents ONLY
  const vocab = new Map<string, number>();
  const docFreq = new Map<string, number>();

  for (const doc of trainDocs) {
    const uniqueTokens = new Set(tokenize(doc.text));
    for (const tok of uniqueTokens) {
      if (!vocab.has(tok)) vocab.set(tok, vocab.size);
      docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
    }
  }

  const V = vocab.size;
  const N = Math.max(1, trainDocs.length);
  const idf = new Array<number>(V).fill(1);
  for (const [tok, idx] of vocab.entries()) {
    const df = docFreq.get(tok) ?? 0;
    idf[idx] = Math.log((N + 1) / (df + 1)) + 1;
  }

  // TF-IDF weighted Multinomial Naive Bayes parameters
  const classCounts: Record<SentimentLabel, number> = { Positive: 0, Neutral: 0, Negative: 0 };
  const classWeights: Record<SentimentLabel, number[]> = {
    Positive: new Array(V).fill(0),
    Neutral: new Array(V).fill(0),
    Negative: new Array(V).fill(0),
  };

  for (const doc of trainDocs) {
    classCounts[doc.label]++;
    const tokens = tokenize(doc.text);
    const tf = new Map<number, number>();
    for (const tok of tokens) {
      const idx = vocab.get(tok);
      if (idx !== undefined) tf.set(idx, (tf.get(idx) ?? 0) + 1);
    }
    for (const [idx, count] of tf.entries()) {
      classWeights[doc.label][idx] += count * idf[idx];
    }
  }

  const classPriors: Record<SentimentLabel, number> = {
    Positive: Math.log((classCounts.Positive + 1) / (N + 3)),
    Neutral: Math.log((classCounts.Neutral + 1) / (N + 3)),
    Negative: Math.log((classCounts.Negative + 1) / (N + 3)),
  };

  const alpha = 1.0;
  const classTokenLogProbs: Record<SentimentLabel, number[]> = {
    Positive: new Array(V).fill(0),
    Neutral: new Array(V).fill(0),
    Negative: new Array(V).fill(0),
  };

  for (const cls of CLASSES) {
    let totalWeight = 0;
    for (let i = 0; i < V; i++) totalWeight += classWeights[cls][i];
    const denom = totalWeight + alpha * V;
    for (let i = 0; i < V; i++) {
      classTokenLogProbs[cls][i] = Math.log((classWeights[cls][i] + alpha) / denom);
    }
  }

  const modelObj: TrainedSentimentModel = {
    vocab,
    idf,
    classPriors,
    classTokenLogProbs,
    accuracy: 0,
    macroF1: 0,
    trainSize: trainDocs.length,
    testSize: testDocs.length,
    trainedAt: new Date().toISOString(),
  };

  // Evaluate on held-out test split
  let correct = 0;
  const tp: Record<SentimentLabel, number> = { Positive: 0, Neutral: 0, Negative: 0 };
  const fp: Record<SentimentLabel, number> = { Positive: 0, Neutral: 0, Negative: 0 };
  const fn: Record<SentimentLabel, number> = { Positive: 0, Neutral: 0, Negative: 0 };

  for (const doc of testDocs) {
    const pred = classifyWithModel(modelObj, doc.text).sentiment;
    if (pred === doc.label) {
      correct++;
      tp[pred]++;
    } else {
      fp[pred]++;
      fn[doc.label]++;
    }
  }

  const accuracy = testDocs.length > 0 ? correct / testDocs.length : 0;
  let f1Sum = 0;
  for (const cls of CLASSES) {
    const prec = tp[cls] + fp[cls] > 0 ? tp[cls] / (tp[cls] + fp[cls]) : 0;
    const rec = tp[cls] + fn[cls] > 0 ? tp[cls] / (tp[cls] + fn[cls]) : 0;
    f1Sum += prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
  }
  const macroF1 = f1Sum / CLASSES.length;

  modelObj.accuracy = Number(accuracy.toFixed(4));
  modelObj.macroF1 = Number(macroF1.toFixed(4));

  // Persist metrics in model_metrics
  db.prepare(`DELETE FROM model_metrics WHERE task_name = 'sentiment_nlp'`).run();
  db.prepare(`
    INSERT INTO model_metrics (
      metric_id, task_name, model_name, is_baseline, is_active,
      mae, rmse, r2, accuracy, f1_score, train_size, test_size, split_strategy, trained_at
    ) VALUES ('MET-NLP-1', 'sentiment_nlp', 'TF-IDF + Multinomial Naive Bayes', 0, 1, NULL, NULL, NULL, ?, ?, ?, ?, 'Stratified 80/20 split', ?)
  `).run(modelObj.accuracy, modelObj.macroF1, trainDocs.length, testDocs.length, modelObj.trainedAt);

  cachedSentimentModel = modelObj;
  return modelObj;
}

function classifyWithModel(
  model: TrainedSentimentModel,
  text: string
): { sentiment: SentimentLabel; confidence: number; topics: string[]; suggestedScore: number } {
  const tokens = tokenize(text);
  const scores: Record<SentimentLabel, number> = {
    Positive: model.classPriors.Positive,
    Neutral: model.classPriors.Neutral,
    Negative: model.classPriors.Negative,
  };

  let matchedInVocab = 0;
  for (const tok of tokens) {
    const idx = model.vocab.get(tok);
    if (idx !== undefined) {
      matchedInVocab++;
      const weight = model.idf[idx];
      for (const cls of CLASSES) {
        scores[cls] += weight * model.classTokenLogProbs[cls][idx];
      }
    }
    // Gentle lexicon prior for out-of-vocabulary novel user submissions
    if (LEXICON_POSITIVE.has(tok)) {
      scores.Positive += 1.4;
      scores.Negative -= 0.7;
    } else if (LEXICON_NEGATIVE.has(tok)) {
      scores.Negative += 1.6;
      scores.Positive -= 0.8;
    }
  }

  // Softmax normalization
  const maxLog = Math.max(scores.Positive, scores.Neutral, scores.Negative);
  const expP = Math.exp(scores.Positive - maxLog);
  const expNeu = Math.exp(scores.Neutral - maxLog);
  const expNeg = Math.exp(scores.Negative - maxLog);
  const sumExp = expP + expNeu + expNeg;

  const probs: Record<SentimentLabel, number> = {
    Positive: expP / sumExp,
    Neutral: expNeu / sumExp,
    Negative: expNeg / sumExp,
  };

  let bestLabel: SentimentLabel = 'Neutral';
  let bestProb = probs.Neutral;
  if (probs.Positive >= bestProb && probs.Positive >= probs.Negative) {
    bestLabel = 'Positive';
    bestProb = probs.Positive;
  } else if (probs.Negative >= bestProb && probs.Negative >= probs.Positive) {
    bestLabel = 'Negative';
    bestProb = probs.Negative;
  }

  const suggestedScore =
    bestLabel === 'Positive'
      ? bestProb > 0.82
        ? 5
        : 4
      : bestLabel === 'Negative'
      ? bestProb > 0.82
        ? 1
        : 2
      : 3;

  return {
    sentiment: bestLabel,
    confidence: Number(Math.min(0.99, Math.max(matchedInVocab > 0 ? 0.55 : 0.5, bestProb)).toFixed(3)),
    topics: extractTopics(text),
    suggestedScore,
  };
}

export function getSentimentModel(db: DatabaseSync): TrainedSentimentModel {
  if (!cachedSentimentModel) {
    return trainSentimentModel(db);
  }
  return cachedSentimentModel;
}

export function resetSentimentModelCache(): void {
  cachedSentimentModel = null;
}

export function analyzeFeedbackText(
  db: DatabaseSync,
  rawText: string
): {
  sanitizedText: string;
  piiRedacted: boolean;
  sentiment: SentimentLabel;
  confidence: number;
  topics: string[];
  suggestedScore: number;
} {
  const model = getSentimentModel(db);
  const { sanitized, piiRedacted } = sanitizeFeedbackText(rawText);
  const result = classifyWithModel(model, sanitized);
  return {
    sanitizedText: sanitized,
    piiRedacted,
    ...result,
  };
}
