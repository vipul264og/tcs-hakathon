import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Send } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../services/api';
import { SERVICE_CATEGORIES } from '../types/banking';
import type { BranchRecord, ServiceCategory } from '../types/banking';
import {
  EmptyState,
  ErrorBanner,
  PageHeader,
  SectionPanel,
  SemanticText,
  SkeletonCard,
  SkeletonChart,
} from '../components/ui';
import { springs } from '../lib/motion';

const SENTIMENT_COLORS: Record<string, string> = {
  Positive: '#16a34a',
  Neutral: '#64748b',
  Negative: '#dc2626',
};

export function CustomerFeedback({
  branches,
  defaultBranchId,
  onAlertCreated,
}: {
  branches: BranchRecord[];
  defaultBranchId?: string | null;
  onAlertCreated?: () => void;
}) {
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [sentimentFilter, setSentimentFilter] = useState('ALL');
  const [serviceFilter, setServiceFilter] = useState('ALL');
  const [searchFilter, setSearchFilter] = useState('');
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getFeedbackAnalytics>> | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Submission state
  const [formBranch, setFormBranch] = useState(defaultBranchId || branches[0]?.branch_id || '');
  const [formService, setFormService] = useState<ServiceCategory>('Account opening');
  const [formText, setFormText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastResult, setLastResult] = useState<{
    sentiment_label: 'Positive' | 'Neutral' | 'Negative';
    sentiment_confidence: number;
    detected_topics: string[];
    satisfaction_score: number;
    piiRedacted: boolean;
  } | null>(null);

  const prevDefaultRef = useRef<string | null | undefined>(defaultBranchId);

  useEffect(() => {
    if (prevDefaultRef.current !== defaultBranchId) {
      prevDefaultRef.current = defaultBranchId;
      if (defaultBranchId && branches.some((b) => b.branch_id === defaultBranchId)) {
        setFormBranch(defaultBranchId);
      }
    }
  }, [defaultBranchId, branches]);

  useEffect(() => {
    if (branches.length === 0) return;
    setFormBranch((current) => {
      if (current && branches.some((b) => b.branch_id === current)) return current;
      if (defaultBranchId && branches.some((b) => b.branch_id === defaultBranchId)) {
        return defaultBranchId;
      }
      return branches[0].branch_id;
    });
  }, [branches, defaultBranchId]);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getFeedbackAnalytics({
        branchId: branchFilter,
        sentiment: sentimentFilter,
        serviceCategory: serviceFilter,
        search: searchFilter,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load feedback analytics.');
    } finally {
      setLoading(false);
    }
  }, [branchFilter, sentimentFilter, serviceFilter, searchFilter]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formText.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.submitFeedback({
        branch_id: formBranch,
        service_category: formService,
        feedback_text: formText,
      });
      setLastResult(res);
      setFormText('');
      await loadAnalytics();
      if (res.sentiment_label === 'Negative' && onAlertCreated) {
        onAlertCreated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze feedback.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customer Feedback & Sentiment NLP"
        subtitle="TF-IDF + Multinomial Naive Bayes sentiment classification and topic extraction across anonymized branch feedback. No personally identifiable customer information is retained."
      />

      {error && <ErrorBanner message={error} onRetry={loadAnalytics} />}

      {/* Live Feedback Submission & Classification */}
      <SectionPanel
        title="Analyze & Log Customer Feedback"
        subtitle="Runs local TF-IDF NLP classification and automatic PII pattern redaction without requiring external API keys"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="fb-branch" className="block text-xs font-medium text-slate-600 mb-1">
                Branch
              </label>
              <select
                id="fb-branch"
                value={formBranch}
                onChange={(e) => setFormBranch(e.target.value)}
                className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md"
              >
                {branches.map((b) => (
                  <option key={b.branch_id} value={b.branch_id}>
                    {b.branch_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="fb-service" className="block text-xs font-medium text-slate-600 mb-1">
                Service Category
              </label>
              <select
                id="fb-service"
                value={formService}
                onChange={(e) => setFormService(e.target.value as ServiceCategory)}
                className="w-full h-9 px-2.5 text-sm bg-white border border-slate-300 rounded-md"
              >
                {SERVICE_CATEGORIES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="fb-text" className="block text-xs font-medium text-slate-600 mb-1">
              Customer Comment (Anonymized)
            </label>
            <textarea
              id="fb-text"
              required
              rows={2}
              value={formText}
              onChange={(e) => setFormText(e.target.value)}
              placeholder="Enter sample branch feedback (e.g., 'I waited too long for my account opening.')"
              className="w-full p-2.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            {data && data.samplePrompts.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 mt-2 text-xs text-slate-500">
                <span>Recent database examples:</span>
                {data.samplePrompts.map((sample, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setFormText(sample)}
                    className="text-blue-700 hover:underline text-left"
                  >
                    Example {idx + 1}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            {lastResult ? (
              <div className="text-xs text-slate-700">
                Classified as{' '}
                <SemanticText level={lastResult.sentiment_label} />{' '}
                <span className="font-mono text-slate-500">
                  ({Math.round(lastResult.sentiment_confidence * 100)}% confidence · Score{' '}
                  {lastResult.satisfaction_score}/5)
                </span>
                <span className="mx-1.5">·</span>
                <span>Topics: {lastResult.detected_topics.join(', ')}</span>
                {lastResult.piiRedacted && (
                  <span className="ml-2 text-amber-700 font-medium">
                    (Sensitive pattern automatically redacted)
                  </span>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-500">
                Sensitive patterns (emails, phone numbers, account numbers) are automatically
                redacted before storage.
              </div>
            )}
            <button
              type="submit"
              disabled={submitting || formText.trim().length < 5}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? 'Classifying...' : 'Analyze & Submit'}
            </button>
          </div>
        </form>
      </SectionPanel>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {['ALL', 'Positive', 'Neutral', 'Negative'].map((s) => {
            const active = sentimentFilter === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setSentimentFilter(s)}
                className={`relative px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  active ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="feedback-sentiment-pill"
                    transition={springs.snappy}
                    className="absolute inset-0 bg-white rounded-md shadow-sm"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10">{s === 'ALL' ? 'All Sentiments' : s}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label="Search feedback text"
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            placeholder="Search comments..."
            className="h-9 w-48 px-3 text-xs bg-white border border-slate-300 rounded-md"
          />

          <select
            aria-label="Filter feedback by service category"
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value)}
            className="h-9 px-3 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Services</option>
            {SERVICE_CATEGORIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter feedback by branch"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="h-9 px-3 text-xs bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Branches</option>
            {branches.map((b) => (
              <option key={b.branch_id} value={b.branch_id}>
                {b.branch_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && !data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <SkeletonChart heightClass="h-64" />
            <SkeletonChart heightClass="h-64" />
            <SkeletonChart heightClass="h-64" />
          </div>
          <SkeletonCard lines={4} />
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <SectionPanel
              title="Sentiment Distribution"
              subtitle={`NLP Test Accuracy ${(data.nlpModelInfo.accuracy * 100).toFixed(1)}% · Macro F1 ${data.nlpModelInfo.macroF1}`}
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.sentimentDistribution}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                    <Bar dataKey="count" name="Reviews" radius={[3, 3, 0, 0]}>
                      {data.sentimentDistribution.map((entry) => (
                        <Cell
                          key={entry.label}
                          fill={SENTIMENT_COLORS[entry.label] ?? '#475569'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionPanel>

            <SectionPanel
              title="Frequently Mentioned Topics"
              subtitle="Total mentions vs negative mentions across core banking themes"
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.topicBreakdown} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis
                      type="category"
                      dataKey="topic"
                      width={112}
                      tick={{ fontSize: 11, fill: '#334155' }}
                    />
                    <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="mentions" name="Total Mentions" fill="#1d4ed8" radius={[0, 3, 3, 0]} />
                    <Bar
                      dataKey="negativeMentions"
                      name="Negative Mentions"
                      fill="#dc2626"
                      radius={[0, 3, 3, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </SectionPanel>

            <SectionPanel
              title="Satisfaction Score Trend"
              subtitle="Daily average satisfaction score (1–5 scale)"
            >
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.satisfactionTrends}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} />
                    <YAxis domain={[1, 5]} tick={{ fontSize: 11, fill: '#64748b' }} />
                    <Tooltip contentStyle={{ borderRadius: '6px', fontSize: '12px' }} />
                    <Line
                      type="monotone"
                      dataKey="avgScore"
                      name="Avg Score"
                      stroke="#16a34a"
                      strokeWidth={2}
                      dot={{ r: 2.5 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </SectionPanel>
          </div>

          <SectionPanel
            title="Common Complaints by Service Category"
            subtitle="Ranked by volume of negative customer reviews"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 font-medium">Service Category</th>
                    <th className="py-2 text-right font-medium">Total Feedback</th>
                    <th className="py-2 text-right font-medium">Negative Reviews</th>
                    <th className="py-2 text-right font-medium">Negative Share</th>
                    <th className="py-2 text-right font-medium">Avg Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.complaintsByService.map((row) => (
                    <tr key={row.service}>
                      <td className="py-2 font-medium text-slate-900">{row.service}</td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-600">
                        {row.totalReviews}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums font-semibold text-red-700">
                        {row.negativeCount}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-700">
                        {row.negativePct}%
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-slate-800">
                        {row.avgScore} / 5
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionPanel>

          <SectionPanel
            title={`Feedback Log (${data.entries.length} entries)`}
            subtitle="Anonymized customer feedback with NLP sentiment label and detected topics"
          >
            {data.entries.length === 0 ? (
              <EmptyState
                title="No feedback matches your filter"
                description="Switch sentiment or branch filter to view additional entries."
              />
            ) : (
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                <AnimatePresence mode="popLayout" initial={false}>
                  {data.entries.map((item) => (
                    <motion.div
                      key={item.feedback_id}
                      layout
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.98 }}
                      transition={springs.snappy}
                      className="py-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <div>
                          <span className="font-medium text-slate-800">{item.branch_name}</span>
                          <span className="mx-1.5">·</span>
                          <span>{item.service_category}</span>
                          <span className="mx-1.5">·</span>
                          <span className="font-mono">{item.feedback_date}</span>
                        </div>
                        <div className="flex items-center gap-2 font-mono">
                          <SemanticText level={item.sentiment_label} />
                          <span className="text-slate-400">·</span>
                          <span>{Math.round(item.sentiment_confidence * 100)}%</span>
                          <span className="text-slate-400">·</span>
                          <span>{item.satisfaction_score}/5</span>
                        </div>
                      </div>
                      <p className="text-sm text-slate-800 mt-1">{item.feedback_text}</p>
                      <div className="text-xs text-slate-500 mt-1">
                        Topics: {item.detected_topics.join(' · ')}
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </SectionPanel>
        </>
      ) : null}
    </div>
  );
}
