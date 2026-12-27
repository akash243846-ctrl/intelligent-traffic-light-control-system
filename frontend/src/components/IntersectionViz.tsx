import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api';
import type { LaneDensity, SignalState } from '../types';
import { SourceBadge } from './SourceBadge';

interface Props {
  signalState: SignalState;
  onSignalUpdate?: (next: SignalState) => void;
}

type Direction = 'North' | 'South' | 'East' | 'West';
type VehicleKind = 'car' | 'van' | 'bus' | 'truck' | 'motorcycle' | 'bicycle' | 'auto-rickshaw' | 'ambulance';
type TurnMode = 'straight' | 'left' | 'right';

interface SimVehicle {
  id: string;
  dir: Direction;
  kind: VehicleKind;
  color: string;
  accentColor: string;
  progress: number;
  vel: number;
  baseSpeed: number;
  laneSlot: 0 | 1; // 0 = inner lane (straight/left), 1 = outer lane (straight/right)
  turn: TurnMode;
  length: number;
  exiting: boolean;
}

const CAR_FINISHES = [
  { body: '#0ea5e9', accent: '#7dd3fc' },
  { body: '#f1f5f9', accent: '#ffffff' },
  { body: '#e11d48', accent: '#fda4af' },
  { body: '#f59e0b', accent: '#fde68a' },
  { body: '#10b981', accent: '#6ee7b7' },
  { body: '#8b5cf6', accent: '#c4b5fd' },
];

const VAN_FINISHES = [
  { body: '#e2e8f0', accent: '#38bdf8' },
  { body: '#2563eb', accent: '#93c5fd' },
  { body: '#0d9488', accent: '#5eead4' },
];

let uidCounter = 1;

function desiredKindsForLane(_dir: Direction, lane?: LaneDensity, isEmergencyLane?: boolean): VehicleKind[] {
  if (!lane) return [];
  const counts = lane.class_counts || {};
  const list: VehicleKind[] = [];
  if (isEmergencyLane) list.push('ambulance');

  // Round-robin across all vehicle classes so cars, vans, motorcycles, buses, trucks, autos & bicycles all appear
  const order: VehicleKind[] = ['car', 'motorcycle', 'auto-rickshaw', 'bus', 'truck', 'bicycle'];
  const remaining: Record<string, number> = {};
  let maxN = 0;
  for (const kind of order) {
    const n = Math.min(4, Math.max(0, Number(counts[kind] || 0)));
    remaining[kind] = n;
    if (n > maxN) maxN = n;
  }

  let carSeen = 0;
  for (let round = 0; round < maxN; round++) {
    for (const kind of order) {
      if ((remaining[kind] || 0) > round) {
        if (kind === 'car') {
          list.push(carSeen % 3 === 1 ? 'van' : 'car');
          carSeen++;
        } else {
          list.push(kind);
        }
      }
    }
  }

  if (list.length === 0 && lane.vehicle_count > 0) {
    const fallbackMix: VehicleKind[] = ['car', 'motorcycle', 'van', 'auto-rickshaw', 'bus', 'truck', 'bicycle'];
    for (let i = 0; i < Math.min(9, lane.vehicle_count); i++) {
      list.push(fallbackMix[i % fallbackMix.length]);
    }
  }
  return list.slice(0, 10);
}

function makeVehicle(dir: Direction, kind: VehicleKind, idx: number, initialSeed = false): SimVehicle {
  const idNum = uidCounter++;
  const length =
    kind === 'bus' ? 42 : kind === 'truck' ? 38 : kind === 'van' ? 30 : kind === 'motorcycle' || kind === 'bicycle' ? 16 : 25;
  const baseSpeed =
    kind === 'ambulance'
      ? 0.25
      : kind === 'motorcycle'
      ? 0.20 + (idNum % 3) * 0.015
      : kind === 'bicycle'
      ? 0.11
      : kind === 'bus' || kind === 'truck'
      ? 0.13 + (idNum % 2) * 0.01
      : 0.16 + (idNum % 4) * 0.012;

  const laneSlot: 0 | 1 = kind === 'ambulance' ? 0 : idx % 2 === 0 ? 0 : 1;
  const turn: TurnMode =
    kind === 'ambulance' || kind === 'bus' || kind === 'truck'
      ? 'straight'
      : laneSlot === 1 && idNum % 4 === 0
      ? 'right'
      : laneSlot === 0 && idNum % 5 === 0
      ? 'left'
      : 'straight';

  const carFinish = CAR_FINISHES[idNum % CAR_FINISHES.length];
  const vanFinish = VAN_FINISHES[idNum % VAN_FINISHES.length];
  const row = Math.floor(idx / 2);
  const progress = initialSeed
    ? kind === 'ambulance'
      ? 0.08
      : Math.max(-0.18, 0.26 - row * 0.11 - (idNum % 3) * 0.02)
    : -0.08 - (idNum % 4) * 0.05;

  return {
    id: `${dir}-${kind}-${idNum}`,
    dir,
    kind,
    color:
      kind === 'bus'
        ? '#7c3aed'
        : kind === 'truck'
        ? '#ea580c'
        : kind === 'auto-rickshaw'
        ? '#eab308'
        : kind === 'van'
        ? vanFinish.body
        : kind === 'ambulance'
        ? '#ffffff'
        : carFinish.body,
    accentColor:
      kind === 'bus'
        ? '#ddd6fe'
        : kind === 'truck'
        ? '#fdba74'
        : kind === 'auto-rickshaw'
        ? '#16a34a'
        : kind === 'van'
        ? vanFinish.accent
        : kind === 'ambulance'
        ? '#ef4444'
        : carFinish.accent,
    progress,
    vel: initialSeed ? baseSpeed * 0.5 : baseSpeed * 0.8,
    baseSpeed,
    laneSlot,
    turn,
    length,
    exiting: false,
  };
}

