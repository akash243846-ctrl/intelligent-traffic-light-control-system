import React from 'react';

type BadgeKind =
  | 'live_webcam'
  | 'uploaded_video'
  | 'virtual_lane'
  | 'calculated'
  | 'statistical_forecast'
  | 'software_simulation';

const CONFIG: Record<BadgeKind, { label: string; classes: string }> = {
  live_webcam: {
    label: 'LIVE AI WEBCAM',
    classes: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  },
  uploaded_video: {
    label: 'VIDEO AI',
    classes: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
  },
  virtual_lane: {
    label: 'VIRTUAL LANE',
    classes: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  },
  calculated: {
    label: 'CALCULATED',
    classes: 'bg-blue-500/15 text-blue-300 border-blue-500/40',
  },
  statistical_forecast: {
    label: 'STATISTICAL FORECAST',
    classes: 'bg-violet-500/15 text-violet-300 border-violet-500/40',
  },
  software_simulation: {
    label: 'SOFTWARE SIMULATION',
    classes: 'bg-slate-500/20 text-slate-300 border-slate-500/40',
  },
};

export const SourceBadge: React.FC<{ kind: BadgeKind; className?: string }> = ({ kind, className = '' }) => {
  const cfg = CONFIG[kind] || CONFIG.calculated;
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold tracking-wider uppercase border ${cfg.classes} ${className}`}
    >
      {cfg.label}
    </span>
  );
};
