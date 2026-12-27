import React, { useEffect, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../services/api';
import { useTraffic } from '../context/TrafficContext';
import { SourceBadge } from '../components/SourceBadge';

export const TrafficPredictionPage: React.FC = () => {
  const { selectedJunctionId } = useTraffic();
  const [lane, setLane] = useState<'North' | 'South' | 'East' | 'West'>('North');
  const [pred, setPred] = useState<any>(null);

  useEffect(() => {
    api.getPrediction(selectedJunctionId, lane).then(setPred).catch(() => {});
  }, [selectedJunctionId, lane]);

  const chartSeries = [
    ...(pred?.history || []).map((h: any, idx: number) => ({
      label: `T-${(pred.history.length - idx)}`,
      actual: h.demand_score,
      forecast: null,
    })),
    ...(pred?.forecasts || []).map((f: any) => ({
      label: f.horizon_label,
      actual: null,
      forecast: f.predicted_demand_score,
      upper: f.upper_bound,
      lower: f.lower_bound,
    })),
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-white">Short-Term Traffic Demand Prediction</h1>
            <SourceBadge kind="statistical_forecast" />
          </div>
          <p className="text-xs text-slate-400">
            Uses EWMA + clamped OLS trend over SQLite density history. Refuses to fabricate forecasts when fewer than 3 historical samples exist.
          </p>
        </div>

        <select
          value={lane}
          onChange={(e) => setLane(e.target.value as any)}
          className="bg-navy-800 border border-navy-600 rounded-lg px-3 py-1.5 text-xs text-white"
        >
          <option value="North">North Lane</option>
          <option value="South">South Lane</option>
          <option value="East">East Lane</option>
          <option value="West">West Lane</option>
        </select>
      </div>

      {pred?.status === 'insufficient_history' ? (
        <div className="bg-navy-800/80 border border-amber-500/40 rounded-xl p-6 text-center space-y-2">
          <TrendingUp className="w-8 h-8 text-amber-400 mx-auto" />
          <div className="text-sm font-bold text-white">Insufficient Historical Data ({pred.history_count}/3 records)</div>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">{pred.message}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-white">{pred?.method}</h3>
              <span className="text-xs text-teal-300">History Samples: {pred?.history_count}</span>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e315c" />
                  <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                  <YAxis domain={[0, 100]} stroke="#94a3b8" fontSize={11} />
                  <Tooltip contentStyle={{ backgroundColor: '#070d1f', borderColor: '#1e315c', fontSize: 12 }} />
                  <Line type="monotone" dataKey="actual" name="Observed Demand" stroke="#38bdf8" strokeWidth={2.5} dot={{ r: 3 }} />
                  <Line type="monotone" dataKey="forecast" name="Statistical Forecast" stroke="#a855f7" strokeDasharray="5 5" strokeWidth={2.5} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-4 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-2.5">
            <h3 className="text-sm font-semibold text-white">Horizon Projections</h3>
            {(pred?.forecasts || []).map((f: any) => (
              <div key={f.horizon_label} className="bg-navy-900 border border-navy-700 rounded-lg p-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-bold text-violet-300">{f.horizon_label}</div>
                  <div className="text-[10px] text-slate-400">
                    Band: {f.lower_bound} – {f.upper_bound}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-bold text-white">{f.predicted_demand_score}</div>
                  <div className="text-[10px] text-slate-400">~{f.predicted_vehicle_count} veh</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
