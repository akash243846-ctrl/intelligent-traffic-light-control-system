import React, { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BrainCircuit,
  Camera,
  Clapperboard,
  Cpu,
  FileText,
  GitBranch,
  LayoutDashboard,
  Menu,
  Network,
  ScanEye,
  Settings,
  ShieldCheck,
  TrafficCone,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTraffic } from '../context/TrafficContext';

const NAV_GROUPS = [
  {
    title: 'Operations',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/webcam', label: 'Live Webcam AI', icon: Camera },
      { to: '/cctv', label: 'CCTV Video Analyzer', icon: Clapperboard },
      { to: '/detections', label: 'Vehicle Detection', icon: ScanEye },
      { to: '/signals', label: 'Adaptive Signals', icon: TrafficCone },
    ],
  },
  {
    title: 'Safety & Corridor',
    items: [
      { to: '/emergency', label: 'Emergency Priority', icon: AlertTriangle },
      { to: '/pedestrians', label: 'Pedestrian Control', icon: Users },
      { to: '/junctions', label: 'Junction Management', icon: GitBranch },
      { to: '/coordination', label: 'Multi-Junction', icon: Network },
    ],
  },
  {
    title: 'Intelligence & Analytics',
    items: [
      { to: '/analytics', label: 'Traffic Analytics', icon: BarChart3 },
      { to: '/prediction', label: 'Traffic Prediction', icon: TrendingUp },
      { to: '/models', label: 'Model & Training', icon: BrainCircuit },
      { to: '/reports', label: 'Reports & Export', icon: FileText },
    ],
  },
  {
    title: 'Diagnostics',
    items: [
      { to: '/health', label: 'System Health', icon: Cpu },
      { to: '/settings', label: 'Settings & Costs', icon: Settings },
    ],
  },
];

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const { junctions, selectedJunctionId, setSelectedJunctionId, backendOnline, webcamActive, signalState } = useTraffic();
  const [mobileOpen, setMobileOpen] = useState(false);

  const sidebarContent = (
    <div className="flex flex-col h-full bg-gradient-to-b from-[#132352]/95 via-[#18295e]/95 to-[#12264d]/95 backdrop-blur-xl border-r border-indigo-400/25 w-64">
      <div className="px-4 py-4 border-b border-indigo-400/20 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-300 via-teal-400 to-violet-500 flex items-center justify-center shadow-lg shadow-cyan-500/30 animate-pulse-glow">
            <Activity className="w-5 h-5 text-slate-950" />
          </div>
          <div>
            <div className="text-sm font-extrabold tracking-wide bg-gradient-to-r from-white via-cyan-200 to-teal-300 bg-clip-text text-transparent">SMARTFLOW AI</div>
            <div className="text-[10px] text-cyan-300 uppercase tracking-widest font-semibold">Traffic Control OS</div>
          </div>
        </div>
        <button onClick={() => setMobileOpen(false)} className="lg:hidden text-slate-300 hover:text-white">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.title}>
            <div className="px-2.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              {group.title}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-all duration-200 ${
                        isActive
                          ? 'bg-gradient-to-r from-teal-500/20 to-blue-500/10 text-teal-300 border border-teal-500/40 shadow-sm shadow-teal-500/10'
                          : 'text-slate-300 hover:bg-navy-800/80 hover:text-white border border-transparent'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="p-3 border-t border-navy-700/70 bg-navy-950/70">
        <div className="flex items-center gap-2.5 mb-1.5">
          <div className="w-7 h-7 rounded-lg bg-teal-500/15 border border-teal-500/30 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-teal-400" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">{user?.full_name || 'Control Room'}</div>
            <div className="text-[10px] text-emerald-400 font-medium">Direct Local Access</div>
          </div>
        </div>
        <div className="text-[10px] text-slate-500">Offline-Ready Local AI Mode</div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex text-slate-100">
      <aside className="hidden lg:block shrink-0">{sidebarContent}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="relative z-10">{sidebarContent}</div>
          <div className="flex-1 bg-black/70 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-[#142556]/80 backdrop-blur-xl border-b border-indigo-400/25 px-4 flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button onClick={() => setMobileOpen(true)} className="lg:hidden text-slate-300 hover:text-white">
              <Menu className="w-5 h-5" />
            </button>
            <select
              value={selectedJunctionId}
              onChange={(e) => setSelectedJunctionId(Number(e.target.value))}
              className="bg-navy-800/90 border border-navy-600/80 rounded-xl px-3 py-1.5 text-xs font-semibold text-white focus:outline-none focus:border-teal-400"
            >
              {junctions.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.code} — {j.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <Link
              to="/cctv"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-gradient-to-r from-cyan-500/20 to-blue-500/20 text-cyan-200 border border-cyan-500/40 hover:border-cyan-400 transition-colors"
            >
              <Clapperboard className="w-3.5 h-3.5 text-cyan-300" /> Analyze CCTV Video
            </Link>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                backendOnline
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/40'
                  : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${backendOnline ? 'bg-emerald-400 animate-ping' : 'bg-rose-400'}`} />
              API: {backendOnline ? 'LIVE' : 'OFFLINE'}
            </span>
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                webcamActive
                  ? 'bg-teal-500/15 text-teal-300 border-teal-500/40'
                  : 'bg-slate-800/60 text-slate-300 border-slate-600/70'
              }`}
            >
              WEBCAM: {webcamActive ? 'STREAMING AI' : 'STANDBY'}
            </span>
            {signalState && (
              <span className="hidden sm:inline-flex px-2.5 py-1 rounded-full text-[11px] font-semibold bg-blue-500/15 text-blue-300 border border-blue-500/40">
                {signalState.mode.toUpperCase()} · {signalState.active_phase} ({signalState.remaining_s}s)
              </span>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6 overflow-y-auto animate-fade-slide">{children}</main>
      </div>
    </div>
  );
};