const TopDownVehicle: React.FC<{
  v: SimVehicle;
  x: number;
  y: number;
  angleDeg: number;
  braking: boolean;
  strobeTick: boolean;
}> = ({ v, x, y, angleDeg, braking, strobeTick }) => {
  const isTwoWheeler = v.kind === 'motorcycle' || v.kind === 'bicycle';
  const w = isTwoWheeler ? 9 : v.kind === 'bus' || v.kind === 'truck' ? 18 : v.kind === 'van' ? 17 : 15.5;
  const h = v.length;

  return (
    <g transform={`translate(${x}, ${y}) rotate(${angleDeg})`}>
      {/* Drop Shadow */}
      <rect x={-w / 2 + 2} y={-h / 2 + 2.5} width={w} height={h} rx={isTwoWheeler ? 3 : 4.5} fill="rgba(15,23,42,0.45)" />

      {/* Warm Headlight Cone */}
      <polygon
        points={`${-w / 2 + 2.5},${-h / 2} ${-w / 2 - 5},${-h / 2 - 20} ${w / 2 + 5},${-h / 2 - 20} ${w / 2 - 2.5},${-h / 2}`}
        fill="url(#headlightGrad)"
        opacity={0.42}
      />

      {!isTwoWheeler && (
        <>
          <rect x={-w / 2 - 1} y={-h / 2 + 4} width={2} height={4.5} rx={0.8} fill="#0f172a" />
          <rect x={w / 2 - 1} y={-h / 2 + 4} width={2} height={4.5} rx={0.8} fill="#0f172a" />
          <rect x={-w / 2 - 1} y={h / 2 - 8.5} width={2} height={4.5} rx={0.8} fill="#0f172a" />
          <rect x={w / 2 - 1} y={h / 2 - 8.5} width={2} height={4.5} rx={0.8} fill="#0f172a" />
        </>
      )}

      {isTwoWheeler ? (
        <>
          <rect x={-1.5} y={-h / 2} width={3} height={h} rx={1.5} fill="#0f172a" />
          <rect x={-2.5} y={-h / 2 + 2} width={5} height={h - 4} rx={2} fill={v.kind === 'bicycle' ? '#10b981' : '#f97316'} />
          <line x1={-4.5} y1={-h / 2 + 4} x2={4.5} y2={-h / 2 + 4} stroke="#f8fafc" strokeWidth={1.5} strokeLinecap="round" />
          <ellipse cx={0} cy={1} rx={3.7} ry={2.5} fill="#1e293b" />
          <circle cx={0} cy={-0.6} r={2.7} fill={v.kind === 'bicycle' ? '#22d3ee' : '#f8fafc'} stroke="#0f172a" strokeWidth={0.7} />
        </>
      ) : v.kind === 'bus' ? (
        <>
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={3.5} fill={v.color} stroke={v.accentColor} strokeWidth={1} />
          <rect x={-w / 2 + 1.8} y={-h / 2 + 1.8} width={w - 3.6} height={6} rx={1.5} fill="#0f172a" />
          <rect x={-w / 2 + 3.2} y={-10} width={w - 6.4} height={8} rx={1.5} fill="#4c1d95" stroke="#ede9fe" strokeWidth={0.7} />
          <rect x={-w / 2 + 3.2} y={3} width={w - 6.4} height={8} rx={1.5} fill="#4c1d95" stroke="#ede9fe" strokeWidth={0.7} />
          <rect x={-w / 2 + 4.5} y={13} width={w - 9} height={3.5} rx={1} fill="#2e1065" />
        </>
      ) : v.kind === 'truck' ? (
        <>
          <rect x={-w / 2} y={-h / 2 + 11} width={w} height={h - 11} rx={2} fill="#f1f5f9" stroke="#94a3b8" strokeWidth={0.9} />
          {[-4, 1, 6, 11].map((ry) => (
            <line key={ry} x1={-w / 2 + 1.5} y1={ry} x2={w / 2 - 1.5} y2={ry} stroke="#cbd5e1" strokeWidth={0.8} />
          ))}
          <rect x={-w / 2 - 1.5} y={-h / 2 + 4} width={1.5} height={3} fill="#cbd5e1" />
          <rect x={w / 2} y={-h / 2 + 4} width={1.5} height={3} fill="#cbd5e1" />
          <rect x={-w / 2 + 1} y={-h / 2} width={w - 2} height={10} rx={2.5} fill={v.color} stroke={v.accentColor} strokeWidth={0.8} />
          <rect x={-w / 2 + 2.5} y={-h / 2 + 1.5} width={w - 5} height={3.8} rx={1} fill="#0f172a" />
        </>
      ) : v.kind === 'van' ? (
        <>
          {/* Minivan / SUV with luggage rails & long cabin */}
          <rect x={-w / 2 - 1.2} y={-h / 2 + 6} width={1.4} height={2.4} rx={0.6} fill={v.color} />
          <rect x={w / 2 - 0.2} y={-h / 2 + 6} width={1.4} height={2.4} rx={0.6} fill={v.color} />
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={4} fill={v.color} stroke={v.accentColor} strokeWidth={0.9} />
          <rect x={-w / 2 + 2} y={-h / 2 + 4.8} width={w - 4} height={4.5} rx={1.2} fill="#0f172a" />
          {/* Long roof & luggage rails */}
          <rect x={-w / 2 + 2.5} y={-4.5} width={w - 5} height={h - 14} rx={1.5} fill={v.accentColor} opacity={0.45} />
          <line x1={-w / 2 + 3.5} y1={-4} x2={-w / 2 + 3.5} y2={h / 2 - 6} stroke="#334155" strokeWidth={1.1} />
          <line x1={w / 2 - 3.5} y1={-4} x2={w / 2 - 3.5} y2={h / 2 - 6} stroke="#334155" strokeWidth={1.1} />
          <rect x={-w / 2 + 2.8} y={h / 2 - 4.5} width={w - 5.6} height={2.5} rx={0.8} fill="#0f172a" />
        </>
      ) : v.kind === 'auto-rickshaw' ? (
        <>
          <polygon
            points={`0,${-h / 2} ${w / 2 - 1},${-h / 2 + 7} ${w / 2},${h / 2} ${-w / 2},${h / 2} ${-w / 2 + 1},${-h / 2 + 7}`}
            fill="#16a34a"
            stroke="#fde047"
            strokeWidth={1}
          />
          <rect x={-w / 2 + 2} y={-h / 2 + 6} width={w - 4} height={4} rx={1} fill="#0f172a" />
          <rect x={-w / 2 + 1.5} y={-1} width={w - 3} height={h / 2 - 1} rx={1.5} fill="#facc15" />
        </>
      ) : v.kind === 'ambulance' ? (
        <>
          <circle cx={-3.5} cy={-4} r={strobeTick ? 10 : 4} fill="#ef4444" opacity={strobeTick ? 0.65 : 0.15} />
          <circle cx={3.5} cy={-4} r={!strobeTick ? 10 : 4} fill="#3b82f6" opacity={!strobeTick ? 0.65 : 0.15} />
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={3.5} fill="#ffffff" stroke="#ef4444" strokeWidth={1.4} />
          <rect x={-w / 2} y={-2} width={2.2} height={h / 2} fill="#ef4444" />
          <rect x={w / 2 - 2.2} y={-2} width={2.2} height={h / 2} fill="#ef4444" />
          <rect x={-w / 2 + 2.2} y={-h / 2 + 3} width={w - 4.4} height={5} rx={1.2} fill="#0f172a" />
          <rect x={-1.3} y={1} width={2.6} height={8} fill="#ef4444" />
          <rect x={-4} y={3.7} width={8} height={2.6} fill="#ef4444" />
          <rect x={-w / 2 + 2.5} y={-5} width={(w - 5) / 2} height={2.6} fill={strobeTick ? '#ff3b30' : '#7f1d1d'} />
          <rect x={0} y={-5} width={(w - 5) / 2} height={2.6} fill={!strobeTick ? '#3b82f6' : '#1e3a8a'} />
        </>
      ) : (
        <>
          <rect x={-w / 2 - 1.3} y={-h / 2 + 6.5} width={1.4} height={2.4} rx={0.6} fill={v.color} />
          <rect x={w / 2 - 0.1} y={-h / 2 + 6.5} width={1.4} height={2.4} rx={0.6} fill={v.color} />
          <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={4.5} fill={v.color} stroke={v.accentColor} strokeWidth={0.9} />
          <polygon
            points={`${-w / 2 + 2},${-h / 2 + 5.5} ${w / 2 - 2},${-h / 2 + 5.5} ${w / 2 - 2.6},${-h / 2 + 10} ${-w / 2 + 2.6},${-h / 2 + 10}`}
            fill="#0b1220"
          />
          <line x1={-w / 2 + 3} y1={-h / 2 + 6} x2={-w / 2 + 5.5} y2={-h / 2 + 9.5} stroke="#bae6fd" strokeOpacity={0.5} strokeWidth={0.9} />
          <rect x={-w / 2 + 2.6} y={-1.5} width={w - 5.2} height={7} rx={1.5} fill={v.accentColor} opacity={0.85} />
          <rect x={-w / 2 + 4} y={-0.4} width={w - 8} height={3} rx={0.8} fill="#0f172a" opacity={0.75} />
          <rect x={-w / 2 + 2.6} y={h / 2 - 5.5} width={w - 5.2} height={3} rx={1} fill="#0f172a" />
        </>
      )}

      <ellipse cx={-w / 2 + 3} cy={-h / 2 + 1} rx={1.6} ry={1} fill="#fef9c3" />
      <ellipse cx={w / 2 - 3} cy={-h / 2 + 1} rx={1.6} ry={1} fill="#fef9c3" />
      <rect x={-w / 2 + 1.8} y={h / 2 - 1.7} width={3.6} height={1.6} rx={0.6} fill={braking ? '#ff1e42' : '#7f1d1d'} />
      <rect x={w / 2 - 5.4} y={h / 2 - 1.7} width={3.6} height={1.6} rx={0.6} fill={braking ? '#ff1e42' : '#7f1d1d'} />
    </g>
  );
};

