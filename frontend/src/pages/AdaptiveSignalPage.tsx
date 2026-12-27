import React, { useEffect, useState } from 'react';
import { ShieldCheck, TrafficCone } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../services/api';
import { useTraffic } from '../context/TrafficContext';
import { IntersectionViz } from '../components/IntersectionViz';
import { SourceBadge } from '../components/SourceBadge';

export const AdaptiveSignalPage: React.FC = () => {
  const { selectedJunctionId, signalState, setSignalState } = useTraffic();
  const [comparison, setComparison] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);

  const loadExtras = async () => {
    const [comp, hist] = await Promise.all([
      api.getSignalComparison(selectedJunctionId),
      api.getSignalHistory(selectedJunctionId, 20),
    ]);
    setComparison(comp);
    setHistory(hist);
  };

  useEffect(() => {
    loadExtras().catch(() => {});
  }, [selectedJunctionId, signalState?.active_phase, signalState?.mode]);

  const handleModeSwitch = async (mode: 'adaptive' | 'fixed_fallback' | 'manual') => {
    const res = await api.switchSignalMode(
      selectedJunctionId,
      mode,
      `Operator manually selected ${mode} mode`
    );
    setSignalState(res);
  };

  const chartData = comparison
    ? [
        {
          name: 'Fixed-Time (30s/30s)',
          avgDelay: comparison.fixed_time.weighted_avg_delay_s,
          nsGreen: comparison.fixed_time.ns_green_s,
          ewGreen: comparison.fixed_time.ew_green_s,
        },
        {
          name: 'SMARTFLOW Adaptive',
          avgDelay: comparison.adaptive.weighted_avg_delay_s,
          nsGreen: comparison.adaptive.ns_green_s,
          ewGreen: comparison.adaptive.ew_green_s,
        },
      ]
    : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-white">Adaptive Signal Controller</h1>
            <SourceBadge kind="software_simulation" />
          </div>
          <p className="text-xs text-slate-400">
            Demand-weighted green allocation with min/max bounds, amber & all-red safety clearance, starvation fairness, and automatic fixed-time fallback.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {(['adaptive', 'fixed_fallback', 'manual'] as const).map((m) => (
            <button
              key={m}
              onClick={() => handleModeSwitch(m)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                signalState?.mode === m
                  ? 'bg-teal-500 text-navy-950 border-teal-400'
                  : 'bg-navy-800 text-slate-300 border-navy-600 hover:bg-navy-700'
              }`}
            >
              {m.replace('_', ' ').toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      {signalState && <IntersectionViz signalState={signalState} onSignalUpdate={setSignalState} />}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Fixed-Time vs Adaptive Delay Benchmark</h3>
            <SourceBadge kind="calculated" />
          </div>
          {comparison && (
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="bg-navy-900 rounded-lg p-2.5 border border-navy-700">
                <div className="text-slate-400 text-[10px]">Fixed Avg Delay</div>
                <div className="text-sm font-bold text-amber-300">{comparison.fixed_time.weighted_avg_delay_s}s</div>
              </div>
              <div className="bg-navy-900 rounded-lg p-2.5 border border-navy-700">
                <div className="text-slate-400 text-[10px]">Adaptive Avg Delay</div>
                <div className="text-sm font-bold text-emerald-400">{comparison.adaptive.weighted_avg_delay_s}s</div>
              </div>
              <div className="bg-navy-900 rounded-lg p-2.5 border border-navy-700">
                <div className="text-slate-400 text-[10px]">Measured Delta</div>
                <div className="text-sm font-bold text-teal-300">{comparison.delay_reduction_pct}%</div>
              </div>
            </div>
          )}
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e315c" />
                <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                <YAxis stroke="#94a3b8" fontSize={11} />
                <Tooltip contentStyle={{ backgroundColor: '#070d1f', borderColor: '#1e315c', fontSize: 12 }} />
                <Bar dataKey="avgDelay" name="Weighted Avg Delay (s)" fill="#2dd4bf" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Hard interlock verified: conflicting North/South and East/West green phases are programmatically blocked.</span>
          </div>
        </div>

        <div className="lg:col-span-6 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 overflow-x-auto">
          <div className="flex items-center gap-2 mb-3">
            <TrafficCone className="w-4 h-4 text-teal-400" />
            <h3 className="text-sm font-semibold text-white">Recent Signal State Transitions</h3>
          </div>
          <table className="w-full text-left text-xs">
            <thead className="text-slate-400 border-b border-navy-700">
              <tr>
                <th className="py-2 pr-2">Time</th>
                <th className="py-2 pr-2">Phase</th>
                <th className="py-2 pr-2">Green</th>
                <th className="py-2 pr-2">Mode</th>
                <th className="py-2">Decision Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-700/60">
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="py-2 pr-2 text-slate-400">{new Date(h.created_at).toLocaleTimeString()}</td>
                  <td className="py-2 pr-2 font-bold text-teal-300">{h.active_phase}</td>
                  <td className="py-2 pr-2">{h.allocated_green_s}s</td>
                  <td className="py-2 pr-2 text-slate-300">{h.mode}</td>
                  <td className="py-2 text-slate-300">{h.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
