import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, Siren } from 'lucide-react';
import { api } from '../services/api';
import { useTraffic } from '../context/TrafficContext';

export const EmergencyManagementPage: React.FC = () => {
  const { selectedJunctionId, signalState, setSignalState } = useTraffic();
  const [data, setData] = useState<any>(null);
  const [lane, setLane] = useState<'North' | 'South' | 'East' | 'West'>('North');
  const [vehicleType, setVehicleType] = useState('Ambulance');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    api.getEmergencies().then(setData).catch(() => {});
  };

  useEffect(() => {
    load();
  }, [signalState?.emergency_active]);

  const handleTrigger = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await api.triggerEmergency({
        junction_id: selectedJunctionId,
        lane_direction: lane,
        vehicle_type: vehicleType,
        detection_source: 'manual_operator',
        notes,
      });
      if (res.signal_state) setSignalState(res.signal_state);
      setNotes('');
      load();
    } catch (err: any) {
      setError(err?.message || 'Failed to activate emergency corridor');
    }
  };

  const handleClear = async (eventId: number) => {
    const res = await api.clearEmergency(eventId);
    if (res.signal_state) setSignalState(res.signal_state);
    load();
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-white">Emergency Vehicle Priority Management</h1>
        <p className="text-xs text-slate-400">
          Zero-GPS manual corridor preemption with optional custom-trained ambulance detection hook and complete audit logging.
        </p>
      </div>

      <div className="bg-amber-500/15 border border-amber-500/50 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <div>
          <div className="font-bold">AI Transparency & Safety Policy (Mitigation #6 & #11)</div>
          <p className="mt-0.5">
            {data?.safety_policy ||
              'Generic pretrained COCO weights do not detect or authenticate ambulances. Custom ambulance class active: '}{' '}
            <strong className="text-white">
              {data?.custom_ambulance_model_active ? 'YES (Custom Weights Auto-Detect + Auto-Clear)' : 'NO (Operator Confirm + AI Auto-Clear on Crossing)'}
            </strong>
            . Once priority is active, SMARTFLOW AI automatically clears Emergency Priority and restores adaptive signal timing as soon as the priority vehicle crosses the intersection.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form onSubmit={handleTrigger} className="lg:col-span-5 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Siren className="w-4 h-4 text-rose-400" /> Trigger Emergency Green Corridor
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Priority Approach Lane (No GPS Needed)</label>
            <select
              value={lane}
              onChange={(e) => setLane(e.target.value as any)}
              className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-2 text-xs text-white"
            >
              <option value="North">North Approach</option>
              <option value="South">South Approach</option>
              <option value="East">East Approach</option>
              <option value="West">West Approach</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Emergency Unit Type</label>
            <select
              value={vehicleType}
              onChange={(e) => setVehicleType(e.target.value)}
              className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-2 text-xs text-white"
            >
              <option value="Ambulance">Ambulance</option>
              <option value="Fire Engine">Fire Engine</option>
              <option value="Police Escort">Police Escort</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Dispatcher / Visual Verification Notes</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Visual siren confirmed on North corridor"
              className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>
          {error && <div className="text-xs text-rose-300">{error}</div>}
          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs flex items-center justify-center gap-1.5"
          >
            <ShieldAlert className="w-4 h-4" /> Confirm & Force Emergency Green
          </button>
        </form>

        <div className="lg:col-span-7 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 overflow-x-auto">
          <h3 className="text-sm font-semibold text-white mb-3">Emergency Preemption Audit Log</h3>
          <table className="w-full text-left text-xs">
            <thead className="text-slate-400 border-b border-navy-700">
              <tr>
                <th className="py-2 pr-2">Time</th>
                <th className="py-2 pr-2">Lane</th>
                <th className="py-2 pr-2">Type</th>
                <th className="py-2 pr-2">Confirmed By</th>
                <th className="py-2 pr-2">Status</th>
                <th className="py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-700/60">
              {(data?.events || []).map((ev: any) => (
                <tr key={ev.id}>
                  <td className="py-2 pr-2 text-slate-400">{new Date(ev.activated_at).toLocaleTimeString()}</td>
                  <td className="py-2 pr-2 font-bold text-white">{ev.lane_direction}</td>
                  <td className="py-2 pr-2 text-slate-200">{ev.vehicle_type}</td>
                  <td className="py-2 pr-2 text-slate-300">{ev.confirmed_by || 'operator'}</td>
                  <td className="py-2 pr-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        ev.status === 'active'
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {ev.status}
                    </span>
                  </td>
                  <td className="py-2">
                    {ev.status === 'active' ? (
                      <button
                        onClick={() => handleClear(ev.id)}
                        className="px-2.5 py-1 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-semibold hover:bg-emerald-500/30 flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3 h-3" /> Clear
                      </button>
                    ) : (
                      <span className="text-slate-500">Cleared</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
