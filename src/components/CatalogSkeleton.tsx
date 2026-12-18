import React from 'react';

export const CatalogSkeleton: React.FC = () => (
  <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
    {/* Hero Skeleton */}
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-center">
      <div className="lg:col-span-7 space-y-4">
        <div className="skeleton-block h-5 w-40 rounded-full" />
        <div className="skeleton-block h-12 w-3/4 rounded-2xl" />
        <div className="skeleton-block h-5 w-1/2 rounded-xl" />
        <div className="flex gap-3 pt-2">
          <div className="skeleton-block h-11 w-36 rounded-xl" />
          <div className="skeleton-block h-11 w-36 rounded-xl" />
        </div>
        <div className="skeleton-block h-12 w-full max-w-xl rounded-2xl" />
      </div>
      <div className="lg:col-span-5">
        <div className="skeleton-block h-64 w-full rounded-3xl" />
      </div>
    </div>

    {/* Filter Bar Skeleton */}
    <div className="skeleton-block h-14 w-full rounded-2xl" />

    {/* Beat Rows Skeleton */}
    <div className="space-y-2.5">
      {Array.from({ length: 6 }).map((_, idx) => (
        <div key={idx} className="skeleton-block h-16 w-full rounded-2xl" />
      ))}
    </div>
  </div>
);
