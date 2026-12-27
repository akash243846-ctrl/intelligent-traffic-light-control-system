import React, { useEffect, useState } from 'react';
import { Footprints, Users } from 'lucide-react';
import { api } from '../services/api';
import { useTraffic } from '../context/TrafficContext';
import { SourceBadge } from '../components/SourceBadge';

export const PedestrianManagementPage: React.FC = () => {
  const { selectedJunctionId, signalState, setSignalState } = useTraffic();
  const [data, setData] = useState<any>(null);
  const [direction, setDirection] = useState<'ALL' | 'North' | 'South' | 'East' | 'West'>('ALL');
  const [walkSec, setWalkSec] = useState(10);
  const [clearSec, setClearSec] = useState(4);

  const load = () => {
    api.getPedestrians(selectedJunctionId).then(setData).catch(() => {});
  };

  useEffect(() => {
    load();
  }, [selectedJunctionId, signalState?.pedestrian_state]);

  const handleRequest = async (source: 'manual_request' | 'webcam_person_detection') => {
    const res = await api.requestPedestrianCrossing({
      junction_id: selectedJunctionId,
      crosswalk_direction: direction,
      trigger_source: source,
      walk_duration_s: walkSec,
      clearance_duration_s: clearSec,
    });
    if (res.signal_state) setSignalState(res.signal_state);
    load();
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-white">Pedestrian Safety & Crosswalk Control</h1>
        <p className="text-xs text-slate-400">
          Combines live YOLO <code className="text-teal-300">person</code> detection with manual crosswalk request triggers, exclusive all-red walk interval, and clearance countdown.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">Crosswalk Signal State</span>
            <SourceBadge kind="software_simulation" />
          </div>
          <div
            className={`text-2xl font-extrabold mt-2 ${
              signalState?.pedestrian_state === 'WALK'
                ? 'text-emerald-400'
                : signalState?.pedestrian_state === 'CLEARANCE'
                ? 'text-amber-300'
                : 'text-slate-200'
            }`}
          >
            {signalState?.pedestrian_state || 'DONT_WALK'}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {signalState?.pedestrian_requested ? 'Crossing queued for next all-red transition' : 'No pending crosswalk request'}
          </div>
        </div>

        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">Webcam Detected Pedestrians</span>
            <SourceBadge kind="live_webcam" />
          </div>
          <div className="text-2xl font-extrabold text-lime-300 mt-2 flex items-center gap-2">
            <Users className="w-6 h-6" /> {signalState?.pedestrian_detected_count ?? 0}
          </div>
          <div className="text-xs text-slate-400 mt-1">From real YOLO <code className="text-slate-200">person</code> class detections</div>
        </div>

        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 flex flex-col justify-between">
          <div className="text-xs text-slate-400">Safety Intervals</div>
          <div className="text-sm font-semibold text-white mt-1">
            Walk: {walkSec}s · Flashing Clearance: {clearSec}s
          </div>
          <div className="text-[11px] text-slate-400 mt-1">All vehicular lanes held RED during pedestrian walk & clearance.</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Footprints className="w-4 h-4 text-teal-400" /> Request Pedestrian Phase
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Crosswalk Zone</label>
            <select
              value={direction}
              onChange={(e) => setDirection(e.target.value as any)}
              className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-2 text-xs text-white"
            >
              <option value="ALL">All-Way Pedestrian Scramble</option>
              <option value="North">North Crosswalk</option>
              <option value="South">South Crosswalk</option>
              <option value="East">East Crosswalk</option>
              <option value="West">West Crosswalk</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">Walk Duration (s)</label>
              <input
                type="number"
                min={5}
                max={25}
                value={walkSec}
                onChange={(e) => setWalkSec(Number(e.target.value))}
                className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Clearance (s)</label>
              <input
                type="number"
                min={3}
                max={10}
                value={clearSec}
                onChange={(e) => setClearSec(Number(e.target.value))}
                className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-2 text-xs text-white"
              />
            </div>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              onClick={() => handleRequest('manual_request')}
              className="flex-1 py-2 rounded-lg bg-teal-500 hover:bg-teal-400 text-navy-950 font-bold text-xs"
            >
              Manual Crosswalk Pushbutton
            </button>
            <button
              onClick={() => handleRequest('webcam_person_detection')}
              className="flex-1 py-2 rounded-lg bg-navy-700 hover:bg-navy-600 border border-navy-500 text-white font-semibold text-xs"
            >
              Trigger via Vision Count
            </button>
          </div>
        </div>

        <div className="lg:col-span-7 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 overflow-x-auto">
          <h3 className="text-sm font-semibold text-white mb-3">Pedestrian Crossing Log</h3>
          <table className="w-full text-left text-xs">
            <thead className="text-slate-400 border-b border-navy-700">
              <tr>
                <th className="py-2 pr-2">Time</th>
                <th className="py-2 pr-2">Zone</th>
                <th className="py-2 pr-2">Trigger</th>
                <th className="py-2 pr-2">Persons</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-700/60">
              {(data?.events || []).map((ev: any) => (
                <tr key={ev.id}>
                  <td className="py-2 pr-2 text-slate-400">{new Date(ev.created_at).toLocaleTimeString()}</td>
                  <td className="py-2 pr-2 text-white font-semibold">{ev.crosswalk_direction}</td>
                  <td className="py-2 pr-2 text-slate-300">{ev.trigger_source}</td>
                  <td className="py-2 pr-2">{ev.detected_pedestrians}</td>
                  <td className="py-2 text-teal-300 uppercase font-semibold">{ev.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
