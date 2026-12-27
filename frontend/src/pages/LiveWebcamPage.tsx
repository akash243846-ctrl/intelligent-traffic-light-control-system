import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, CameraOff, CheckCircle2, Film, Play, RefreshCw, Square, Upload } from 'lucide-react';
import { api, createDetectionWebSocket, resolveBackendUrl } from '../services/api';
import { useTraffic } from '../context/TrafficContext';
import { WebcamOverlayCanvas } from '../components/WebcamOverlayCanvas';
import { SourceBadge } from '../components/SourceBadge';
import type { VisionOutput } from '../types';

const ROI_PRESETS: Record<string, { label: string; polygon: number[][] }> = {
  full: { label: 'Full Frame (100%)', polygon: [] },
  center_road: {
    label: 'Center Corridor ROI',
    polygon: [
      [0.2, 0.15],
      [0.8, 0.15],
      [0.92, 0.95],
      [0.08, 0.95],
    ],
  },
  left_lane: {
    label: 'Left Half Lane',
    polygon: [
      [0.02, 0.1],
      [0.5, 0.1],
      [0.5, 0.95],
      [0.02, 0.95],
    ],
  },
  right_lane: {
    label: 'Right Half Lane',
    polygon: [
      [0.5, 0.1],
      [0.98, 0.1],
      [0.98, 0.95],
      [0.5, 0.95],
    ],
  },
};

