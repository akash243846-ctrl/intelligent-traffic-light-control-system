import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Brain,
  CheckCircle2,
  Clapperboard,
  Clock,
  Download,
  FileVideo,
  Film,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Siren,
  Sparkles,
  TrafficCone,
  Upload,
  Video,
} from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { SourceBadge } from '../components/SourceBadge';
import { useTraffic } from '../context/TrafficContext';
import { api, createDetectionWebSocket, resolveBackendUrl } from '../services/api';

type SampleClip = { filename: string; size_mb: number; download_url: string };
type FourWayArm = 'North' | 'South' | 'East' | 'West';

interface FourWayDetection {
  class: string;
  confidence: number;
  track_id?: number | null;
  bbox: [number, number, number, number];
  crossed_line?: boolean;
  arm?: FourWayArm;
}

interface FourWayArmSnapshot {
  lane_direction: FourWayArm;
  vehicle_count: number;
  heavy_vehicle_count?: number;
  demand_score: number;
  queue_estimate_m: number;
}

interface FourWayDecision {
  timestamp_s: number;
  detections: FourWayDetection[];
  arms: Record<FourWayArm, FourWayArmSnapshot>;
  ns_demand: number;
  ew_demand: number;
  ns_vehicles: number;
  ew_vehicles: number;
  max_queue_m: number;
  active_phase: string;
  signals: Record<FourWayArm, 'GREEN' | 'RED'>;
  recommended_green_s: number;
  emergency_active_here: boolean;
  emergency_arm: FourWayArm | null;
  control_reason: string;
  spoken_en: string;
  spoken_hi: string;
}

interface TimelineSample {
  timestamp_s: number;
  vehicle_count: number;
  person_count: number;
  demand_score: number;
  ns_demand: number;
  ew_demand: number;
  queue_estimate_m: number;
  inference_ms: number;
  active_phase: string;
  signals: Record<FourWayArm, 'GREEN' | 'RED'>;
  recommended_green_s: number;
  emergency_active_here: boolean;
  emergency_arm: FourWayArm | null;
  control_reason: string;
  spoken_en: string;
  spoken_hi: string;
}

interface ScheduleEntry {
  start_time_s: number;
  phase: string;
  signals: Record<FourWayArm, 'GREEN' | 'RED'>;
  recommended_duration_s: number;
  ns_vehicles: number;
  ew_vehicles: number;
  demand_score: number;
  reason: string;
  spoken_en: string;
  spoken_hi: string;
}

const ARMS: FourWayArm[] = ['North', 'South', 'East', 'West'];

