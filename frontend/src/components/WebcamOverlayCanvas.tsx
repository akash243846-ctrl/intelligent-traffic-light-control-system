import React, { useEffect, useRef, useState } from 'react';
import type { DetectionBox } from '../types';

interface Props {
  videoRef: React.RefObject<HTMLVideoElement>;
  detections: DetectionBox[];
  countingLineYRatio: number;
  roiPolygon: number[][];
  isRunning: boolean;
  frameIndex?: number;
  inferenceMs?: number;
}

const CLASS_COLORS: Record<string, string> = {
  car: '#22d3ee',
  motorcycle: '#f59e0b',
  bus: '#a855f7',
  truck: '#f43f5e',
  bicycle: '#10b981',
  person: '#84cc16',
  'auto-rickshaw': '#fb923c',
  ambulance: '#ef4444',
};

export const WebcamOverlayCanvas: React.FC<Props> = ({
  videoRef,
  detections,
  countingLineYRatio,
  roiPolygon,
  isRunning,
  frameIndex,
  inferenceMs,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({ w: 640, h: 480 });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const syncDims = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        setVideoDims((prev) =>
          prev.w === video.videoWidth && prev.h === video.videoHeight
            ? prev
            : { w: video.videoWidth, h: video.videoHeight }
        );
      }
    };
    syncDims();
    video.addEventListener('loadedmetadata', syncDims);
    video.addEventListener('resize', syncDims);
    return () => {
      video.removeEventListener('loadedmetadata', syncDims);
      video.removeEventListener('resize', syncDims);
    };
  }, [videoRef, isRunning]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;

    const w = video.videoWidth || videoDims.w || 640;
    const h = video.videoHeight || videoDims.h || 480;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, w, h);

    // Draw ROI polygon if configured
    if (roiPolygon && roiPolygon.length >= 3) {
      ctx.save();
      ctx.beginPath();
      roiPolygon.forEach((pt, i) => {
        const px = pt[0] * w;
        const py = pt[1] * h;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(20, 184, 166, 0.08)';
      ctx.fill();
      ctx.strokeStyle = '#14b8a6';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.restore();
    }

    // Draw virtual counting line
    const ly = countingLineYRatio * h;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, ly);
    ctx.lineTo(w, ly);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.stroke();
    ctx.fillStyle = 'rgba(7, 13, 31, 0.85)';
    ctx.fillRect(10, Math.max(4, ly - 22), 148, 18);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.fillText('VIRTUAL COUNTING LINE', 14, Math.max(17, ly - 9));
    ctx.restore();

    // Draw live YOLO detections
    for (const det of detections) {
      const [nx1, ny1, nx2, ny2] = det.bbox;
      const x1 = nx1 * w;
      const y1 = ny1 * h;
      const bw = Math.max(4, (nx2 - nx1) * w);
      const bh = Math.max(4, (ny2 - ny1) * h);
      const color = CLASS_COLORS[det.class] || '#2dd4bf';

      ctx.save();
      ctx.fillStyle = `${color}1f`;
      ctx.fillRect(x1, y1, bw, bh);
      ctx.strokeStyle = color;
      ctx.lineWidth = det.crossed_line ? 3.5 : 2.5;
      ctx.strokeRect(x1, y1, bw, bh);

      const idLabel = det.track_id !== null ? ` #${det.track_id}` : '';
      const text = `${det.class}${idLabel} ${(det.confidence * 100).toFixed(0)}%`;
      ctx.font = 'bold 12px Inter, sans-serif';
      const tw = ctx.measureText(text).width + 12;
      const labelY = y1 >= 20 ? y1 : Math.min(h - 4, y1 + 18);
      ctx.fillStyle = color;
      ctx.fillRect(x1, labelY - 18, tw, 18);
      ctx.fillStyle = '#040814';
      ctx.fillText(text, x1 + 6, labelY - 5);
      ctx.restore();
    }
  }, [detections, countingLineYRatio, roiPolygon, videoRef, isRunning, videoDims]);

  return (
    <div className="relative w-full aspect-video bg-navy-950 rounded-xl overflow-hidden border border-navy-600/80">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className="w-full h-full object-contain"
      />
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full object-contain pointer-events-none"
      />
      {isRunning && (
        <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-navy-950/85 border border-teal-500/40 text-[11px] font-semibold text-teal-300 flex items-center gap-2 pointer-events-none">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span>
            {frameIndex ? `LIVE AI · Frame #${frameIndex} (${inferenceMs ?? 0}ms)` : 'LIVE AI · Warming up stream...'}
          </span>
        </div>
      )}
      {!isRunning && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-navy-950/85 text-center p-6">
          <div className="w-12 h-12 rounded-full bg-teal-500/15 border border-teal-500/40 flex items-center justify-center mb-3 text-teal-400 font-bold">
            CAM
          </div>
          <p className="text-sm font-semibold text-white">Laptop Webcam Not Started</p>
          <p className="text-xs text-slate-400 max-w-md mt-1">
            Click &ldquo;Start Live Webcam AI&rdquo; to request browser camera permission via{' '}
            <code className="text-teal-300">navigator.mediaDevices.getUserMedia()</code> and run real-time YOLO Nano + ByteTrack inference.
          </p>
        </div>
      )}
    </div>
  );
};
