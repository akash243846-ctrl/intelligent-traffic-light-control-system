import React, { useState } from 'react';
import { GitBranch, Plus, Sliders } from 'lucide-react';
import { api } from '../services/api';
import { useTraffic } from '../context/TrafficContext';
import { SourceBadge } from '../components/SourceBadge';

export const JunctionManagementPage: React.FC = () => {
  const { junctions, selectedJunction, selectedJunctionId, refreshAll } = useTraffic();
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newLocation, setNewLocation] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await api.createJunction({ code: newCode, name: newName, location: newLocation });
      setNewCode('');
      setNewName('');
      setNewLocation('');
      setMsg('New virtual junction created.');
      await refreshAll();
    } catch (err: any) {
      setMsg(err?.message || 'Failed to create junction');
    }
  };

  const setVirtualPreset = async (lane: 'North' | 'South' | 'East' | 'West', preset: string) => {
    await api.setVirtualLane(selectedJunctionId, { lane_direction: lane, preset });
    setMsg(`Updated ${lane} virtual lane demand to '${preset}'.`);
    await refreshAll();
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-white">Junction & Virtual Lane Management</h1>
        <p className="text-xs text-slate-400">
          Configure junction timing limits, manage scalable intersections, and set deterministic traffic profiles for unobserved virtual lanes.
        </p>
      </div>

      {msg && (
        <div className="bg-teal-500/15 border border-teal-500/40 rounded-lg px-3 py-2 text-xs text-teal-200">{msg}</div>
      )}

      {/* Virtual Lane Config for Selected Junction */}
      {selectedJunction && (
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-teal-400" />
              <h3 className="text-sm font-semibold text-white">
                {selectedJunction.code} — Lane Sources & Virtual Demand Controls
              </h3>
            </div>
            <SourceBadge kind="virtual_lane" />
          </div>
          <p className="text-xs text-slate-400">
            Because one laptop webcam cannot view all 4 directions simultaneously, lanes without a live camera or uploaded video use explicitly labeled Virtual Lanes below.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {(['North', 'South', 'East', 'West'] as const).map((dir) => {
              const lane = selectedJunction.live_signal.lanes[dir];
              const cam = selectedJunction.cameras.find((c) => c.lane_direction === dir);
              return (
                <div key={dir} className="bg-navy-900 border border-navy-700 rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white">{dir} Lane</span>
                    <SourceBadge
                      kind={
                        lane?.data_source === 'live_webcam'
                          ? 'live_webcam'
                          : lane?.data_source === 'uploaded_video'
                          ? 'uploaded_video'
                          : 'virtual_lane'
                      }
                    />
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">{cam?.device_label}</div>
                  <div className="text-xs text-slate-200">
                    Count: <strong>{lane?.vehicle_count ?? 0}</strong> · Demand: <strong className="text-teal-300">{lane?.demand_score ?? 0}</strong>
                  </div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {['empty', 'low', 'medium', 'high', 'critical'].map((preset) => (
                      <button
                        key={preset}
                        onClick={() => setVirtualPreset(dir, preset)}
                        className="px-2 py-1 rounded bg-navy-800 hover:bg-teal-500/20 border border-navy-600 text-[10px] font-semibold text-slate-300 hover:text-teal-300 capitalize"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Existing Junctions & Add Form */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <GitBranch className="w-4 h-4 text-blue-400" /> Registered Junctions ({junctions.length})
          </div>
          <div className="space-y-2.5">
            {junctions.map((j) => (
              <div key={j.id} className="bg-navy-900 border border-navy-700 rounded-lg p-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-white">
                    {j.code} — {j.name}
                  </div>
                  <div className="text-[11px] text-slate-400">{j.location}</div>
                  <div className="text-[11px] text-slate-400 mt-1">
                    Min/Max Green: {j.min_green_seconds}s / {j.max_green_seconds}s · Offset: {j.offset_seconds}s · Max Wait: {j.max_wait_seconds}s
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded text-[11px] font-semibold bg-teal-500/15 text-teal-300 border border-teal-500/30">
                  {j.mode}
                </span>
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={handleCreate} className="lg:col-span-5 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Plus className="w-4 h-4 text-teal-400" /> Add Modular Virtual Junction
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Junction Code</label>
            <input
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="e.g. J4-SOUTH"
              className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-2 text-xs text-white"
              required
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Junction Name</label>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Railway Station Square"
              className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-2 text-xs text-white"
              required
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Location Description</label>
            <input
              value={newLocation}
              onChange={(e) => setNewLocation(e.target.value)}
              placeholder="e.g. South Ring Arterial (+900m)"
              className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-2 text-xs text-white"
              required
            />
          </div>
          <button type="submit" className="w-full py-2 rounded-lg bg-teal-500 hover:bg-teal-400 text-navy-950 font-bold text-xs">
            Create Junction
          </button>
        </form>
      </div>
    </div>
  );
};
