import React from 'react';

export const HomeSkeleton: React.FC = () => (
  <div className="flex-1 p-4 space-y-4 bg-[#f9f9ff]" role="status" aria-label="Cargando tu comercio">
    <div className="flex items-center justify-between pt-0.5">
      <div className="flex items-center gap-2.5">
        <div className="w-10 h-10 rounded-full bg-[#e3eafb] motion-safe:animate-pulse" />
        <div className="space-y-1.5">
          <div className="w-24 h-2.5 rounded-full bg-[#e3eafb] motion-safe:animate-pulse" />
          <div className="w-36 h-4 rounded-full bg-[#d7e2fa] motion-safe:animate-pulse" />
        </div>
      </div>
      <div className="w-10 h-10 rounded-full bg-[#e3eafb] motion-safe:animate-pulse" />
    </div>

    <div className="h-40 rounded-3xl bg-gradient-to-br from-[#1a3bb0]/20 to-[#00248b]/15 motion-safe:animate-pulse p-4 space-y-3">
      <div className="w-28 h-3 rounded-full bg-white/50" />
      <div className="w-44 h-8 rounded-xl bg-white/60" />
      <div className="grid grid-cols-3 gap-2 pt-3">
        <div className="h-8 rounded-xl bg-white/40" />
        <div className="h-8 rounded-xl bg-white/40" />
        <div className="h-8 rounded-xl bg-white/40" />
      </div>
    </div>

    <div className="grid grid-cols-4 gap-2">
      {[0, 1, 2, 3].map((k) => (
        <div key={k} className="h-20 rounded-2xl bg-white border border-[#e1e8f8] motion-safe:animate-pulse" />
      ))}
    </div>

    <div className="space-y-2">
      <div className="w-28 h-3 rounded-full bg-[#e3eafb] motion-safe:animate-pulse" />
      {[0, 1, 2].map((k) => (
        <div key={k} className="h-14 rounded-2xl bg-white border border-[#e1e8f8] motion-safe:animate-pulse" />
      ))}
    </div>
  </div>
);

export const SalesSkeleton: React.FC = () => (
  <div className="flex-1 p-4 space-y-4 bg-[#f9f9ff]" role="status" aria-label="Cargando ventas">
    <div className="space-y-1.5">
      <div className="w-24 h-6 rounded-lg bg-[#d7e2fa] motion-safe:animate-pulse" />
      <div className="w-52 h-3 rounded-full bg-[#e3eafb] motion-safe:animate-pulse" />
    </div>
    <div className="flex gap-1.5">
      {[0, 1, 2, 3].map((k) => (
        <div key={k} className="w-20 h-9 rounded-full bg-white border border-[#e1e8f8] motion-safe:animate-pulse" />
      ))}
    </div>
    <div className="h-44 rounded-3xl bg-white border border-[#e1e8f8] motion-safe:animate-pulse p-4 space-y-3">
      <div className="w-28 h-3 rounded-full bg-[#e3eafb]" />
      <div className="w-40 h-8 rounded-xl bg-[#d7e2fa]" />
      <div className="grid grid-cols-2 gap-2 pt-2">
        <div className="h-14 rounded-xl bg-[#eff3ff]" />
        <div className="h-14 rounded-xl bg-[#eff3ff]" />
      </div>
    </div>
    <div className="space-y-2">
      {[0, 1, 2, 3].map((k) => (
        <div key={k} className="h-16 rounded-2xl bg-white border border-[#e1e8f8] motion-safe:animate-pulse" />
      ))}
    </div>
  </div>
);
