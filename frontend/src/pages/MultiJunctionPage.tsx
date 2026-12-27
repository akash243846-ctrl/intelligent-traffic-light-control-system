import React, { useEffect, useState } from 'react';
import { Network, Save } from 'lucide-react';
import { api } from '../services/api';
import { useTraffic } from '../context/TrafficContext';
import { SourceBadge } from '../components/SourceBadge';

export const MultiJunctionPage: React.FC = () => {
  const { refreshAll } = useTraffic();
  const [speed, setSpeed] = useState(40);
  const [corridor, setCorridor] = useState<any>(null);
  const [offsets, setOffsets] = useState<Record<number, number>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const load = () => {
    api
      .getCoordination(speed)
      .then((res) => {
        setCorridor(res);
        const map: Record<number, number> = {};
        res.junctions.forEach((j: any) => {
          map[j.junction_id] = j.configured_offset_s;
        });
        setOffsets(map);
      })
      .catch(() => {});
  };

  useEffect(() => {
    load();
  }, [speed]);

  const updateOffset = async (junctionId: number) => {
    await api.updateJunction(junctionId, { offset_seconds: offsets[junctionId] ?? 0 });
    setMsg(`Updated timing offset for Junction #${junctionId}`);
    load();
    refreshAll();
  };

  const applyIdealOffsets = async () => {
    if (!corridor) return;
    for (const j of corridor.junctions) {
      await api.updateJunction(j.junction_id, { offset_seconds: j.ideal_offset_s });
    }
    setMsg('Applied ideal green-wave timing offsets across all corridor junctions.');
    load();
    refreshAll();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-white">Multi-Junction Green-Wave Coordination</h1>
            <SourceBadge kind="software_simulation" />
          </div>
          <p className="text-xs text-slate-400">
            Coordinates signal phase offsets along an arterial corridor to reduce stop-and-go queues across neighbouring junctions.
          </p>
        </div>
        <button
          onClick={applyIdealOffsets}
          className="px-3.5 py-2 rounded-lg bg-teal-500 hover:bg-teal-400 text-navy-950 font-bold text-xs"
        >
          Auto-Align Green Wave Offsets
        </button>
      </div>

      {msg && <div className="bg-teal-500/15 border border-teal-500/40 rounded-lg px-3 py-2 text-xs text-teal-200">{msg}</div>}

      <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Network className="w-6 h-6 text-teal-400" />
          <div>
            <div className="text-xs text-slate-400">Corridor Synchronization Efficiency</div>
            <div className="text-2xl font-extrabold text-teal-300">
              {corridor?.overall_green_wave_efficiency_pct ?? 0}%
            </div>
          </div>
        </div>
        <div className="w-full sm:w-72">
          <div className="flex justify-between text-xs text-slate-300 mb-1">
            <span>Target Platoon Speed</span>
            <span className="font-bold text-white">{speed} km/h</span>
          </div>
          <input
            type="range"
            min={20}
            max={70}
            step={5}
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            className="w-full accent-teal-400"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {(corridor?.junctions || []).map((j: any) => (
          <div key={j.junction_id} className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white">{j.code}</span>
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300">
                {j.distance_from_origin_m}m
              </span>
            </div>
            <div className="text-xs text-slate-400">{j.name}</div>
            <div className="grid grid-cols-2 gap-2 text-xs bg-navy-900 rounded-lg p-2.5 border border-navy-700">
              <div>
                <div className="text-[10px] text-slate-400">Ideal Offset</div>
                <div className="font-bold text-teal-300">{j.ideal_offset_s}s</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Band Efficiency</div>
                <div className="font-bold text-white">{j.green_wave_efficiency_pct}%</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={180}
                value={offsets[j.junction_id] ?? 0}
                onChange={(e) => setOffsets({ ...offsets, [j.junction_id]: Number(e.target.value) })}
                className="flex-1 bg-navy-900 border border-navy-600 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
              <button
                onClick={() => updateOffset(j.junction_id)}
                className="px-3 py-1.5 rounded-lg bg-navy-700 hover:bg-navy-600 text-xs font-semibold text-teal-300 flex items-center gap-1"
              >
                <Save className="w-3.5 h-3.5" /> Save
              </button>
            </div>
            <div className="text-[11px] text-slate-400">
              Active Phase: <strong className="text-slate-200">{j.active_phase}</strong> ({j.remaining_s}s)
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