const CLASS_COLORS: Record<string, string> = {
  ambulance: '#f43f5e',
  car: '#38bdf8',
  motorcycle: '#fbbf24',
  bus: '#a78bfa',
  truck: '#fb923c',
  person: '#2dd4bf',
  bicycle: '#34d399',
};

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const CctvAnalyzerPage: React.FC = () => {
  const { junctions, selectedJunctionId, setSelectedJunctionId } = useTraffic();

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [videoTitle, setVideoTitle] = useState<string>('');
  const [theaterExpanded, setTheaterExpanded] = useState<boolean>(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState<boolean>(false);
  const [dragOver, setDragOver] = useState<boolean>(false);

  // Sample footage state
  const [sampleClips, setSampleClips] = useState<SampleClip[]>([]);
  const [loadingSample, setLoadingSample] = useState<string | null>(null);

  // Video & live stream parameters
  const [fourWayMode, setFourWayMode] = useState<boolean>(true);
  const [laneDirection, setLaneDirection] = useState<FourWayArm>('North');
  const [confidence, setConfidence] = useState<number>(0.25);
  const [simulateEmergencyNow, setSimulateEmergencyNow] = useState<boolean>(false);
  const [forcedEmgArm, setForcedEmgArm] = useState<FourWayArm>('South');
  const [liveAiEnabled, setLiveAiEnabled] = useState<boolean>(true);

  // Playback state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [videoMuted, setVideoMuted] = useState<boolean>(true);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [currentTimeS, setCurrentTimeS] = useState<number>(0);
  const [durationS, setDurationS] = useState<number>(0);

  // Live WebSocket state & AI outputs
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [liveVision, setLiveVision] = useState<any | null>(null);
  const [liveDecision, setLiveDecision] = useState<FourWayDecision | null>(null);
  const [liveTimeline, setLiveTimeline] = useState<TimelineSample[]>([]);
  const [liveSchedule, setLiveSchedule] = useState<ScheduleEntry[]>([]);
  const [framesAnalyzed, setFramesAnalyzed] = useState<number>(0);

  // Optional batch report fallback / export
  const [batchLoading, setBatchLoading] = useState<boolean>(false);
  const [batchReport, setBatchReport] = useState<any | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Written Summary Language state
  const [reportLang, setReportLang] = useState<'hi' | 'en'>('hi');

  // DOM & Mutable refs for zero-lag loop
  const theaterContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const wsInFlightRef = useRef<boolean>(false);
  const wsLastSentAtRef = useRef<number>(0);
  const streamKeyRef = useRef<string>(`cctv_live_${Date.now()}`);
  const objectUrlRef = useRef<string>('');

  const deepScanSeqRef = useRef<number>(0);
  const calibratedSplitYRef = useRef<number>(0.65);
  const lastSchedulePhaseRef = useRef<string>('');

  // Synced control refs read inside WS callback / timer
  const liveAiEnabledRef = useRef(liveAiEnabled);
  liveAiEnabledRef.current = liveAiEnabled;
  const fourWayModeRef = useRef(fourWayMode);
  fourWayModeRef.current = fourWayMode;
  const laneDirRef = useRef(laneDirection);
  laneDirRef.current = laneDirection;
  const confidenceRef = useRef(confidence);
  confidenceRef.current = confidence;
  const simEmgRef = useRef(simulateEmergencyNow);
  simEmgRef.current = simulateEmergencyNow;
  const forcedEmgArmRef = useRef(forcedEmgArm);
  forcedEmgArmRef.current = forcedEmgArm;

  // Load 4-way sample clips library on mount
  useEffect(() => {
    api
      .listSampleCctv()
      .then((list) => setSampleClips(list || []))
      .catch(() => {});
  }, []);

  // Track browser fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsNativeFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Draw bounding boxes + 4-way overlay crisp onto overlayCanvas matched to object-contain rect
  const drawOverlay = useCallback(
    (dec: FourWayDecision | null, vis: any | null) => {
      const canvas = overlayCanvasRef.current;
      const video = videoRef.current;
      if (!canvas || !video) return;

      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (cw <= 0 || ch <= 0) return;

      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, cw, ch);

      const vw = video.videoWidth || 1280;
      const vh = video.videoHeight || 720;
      const vidRatio = vw / vh;
      const boxRatio = cw / ch;
      let drawW = cw;
      let drawH = ch;
      let offX = 0;
      let offY = 0;
      if (boxRatio > vidRatio) {
        drawH = ch;
        drawW = ch * vidRatio;
        offX = (cw - drawW) / 2;
      } else {
        drawW = cw;
        drawH = cw / vidRatio;
        offY = (ch - drawH) / 2;
      }

      // 4-Way Quadrant guide lines synced with calibrated camera horizon split_y
      if (fourWayModeRef.current) {
        const sy = (dec as any)?.split_y ?? calibratedSplitYRef.current ?? 0.65;
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([7, 7]);
        ctx.beginPath();
        ctx.moveTo(offX + drawW * 0.5, offY);
        ctx.lineTo(offX + drawW * 0.5, offY + drawH);
        ctx.moveTo(offX, offY + drawH * sy);
        ctx.lineTo(offX + drawW, offY + drawH * sy);
        ctx.stroke();
        ctx.restore();
      }

      const detections: FourWayDetection[] = dec?.detections || vis?.detections || [];
      detections.forEach((d) => {
        const [nx1, ny1, nx2, ny2] = d.bbox;
        const x1 = offX + nx1 * drawW;
        const y1 = offY + ny1 * drawH;
        const bw = Math.max(8, (nx2 - nx1) * drawW);
        const bh = Math.max(8, (ny2 - ny1) * drawH);
        const color = CLASS_COLORS[d.class] || '#38bdf8';

        ctx.strokeStyle = color;
        ctx.lineWidth = d.class === 'ambulance' ? 3 : 2;
        ctx.strokeRect(x1, y1, bw, bh);

        // Corner accent ticks
        const tick = Math.min(10, bw * 0.25, bh * 0.25);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x1, y1 + tick);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x1 + tick, y1);
        ctx.moveTo(x1 + bw - tick, y1);
        ctx.lineTo(x1 + bw, y1);
        ctx.lineTo(x1 + bw, y1 + tick);
        ctx.stroke();

        const tid = d.track_id != null ? `#${d.track_id} ` : '';
        const armTag = d.arm ? `[${d.arm[0]}] ` : '';
        const label = `${tid}${d.class} ${armTag}${Math.round(d.confidence * 100)}%`;
        ctx.font = '600 11px Inter, system-ui, sans-serif';
        const tw = ctx.measureText(label).width + 10;
        const ly = Math.max(offY + 18, y1);
        ctx.fillStyle = 'rgba(8, 15, 36, 0.85)';
        ctx.fillRect(x1, ly - 17, tw, 17);
        ctx.fillStyle = color;
        ctx.fillRect(x1, ly - 17, 3, 17);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(label, x1 + 6, ly - 5);
      });

      // Emergency corridor alert overlay
      if (dec?.emergency_active_here) {
        const bannerW = Math.min(drawW - 24, 460);
        const bx = offX + (drawW - bannerW) / 2;
        const by = offY + 12;
        ctx.fillStyle = 'rgba(190, 18, 60, 0.9)';
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.9)';
        ctx.lineWidth = 1.5;
        ctx.fillRect(bx, by, bannerW, 30);
        ctx.strokeRect(bx, by, bannerW, 30);
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 12px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          `EMERGENCY CORRIDOR ACTIVE · ${dec.emergency_arm?.toUpperCase()} ROAD GREEN`,
          bx + bannerW / 2,
          by + 19
        );
        ctx.textAlign = 'start';
      }
    },
    []
  );

  useEffect(() => {
    drawOverlay(liveDecision, liveVision);
    const onResize = () => drawOverlay(liveDecision, liveVision);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [liveDecision, liveVision, theaterExpanded, isNativeFullscreen, drawOverlay]);

  // Capture current <video> frame & transmit over live WebSocket
  const captureAndSendFrame = useCallback(() => {
    const ws = wsRef.current;
    const video = videoRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !video) return;
    if (!liveAiEnabledRef.current) return;
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;

    const now = Date.now();
    // Prevent backlog unless previous response timed out (> 3.5s)
    if (wsInFlightRef.current && now - wsLastSentAtRef.current < 3500) return;

    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement('canvas');
    }
    const c = captureCanvasRef.current;
    const targetW = Math.min(640, video.videoWidth);
    const targetH = Math.max(240, Math.round((targetW * video.videoHeight) / video.videoWidth));
    if (c.width !== targetW || c.height !== targetH) {
      c.width = targetW;
      c.height = targetH;
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, targetW, targetH);
    const dataUrl = c.toDataURL('image/jpeg', 0.78);

    wsInFlightRef.current = true;
    wsLastSentAtRef.current = now;

    ws.send(
      JSON.stringify({
        image_base64: dataUrl,
        lane_direction: laneDirRef.current,
        four_way_chauraha: fourWayModeRef.current,
        stream_key: streamKeyRef.current,
        imgsz: 640,
        confidence: confidenceRef.current,
        apply_clahe: true,
        timestamp_s: Number(video.currentTime.toFixed(2)),
        simulate_emergency: simEmgRef.current,
        forced_emg_arm: forcedEmgArmRef.current,
        split_y: calibratedSplitYRef.current,
      })
    );
  }, []);

  // Open live WebSocket whenever a video is loaded & selectedJunctionId is active
  useEffect(() => {
    if (!videoUrl) return;

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {}
      wsRef.current = null;
    }

    const ws = createDetectionWebSocket(selectedJunctionId);
    wsRef.current = ws;
    wsInFlightRef.current = false;

    ws.onopen = () => {
      setWsConnected(true);
      setTimeout(() => captureAndSendFrame(), 120);
    };

    ws.onmessage = (evt) => {
      wsInFlightRef.current = false;
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'detection_result') {
          const vis = msg.vision;
          const dec: FourWayDecision | null = msg.four_way_decision || null;
          setLiveVision(vis);
          setLiveDecision(dec);
          setFramesAnalyzed((n) => n + 1);

          if (dec) {
            const point: TimelineSample = {
              timestamp_s: dec.timestamp_s,
              vehicle_count: vis?.vehicle_count ?? 0,
              person_count: vis?.person_count ?? 0,
              demand_score: Number(Math.max(dec.ns_demand, dec.ew_demand).toFixed(1)),
              ns_demand: dec.ns_demand,
              ew_demand: dec.ew_demand,
              queue_estimate_m: dec.max_queue_m,
              inference_ms: vis?.inference_ms ?? 0,
              active_phase: dec.active_phase,
              signals: dec.signals,
              recommended_green_s: dec.recommended_green_s,
              emergency_active_here: dec.emergency_active_here,
              emergency_arm: dec.emergency_arm,
              control_reason: dec.control_reason,
              spoken_en: dec.spoken_en,
              spoken_hi: dec.spoken_hi,
            };

            setLiveTimeline((prev) => {
              const next = [...prev, point];
              return next.length > 120 ? next.slice(next.length - 120) : next;
            });

            if (dec.active_phase !== lastSchedulePhaseRef.current) {
              lastSchedulePhaseRef.current = dec.active_phase;
              const entry: ScheduleEntry = {
                start_time_s: dec.timestamp_s,
                phase: dec.active_phase,
                signals: dec.signals,
                recommended_duration_s: dec.recommended_green_s,
                ns_vehicles: dec.ns_vehicles,
                ew_vehicles: dec.ew_vehicles,
                demand_score: Number(Math.max(dec.ns_demand, dec.ew_demand).toFixed(1)),
                reason: dec.control_reason,
                spoken_en: dec.spoken_en,
                spoken_hi: dec.spoken_hi,
              };
              setLiveSchedule((prev) => [entry, ...prev].slice(0, 30));
            }
          }
        }
      } catch {}
    };

    ws.onclose = () => {
      setWsConnected(false);
      wsInFlightRef.current = false;
    };
    ws.onerror = () => {
      setWsConnected(false);
      wsInFlightRef.current = false;
    };

    return () => {
      try {
        ws.close();
      } catch {}
      wsRef.current = null;
      setWsConnected(false);
    };
  }, [videoUrl, selectedJunctionId, captureAndSendFrame]);

  // Frame streaming ticker (~3 FPS while video is playing)
  useEffect(() => {
    if (!videoUrl || !isPlaying || !liveAiEnabled) return;
    const timer = setInterval(() => {
      captureAndSendFrame();
    }, 320);
    return () => clearInterval(timer);
  }, [videoUrl, isPlaying, liveAiEnabled, captureAndSendFrame]);

  // Cleanup resources on unmount
  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {}
      }
    };
  }, []);

  // Background full-video AI inspection so video plays live while AI predicts the exact control schedule
  const runDeepVideoAnalysis = useCallback(
    async (file: File, scanSeq: number, junctionId: number, armDir: FourWayArm, confVal: number, fourWay: boolean) => {
      setBatchLoading(true);
      setErrorMsg('');
      try {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('lane_direction', armDir);
        fd.append('max_sampled_frames', '20');
        fd.append('confidence', String(confVal));
        fd.append('simulate_emergency_midvideo', 'false');
        fd.append('four_way_chauraha', String(fourWay));
        const data = await api.analyzeCctv(junctionId, fd);
        if (deepScanSeqRef.current !== scanSeq) return;

        setBatchReport(data);
        if (typeof data?.split_y === 'number') {
          calibratedSplitYRef.current = data.split_y;
        }
      } catch (err: any) {
        if (deepScanSeqRef.current === scanSeq) {
          setErrorMsg(err?.message || 'Full-video deep AI analysis failed.');
        }
      } finally {
        if (deepScanSeqRef.current === scanSeq) {
          setBatchLoading(false);
        }
      }
    },
    []
  );

  // Helper to activate any File immediately into full-screen theater & launch live + deep AI together
  const activateVideoFile = useCallback(
    (file: File, title?: string) => {
      const nextScanSeq = ++deepScanSeqRef.current;
      calibratedSplitYRef.current = 0.65;
      lastSchedulePhaseRef.current = '';
      streamKeyRef.current = `cctv_live_${Date.now()}`;

      setErrorMsg('');
      setBatchReport(null);
      setLiveVision(null);
      setLiveDecision(null);
      setLiveTimeline([]);
      setLiveSchedule([]);
      setFramesAnalyzed(0);

      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      const nextUrl = URL.createObjectURL(file);
      objectUrlRef.current = nextUrl;

      setSelectedFile(file);
      setVideoUrl(nextUrl);
      setVideoTitle(title || file.name);
      setLiveAiEnabled(true);
      setTheaterExpanded(true);

      runDeepVideoAnalysis(file, nextScanSeq, selectedJunctionId, laneDirection, confidence, fourWayMode);
    },
    [runDeepVideoAnalysis, selectedJunctionId, laneDirection, confidence, fourWayMode]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      activateVideoFile(file, file.name);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      activateVideoFile(file, file.name);
    }
  };

  const handleUseSample = async (clip: SampleClip) => {
    setLoadingSample(clip.filename);
    setErrorMsg('');
    try {
      const resp = await fetch(resolveBackendUrl(clip.download_url));
      if (!resp.ok) throw new Error('Failed to fetch sample video.');
      const blob = await resp.blob();
      const file = new File([blob], clip.filename, { type: 'video/mp4' });
      activateVideoFile(file, clip.filename);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load sample video.');
    } finally {
      setLoadingSample(null);
    }
  };

  const togglePlayPause = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused || v.ended) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const handleRestartVideo = () => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = 0;
    v.play().catch(() => {});
  };

  const toggleNativeFullscreen = async () => {
    const el = theaterContainerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {}
  };

  const handleBatchReport = async () => {
    if (!selectedFile) return;
    const nextScanSeq = ++deepScanSeqRef.current;
    await runDeepVideoAnalysis(selectedFile, nextScanSeq, selectedJunctionId, laneDirection, confidence, fourWayMode);
  };

  // Running metrics preferring calibrated deep report when ready
  const liveStats = useMemo(() => {
    if (batchReport?.summary && batchReport?.fixed_vs_adaptive) {
      return {
        avgNs: Number(batchReport.fixed_vs_adaptive.input_demands?.ns_demand ?? 0),
        avgEw: Number(batchReport.fixed_vs_adaptive.input_demands?.ew_demand ?? 0),
        avgLatency: Number(batchReport.summary.avg_inference_ms ?? 0),
        peakVehicles: Object.values(batchReport.summary.peak_class_counts || {}).reduce<number>(
          (acc, v) => acc + Number(v || 0),
          0
        ),
        fixedWaitS: Number(batchReport.fixed_vs_adaptive.fixed_time?.weighted_avg_delay_s ?? 0),
        adaptiveWaitS: Number(batchReport.fixed_vs_adaptive.adaptive?.weighted_avg_delay_s ?? 0),
        reductionPct: Math.max(0, Number(batchReport.summary.delay_reduction_vs_fixed_pct ?? 0)),
      };
    }
    if (liveTimeline.length === 0) {
      return {
        avgNs: 0,
        avgEw: 0,
        avgLatency: 0,
        peakVehicles: 0,
        fixedWaitS: 0,
        adaptiveWaitS: 0,
        reductionPct: 0,
      };
    }
    const avgNs = liveTimeline.reduce((s, p) => s + p.ns_demand, 0) / liveTimeline.length;
    const avgEw = liveTimeline.reduce((s, p) => s + p.ew_demand, 0) / liveTimeline.length;
    const avgLatency = liveTimeline.reduce((s, p) => s + p.inference_ms, 0) / liveTimeline.length;
    const peakVehicles = Math.max(...liveTimeline.map((p) => p.vehicle_count));
    return {
      avgNs: Number(avgNs.toFixed(1)),
      avgEw: Number(avgEw.toFixed(1)),
      avgLatency: Number(avgLatency.toFixed(1)),
      peakVehicles,
      fixedWaitS: 0,
      adaptiveWaitS: 0,
      reductionPct: 0,
    };
  }, [batchReport, liveTimeline]);

  // Active time-slot from full-video schedule matching video playback time
  const activeScheduleSlot = useMemo(() => {
    const sched: any[] = batchReport?.signal_schedule || [];
    if (sched.length === 0) return null;
    return (
      sched.find((item) => currentTimeS >= item.start_time_s && currentTimeS <= item.end_time_s + 0.5) ||
      sched[sched.length - 1]
    );
  }, [batchReport, currentTimeS]);

  const currentScriptText = useMemo(() => {
    if (simulateEmergencyNow && liveDecision) {
      return reportLang === 'hi' ? liveDecision.spoken_hi : liveDecision.spoken_en;
    }
    if (batchReport) {
      return reportLang === 'hi' ? batchReport.full_voice_report_hi : batchReport.full_voice_report_en;
    }
    if (batchLoading) {
      return reportLang === 'hi'
        ? 'पूरी वीडियो का गहराई से विश्लेषण और ट्रैफ़िक भविष्यवाणी तैयार की जा रही है (लाइव डिटेक्शन चालू है)...'
        : 'Deep AI inspection running on full video timeline while live detection streams — preparing control schedule & forecast...';
    }
    return reportLang === 'hi'
      ? 'वीडियो अपलोड होते ही स्मार्टफ़्लो एआई पूरा विश्लेषण और सिग्नल प्लान स्क्रीन पर दिखाएगा।'
      : 'Upload any traffic video to view instant fullscreen playback, signal timing plan, and AI prediction.';
  }, [simulateEmergencyNow, liveDecision, batchReport, batchLoading, reportLang]);

  const bottomBannerText = useMemo(() => {
    if (simulateEmergencyNow && liveDecision) {
      return reportLang === 'hi' ? liveDecision.spoken_hi : liveDecision.spoken_en;
    }
    if (activeScheduleSlot) {
      return reportLang === 'hi' ? activeScheduleSlot.action_hi : activeScheduleSlot.reason;
    }
    return currentScriptText;
  }, [simulateEmergencyNow, liveDecision, activeScheduleSlot, reportLang, currentScriptText]);

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight bg-gradient-to-r from-cyan-300 via-white to-violet-300 bg-clip-text text-transparent">
              Live 4-Way Chauraha Video AI Theater
            </h1>
            <SourceBadge kind="uploaded_video" />
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-400/40">
              <Sparkles className="w-3 h-3" /> Real-Time Video + Signal Prediction
            </span>
          </div>
          <p className="text-sm text-slate-300 mt-1">
            Upload any CCTV footage or play an Indian 4-way chauraha video — video immediately opens full-screen and runs live YOLO11n detection + signal recommendations simultaneously.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {videoUrl && (
            <button
              onClick={() => setTheaterExpanded(true)}
              className="btn-primary flex items-center gap-2 text-xs px-4 py-2"
            >
              <Maximize2 className="w-4 h-4" /> Open Fullscreen Theater
            </button>
          )}
          <label className="btn-ghost flex items-center gap-2 text-xs cursor-pointer border border-cyan-400/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20">
            <Upload className="w-4 h-4" /> Upload Video
            <input type="file" accept="video/*,.mp4,.avi,.mov,.mkv,.webm" className="hidden" onChange={handleFileChange} />
          </label>
        </div>
      </div>

      {/* Upload Dropzone & Sample Clips Library */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-5 glass-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Clapperboard className="w-4 h-4 text-cyan-400" /> Upload Footage (Instant Fullscreen Live AI)
            </h2>
            <select
              value={selectedJunctionId}
              onChange={(e) => setSelectedJunctionId(Number(e.target.value))}
              className="bg-navy-900 border border-indigo-400/30 rounded-lg px-2.5 py-1 text-xs text-white"
            >
              {junctions.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.code} — {j.name}
                </option>
              ))}
            </select>
          </div>

          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-7 text-center cursor-pointer transition-all ${
              dragOver
                ? 'border-cyan-300 bg-cyan-500/20 scale-[1.01]'
                : 'border-indigo-400/40 bg-gradient-to-br from-indigo-500/10 via-cyan-500/10 to-teal-500/10 hover:border-cyan-400/70'
            }`}
          >
            <input type="file" accept="video/*,.mp4,.avi,.mov,.mkv,.webm" className="hidden" onChange={handleFileChange} />
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-cyan-400 to-indigo-500 flex items-center justify-center shadow-lg shadow-cyan-500/30 mb-3">
              <FileVideo className="w-6 h-6 text-slate-950" />
            </div>
            <div className="text-sm font-bold text-white">
              {selectedFile ? selectedFile.name : 'Click or Drag & Drop CCTV Video Here'}
            </div>
            <div className="text-xs text-slate-300 mt-1">
              MP4, AVI, MOV, MKV · Video opens full screen immediately & analyzes frame-by-frame live
            </div>
          </label>

          {/* Analysis Mode & Voice Presets */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <button
              type="button"
              onClick={() => setFourWayMode(true)}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                fourWayMode
                  ? 'bg-cyan-500/20 border-cyan-400 text-white'
                  : 'bg-navy-900/60 border-navy-600 text-slate-300'
              }`}
            >
              <div className="font-bold">4-Way Chauraha Mode</div>
              <div className="text-[11px] text-slate-300 mt-0.5">All 4 road signals analyzed simultaneously</div>
            </button>
            <button
              type="button"
              onClick={() => setFourWayMode(false)}
              className={`p-2.5 rounded-xl border text-left transition-all ${
                !fourWayMode
                  ? 'bg-violet-500/20 border-violet-400 text-white'
                  : 'bg-navy-900/60 border-navy-600 text-slate-300'
              }`}
            >
              <div className="font-bold">Single Road Focus ({laneDirection})</div>
              <div className="text-[11px] text-slate-300 mt-0.5">Analyze one dedicated approach lane</div>
            </button>
          </div>

          {!fourWayMode && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-300">Focus Arm:</span>
              {ARMS.map((arm) => (
                <button
                  key={arm}
                  onClick={() => setLaneDirection(arm)}
                  className={`px-2.5 py-1 rounded-lg border font-semibold ${
                    laneDirection === arm
                      ? 'bg-cyan-500/25 border-cyan-400 text-white'
                      : 'bg-navy-900/60 border-navy-600 text-slate-300'
                  }`}
                >
                  {arm}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1.5 bg-navy-900/80 border border-indigo-400/25 rounded-lg p-1 text-xs">
              <button
                onClick={() => setReportLang('hi')}
                className={`px-2.5 py-1 rounded-md font-bold transition-all ${
                  reportLang === 'hi' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                Hindi Report
              </button>
              <button
                onClick={() => setReportLang('en')}
                className={`px-2.5 py-1 rounded-md font-bold transition-all ${
                  reportLang === 'en' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                English Report
              </button>
            </div>
            <div className="text-[11px] text-slate-400">Conf ≥ {confidence.toFixed(2)}</div>
          </div>
          <input
            type="range"
            min="0.15"
            max="0.6"
            step="0.05"
            value={confidence}
            onChange={(e) => setConfidence(Number(e.target.value))}
            className="w-full accent-cyan-400"
          />

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" /> {errorMsg}
            </div>
          )}
        </div>

        {/* Sample 4-Way Chauraha Clips Library */}
        <div className="xl:col-span-7 glass-card p-5 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Film className="w-4 h-4 text-amber-300" /> Ready Indian Chauraha & Traffic CCTV Clips
              </h2>
              <p className="text-xs text-slate-300">
                1-click plays the footage fullscreen while YOLO11n detects vehicles & predicts the optimal 4-way signal schedule
              </p>
            </div>
            <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/30 font-semibold">
              {sampleClips.length} Clips Available
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[300px] overflow-y-auto pr-1">
            {sampleClips.map((clip) => (
              <div
                key={clip.filename}
                className="p-3.5 rounded-xl bg-navy-900/70 border border-indigo-400/25 hover:border-cyan-400/50 transition-all flex flex-col justify-between gap-2.5"
              >
                <div>
                  <div className="text-xs font-bold text-white break-all">{clip.filename}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-2">
                    <span>{clip.size_mb} MB</span>
                    <span>·</span>
                    <span>MP4 Real-Road Stream</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleUseSample(clip)}
                    disabled={loadingSample === clip.filename}
                    className="btn-primary flex-1 py-1.5 text-xs flex items-center justify-center gap-1.5"
                  >
                    {loadingSample === clip.filename ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Loading...
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" /> Play Fullscreen & Analyze Live
                      </>
                    )}
                  </button>
                  <a
                    href={resolveBackendUrl(clip.download_url)}
                    download={clip.filename}
                    className="btn-ghost py-1.5 px-2.5 text-xs flex items-center gap-1 border border-indigo-400/30"
                    title="Download clip"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            ))}
            {sampleClips.length === 0 && (
              <div className="col-span-full p-6 text-center text-xs text-slate-400 border border-dashed border-slate-700 rounded-xl">
                No preloaded sample videos found yet — upload any CCTV `.mp4` clip on the left!
              </div>
            )}
          </div>
        </div>
      </div>

      {/* UNIFIED VIDEO THEATER STAGE (auto-expands to full-screen fixed inset-0 z-50 immediately on upload!) */}
      {videoUrl && (
        <div
          ref={theaterContainerRef}
          className={
            theaterExpanded
              ? 'fixed inset-0 z-50 flex flex-col bg-[#060c1d] text-white'
              : 'glass-card overflow-hidden flex flex-col border border-cyan-400/35'
          }
        >
          {/* Top Cinema Control Bar */}
          <div className="h-14 px-4 border-b border-indigo-400/25 bg-[#0a132c]/95 backdrop-blur-xl flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <div className="truncate">
                <div className="text-xs sm:text-sm font-bold text-white truncate flex items-center gap-2">
                  <span>{videoTitle}</span>
                  <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/20 text-cyan-200 border border-cyan-400/40">
                    {wsConnected ? `LIVE YOLO11n · ${liveVision?.inference_ms ?? 0}ms` : 'Connecting WS...'}
                  </span>
                  <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/20 text-indigo-200">
                    {framesAnalyzed} frames AI-analyzed
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Emergency Simulator Trigger */}
              <div className="flex items-center bg-navy-900/90 border border-rose-500/35 rounded-lg p-0.5">
                <button
                  onClick={() => setSimulateEmergencyNow((v) => !v)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-all ${
                    simulateEmergencyNow
                      ? 'bg-rose-600 text-white shadow-lg shadow-rose-500/40'
                      : 'text-rose-200 hover:bg-rose-500/20'
                  }`}
                >
                  <Siren className="w-3.5 h-3.5" />
                  {simulateEmergencyNow ? 'Emergency Active' : 'Test Emergency'}
                </button>
                <select
                  value={forcedEmgArm}
                  onChange={(e) => setForcedEmgArm(e.target.value as FourWayArm)}
                  className="bg-transparent text-[11px] font-semibold text-rose-200 px-1.5 py-1 focus:outline-none"
                  title="Emergency approach road"
                >
                  {ARMS.map((arm) => (
                    <option key={arm} value={arm} className="bg-navy-900 text-white">
                      {arm}
                    </option>
                  ))}
                </select>
              </div>

              {/* Report Language Toggle */}
              <button
                onClick={() => setReportLang((l) => (l === 'hi' ? 'en' : 'hi'))}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-indigo-500/20 border border-indigo-400/40 text-indigo-100 hover:bg-indigo-500/30"
              >
                {reportLang === 'hi' ? 'Hindi Plan' : 'English Plan'}
              </button>

              <label className="px-2.5 py-1.5 rounded-lg bg-navy-800 border border-indigo-400/30 text-xs font-semibold text-cyan-200 hover:text-white flex items-center gap-1 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Upload New</span>
                <input type="file" accept="video/*,.mp4,.avi,.mov,.mkv,.webm" className="hidden" onChange={handleFileChange} />
              </label>

              <button
                onClick={toggleNativeFullscreen}
                className="px-2.5 py-1.5 rounded-lg bg-navy-800 border border-indigo-400/30 text-xs font-semibold text-slate-200 hover:text-white flex items-center gap-1"
                title="Monitor Fullscreen"
              >
                {isNativeFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                <span className="hidden md:inline">{isNativeFullscreen ? 'Exit Full' : 'Full Screen'}</span>
              </button>

              <button
                onClick={() => setTheaterExpanded((e) => !e)}
                className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 text-xs font-bold text-slate-950 hover:opacity-95 flex items-center gap-1"
              >
                {theaterExpanded ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" /> Show Charts & Analytics
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" /> Expand Fullscreen
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Main Theater Grid: Giant Video Stage + Live AI Decision HUD */}
          <div className={`flex-1 min-h-0 flex flex-col lg:flex-row ${theaterExpanded ? '' : 'min-h-[540px]'}`}>
            {/* Video + Overlay Canvas */}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-black relative">
              <div className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden">
                <video
                  ref={videoRef}
                  src={videoUrl}
                  autoPlay
                  loop
                  playsInline
                  muted={videoMuted}
                  onLoadedMetadata={(e) => {
                    const v = e.currentTarget;
                    setDurationS(v.duration || 0);
                    v.playbackRate = playbackRate;
                    v.play().catch(() => {});
                  }}
                  onPlay={() => {
                    setIsPlaying(true);
                    captureAndSendFrame();
                  }}
                  onPause={() => setIsPlaying(false)}
                  onTimeUpdate={(e) => {
                    setCurrentTimeS(e.currentTarget.currentTime || 0);
                    drawOverlay(liveDecision, liveVision);
                  }}
                  className="w-full h-full object-contain"
                />
                <canvas ref={overlayCanvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />

                {/* Bottom Video Window Guidance Caption */}
                {(liveDecision || activeScheduleSlot || batchLoading) && (
                  <div className="absolute bottom-3 left-3 right-3 pointer-events-none flex justify-center">
                    <div className="max-w-3xl px-4 py-2 rounded-xl bg-slate-950/85 backdrop-blur-md border border-cyan-400/35 text-xs sm:text-sm text-white text-center shadow-xl">
                      <span className="inline-flex items-center gap-1.5 text-cyan-300 font-bold mr-2">
                        <Brain className="w-3.5 h-3.5" />
                        {activeScheduleSlot ? `${activeScheduleSlot.window_label} · ${activeScheduleSlot.phase}` : liveDecision?.active_phase || 'DEEP SCAN'}:
                      </span>
                      {bottomBannerText}
                    </div>
                  </div>
                )}
              </div>

              {/* Scrubber & Playback Controls */}
              <div className="h-12 px-3 bg-[#091228] border-t border-indigo-400/20 flex items-center gap-3 shrink-0 text-xs">
                <button
                  onClick={togglePlayPause}
                  className="w-8 h-8 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 flex items-center justify-center hover:bg-cyan-500/30"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>
                <button
                  onClick={handleRestartVideo}
                  className="w-8 h-8 rounded-lg bg-navy-800 border border-indigo-400/25 text-slate-200 flex items-center justify-center hover:text-white"
                  title="Restart clip"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <span className="font-mono text-[11px] text-slate-300 whitespace-nowrap">
                  {formatClock(currentTimeS)} / {formatClock(durationS)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, durationS)}
                  step={0.1}
                  value={currentTimeS}
                  onChange={(e) => {
                    const t = Number(e.target.value);
                    if (videoRef.current) videoRef.current.currentTime = t;
                    setCurrentTimeS(t);
                  }}
                  className="flex-1 accent-cyan-400"
                />
                <button
                  onClick={() => setLiveAiEnabled((a) => !a)}
                  className={`px-2.5 py-1 rounded-md border font-bold text-[11px] ${
                    liveAiEnabled
                      ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                      : 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                  }`}
                >
                  {liveAiEnabled ? 'AI Streaming ON' : 'AI Paused'}
                </button>
                <select
                  value={playbackRate}
                  onChange={(e) => {
                    const r = Number(e.target.value);
                    setPlaybackRate(r);
                    if (videoRef.current) videoRef.current.playbackRate = r;
                  }}
                  className="bg-navy-900 border border-indigo-400/30 rounded-md px-1.5 py-1 text-[11px] text-white"
                >
                  <option value={0.5}>0.5x</option>
                  <option value={0.75}>0.75x</option>
                  <option value={1}>1.0x</option>
                  <option value={1.25}>1.25x</option>
                </select>
                <button
                  onClick={() => setVideoMuted((m) => !m)}
                  className="px-2 py-1 rounded-md bg-navy-800 border border-indigo-400/25 text-[11px] text-slate-300 hover:text-white"
                  title="Mute/unmute original video audio track (separate from AI voice)"
                >
                  {videoMuted ? 'Clip Muted' : 'Clip Sound'}
                </button>
              </div>
            </div>

            {/* Right Live AI Telemetry & Neural Voice HUD */}
            <div className="w-full lg:w-[370px] xl:w-[400px] border-t lg:border-t-0 lg:border-l border-indigo-400/25 bg-[#0c1633] overflow-y-auto p-4 space-y-4 shrink-0">
              {/* Live 4-Road Signal Board */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                    <TrafficCone className="w-3.5 h-3.5" /> Live 4-Way Signal Status
                  </div>
                  {liveDecision && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/25 text-indigo-200 border border-indigo-400/40">
                      Green {liveDecision.recommended_green_s}s
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {ARMS.map((arm) => {
                    const sig = liveDecision?.signals?.[arm] || (arm === 'North' || arm === 'South' ? 'GREEN' : 'RED');
                    const snap = liveDecision?.arms?.[arm];
                    const isGreen = sig === 'GREEN';
                    return (
                      <div
                        key={arm}
                        className={`p-3 rounded-xl border transition-all ${
                          isGreen
                            ? 'bg-emerald-500/15 border-emerald-400/60 shadow-lg shadow-emerald-500/15'
                            : 'bg-rose-500/10 border-rose-500/40'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-white">{arm} Road</span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                              isGreen ? 'bg-emerald-500 text-slate-950' : 'bg-rose-500 text-white'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${isGreen ? 'bg-slate-950' : 'bg-white'}`} />
                            {sig}
                          </span>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-300">
                          <span>{snap?.vehicle_count ?? 0} vehicles</span>
                          <span>Demand {snap?.demand_score?.toFixed(0) ?? 0}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* AI Traffic Control Recommendation Card */}
              <div className="p-3.5 rounded-2xl bg-gradient-to-br from-indigo-900/60 via-navy-900/90 to-cyan-950/50 border border-cyan-400/35 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Brain className="w-4 h-4 text-cyan-300" />
                    <span className="text-xs font-bold text-cyan-200">
                      AI Signal Control Strategy ({reportLang === 'hi' ? 'Hindi' : 'English'})
                    </span>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-white font-medium bg-slate-950/55 p-2.5 rounded-xl border border-indigo-400/20">
                  {currentScriptText}
                </p>

                {batchLoading && (
                  <div className="flex items-center gap-2 text-[11px] text-amber-200 bg-amber-500/15 border border-amber-400/35 px-2.5 py-1.5 rounded-lg">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>Computing complete video trend & signal timing plan...</span>
                  </div>
                )}
              </div>

              {/* AI Prediction & Cycle Timing Plan */}
              {batchReport?.prediction && (
                <div className="p-3.5 rounded-xl bg-gradient-to-br from-emerald-950/55 to-navy-900/90 border border-emerald-400/35 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-emerald-300 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" /> AI Signal Control & Prediction
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-200 uppercase">
                      {batchReport.prediction.trend_direction} ({batchReport.prediction.demand_change_pct > 0 ? '+' : ''}
                      {batchReport.prediction.demand_change_pct}%)
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2 rounded-lg bg-slate-950/60 border border-indigo-400/20">
                      <div className="text-slate-400">Optimal Green Split</div>
                      <div className="font-bold text-white mt-0.5">
                        N-S: {batchReport.summary.recommended_ns_green_s}s · E-W: {batchReport.summary.recommended_ew_green_s}s
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-950/60 border border-indigo-400/20">
                      <div className="text-slate-400">Predicted Next Cycle</div>
                      <div className="font-bold text-cyan-300 mt-0.5">
                        N-S: {batchReport.prediction.predicted_ns_green_s}s · E-W: {batchReport.prediction.predicted_ew_green_s}s
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-200">
                    Forecast: <b className="text-white">{batchReport.prediction.predicted_congestion_level}</b> ·{' '}
                    {reportLang === 'hi' ? batchReport.prediction.trend_summary_hi : batchReport.prediction.trend_summary_en}
                  </div>
                </div>
              )}

              {/* Live Vehicle Class Breakdown */}
              <div className="p-3 rounded-xl bg-navy-900/80 border border-indigo-400/25 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-white flex items-center gap-1.5">
                    <Video className="w-3.5 h-3.5 text-teal-300" /> Live Detections
                  </span>
                  <span className="text-cyan-300 font-bold">
                    {liveVision?.vehicle_count ?? 0} Vehicles · {liveVision?.person_count ?? 0} Persons
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(liveVision?.active_counts || {}).map(([cls, count]) => (
                    <span
                      key={cls}
                      className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-indigo-500/15 border border-indigo-400/30 text-slate-200"
                    >
                      {cls}: <b className="text-white">{String(count)}</b>
                    </span>
                  ))}
                  {Object.keys(liveVision?.active_counts || {}).length === 0 && (
                    <span className="text-[11px] text-slate-400">Waiting for first live AI frame...</span>
                  )}
                </div>
              </div>

              {/* Full-Video Signal Schedule ("Kab Kaun Sa Signal Dena Hai") */}
              {(batchReport?.signal_schedule?.length > 0 || liveSchedule.length > 0) && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                    Signal Control Plan (Kab Kaun Sa Signal)
                  </div>
                  <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
                    {(batchReport?.signal_schedule || liveSchedule.slice(0, 6)).map((item: any, idx: number) => {
                      const isCurrent =
                        typeof item.end_time_s === 'number' &&
                        currentTimeS >= item.start_time_s &&
                        currentTimeS <= item.end_time_s + 0.5;
                      return (
                        <div
                          key={`${item.start_time_s}-${idx}`}
                          className={`p-2 rounded-lg border text-[11px] transition-all ${
                            isCurrent
                              ? 'bg-cyan-500/20 border-cyan-400 text-white shadow-md shadow-cyan-500/15'
                              : 'bg-navy-900/70 border-indigo-400/20 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between font-bold text-white">
                            <span className="text-cyan-300">{item.phase} ({item.recommended_duration_s}s)</span>
                            <span className="text-slate-400">{item.window_label || `@${formatClock(item.start_time_s)}`}</span>
                          </div>
                          <div className="mt-0.5 leading-snug">
                            {reportLang === 'hi' && item.action_hi
                              ? item.action_hi
                              : `N/S: ${item.ns_vehicles} veh · E/W: ${item.ew_vehicles} veh`}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Real-Time Accumulated Analytics & Fixed vs Adaptive Control Plan */}
      {(liveTimeline.length > 0 || selectedFile) && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <Activity className="w-5 h-5 text-cyan-400" /> Real-Time Video Analytics & Adaptive Savings
            </h2>
            {selectedFile && (
              <button
                onClick={handleBatchReport}
                disabled={batchLoading}
                className="btn-ghost border border-cyan-400/40 text-cyan-200 text-xs flex items-center gap-2"
              >
                {batchLoading ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Running Full-File Sweep...
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Generate Complete Batch Timeline Report
                  </>
                )}
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="glass-card p-4">
              <div className="text-xs text-slate-400">Peak Frame Vehicles</div>
              <div className="text-2xl font-extrabold text-white mt-1">{liveStats.peakVehicles}</div>
              <div className="text-[11px] text-cyan-300 mt-0.5">Tracked with YOLO11n</div>
            </div>
            <div className="glass-card p-4">
              <div className="text-xs text-slate-400">Avg Demand (N-S / E-W)</div>
              <div className="text-2xl font-extrabold text-white mt-1">
                {liveStats.avgNs} / {liveStats.avgEw}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">Live 4-quadrant split</div>
            </div>
            <div className="glass-card p-4">
              <div className="text-xs text-slate-400">Delay Reduction vs Fixed</div>
              <div className="text-2xl font-extrabold text-emerald-300 mt-1">-{liveStats.reductionPct}%</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {liveStats.fixedWaitS}s fixed → {liveStats.adaptiveWaitS}s AI
              </div>
            </div>
            <div className="glass-card p-4">
              <div className="text-xs text-slate-400">Mean AI Inference</div>
              <div className="text-2xl font-extrabold text-indigo-200 mt-1">{liveStats.avgLatency} ms</div>
              <div className="text-[11px] text-slate-400 mt-0.5">Real-time frame stream</div>
            </div>
          </div>

          {(batchReport?.timeline?.length > 1 || liveTimeline.length > 1) && (
            <div className="glass-card p-5">
              <div className="text-sm font-bold text-white mb-3 flex items-center gap-2">
                <Clock className="w-4 h-4 text-cyan-400" /> North-South vs East-West Demand Curve ({batchReport?.timeline ? 'Full-Video Deep Scan' : 'Live Stream'})
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={batchReport?.timeline?.length > 1 ? batchReport.timeline : liveTimeline}>
                    <defs>
                      <linearGradient id="nsGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#2dd4bf" stopOpacity={0.5} />
                        <stop offset="95%" stopColor="#2dd4bf" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="ewGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="timestamp_s" stroke="#94a3b8" tick={{ fontSize: 11 }} unit="s" />
                    <YAxis stroke="#94a3b8" tick={{ fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '10px',
                        fontSize: '12px',
                      }}
                    />
                    <Area type="monotone" dataKey="ns_demand" name="North-South Demand" stroke="#2dd4bf" fill="url(#nsGrad)" strokeWidth={2} />
                    <Area type="monotone" dataKey="ew_demand" name="East-West Demand" stroke="#f59e0b" fill="url(#ewGrad)" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {batchReport && (
            <div className="glass-card p-5 space-y-4 border border-emerald-400/35">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="text-sm font-bold text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" /> Complete Video Signal Plan & Forecast Report
                </div>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/35 text-indigo-200">
                  {reportLang === 'hi' ? 'Hindi Summary' : 'English Summary'}
                </span>
              </div>
              <p className="text-xs text-white leading-relaxed bg-navy-900/70 p-3 rounded-xl border border-indigo-400/20">
                {reportLang === 'hi' ? batchReport.full_voice_report_hi : batchReport.full_voice_report_en}
              </p>

              {batchReport.signal_schedule?.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  {batchReport.signal_schedule.map((slot: any, i: number) => (
                    <div key={`${slot.window_label}-${i}`} className="p-3 rounded-xl bg-navy-900/75 border border-indigo-400/25 text-xs space-y-1">
                      <div className="flex items-center justify-between font-bold text-cyan-300">
                        <span>{slot.phase}</span>
                        <span className="text-slate-400">{slot.window_label}</span>
                      </div>
                      <div className="text-white font-semibold">Green: {slot.recommended_duration_s}s</div>
                      <div className="text-[11px] text-slate-300 leading-snug">
                        {reportLang === 'hi' && slot.action_hi ? slot.action_hi : slot.reason}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