function computeVehiclePose(v: SimVehicle): { x: number; y: number; angle: number } {
  const laneOff = v.laneSlot === 0 ? -13 : 12;
  const p = v.progress;

  // Smooth curve inside intersection box (p in 0.36..0.64) when turning
  const getBase = (dir: Direction, prog: number, off: number) => {
    if (dir === 'North') return { x: 270 + off, y: 15 + prog * 510, angle: 180 };
    if (dir === 'South') return { x: 330 + off, y: 525 - prog * 510, angle: 0 };
    if (dir === 'West') return { x: 15 + prog * 570, y: 300 + off, angle: 90 };
    return { x: 585 - prog * 570, y: 240 + off, angle: -90 };
  };

  if (v.turn === 'straight' || p < 0.36) {
    return getBase(v.dir, p, laneOff);
  }

  // Turn onto perpendicular road once past p=0.36
  const exitDirMap: Record<Direction, Record<'left' | 'right', Direction>> = {
    North: { right: 'West', left: 'East' },
    South: { right: 'East', left: 'West' },
    West: { right: 'South', left: 'North' },
    East: { right: 'North', left: 'South' },
  };
  const exitDir = exitDirMap[v.dir][v.turn];
  if (p >= 0.64) {
    return getBase(exitDir, p, laneOff);
  }

  // Quadratic Bezier interpolation through corner pivot
  const t = (p - 0.36) / 0.28;
  const start = getBase(v.dir, 0.36, laneOff);
  const end = getBase(exitDir, 0.64, laneOff);
  const ctrl =
    v.dir === 'North' || v.dir === 'South'
      ? { x: start.x, y: end.y }
      : { x: end.x, y: start.y };

  const omt = 1 - t;
  const x = omt * omt * start.x + 2 * omt * t * ctrl.x + t * t * end.x;
  const y = omt * omt * start.y + 2 * omt * t * ctrl.y + t * t * end.y;
  const dx = 2 * omt * (ctrl.x - start.x) + 2 * t * (end.x - ctrl.x);
  const dy = 2 * omt * (ctrl.y - start.y) + 2 * t * (end.y - ctrl.y);
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  return { x, y, angle };
}

