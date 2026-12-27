import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Camera, Clapperboard, Cpu, Gauge, ShieldAlert, TrafficCone, Users } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../services/api';
import { useTraffic } from '../context/TrafficContext';
import { IntersectionViz } from '../components/IntersectionViz';
import { SourceBadge } from '../components/SourceBadge';

export const DashboardPage: React.FC = () => {
  const { selectedJunctionId, signalState, setSignalState, health, latestVision, webcamActive, webcamError } = useTraffic();
  const [analytics, setAnalytics] = useState<any>(null);
  const [modelsData, setModelsData] = useState<any>(null);

  useEffect(() => {
    api.getAnalyticsSummary(selectedJunctionId).then(setAnalytics).catch(() => {});
    api.getModels().then(setModelsData).catch(() => {});
  }, [selectedJunctionId, signalState?.active_phase]);

  const laneArray = signalState
    ? (['North', 'South', 'East', 'West'] as const).map((d) => ({
        lane: d,
        vehicles: signalState.lanes[d]?.vehicle_count ?? 0,
        demand: signalState.lanes[d]?.demand_score ?? 0,
        wait_s: signalState.lanes[d]?.wait_estimate_s ?? 0,
        source: signalState.lanes[d]?.data_source ?? 'virtual_lane',
      }))
    : [];

  const totalVehiclesAcrossLanes = laneArray.reduce((acc, r) => acc + r.vehicles, 0);
  const maxWait = Math.max(signalState?.ns_wait_s ?? 0, signalState?.ew_wait_s ?? 0);
  const activeModel = modelsData?.models?.find((m: any) => m.is_active);
  const phaseProgressPct = signalState
    ? Math.max(5, Math.min(100, Math.round((signalState.remaining_s / Math.max(1, signalState.allocated_green_s)) * 100)))
    : 100;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight bg-gradient-to-r from-white via-cyan-200 to-emerald-200 bg-clip-text text-transparent">
            SMARTFLOW AI Command Dashboard
          </h1>
          <p className="text-xs text-indigo-100/80">
            Real-time YOLO11n + ByteTrack vision telemetry, continuous 4-way chauraha simulation, and CCTV video traffic analysis.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/cctv"
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-400 via-sky-400 to-indigo-400 hover:brightness-110 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-cyan-500/25 transition-all"
          >
            <Clapperboard className="w-3.5 h-3.5" /> Analyze CCTV Video
          </Link>
          <Link
            to="/webcam"
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 hover:brightness-110 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-emerald-500/25 transition-all"
          >
            <Camera className="w-3.5 h-3.5" /> Open Live Webcam AI
          </Link>
        </div>
      </div>

      {/* Colorful Gradient-Accented KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="glass-panel glass-card-hover p-4 bg-gradient-to-br from-cyan-500/15 via-[#182c61]/80 to-[#14234f]/80 border-cyan-400/35">
          <div className="flex items-center justify-between">
            <span className="text-xs text-cyan-100 font-semibold">Webcam & AI Stream</span>
            <div className="p-1.5 rounded-lg bg-cyan-400/20 text-cyan-300">
              <Camera className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className={`text-lg font-extrabold ${webcamActive ? 'text-emerald-300' : 'text-amber-300'}`}>
              {webcamActive ? 'LIVE STREAMING' : 'STANDBY'}
            </span>
            <SourceBadge kind="live_webcam" />
          </div>
          <div className="text-[11px] text-indigo-100/80 mt-1.5">
            {webcamError
              ? webcamError
              : latestVision
              ? `${latestVision.fps} FPS · ${latestVision.inference_ms} ms · Tracked: ${latestVision.vehicle_count} veh`
              : 'Use Live Webcam AI or Analyze CCTV Video'}
          </div>
        </div>

        <div className="glass-panel glass-card-hover p-4 bg-gradient-to-br from-blue-500/20 via-[#182c61]/80 to-[#14234f]/80 border-sky-400/35">
          <div className="flex items-center justify-between">
            <span className="text-xs text-sky-100 font-semibold">Junction Vehicles (4-Way)</span>
            <div className="p-1.5 rounded-lg bg-sky-400/20 text-sky-300">
              <Gauge className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-2xl font-extrabold text-white">{totalVehiclesAcrossLanes}</span>
            <SourceBadge kind="calculated" />
          </div>
          <div className="text-[11px] text-indigo-100/80 mt-1.5">
            North: {signalState?.lanes?.North?.vehicle_count ?? 0} ({signalState?.lanes?.North?.data_source || 'live'}) · S/E/W: mixed virtual lanes
          </div>
        </div>

        <div className="glass-panel glass-card-hover p-4 bg-gradient-to-br from-emerald-500/18 via-[#182c61]/80 to-[#14234f]/80 border-emerald-400/35">
          <div className="flex items-center justify-between">
            <span className="text-xs text-emerald-100 font-semibold">Active Signal Countdown</span>
            <div className="p-1.5 rounded-lg bg-emerald-400/20 text-emerald-300">
              <TrafficCone className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-2xl font-extrabold text-emerald-300">{signalState?.remaining_s ?? 0}s</span>
            <span className="text-xs font-bold text-white">{signalState?.active_phase ?? 'NS_GREEN'}</span>
          </div>
          <div className="w-full h-1.5 bg-slate-900/60 rounded-full overflow-hidden mt-2">
            <div
              className="h-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-indigo-400 transition-all duration-700"
              style={{ width: `${phaseProgressPct}%` }}
            />
          </div>
          <div className="text-[11px] text-indigo-100/80 mt-1">
            Max wait: <span className="text-white font-semibold">{maxWait}s</span> · Mode:{' '}
            <span className="text-cyan-300 font-semibold">{signalState?.mode}</span>
          </div>
        </div>

        <div className="glass-panel glass-card-hover p-4 bg-gradient-to-br from-violet-500/20 via-[#182c61]/80 to-[#14234f]/80 border-violet-400/35">
          <div className="flex items-center justify-between">
            <span className="text-xs text-violet-100 font-semibold">Safety & System Health</span>
            <div className="p-1.5 rounded-lg bg-violet-400/20 text-violet-300">
              <Cpu className="w-4 h-4" />
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-lg font-extrabold text-white uppercase">{health?.backend_status || 'CHECKING'}</span>
            {signalState?.emergency_active && (
              <span className="px-2 py-0.5 rounded bg-rose-500/30 text-rose-200 border border-rose-400/60 text-[10px] font-bold animate-pulse">
                EMERGENCY
              </span>
            )}
          </div>
          <div className="text-[11px] text-indigo-100/80 mt-1.5">
            CPU {health?.cpu_pct ?? 0}% · RAM {health?.memory_pct ?? 0}% · Ped: {signalState?.pedestrian_state || 'DONT_WALK'}
          </div>
        </div>
      </div>

      {/* Main Row: 4-Way Intersection + Lane Density Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7">
          {signalState ? (
            <IntersectionViz signalState={signalState} onSignalUpdate={setSignalState} />
          ) : (
            <div className="glass-panel p-8 text-center text-sm text-indigo-200">
              Loading junction telemetry...
            </div>
          )}
        </div>

        <div className="xl:col-span-5 glass-panel p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-sm font-bold text-white">Road-Wise Demand & Vehicle Load</h3>
                <p className="text-xs text-indigo-200/75">Live webcam / video + Virtual approaches</p>
              </div>
              <SourceBadge kind="calculated" />
            </div>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={laneArray}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#3154a8" opacity={0.45} />
                  <XAxis dataKey="lane" stroke="#cbd5e1" fontSize={12} />
                  <YAxis stroke="#cbd5e1" fontSize={12} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#132352', borderColor: '#38bdf8', borderRadius: 10, fontSize: 12 }}
                  />
                  <Bar dataKey="demand" name="Demand Score (0-100)" fill="#22d3ee" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="vehicles" name="Vehicle Count" fill="#a855f7" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-indigo-400/20 grid grid-cols-2 gap-3 text-xs">
            <div className="bg-indigo-950/60 rounded-xl p-2.5 border border-indigo-400/25">
              <div className="text-indigo-200/75 text-[10px] uppercase">Active YOLO Model</div>
              <div className="font-semibold text-white truncate mt-0.5">{activeModel?.version_tag || 'yolo11n-coco-v1'}</div>
              <div className="text-[11px] text-cyan-300 font-medium">
                {activeModel?.map50 !== null && activeModel?.map50 !== undefined
                  ? `mAP50: ${(activeModel.map50 * 100).toFixed(1)}%`
                  : 'Pretrained COCO baseline'}
              </div>
            </div>
            <div className="bg-indigo-950/60 rounded-xl p-2.5 border border-indigo-400/25">
              <div className="text-indigo-200/75 text-[10px] uppercase">DB Stored Events</div>
              <div className="font-semibold text-white mt-0.5">{analytics?.total_detection_events ?? 0} detections</div>
              <div className="text-[11px] text-emerald-300">
                Avg latency: {analytics?.avg_inference_ms ? `${analytics.avg_inference_ms} ms` : 'Run webcam/video'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Alerts & Safety Status */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <div className="glass-panel p-4 flex items-start gap-3 border-amber-400/30">
          <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
          <div className="text-xs">
            <div className="font-semibold text-white">Camera Coverage Transparency</div>
            <p className="text-indigo-100/80 mt-1">
              A single laptop webcam observes one physical direction (North by default). East, West, and South lanes use uploaded CCTV videos or labeled Virtual Lanes.
            </p>
          </div>
        </div>
        <div className="glass-panel p-4 flex items-start gap-3 border-emerald-400/30">
          <Users className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" />
          <div className="text-xs">
            <div className="font-semibold text-white">Pedestrian Safety Status</div>
            <p className="text-indigo-100/80 mt-1">
              Detected pedestrians in frame: <strong className="text-white">{signalState?.pedestrian_detected_count ?? 0}</strong>. State:{' '}
              <strong className="text-emerald-300">{signalState?.pedestrian_state ?? 'DONT_WALK'}</strong>.
            </p>
          </div>
        </div>
        <div className="glass-panel p-4 flex items-start gap-3 border-rose-400/30">
          <ShieldAlert className="w-5 h-5 text-rose-300 shrink-0 mt-0.5" />
          <div className="text-xs">
            <div className="font-semibold text-white">AI Emergency & Fallback Guard</div>
            <p className="text-indigo-100/80 mt-1">
              {signalState?.emergency_active
                ? `Active preemption on ${signalState.emergency_lane} lane (auto-clears after crossing).`
                : 'No active emergency preemption. Automatic fixed-time fallback armed on camera outage.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
