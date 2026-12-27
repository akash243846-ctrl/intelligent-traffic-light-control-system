import React, { useEffect, useState } from 'react';
import { Cpu, HardDrive, RefreshCw, WifiOff } from 'lucide-react';
import { api } from '../services/api';
import { useTraffic } from '../context/TrafficContext';

export const SystemHealthPage: React.FC = () => {
  const { health, refreshAll } = useTraffic();
  const [history, setHistory] = useState<any[]>([]);

  const checkAndPersist = async () => {
    await api.getSystemHealth(true);
    const hist = await api.getSystemHealthHistory();
    setHistory(hist);
    await refreshAll();
  };

  useEffect(() => {
    api.getSystemHealthHistory().then(setHistory).catch(() => {});
  }, []);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">System Health & Offline Diagnostics</h1>
          <p className="text-xs text-slate-400">
            Monitors hardware compute, GPU/CPU execution mode, SQLite database status, local weights cache, and camera health.
          </p>
        </div>
        <button
          onClick={checkAndPersist}
          className="px-3.5 py-2 rounded-lg bg-teal-500 hover:bg-teal-400 text-navy-950 font-bold text-xs flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Record Health Snapshot
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Cpu className="w-4 h-4 text-teal-400" /> CPU & RAM Usage
          </div>
          <div className="text-lg font-bold text-white mt-2">
            CPU {health?.cpu_pct ?? 0}% · RAM {health?.memory_pct ?? 0}%
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {health?.memory_used_gb ?? 0} / {health?.memory_total_gb ?? 0} GB used
          </div>
        </div>

        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <HardDrive className="w-4 h-4 text-blue-400" /> Compute & Storage
          </div>
          <div className="text-sm font-bold text-white mt-2 truncate">{health?.gpu_name}</div>
          <div className="text-[11px] text-slate-400 mt-1">Free Disk: {health?.disk_free_gb ?? 0} GB</div>
        </div>

        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <WifiOff className="w-4 h-4 text-emerald-400" /> Local Offline Operation
          </div>
          <div className="text-lg font-bold text-emerald-400 mt-2">
            {health?.internet_offline_ready ? 'OFFLINE READY' : 'WEIGHTS MISSING'}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">Runs 100% locally on localhost after setup</div>
        </div>

        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="text-xs text-slate-400">SQLite & WebSocket Clients</div>
          <div className="text-lg font-bold text-white mt-2 uppercase">{health?.db_status || 'checking'}</div>
          <div className="text-[11px] text-slate-400 mt-1">Active WS streams: {health?.active_ws_clients ?? 0}</div>
        </div>
      </div>

      <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 overflow-x-auto">
        <h3 className="text-sm font-semibold text-white mb-3">Recorded Health Snapshots</h3>
        <table className="w-full text-left text-xs">
          <thead className="text-slate-400 border-b border-navy-700">
            <tr>
              <th className="py-2 pr-3">Time</th>
              <th className="py-2 pr-3">CPU</th>
              <th className="py-2 pr-3">RAM</th>
              <th className="py-2 pr-3">Disk Free</th>
              <th className="py-2 pr-3">Model Loaded</th>
              <th className="py-2">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-700/60">
            {history.map((h) => (
              <tr key={h.id}>
                <td className="py-2 pr-3 text-slate-400">{new Date(h.recorded_at).toLocaleString()}</td>
                <td className="py-2 pr-3">{h.cpu_pct}%</td>
                <td className="py-2 pr-3">{h.memory_pct}%</td>
                <td className="py-2 pr-3">{h.disk_free_gb} GB</td>
                <td className="py-2 pr-3">{h.model_loaded ? 'Yes' : 'No'}</td>
                <td className="py-2 text-emerald-300 font-semibold uppercase">{h.backend_status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
