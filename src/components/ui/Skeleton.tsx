import React from 'react';

export function SkeletonCard({
  lines = 2,
  className = '',
}: {
  lines?: number;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-label="Loading card"
      className={`bg-white/90 border border-slate-200 rounded-lg px-4 py-3.5 space-y-2.5 ${className}`}
    >
      <div className="h-3 w-24 rounded shimmer" />
      <div className="h-7 w-28 rounded shimmer" />
      {lines > 1 && <div className="h-3 w-36 rounded shimmer" />}
      {lines > 2 && <div className="h-3 w-20 rounded shimmer" />}
    </div>
  );
}

export function SkeletonChart({
  heightClass = 'h-72',
  className = '',
}: {
  heightClass?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-label="Loading chart"
      className={`bg-white/90 border border-slate-200 rounded-lg p-5 space-y-4 ${className}`}
    >
      <div className="space-y-1.5">
        <div className="h-4 w-44 rounded shimmer" />
        <div className="h-3 w-64 rounded shimmer" />
      </div>
      <div className={`${heightClass} w-full rounded-md shimmer`} />
    </div>
  );
}
