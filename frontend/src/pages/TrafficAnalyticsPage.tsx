import React, { useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../services/api';
import { useTraffic } from '../context/TrafficContext';
import { SourceBadge } from '../components/SourceBadge';

export const TrafficAnalyticsPage: React.FC = () => {
  const { selectedJunctionId } = useTraffic();
  const [summary, setSummary] = useState<any>(null);

  useEffect(() => {
    api.getAnalyticsSummary(selectedJunctionId).then(setSummary).catch(() => {});
  }, [selectedJunctionId]);

  const congestionData = Object.entries(summary?.congestion_distribution || {}).map(([level, count]) => ({
    level,
    count,
  }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-white">Traffic Analytics & Historical Trends</h1>
            <SourceBadge kind="calculated" />
          </div>
          <p className="text-xs text-slate-400">
            SQLite-backed demand, waiting time, hourly vehicle counts, and congestion distribution across live webcam, uploaded videos, and virtual lanes.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="text-xs text-slate-400">Stored Detections</div>
          <div className="text-2xl font-extrabold text-white mt-1">{summary?.total_detection_events ?? 0}</div>
        </div>
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="text-xs text-slate-400">Density Snapshots</div>
          <div className="text-2xl font-extrabold text-teal-300 mt-1">{summary?.total_density_records ?? 0}</div>
        </div>
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="text-xs text-slate-400">Avg Wait Estimate</div>
          <div className="text-2xl font-extrabold text-blue-300 mt-1">{summary?.avg_wait_estimate_s ?? 0}s</div>
        </div>
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="text-xs text-slate-400">Avg Inference Latency</div>
          <div className="text-2xl font-extrabold text-white mt-1">
            {summary?.avg_inference_ms ? `${summary.avg_inference_ms}ms` : '—'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="flex items-center gap-2 mb-3">
            <BarChart3 className="w-4 h-4 text-teal-400" />
            <h3 className="text-sm font-semibold text-white">Demand Score & Wait Time Trend</h3>
          </div>
          <div className="h-64">
            {(summary?.trend_series || []).length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={summary.trend_series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e315c" />
                  <XAxis dataKey="timestamp" stroke="#94a3b8" fontSize={10} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip contentStyle={{ backgroundColor: '#070d1f', borderColor: '#1e315c', fontSize: 12 }} />
                  <Area type="monotone" dataKey="demand_score" name="Demand Score" stroke="#2dd4bf" fill="#14b8a6" fillOpacity={0.2} />
                  <Area type="monotone" dataKey="wait_estimate_s" name="Est. Wait (s)" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.15} />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                No density history recorded yet. Start webcam detection or configure virtual lanes to log snapshots.
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <h3 className="text-sm font-semibold text-white mb-3">Congestion Level Distribution</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={congestionData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e315c" />
                <XAxis dataKey="level" stroke="#94a3b8" fontSize={12} />
                <YAxis stroke="#94a3b8" fontSize={12} />
                <Tooltip contentStyle={{ backgroundColor: '#070d1f', borderColor: '#1e315c', fontSize: 12 }} />
                <Bar dataKey="count" name="Snapshots" fill="#38bdf8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
};
