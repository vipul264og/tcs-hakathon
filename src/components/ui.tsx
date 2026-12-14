import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { AnimatedNumber } from './ui/AnimatedNumber';
import { MotionCard } from './ui/MotionCard';

export { AnimatedNumber } from './ui/AnimatedNumber';
export { MotionCard } from './ui/MotionCard';
export { SkeletonCard, SkeletonChart } from './ui/Skeleton';

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between pb-5 border-b border-slate-200">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-xs text-slate-500 mb-1">
          <span className="font-mono font-semibold text-blue-700">DEMO DATA</span>
          <span aria-hidden="true">·</span>
          <span>Synthetic Banking Network Dataset</span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
        <p className="text-sm text-slate-600 mt-1 max-w-3xl">{subtitle}</p>
      </div>
      {actions && <div className="flex items-center gap-2.5 shrink-0">{actions}</div>}
    </div>
  );
}

export function MetricTile({
  label,
  value,
  meta,
  tone = 'default',
}: {
  label: string;
  value: React.ReactNode;
  meta?: string;
  tone?: 'default' | 'positive' | 'warning' | 'critical';
}) {
  const valueToneClass =
    tone === 'positive'
      ? 'text-emerald-700'
      : tone === 'warning'
      ? 'text-amber-700'
      : tone === 'critical'
      ? 'text-red-700'
      : 'text-slate-900';

  return (
    <MotionCard className="px-4 py-3.5">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${valueToneClass}`}>
        {typeof value === 'number' ? <AnimatedNumber value={value} /> : value}
      </div>
      {meta && <div className="mt-1 text-xs text-slate-500 truncate">{meta}</div>}
    </MotionCard>
  );
}

export function SectionPanel({
  title,
  subtitle,
  headerRight,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`bg-white/95 backdrop-blur-sm border border-slate-200/90 rounded-lg shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between px-5 py-4 border-b border-slate-200">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        {headerRight && <div className="shrink-0">{headerRight}</div>}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function SemanticText({
  level,
  label,
}: {
  level:
    | 'Low'
    | 'Medium'
    | 'High'
    | 'Critical'
    | 'Short'
    | 'Moderate'
    | 'Long'
    | 'Positive'
    | 'Neutral'
    | 'Negative'
    | 'Shortage'
    | 'Balanced'
    | 'Surplus'
    | 'Pending'
    | 'Approved'
    | 'Rejected'
    | 'Completed'
    | 'Available'
    | 'Busy'
    | 'On Break'
    | 'Off Duty';
  label?: string;
}) {
  let colorClass = 'text-slate-700';
  if (
    level === 'Critical' ||
    level === 'Negative' ||
    level === 'Shortage' ||
    level === 'Rejected'
  ) {
    colorClass = 'text-red-700 font-semibold';
  } else if (
    level === 'High' ||
    level === 'Long' ||
    level === 'Busy' ||
    level === 'Pending'
  ) {
    colorClass = 'text-amber-700 font-semibold';
  } else if (
    level === 'Medium' ||
    level === 'Moderate' ||
    level === 'On Break' ||
    level === 'Neutral'
  ) {
    colorClass = 'text-slate-700 font-medium';
  } else if (
    level === 'Low' ||
    level === 'Short' ||
    level === 'Positive' ||
    level === 'Balanced' ||
    level === 'Available' ||
    level === 'Approved' ||
    level === 'Completed'
  ) {
    colorClass = 'text-emerald-700 font-semibold';
  } else if (level === 'Surplus') {
    colorClass = 'text-blue-700 font-semibold';
  }

  return <span className={`text-xs whitespace-nowrap ${colorClass}`}>{label ?? level}</span>;
}

export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 py-4" role="status" aria-label="Loading data">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="h-10 rounded-md shimmer" />
      ))}
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-red-50 border border-red-200 text-red-900 rounded-lg px-4 py-3 text-sm"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-900 bg-white border border-red-300 rounded-md hover:bg-red-50 transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="text-center py-10 px-4 border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function getTomorrowIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