export const LiveWebcamPage: React.FC = () => {
  const {
    selectedJunctionId,
    setSignalState,
    latestVision,
    setLatestVision,
    webcamActive,
    setWebcamActive,
    webcamError,
    setWebcamError,
  } = useTraffic();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const timerRef = useRef<number | null>(null);
  const inFlightRef = useRef<boolean>(false);
  const inFlightSinceRef = useRef<number>(0);
  const wsConnectingSinceRef = useRef<number>(0);
  const sampleObjectUrlRef = useRef<string | null>(null);

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [laneDirection, setLaneDirection] = useState<'North' | 'South' | 'East' | 'West'>('North');
  const [fpsTarget, setFpsTarget] = useState<number>(4);
  const [confidence, setConfidence] = useState<number>(0.2);
  const [applyClahe, setApplyClahe] = useState<boolean>(true);
  const [gamma, setGamma] = useState<number>(1.0);
  const [countingLineY, setCountingLineY] = useState<number>(0.62);
  const [roiKey, setRoiKey] = useState<string>('full');
  const [wsStatus, setWsStatus] = useState<'disconnected' | 'connecting' | 'connected' | 'http_fallback' | 'error'>('disconnected');
  const [runtimeModel, setRuntimeModel] = useState<{ version_tag: string; is_custom_trained: boolean } | null>(null);
  const [switchingModel, setSwitchingModel] = useState(false);

  // Uploaded traffic video state
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUploading, setVideoUploading] = useState(false);
  const [videoResult, setVideoResult] = useState<any>(null);
  const [videoError, setVideoError] = useState<string | null>(null);

  const loadRuntimeModel = useCallback(async () => {
    try {
      const m = await api.getModels();
      if (m?.runtime_model) {
        setRuntimeModel(m.runtime_model);
      }
    } catch {
      // ignore if backend warming up
    }
  }, []);

  const switchToBaselineModel = async () => {
    setSwitchingModel(true);
    try {
      const res = await api.activateModel('yolo11n-coco-v1');
      if (res?.runtime_model) setRuntimeModel(res.runtime_model);
      setWebcamError(null);
    } catch (err: any) {
      setWebcamError(err?.message || 'Failed to activate yolo11n-coco-v1 baseline.');
    } finally {
      setSwitchingModel(false);
    }
  };

  const refreshCameraDevices = async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        setWebcamError('Browser MediaDevices API unavailable. Use localhost or HTTPS.');
        return;
      }
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list.filter((d) => d.kind === 'videoinput');
      setDevices(cams);
      if (cams.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(cams[0].deviceId);
      }
    } catch (err: any) {
      setWebcamError(err?.message || 'Unable to list camera devices.');
    }
  };

  const stopWebcam = useCallback(
    async (notifyBackend = true) => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.pause();
        videoRef.current.removeAttribute('src');
        videoRef.current.loop = false;
        videoRef.current.srcObject = null;
      }
      if (sampleObjectUrlRef.current) {
        URL.revokeObjectURL(sampleObjectUrlRef.current);
        sampleObjectUrlRef.current = null;
      }
      inFlightRef.current = false;
      inFlightSinceRef.current = 0;
      setWebcamActive(false);
      setWsStatus('disconnected');
      if (notifyBackend) {
        try {
          const res = await api.reportCameraStatus(selectedJunctionId, {
            lane_direction: laneDirection,
            is_connected: false,
            health_note: 'Operator stopped webcam stream -> safe fixed-time fallback armed',
          });
          if (res.signal_state) setSignalState(res.signal_state);
        } catch {
          // ignore if backend down
        }
      }
    },
    [laneDirection, selectedJunctionId, setSignalState, setWebcamActive]
  );

  useEffect(() => {
    refreshCameraDevices();
    loadRuntimeModel();
    return () => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.pause();
        videoRef.current.removeAttribute('src');
        videoRef.current.srcObject = null;
      }
      if (sampleObjectUrlRef.current) {
        URL.revokeObjectURL(sampleObjectUrlRef.current);
        sampleObjectUrlRef.current = null;
      }
      setWebcamActive(false);
    };
  }, [loadRuntimeModel, setWebcamActive]);

  const sendFrameOverWsOrHttp = useCallback(async () => {
    const now = Date.now();
    if (inFlightRef.current) {
      // Recover cleanly if a WS packet stalled > 2.5s
      if (now - inFlightSinceRef.current < 2500) {
        return;
      }
      inFlightRef.current = false;
    }

    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return;
    }

    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement('canvas');
    }
    const canvas = captureCanvasRef.current;
    const maxW = 960;
    const scale = Math.min(1, maxW / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image_base64 = canvas.toDataURL('image/jpeg', 0.88);

    const payload = {
      image_base64,
      lane_direction: laneDirection,
      confidence,
      apply_clahe: applyClahe,
      gamma,
      counting_line_y_ratio: countingLineY,
      roi_polygon: ROI_PRESETS[roiKey]?.polygon || [],
      imgsz: fpsTarget <= 5 ? 896 : 640,
    };

    inFlightRef.current = true;
    inFlightSinceRef.current = now;

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
        return;
      } catch {
        inFlightRef.current = false;
      }
    }

    // While WS is actively connecting on startup (first 1.5s), wait briefly instead of duplicating with HTTP
    if (ws && ws.readyState === WebSocket.CONNECTING && now - wsConnectingSinceRef.current < 1500) {
      inFlightRef.current = false;
      return;
    }

    // HTTP inference fallback if WS is closed or unavailable
    try {
      setWsStatus('http_fallback');
      const res = await api.detectFrame(selectedJunctionId, payload);
      setLatestVision(res.vision);
      if (res.signal_state) setSignalState(res.signal_state);
      setWebcamError(null);
    } catch (err: any) {
      setWebcamError(`Backend inference error: ${err?.message || 'Connection failed'}`);
    } finally {
      inFlightRef.current = false;
    }
  }, [applyClahe, confidence, countingLineY, gamma, laneDirection, roiKey, selectedJunctionId, setLatestVision, setSignalState, setWebcamError]);

  useEffect(() => {
    if (!webcamActive) return;
    if (timerRef.current) window.clearInterval(timerRef.current);
    const intervalMs = Math.max(100, Math.round(1000 / fpsTarget));
    timerRef.current = window.setInterval(sendFrameOverWsOrHttp, intervalMs);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [webcamActive, fpsTarget, sendFrameOverWsOrHttp]);

  const startWebcam = async () => {
    setWebcamError(null);
    setLatestVision(null);

    try {
      let label = 'Built-in Traffic Feed (Demo)';
      const isSampleFeed =
        selectedDeviceId === '__sample_indian_street__' || selectedDeviceId === '__sample_4way__';

      if (isSampleFeed) {
        const clipName =
          selectedDeviceId === '__sample_4way__'
            ? 'SMARTFLOW_4Way_Chauraha_CCTV.mp4'
            : 'SMARTFLOW_Indian_City_Traffic.mp4';
        label =
          selectedDeviceId === '__sample_4way__'
            ? 'Built-in 4-Way Indian Chauraha Road Cam'
            : 'Built-in Indian City Street Road Cam';
        const resp = await fetch(resolveBackendUrl(`/api/v1/monitoring/sample-cctv/${clipName}`));
        if (!resp.ok) throw new Error('Failed to load sample road feed.');
        const blob = await resp.blob();
        if (sampleObjectUrlRef.current) {
          URL.revokeObjectURL(sampleObjectUrlRef.current);
        }
        const blobUrl = URL.createObjectURL(blob);
        sampleObjectUrlRef.current = blobUrl;
        if (videoRef.current) {
          videoRef.current.srcObject = null;
          videoRef.current.src = blobUrl;
          videoRef.current.loop = true;
          videoRef.current.muted = true;
          await videoRef.current.play();
        }
      } else {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setWebcamError('navigator.mediaDevices.getUserMedia() is not supported in this browser context.');
          return;
        }

        let stream: MediaStream;
        try {
          const constraints: MediaStreamConstraints = {
            video: selectedDeviceId
              ? { deviceId: { exact: selectedDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
              : { width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          };
          stream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch (constraintErr: any) {
          if (constraintErr?.name === 'OverconstrainedError' && selectedDeviceId) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { width: { ideal: 1280 }, height: { ideal: 720 } },
              audio: false,
            });
          } else {
            throw constraintErr;
          }
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.removeAttribute('src');
          videoRef.current.loop = false;
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        await refreshCameraDevices();

        const track = stream.getVideoTracks()[0];
        label = track?.label || 'Laptop Built-in Webcam';
        track?.addEventListener('ended', () => {
          setWebcamError('Camera hardware disconnected unexpectedly.');
          stopWebcam(true);
        });
      }

      await api.reportCameraStatus(selectedJunctionId, {
        lane_direction: laneDirection,
        is_connected: true,
        device_label: label,
        health_note: isSampleFeed ? 'Demo road video stream via Live AI monitor' : 'Live webcam connected via getUserMedia',
      });

      setWsStatus('connecting');
      wsConnectingSinceRef.current = Date.now();
      const ws = createDetectionWebSocket(selectedJunctionId);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsStatus('connected');
        try {
          ws.send(JSON.stringify({ type: 'reset', lane_direction: laneDirection }));
        } catch {
          // ignore
        }
        window.setTimeout(() => sendFrameOverWsOrHttp(), 120);
      };
      ws.onmessage = (evt) => {
        inFlightRef.current = false;
        try {
          const data = JSON.parse(evt.data);
          if (data.type === 'reset_ok' || data.type === 'pong') return;
          if (data.error) {
            setWebcamError(data.error);
            return;
          }
          if (data.vision) {
            setLatestVision(data.vision as VisionOutput);
            setWebcamError(null);
          }
          if (data.signal_state) {
            setSignalState(data.signal_state);
          }
        } catch {
          // ignore malformed msg
        }
      };
      ws.onerror = () => {
        setWsStatus('error');
        inFlightRef.current = false;
      };
      ws.onclose = () => {
        inFlightRef.current = false;
        setWsStatus((prev) => (prev === 'disconnected' ? 'disconnected' : 'http_fallback'));
      };

      setWebcamActive(true);
    } catch (err: any) {
      let friendly = err?.message || 'Failed to access webcam.';
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        friendly = 'Camera permission was denied. Allow webcam permission in your browser site settings and retry.';
      } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
        friendly = 'No camera device found on this laptop/PC. Use the Uploaded Traffic Video AI option below.';
      } else if (err?.name === 'NotReadableError') {
        friendly = 'Camera is currently busy in another application (e.g., Zoom/Teams/Camera app). Close it and retry.';
      }
      setWebcamError(friendly);
      setWebcamActive(false);
      await api
        .reportCameraStatus(selectedJunctionId, {
          lane_direction: laneDirection,
          is_connected: false,
          health_note: friendly,
        })
        .catch(() => {});
    }
  };

  const handleVideoUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!videoFile) return;
    setVideoUploading(true);
    setVideoError(null);
    try {
      const fd = new FormData();
      fd.append('file', videoFile);
      fd.append('lane_direction', laneDirection);
      fd.append('sample_stride', '6');
      fd.append('max_sampled_frames', '20');
      fd.append('confidence', String(confidence));
      const res = await api.detectVideo(selectedJunctionId, fd);
      setVideoResult(res);
    } catch (err: any) {
      setVideoError(err?.message || 'Failed to run YOLO inference on uploaded video.');
    } finally {
      setVideoUploading(false);
    }
  };

  const activeModelTag = latestVision?.model_version || runtimeModel?.version_tag || 'yolo11n-coco-v1';
  const showLowAccuracyModelNotice = activeModelTag.includes('traffic-ft-v1');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-white">Live Laptop Webcam & AI Vision Monitor</h1>
            <SourceBadge kind="live_webcam" />
            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/35">
              Model: {activeModelTag}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Captures live frames via browser <code className="text-teal-300">getUserMedia()</code>, streams over WebSocket to FastAPI, and runs Ultralytics YOLO11n + ByteTrack.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!webcamActive ? (
            <button
              onClick={startWebcam}
              className="px-4 py-2 rounded-lg bg-teal-500 hover:bg-teal-400 text-navy-950 font-bold text-xs flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" /> Start Live Webcam AI
            </button>
          ) : (
            <button
              onClick={() => stopWebcam(true)}
              className="px-4 py-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs flex items-center gap-1.5"
            >
              <Square className="w-3.5 h-3.5" /> Stop Webcam
            </button>
          )}
          <button
            onClick={refreshCameraDevices}
            className="p-2 rounded-lg bg-navy-800 border border-navy-600 text-slate-300 hover:text-white"
            title="Refresh camera list"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {showLowAccuracyModelNotice && (
        <div className="bg-amber-500/15 border border-amber-500/50 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
          <span>
            Under-trained experimental checkpoint (<strong>{activeModelTag}</strong>) active hai — accuracy kam ho sakti hai.
          </span>
          <button
            onClick={switchToBaselineModel}
            disabled={switchingModel}
            className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-navy-950 font-bold"
          >
            {switchingModel ? 'Switching...' : 'Switch to YOLO11n Baseline'}
          </button>
        </div>
      )}

      {webcamError && (
        <div className="bg-rose-500/15 border border-rose-500/50 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-rose-200">
          <CameraOff className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Camera / Inference Warning (Safe Fixed-Time Fallback Armed)</div>
            <p className="mt-0.5">{webcamError}</p>
          </div>
        </div>
      )}

      {latestVision && latestVision.quality.warnings.length > 0 && (
        <div className="bg-amber-500/15 border border-amber-500/50 rounded-xl p-3 flex items-center gap-2.5 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Image quality alert: <strong>{latestVision.quality.warnings.join(', ')}</strong> (Brightness:{' '}
            {latestVision.quality.avg_brightness}, Blur Laplacian: {latestVision.quality.blur_score}). Detection reliability may be reduced; CLAHE enhancement is{' '}
            {latestVision.quality.clahe_applied ? 'ON' : 'OFF'}.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-8 space-y-3">
          <WebcamOverlayCanvas
            videoRef={videoRef}
            detections={latestVision?.detections || []}
            countingLineYRatio={countingLineY}
            roiPolygon={ROI_PRESETS[roiKey]?.polygon || []}
            isRunning={webcamActive}
            frameIndex={latestVision?.frame_index}
            inferenceMs={latestVision?.inference_ms}
          />

          {/* Telemetry strip below video */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="bg-navy-800 border border-navy-600 rounded-lg p-2.5">
              <div className="text-[10px] text-slate-400 uppercase">Stream Link</div>
              <div className={`text-xs font-bold mt-0.5 ${wsStatus === 'connected' ? 'text-emerald-400' : wsStatus === 'http_fallback' ? 'text-cyan-300' : 'text-amber-300'}`}>
                {wsStatus.replace('_', ' ').toUpperCase()}
              </div>
            </div>
            <div className="bg-navy-800 border border-navy-600 rounded-lg p-2.5">
              <div className="text-[10px] text-slate-400 uppercase">AI FPS / Latency</div>
              <div className="text-xs font-bold text-white mt-0.5">
                {latestVision ? `${latestVision.fps} FPS · ${latestVision.inference_ms}ms` : '—'}
              </div>
            </div>
            <div className="bg-navy-800 border border-navy-600 rounded-lg p-2.5">
              <div className="text-[10px] text-slate-400 uppercase">Active Vehicles</div>
              <div className="text-xs font-bold text-teal-300 mt-0.5">{latestVision?.vehicle_count ?? 0}</div>
            </div>
            <div className="bg-navy-800 border border-navy-600 rounded-lg p-2.5">
              <div className="text-[10px] text-slate-400 uppercase">Line Crossed Total</div>
              <div className="text-xs font-bold text-blue-300 mt-0.5">{latestVision?.total_crossed ?? 0} unique IDs</div>
            </div>
            <div className="bg-navy-800 border border-navy-600 rounded-lg p-2.5">
              <div className="text-[10px] text-slate-400 uppercase">Pedestrians</div>
              <div className="text-xs font-bold text-lime-300 mt-0.5">{latestVision?.person_count ?? 0}</div>
            </div>
          </div>

          {/* Live detections readout */}
          <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-3 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white flex items-center gap-1.5">
                <CheckCircle2 className={`w-3.5 h-3.5 ${latestVision?.detections?.length ? 'text-emerald-400' : 'text-slate-400'}`} />
                Live Frame Detections ({latestVision?.detections?.length ?? 0} traffic/person boxes)
              </span>
              {latestVision && (
                <span className="text-[11px] text-slate-400">
                  Brightness {latestVision.quality.avg_brightness} · Sharpness {latestVision.quality.blur_score}
                </span>
              )}
            </div>

            {latestVision && latestVision.detections.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {latestVision.detections.map((d, idx) => (
                  <span
                    key={`${d.class}-${d.track_id ?? idx}-${idx}`}
                    className="px-2.5 py-1 rounded-lg bg-navy-900 border border-teal-500/40 text-teal-200 font-medium"
                  >
                    {d.class}
                    {d.track_id !== null ? ` #${d.track_id}` : ''} · {(d.confidence * 100).toFixed(0)}%
                  </span>
                ))}
              </div>
            ) : (
              <div className="text-slate-400 space-y-1">
                <div>
                  {webcamActive
                    ? 'Scanning camera frames — show a person, car, motorcycle, bus, truck, or bicycle (real or video on phone).'
                    : 'Click "Start Live Webcam AI" above to run live detection.'}
                </div>
                {latestVision?.scene_objects && latestVision.scene_objects.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] text-slate-500">Other COCO objects visible (not counted as vehicles):</span>
                    {latestVision.scene_objects.map((obj, idx) => (
                      <span
                        key={`${obj.class}-${idx}`}
                        className="px-2 py-0.5 rounded bg-navy-900 border border-navy-700 text-slate-300 text-[11px]"
                      >
                        {obj.class} {(obj.confidence * 100).toFixed(0)}%
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Camera & Preprocessing Controls */}
        <div className="xl:col-span-4 bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Camera className="w-4 h-4 text-teal-400" /> Camera & Inference Controls
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Camera Device</label>
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              disabled={webcamActive}
              className="w-full bg-navy-900 border border-navy-600 rounded-lg px-2.5 py-2 text-xs text-white"
            >
              {devices.length === 0 && <option value="">Default Built-in Webcam</option>}
              {devices.map((d, idx) => (
                <option key={d.deviceId || idx} value={d.deviceId}>
                  {d.label || `Camera ${idx + 1}`}
                </option>
              ))}
              <option value="__sample_indian_street__">Demo Road Cam: Indian City Traffic (Car / Bike / Bus)</option>
              <option value="__sample_4way__">Demo Road Cam: 4-Way Indian Chauraha</option>
            </select>
            <p className="text-[11px] text-slate-400 mt-1">
              Indoor test me bike/car/bus dekhne ke liye phone video camera ke saamne rakhein ya &ldquo;Demo Road Cam&rdquo; chunein.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs text-slate-300 mb-1">Assigned Lane</label>
              <select
                value={laneDirection}
                onChange={(e) => setLaneDirection(e.target.value as any)}
                className="w-full bg-navy-900 border border-navy-600 rounded-lg px-2.5 py-2 text-xs text-white"
              >
                <option value="North">North</option>
                <option value="South">South</option>
                <option value="East">East</option>
                <option value="West">West</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">ROI Region</label>
              <select
                value={roiKey}
                onChange={(e) => setRoiKey(e.target.value)}
                className="w-full bg-navy-900 border border-navy-600 rounded-lg px-2.5 py-2 text-xs text-white"
              >
                {Object.entries(ROI_PRESETS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-300 mb-1">
              <span>Inference Frequency</span>
              <span className="text-teal-300 font-semibold">{fpsTarget} FPS</span>
            </div>
            <input
              type="range"
              min={1}
              max={10}
              step={1}
              value={fpsTarget}
              onChange={(e) => setFpsTarget(Number(e.target.value))}
              className="w-full accent-teal-400"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-300 mb-1">
              <span>Confidence Threshold</span>
              <span className="text-teal-300 font-semibold">{confidence.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.15}
              max={0.85}
              step={0.05}
              value={confidence}
              onChange={(e) => setConfidence(Number(e.target.value))}
              className="w-full accent-teal-400"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-300 mb-1">
              <span>Counting Line Position (Y)</span>
              <span className="text-blue-300 font-semibold">{Math.round(countingLineY * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={0.85}
              step={0.02}
              value={countingLineY}
              onChange={(e) => setCountingLineY(Number(e.target.value))}
              className="w-full accent-blue-400"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-300 mb-1">
              <span>Low-Light Gamma Boost</span>
              <span className="text-teal-300 font-semibold">{gamma.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.6}
              max={2.0}
              step={0.05}
              value={gamma}
              onChange={(e) => setGamma(Number(e.target.value))}
              className="w-full accent-teal-400"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={applyClahe}
              onChange={(e) => setApplyClahe(e.target.checked)}
              className="rounded accent-teal-500"
            />
            Enable CLAHE Weather/Low-Light Enhancement
          </label>

          <div className="pt-2 border-t border-navy-700 text-[11px] text-slate-400 space-y-1">
            <div>
              <strong>Supported Pretrained Classes:</strong> car, motorcycle, bus, truck, bicycle, person.
            </div>
            <div>
              <strong>Indian / Custom Classes:</strong>{' '}
              {latestVision?.supports_autorickshaw || latestVision?.supports_ambulance
                ? 'Active custom weights loaded!'
                : 'Auto-rickshaw & Ambulance disabled until custom-trained weights are activated.'}
            </div>
          </div>
        </div>
      </div>

      {/* Uploaded Video Inference Fallback / Multi-Lane Tool */}
      <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-white">Uploaded Traffic Video AI Inference (Fallback / Additional Lanes)</h3>
            <SourceBadge kind="uploaded_video" />
          </div>
          <span className="text-[11px] text-slate-400">Temporary file deleted immediately after inference (Privacy Default)</span>
        </div>

        <form onSubmit={handleVideoUpload} className="flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept="video/*"
            onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
            className="text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-navy-700 file:text-teal-300 file:font-semibold hover:file:bg-navy-600"
          />
          <button
            type="submit"
            disabled={!videoFile || videoUploading}
            className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-navy-950 font-bold text-xs flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" /> {videoUploading ? 'Running YOLO + ByteTrack...' : `Analyze Video for ${laneDirection} Lane`}
          </button>
        </form>

        {videoError && <div className="mt-2 text-xs text-rose-300">{videoError}</div>}

        {videoResult && (
          <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="bg-navy-900 rounded-lg p-3 border border-navy-700">
              <div className="text-slate-400">Sampled Frames / Crossed Vehicles</div>
              <div className="text-base font-bold text-white mt-1">
                {videoResult.sampled_frames} frames · {videoResult.total_crossed_vehicles} unique vehicles
              </div>
            </div>
            <div className="bg-navy-900 rounded-lg p-3 border border-navy-700">
              <div className="text-slate-400">Peak Class Counts</div>
              <div className="text-teal-300 font-semibold mt-1">
                {Object.entries(videoResult.peak_class_counts || {})
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(', ') || 'None detected'}
              </div>
            </div>
            <div className="bg-navy-900 rounded-lg p-3 border border-navy-700">
              <div className="text-slate-400">Resulting Lane Demand</div>
              <div className="text-white font-bold mt-1">
                Demand {videoResult.latest_density?.demand_score} ({videoResult.latest_density?.congestion_level})
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
