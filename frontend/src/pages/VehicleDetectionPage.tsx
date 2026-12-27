import React, { useEffect, useState } from 'react';
import { RefreshCw, ScanEye } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../services/api';
import { useTraffic } from '../context/TrafficContext';
import { SourceBadge } from '../components/SourceBadge';

export const VehicleDetectionPage: React.FC = () => {
  const { selectedJunctionId, latestVision } = useTraffic();
  const [detections, setDetections] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [classFilter, setClassFilter] = useState<string>('');
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [rows, sum] = await Promise.all([
        api.getDetections(selectedJunctionId, classFilter || undefined),
        api.getAnalyticsSummary(selectedJunctionId),
      ]);
      setDetections(rows);
      setSummary(sum);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [selectedJunctionId, classFilter]);

  const classChartData = Object.entries(summary?.class_breakdown || {}).map(([name, count]) => ({
    name,
    count,
  }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-white">Vehicle Detection & ByteTrack Audit</h1>
            <SourceBadge kind="live_webcam" />
          </div>
          <p className="text-xs text-slate-400">
            Inspect genuine bounding-box detections, ByteTrack IDs, line-crossing triggers, and inference latencies recorded in SQLite.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="bg-navy-800 border border-navy-600 rounded-lg px-3 py-1.5 text-xs text-white"
          >
            <option value="">All Classes</option>
            <option value="car">car</option>
            <option value="motorcycle">motorcycle</option>
            <option value="bus">bus</option>
            <option value="truck">truck</option>
            <option value="bicycle">bicycle</option>
            <option value="person">person</option>
            <option value="auto-rickshaw">auto-rickshaw (custom)</option>
            <option value="ambulance">ambulance (custom)</option>
          </select>
          <button
            onClick={load}
            className="px-3 py-1.5 rounded-lg bg-navy-800 border border-navy-600 text-xs text-teal-300 flex items-center gap-1.5 hover:bg-navy-700"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-white">Detected Class Frequency</h3>
            <ScanEye className="w-4 h-4 text-teal-400" />
          </div>
          <div className="h-60">
            {classChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={classChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e315c" />
                  <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip contentStyle={{ backgroundColor: '#070d1f', borderColor: '#1e315c', fontSize: 12 }} />
                  <Bar dataKey="count" fill="#14b8a6" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400 text-center px-4">
                No AI detection events stored yet for this junction. Start Live Webcam or upload a traffic video to record real detections.
              </div>
            )}
          </div>
          {latestVision && (
            <div className="mt-3 p-2.5 rounded-lg bg-navy-900 border border-navy-700 text-xs text-slate-300">
              Latest live frame #{latestVision.frame_index}: <strong>{latestVision.detections.length}</strong> objects in{' '}
              <strong>{latestVision.inference_ms} ms</strong> ({latestVision.model_version})
            </div>
          )}
        </div>

        <div className="lg:col-span-7 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 overflow-x-auto">
          <h3 className="text-sm font-semibold text-white mb-3">Recent Detection Events (SQLite Log)</h3>
          <table className="w-full text-left text-xs">
            <thead className="text-slate-400 border-b border-navy-700">
              <tr>
                <th className="py-2 pr-3">Time</th>
                <th className="py-2 pr-3">Lane</th>
                <th className="py-2 pr-3">Class</th>
                <th className="py-2 pr-3">Track ID</th>
                <th className="py-2 pr-3">Conf</th>
                <th className="py-2 pr-3">Line Crossed</th>
                <th className="py-2">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-700/60">
              {detections.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-400">
                    No stored detection records matching filter.
                  </td>
                </tr>
              ) : (
                detections.map((d) => (
                  <tr key={d.id} className="hover:bg-navy-900/50">
                    <td className="py-2 pr-3 text-slate-400">{new Date(d.created_at).toLocaleTimeString()}</td>
                    <td className="py-2 pr-3 text-white">{d.lane_direction}</td>
                    <td className="py-2 pr-3 font-semibold text-teal-300">{d.vehicle_class}</td>
                    <td className="py-2 pr-3 text-slate-300">{d.track_id !== null ? `#${d.track_id}` : '—'}</td>
                    <td className="py-2 pr-3">{(d.confidence * 100).toFixed(1)}%</td>
                    <td className="py-2 pr-3">
                      {d.counted_crossing ? (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">CROSSED</span>
                      ) : (
                        <span className="text-slate-500">Tracked</span>
                      )}
                    </td>
                    <td className="py-2 text-slate-400">{d.source_type}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