export const IntersectionViz: React.FC<Props> = ({ signalState, onSignalUpdate }) => {
  const {
    junction_id,
    signals,
    lanes,
    pedestrian_state,
    remaining_s,
    active_phase,
    emergency_active,
    emergency_lane,
    pedestrian_detected_count,
  } = signalState;

  const vehiclesRef = useRef<SimVehicle[]>([]);
  const [, setRenderTick] = useState(0);
  const [strobeTick, setStrobeTick] = useState(false);

  const signalsRef = useRef(signals);
  signalsRef.current = signals;
  const emergencyActiveRef = useRef(emergency_active);
  emergencyActiveRef.current = emergency_active;
  const autoClearSentRef = useRef(false);

  const laneSignature = useMemo(() => {
    return (['North', 'South', 'East', 'West'] as Direction[])
      .map((d) => {
        const l = lanes[d];
        return `${d}:${l?.vehicle_count ?? 0}:${JSON.stringify(l?.class_counts || {})}:${emergency_active && emergency_lane === d}`;
      })
      .join('|');
  }, [lanes, emergency_active, emergency_lane]);

  // Reconcile fleet smoothly WITHOUT resetting existing moving vehicles!
  useEffect(() => {
    if (!emergency_active) {
      autoClearSentRef.current = false;
    }
    const existing = vehiclesRef.current;
    const isInitialEmpty = existing.length === 0;
    const nextList: SimVehicle[] = [];

    (['North', 'South', 'East', 'West'] as Direction[]).forEach((dir) => {
      const targetKinds = desiredKindsForLane(dir, lanes[dir], emergency_active && emergency_lane === dir);
      const currentForDir = existing.filter((v) => v.dir === dir && !v.exiting);

      // Keep matching vehicles continuously in place; spawn only missing counts smoothly
      const usedIdx = new Set<number>();
      targetKinds.forEach((kind, idx) => {
        const matchIdx = currentForDir.findIndex((c, ci) => !usedIdx.has(ci) && c.kind === kind);
        if (matchIdx !== -1) {
          usedIdx.add(matchIdx);
          nextList.push(currentForDir[matchIdx]);
        } else {
          nextList.push(makeVehicle(dir, kind, idx, isInitialEmpty));
        }
      });

      // Let surplus vehicles finish exiting instead of popping out abruptly
      currentForDir.forEach((c, ci) => {
        if (!usedIdx.has(ci) && c.progress > 0.34 && c.progress < 1.05) {
          nextList.push({ ...c, exiting: true });
        }
      });
    });

    vehiclesRef.current = nextList;
  }, [laneSignature, emergency_active]);

  useEffect(() => {
    if (!emergency_active) return;
    const t = window.setInterval(() => setStrobeTick((s) => !s), 220);
    return () => window.clearInterval(t);
  }, [emergency_active]);

  // Continuous 40fps fluid traffic physics loop (no single-iteration lockstep reset)
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let frameAccum = 0;

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      const list = vehiclesRef.current;
      const byDirSlot: Record<string, SimVehicle[]> = {};
      for (const v of list) {
        const key = `${v.dir}_${v.laneSlot}`;
        (byDirSlot[key] ||= []).push(v);
      }

      const surviving: SimVehicle[] = [];
      Object.values(byDirSlot).forEach((group) => {
        group.sort((a, b) => b.progress - a.progress);
        let aheadProg = 999;

        for (const v of group) {
          const st = signalsRef.current[v.dir];
          const isGreen = st === 'GREEN';
          const stopBar = 0.335;

          // Determine target speed
          const mustStopForRed = !isGreen && v.progress <= stopBar + 0.015;
          const distToStop = stopBar - v.progress;
          const distToAhead = aheadProg - v.progress;
          const minGap = 0.092;

          let desiredVel = v.baseSpeed;
          if (mustStopForRed && distToStop < 0.14) {
            desiredVel = Math.max(0, (distToStop / 0.14) * v.baseSpeed * 0.7);
            if (distToStop <= 0.004) desiredVel = 0;
          }
          if (distToAhead < minGap + 0.10) {
            const gapFactor = Math.max(0, (distToAhead - minGap) / 0.10);
            desiredVel = Math.min(desiredVel, gapFactor * v.baseSpeed);
            if (distToAhead <= minGap) desiredVel = 0;
          }

          // Smooth acceleration / braking
          const accel = desiredVel > v.vel ? 0.22 : 0.55;
          v.vel += (desiredVel - v.vel) * Math.min(1, accel * dt * 5.0);
          if (desiredVel === 0 && v.vel < 0.01) v.vel = 0;

          v.progress += v.vel * dt;
          if (mustStopForRed && v.progress > stopBar) {
            v.progress = stopBar;
            v.vel = 0;
          }
          if (aheadProg < 2 && v.progress > aheadProg - minGap) {
            v.progress = Math.min(v.progress, aheadProg - minGap);
            v.vel = 0;
          }

          // Auto-clear emergency once Ambulance crosses far crosswalk
          if (v.kind === 'ambulance' && emergencyActiveRef.current && v.progress >= 0.72 && !autoClearSentRef.current) {
            autoClearSentRef.current = true;
            api
              .autoClearEmergency(
                junction_id,
                `Priority ambulance crossed ${v.dir} corridor -> AI controller turned emergency priority OFF`
              )
              .then((res) => {
                if (res?.signal_state && onSignalUpdate) onSignalUpdate(res.signal_state);
              })
              .catch(() => {});
          }

          if (v.progress >= 1.09) {
            if (v.exiting) {
              continue; // Drop surplus exiting vehicle smoothly
            }
            // Recycle seamlessly back off-screen behind queued tail
            const tailProg = Math.min(0, ...group.map((g) => g.progress)) - 0.12;
            v.progress = Math.min(-0.08, tailProg);
            v.vel = v.baseSpeed * 0.75;
            if (v.kind === 'car') {
              const finish = CAR_FINISHES[Math.floor(Math.random() * CAR_FINISHES.length)];
              v.color = finish.body;
              v.accentColor = finish.accent;
            }
          }

          aheadProg = v.progress;
          surviving.push(v);
        }
      });

      vehiclesRef.current = surviving;
      frameAccum += dt;
      if (frameAccum >= 0.025) {
        frameAccum = 0;
        setRenderTick((t) => (t + 1) % 100000);
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [junction_id, onSignalUpdate]);

  const renderRealisticSignalPole = (
    poleX: number,
    poleY: number,
    headX: number,
    headY: number,
    dir: Direction,
    labelX: number,
    labelY: number
  ) => {
    const st = signals[dir];
    const isRed = st === 'RED';
    const isAmber = st === 'AMBER';
    const isGreen = st === 'GREEN';

    return (
      <g>
        <line x1={poleX + 3} y1={poleY + 3} x2={headX + 3} y2={headY + 3} stroke="rgba(15,23,42,0.45)" strokeWidth={5} strokeLinecap="round" />
        <line x1={poleX} y1={poleY} x2={headX} y2={headY} stroke="#64748b" strokeWidth={4.5} strokeLinecap="round" />
        <line x1={poleX} y1={poleY} x2={headX} y2={headY} stroke="#e2e8f0" strokeWidth={1.4} strokeLinecap="round" />
        <circle cx={poleX} cy={poleY} r={6} fill="#334155" stroke="#cbd5e1" strokeWidth={1.6} />

        <rect x={headX - 14} y={headY - 31} width={28} height={62} rx={6} fill="#0f172a" stroke="#facc15" strokeWidth={1.4} />
        <rect x={headX - 10.5} y={headY - 27.5} width={21} height={55} rx={4} fill="#020617" />

        <circle cx={headX} cy={headY - 17} r={6.5} fill={isRed ? '#ef4444' : '#450a0a'} filter={isRed ? 'url(#signalGlow)' : undefined} />
        <circle cx={headX} cy={headY} r={6.5} fill={isAmber ? '#f59e0b' : '#451a03'} filter={isAmber ? 'url(#signalGlow)' : undefined} />
        <circle cx={headX} cy={headY + 17} r={6.5} fill={isGreen ? '#10b981' : '#052e16'} filter={isGreen ? 'url(#signalGlow)' : undefined} />

        <rect x={labelX - 31} y={labelY - 10} width={62} height={19} rx={5} fill="#0f1e47" stroke="#38bdf8" strokeWidth={1} />
        <text x={labelX} y={labelY + 3} textAnchor="middle" fill="#f8fafc" fontSize="9.5" fontWeight="700">
          {dir.toUpperCase()} · {st[0]}
        </text>
      </g>
    );
  };

  const renderTree = (cx: number, cy: number, r: number) => (
    <g>
      <circle cx={cx + 3} cy={cy + 4} r={r} fill="rgba(15,23,42,0.3)" />
      <circle cx={cx} cy={cy} r={r} fill="#15803d" stroke="#14532d" strokeWidth={0.9} />
      <circle cx={cx - r * 0.2} cy={cy - r * 0.2} r={r * 0.72} fill="#22c55e" />
      <circle cx={cx - r * 0.35} cy={cy - r * 0.32} r={r * 0.42} fill="#86efac" opacity={0.55} />
    </g>
  );

  return (
    <div className="glass-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-white">4-Way Intersection Signal Topology</h3>
            <SourceBadge kind="software_simulation" />
          </div>
          <p className="text-xs text-indigo-200/80 mt-0.5">{signalState.reason}</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="px-3 py-1.5 rounded-xl bg-indigo-950/70 border border-cyan-400/35 text-right">
            <div className="text-[10px] text-cyan-200/80 uppercase tracking-wider">Active Phase</div>
            <div className="text-sm font-bold text-cyan-300">
              {active_phase} ({remaining_s}s)
            </div>
          </div>
          <div
            className={`px-3 py-1.5 rounded-xl border text-xs font-bold ${
              pedestrian_state === 'WALK'
                ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                : pedestrian_state === 'CLEARANCE'
                ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                : 'bg-indigo-950/70 border-indigo-400/30 text-indigo-100'
            }`}
          >
            PED: {pedestrian_state}
          </div>
        </div>
      </div>

      {emergency_active && (
        <div className="mb-3 px-3 py-2 rounded-xl bg-rose-500/25 border border-rose-400 text-rose-100 text-xs font-semibold animate-pulse">
          EMERGENCY CORRIDOR ACTIVE — Priority Green forced for {emergency_lane} lane. Auto-clears automatically as soon as the priority vehicle crosses.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <div className="lg:col-span-8 flex justify-center">
          <svg viewBox="0 0 600 540" className="w-full max-w-[600px] h-auto rounded-2xl border-2 border-cyan-400/35 shadow-2xl select-none">
            <defs>
              <linearGradient id="asphaltNS" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#293548" />
                <stop offset="22%" stopColor="#334155" />
                <stop offset="50%" stopColor="#3f4e63" />
                <stop offset="78%" stopColor="#334155" />
                <stop offset="100%" stopColor="#293548" />
              </linearGradient>
              <linearGradient id="asphaltEW" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#293548" />
                <stop offset="22%" stopColor="#334155" />
                <stop offset="50%" stopColor="#3f4e63" />
                <stop offset="78%" stopColor="#334155" />
                <stop offset="100%" stopColor="#293548" />
              </linearGradient>
              <linearGradient id="lawnGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#228b52" />
                <stop offset="100%" stopColor="#1b6e41" />
              </linearGradient>
              <linearGradient id="terracottaRoof" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#e06652" />
                <stop offset="100%" stopColor="#9f3728" />
              </linearGradient>
              <linearGradient id="slateRoof" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#60a5fa" />
                <stop offset="100%" stopColor="#2563eb" />
              </linearGradient>
              <linearGradient id="glassTower" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#0284c7" />
                <stop offset="100%" stopColor="#1e3a8a" />
              </linearGradient>
              <linearGradient id="headlightGrad" x1="0" y1="1" x2="0" y2="0">
                <stop offset="0%" stopColor="#fef08a" stopOpacity="0.7" />
                <stop offset="100%" stopColor="#fef08a" stopOpacity="0" />
              </linearGradient>
              <filter id="signalGlow" x="-60%" y="-60%" width="220%" height="220%">
                <feGaussianBlur stdDeviation="3.4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Vibrant Urban Daylight Lawn Base */}
            <rect width="600" height="540" fill="#1b6e41" />

            {/* Realistic Textured Asphalt Roads */}
            <rect x="220" y="0" width="160" height="540" fill="url(#asphaltNS)" />
            <rect x="0" y="190" width="600" height="160" fill="url(#asphaltEW)" />
            <rect x="236" y="206" width="128" height="128" fill="#3a475c" />

            {/* Subtle Tire-Track Lane Wear */}
            <rect x="255" y="0" width="30" height="540" fill="rgba(15,23,42,0.16)" />
            <rect x="315" y="0" width="30" height="540" fill="rgba(15,23,42,0.16)" />
            <rect x="0" y="225" width="600" height="30" fill="rgba(15,23,42,0.16)" />
            <rect x="0" y="285" width="600" height="30" fill="rgba(15,23,42,0.16)" />

            {/* 4 Rounded Concrete Sidewalks + Lush Green Blocks */}
            {[
              { x: -12, y: -12, lx: 12, ly: 12, lw: 204, lh: 174 },
              { x: 364, y: -12, lx: 384, ly: 12, lw: 204, lh: 174 },
              { x: -12, y: 334, lx: 12, ly: 354, lw: 204, lh: 174 },
              { x: 364, y: 334, lx: 384, ly: 354, lw: 204, lh: 174 },
            ].map((q, idx) => (
              <g key={idx}>
                <rect x={q.x} y={q.y} width={248} height={218} rx={24} fill="#94a3b8" stroke="#cbd5e1" strokeWidth={2.2} />
                <rect x={q.lx} y={q.ly} width={q.lw} height={q.lh} rx={12} fill="url(#lawnGrad)" stroke="#4ade80" strokeOpacity={0.35} strokeWidth={1.2} />
              </g>
            ))}

            {/* Tactile Yellow Curb Ramps */}
            <rect x="226" y="180" width="10" height="14" rx={2} fill="#eab308" />
            <rect x="364" y="180" width="10" height="14" rx={2} fill="#eab308" />
            <rect x="226" y="346" width="10" height="14" rx={2} fill="#eab308" />
            <rect x="364" y="346" width="10" height="14" rx={2} fill="#eab308" />

            {/* === NW BLOCK: Colorful Villas, Turquoise Pool & Bistro Cafe === */}
            <g>
              <rect x="108" y="36" width="48" height="24" rx={2} fill="#64748b" />
              <rect x="108" y="106" width="48" height="24" rx={2} fill="#64748b" />
              <rect x="116" y="41" width="24" height="13" rx={3.5} fill="#0ea5e9" stroke="#f8fafc" strokeWidth={0.8} />
              {/* Backyard Pool */}
              <rect x="148" y="24" width="34" height="22" rx={5} fill="#06b6d4" stroke="#e0f2fe" strokeWidth={1.6} />

              {/* Villa 1 */}
              <rect x="28" y="28" width="84" height="58" rx={3} fill="rgba(15,23,42,0.35)" />
              <rect x="24" y="24" width="84" height="58" rx={3} fill="url(#terracottaRoof)" stroke="#7c2d12" strokeWidth={1.4} />
              <polygon points="24,24 108,24 90,53 42,53" fill="#fb923c" opacity={0.45} />
              <line x1="42" y1="53" x2="90" y2="53" stroke="#fff7ed" strokeOpacity={0.6} strokeWidth={1.8} />
              <rect x="52" y="31" width="22" height="13" rx={1} fill="#1d4ed8" stroke="#bae6fd" strokeWidth={0.7} />

              {/* Villa 2 */}
              <rect x="28" y="98" width="82" height="62" rx={3} fill="rgba(15,23,42,0.35)" />
              <rect x="24" y="94" width="82" height="62" rx={3} fill="url(#slateRoof)" stroke="#1e3a8a" strokeWidth={1.4} />
              <line x1="40" y1="125" x2="90" y2="125" stroke="#eff6ff" strokeOpacity={0.6} strokeWidth={1.6} />

              {/* Colorful Bistro Cafe */}
              <rect x="132" y="96" width="76" height="72" rx={5} fill="rgba(15,23,42,0.35)" />
              <rect x="128" y="92" width="76" height="72" rx={5} fill="#f8fafc" stroke="#94a3b8" strokeWidth={1.4} />
              <rect x="136" y="100" width="60" height="44" rx={3} fill="#e2e8f0" />
              <rect x="134" y="150" width="64" height="11" rx={2} fill="#ec4899" />
              <circle cx="150" cy="122" r={8.5} fill="#f97316" stroke="#ffffff" strokeWidth={1} />
              <circle cx="176" cy="122" r={8.5} fill="#0ea5e9" stroke="#ffffff" strokeWidth={1} />

              {/* Flower Bushes */}
              <circle cx="32" cy="170" r={4} fill="#f43f5e" />
              <circle cx="44" cy="170" r={4} fill="#facc15" />
              {renderTree(190, 68, 14)}
            </g>

            {/* === NE BLOCK: Cyan-Glass Tech Plaza & Colorful Parking Lot === */}
            <g>
              <rect x="408" y="30" width="118" height="90" rx={6} fill="rgba(15,23,42,0.35)" />
              <rect x="403" y="25" width="118" height="90" rx={6} fill="url(#glassTower)" stroke="#7dd3fc" strokeWidth={1.8} />
              <rect x="415" y="37" width="94" height="66" rx={4} fill="#0ea5e9" stroke="#bae6fd" strokeWidth={1} />
              <rect x="428" y="48" width="28" height="22" rx={2} fill="#0f172a" stroke="#38bdf8" strokeWidth={1} />
              <rect x="466" y="48" width="28" height="22" rx={2} fill="#0f172a" stroke="#38bdf8" strokeWidth={1} />
              <rect x="434" y="78" width="56" height="16" rx={2} fill="#e0f2fe" />

              <rect x="402" y="128" width="154" height="46" rx={4} fill="#334155" stroke="#94a3b8" strokeWidth={1.2} />
              {[416, 442, 468, 494, 520, 546].map((px) => (
                <line key={px} x1={px} y1={131} x2={px} y2={162} stroke="#f8fafc" strokeOpacity={0.5} strokeWidth={1} />
              ))}
              <rect x="420" y="135" width="16" height="23" rx={3.5} fill="#f43f5e" />
              <rect x="472" y="135" width="16" height="23" rx={3.5} fill="#facc15" />
              <rect x="524" y="135" width="16" height="23" rx={3.5} fill="#38bdf8" />

              {renderTree(556, 44, 15)}
              {renderTree(556, 94, 17)}
            </g>

            {/* === SW BLOCK: Sandstone Apartments, Courtyard & Villas === */}
            <g>
              <rect x="28" y="370" width="122" height="72" rx={5} fill="rgba(15,23,42,0.35)" />
              <rect x="24" y="366" width="122" height="72" rx={5} fill="#fef3c7" stroke="#d97706" strokeWidth={1.5} />
              <rect x="33" y="375" width="46" height="54" rx={2} fill="#f59e0b" opacity={0.85} />
              <rect x="89" y="375" width="46" height="54" rx={2} fill="#f59e0b" opacity={0.85} />
              <circle cx="85" cy="402" r={8} fill="#06b6d4" stroke="#ffffff" strokeWidth={1.2} />

              <rect x="28" y="458" width="58" height="54" rx={3} fill="rgba(15,23,42,0.35)" />
              <rect x="24" y="454" width="58" height="54" rx={3} fill="#e11d48" stroke="#881337" strokeWidth={1.4} />
              <line x1="36" y1="481" x2="70" y2="481" stroke="#ffe4e6" strokeWidth={1.6} />

              <rect x="98" y="458" width="58" height="54" rx={3} fill="rgba(15,23,42,0.35)" />
              <rect x="94" y="454" width="58" height="54" rx={3} fill="#8b5cf6" stroke="#4c1d95" strokeWidth={1.4} />
              <line x1="106" y1="481" x2="140" y2="481" stroke="#ede9fe" strokeWidth={1.6} />

              <circle cx="176" cy="436" r={4} fill="#ec4899" />
              <circle cx="188" cy="436" r={4} fill="#facc15" />
              {renderTree(182, 386, 17)}
              {renderTree(184, 488, 16)}
            </g>

            {/* === SE BLOCK: City Hospital, Helipad & Retail Shops === */}
            <g>
              <rect x="408" y="370" width="128" height="90" rx={6} fill="rgba(15,23,42,0.35)" />
              <rect x="403" y="365" width="128" height="90" rx={6} fill="#ffffff" stroke="#cbd5e1" strokeWidth={2} />
              <rect x="413" y="375" width="108" height="70" rx={4} fill="#f1f5f9" />
              <circle cx="467" cy="410" r={23} fill="#ffffff" stroke="#ef4444" strokeWidth={2.5} strokeDasharray="6 3" />
              <rect x="462.5" y="397" width="9" height="26" fill="#ef4444" />
              <rect x="454" y="405.5" width="26" height="9" fill="#ef4444" />
              <rect x="386" y="392" width="17" height="36" rx={2} fill="#ef4444" />

              <rect x="403" y="468" width="154" height="46" rx={4} fill="#0ea5e9" stroke="#bae6fd" strokeWidth={1.5} />
              <rect x="412" y="476" width="62" height="30" rx={2} fill="#14b8a6" />
              <rect x="484" y="476" width="62" height="30" rx={2} fill="#f97316" />

              {renderTree(562, 386, 15)}
              {renderTree(562, 434, 14)}
            </g>

            {/* === ROAD MARKINGS, MEDIANS & ZEBRA CROSSWALKS === */}
            <line x1="240" y1="0" x2="240" y2="180" stroke="#f8fafc" strokeWidth={2.2} />
            <line x1="360" y1="0" x2="360" y2="180" stroke="#f8fafc" strokeWidth={2.2} />
            <line x1="240" y1="360" x2="240" y2="540" stroke="#f8fafc" strokeWidth={2.2} />
            <line x1="360" y1="360" x2="360" y2="540" stroke="#f8fafc" strokeWidth={2.2} />

            <line x1="0" y1="210" x2="212" y2="210" stroke="#f8fafc" strokeWidth={2.2} />
            <line x1="0" y1="330" x2="212" y2="330" stroke="#f8fafc" strokeWidth={2.2} />
            <line x1="388" y1="210" x2="600" y2="210" stroke="#f8fafc" strokeWidth={2.2} />
            <line x1="388" y1="330" x2="600" y2="330" stroke="#f8fafc" strokeWidth={2.2} />

            <line x1="298" y1="0" x2="298" y2="176" stroke="#facc15" strokeWidth={2.4} />
            <line x1="302" y1="0" x2="302" y2="176" stroke="#facc15" strokeWidth={2.4} />
            <line x1="298" y1="364" x2="298" y2="540" stroke="#facc15" strokeWidth={2.4} />
            <line x1="302" y1="364" x2="302" y2="540" stroke="#facc15" strokeWidth={2.4} />

            <line x1="0" y1="268" x2="206" y2="268" stroke="#facc15" strokeWidth={2.4} />
            <line x1="0" y1="272" x2="206" y2="272" stroke="#facc15" strokeWidth={2.4} />
            <line x1="394" y1="268" x2="600" y2="268" stroke="#facc15" strokeWidth={2.4} />
            <line x1="394" y1="272" x2="600" y2="272" stroke="#facc15" strokeWidth={2.4} />

            <line x1="270" y1="0" x2="270" y2="170" stroke="#e2e8f0" strokeDasharray="10 8" strokeWidth={1.3} opacity={0.65} />
            <line x1="330" y1="370" x2="330" y2="540" stroke="#e2e8f0" strokeDasharray="10 8" strokeWidth={1.3} opacity={0.65} />
            <line x1="0" y1="300" x2="200" y2="300" stroke="#e2e8f0" strokeDasharray="10 8" strokeWidth={1.3} opacity={0.65} />
            <line x1="400" y1="240" x2="600" y2="240" stroke="#e2e8f0" strokeDasharray="10 8" strokeWidth={1.3} opacity={0.65} />

            <line x1="242" y1="176" x2="297" y2="176" stroke="#ffffff" strokeWidth={4.5} />
            <line x1="303" y1="364" x2="358" y2="364" stroke="#ffffff" strokeWidth={4.5} />
            <line x1="206" y1="273" x2="206" y2="328" stroke="#ffffff" strokeWidth={4.5} />
            <line x1="394" y1="212" x2="394" y2="267" stroke="#ffffff" strokeWidth={4.5} />

            {[246, 260, 274, 288, 302, 316, 330, 344].map((cx) => {
              const walkColor =
                pedestrian_state === 'WALK' ? '#34d399' : pedestrian_state === 'CLEARANCE' ? '#fbbf24' : '#ffffff';
              return (
                <React.Fragment key={`cw-v-${cx}`}>
                  <rect x={cx} y={182} width={8} height={22} fill={walkColor} opacity={0.92} />
                  <rect x={cx} y={336} width={8} height={22} fill={walkColor} opacity={0.92} />
                </React.Fragment>
              );
            })}
            {[214, 228, 242, 256, 270, 284, 298, 312].map((cy) => {
              const walkColor =
                pedestrian_state === 'WALK' ? '#34d399' : pedestrian_state === 'CLEARANCE' ? '#fbbf24' : '#ffffff';
              return (
                <React.Fragment key={`cw-h-${cy}`}>
                  <rect x={212} y={cy} width={22} height={8} fill={walkColor} opacity={0.92} />
                  <rect x={366} y={cy} width={22} height={8} fill={walkColor} opacity={0.92} />
                </React.Fragment>
              );
            })}

            <text x="270" y="155" textAnchor="middle" fill="#ffffff" opacity={0.55} fontSize="18">↓</text>
            <text x="330" y="395" textAnchor="middle" fill="#ffffff" opacity={0.55} fontSize="18">↑</text>
            <text x="185" y="306" textAnchor="middle" fill="#ffffff" opacity={0.55} fontSize="18">→</text>
            <text x="415" y="246" textAnchor="middle" fill="#ffffff" opacity={0.55} fontSize="18">←</text>

            {(pedestrian_state === 'WALK' || pedestrian_detected_count > 0) && (
              <g>
                <circle cx={265} cy={pedestrian_state === 'WALK' ? 193 : 172} r={4.5} fill="#a3e635" stroke="#0f172a" strokeWidth={1.2} />
                <circle cx={322} cy={pedestrian_state === 'WALK' ? 347 : 368} r={4.5} fill="#a3e635" stroke="#0f172a" strokeWidth={1.2} />
              </g>
            )}

            {/* === CONTINUOUS MULTI-CLASS ANIMATED VEHICLES === */}
            {vehiclesRef.current.map((v) => {
              const pos = computeVehiclePose(v);
              const braking = signals[v.dir] !== 'GREEN' && v.progress <= 0.36 && v.vel < 0.04;
              return (
                <TopDownVehicle
                  key={v.id}
                  v={v}
                  x={pos.x}
                  y={pos.y}
                  angleDeg={pos.angle}
                  braking={braking}
                  strobeTick={strobeTick}
                />
              );
            })}

            {/* Center Telemetry Hub with Animated Countdown Ring */}
            <g opacity={0.95}>
              <circle cx="300" cy="270" r="27" fill="#0f1b3d" stroke="#3154a8" strokeWidth="3" />
              <circle
                cx="300"
                cy="270"
                r="27"
                fill="none"
                stroke={emergency_active ? '#ef4444' : '#22d3ee'}
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeDasharray={170}
                strokeDashoffset={170 - (170 * Math.min(1, Math.max(0.05, remaining_s / Math.max(1, signalState.allocated_green_s))))}
                transform="rotate(-90 300 270)"
                style={{ transition: 'stroke-dashoffset 0.6s ease' }}
              />
              <text x="300" y="272" textAnchor="middle" fill="#22d3ee" fontSize="14.5" fontWeight="800">
                {remaining_s}s
              </text>
              <text x="300" y="284" textAnchor="middle" fill="#cbd5e1" fontSize="6.8" fontWeight="700">
                {signalState.mode === 'fixed_fallback' ? 'FALLBACK' : signalState.mode.toUpperCase()}
              </text>
            </g>

            {/* Cantilevered Signal Poles */}
            {renderRealisticSignalPole(224, 174, 248, 152, 'North', 200, 140)}
            {renderRealisticSignalPole(376, 366, 352, 388, 'South', 402, 392)}
            {renderRealisticSignalPole(392, 198, 412, 224, 'East', 432, 192)}
            {renderRealisticSignalPole(208, 342, 188, 316, 'West', 166, 354)}
          </svg>
        </div>

        <div className="lg:col-span-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
          {(['North', 'South', 'East', 'West'] as const).map((dir) => {
            const lane = lanes[dir];
            const st = signals[dir];
            const sourceKind =
              lane?.data_source === 'live_webcam'
                ? 'live_webcam'
                : lane?.data_source === 'uploaded_video'
                ? 'uploaded_video'
                : 'virtual_lane';
            return (
              <div key={dir} className="bg-indigo-950/65 border border-indigo-400/25 rounded-xl p-3 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-white">{dir} Approach</span>
                    <SourceBadge kind={sourceKind} />
                  </div>
                  <div className="text-xs text-indigo-100/80 mt-1">
                    Vehicles: <span className="text-white font-semibold">{lane?.vehicle_count ?? 0}</span> · Demand:{' '}
                    <span className="text-cyan-300 font-semibold">{lane?.demand_score ?? 0}</span> ·{' '}
                    <span
                      className={
                        lane?.congestion_level === 'Critical'
                          ? 'text-rose-300 font-semibold'
                          : lane?.congestion_level === 'High'
                          ? 'text-amber-300 font-semibold'
                          : 'text-emerald-300 font-semibold'
                      }
                    >
                      {lane?.congestion_level ?? 'Low'}
                    </span>
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                    st === 'GREEN'
                      ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/60'
                      : st === 'AMBER'
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-400/60'
                      : 'bg-rose-500/25 text-rose-200 border border-rose-400/60'
                  }`}
                >
                  {st}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
