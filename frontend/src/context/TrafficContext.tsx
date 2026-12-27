import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../services/api';
import { useAuth } from './AuthContext';
import type { Junction, SignalState, SystemHealth, VisionOutput } from '../types';

interface TrafficContextValue {
  junctions: Junction[];
  selectedJunctionId: number;
  setSelectedJunctionId: (id: number) => void;
  selectedJunction: Junction | null;
  signalState: SignalState | null;
  setSignalState: (s: SignalState) => void;
  health: SystemHealth | null;
  latestVision: VisionOutput | null;
  setLatestVision: (v: VisionOutput | null) => void;
  webcamActive: boolean;
  setWebcamActive: (active: boolean) => void;
  webcamError: string | null;
  setWebcamError: (err: string | null) => void;
  backendOnline: boolean;
  refreshAll: () => Promise<void>;
}

const TrafficContext = createContext<TrafficContextValue | null>(null);

export const TrafficProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [junctions, setJunctions] = useState<Junction[]>([]);
  const [selectedJunctionId, setSelectedJunctionId] = useState<number>(1);
  const [signalState, setSignalState] = useState<SignalState | null>(null);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [latestVision, setLatestVision] = useState<VisionOutput | null>(null);
  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamError, setWebcamError] = useState<string | null>(null);
  const [backendOnline, setBackendOnline] = useState(true);

  const refreshAll = useCallback(async () => {
    if (!user) return;
    try {
      const [jList, h] = await Promise.all([api.getJunctions(), api.getSystemHealth(false)]);
      setJunctions(jList);
      setHealth(h);
      setBackendOnline(true);
      const current = jList.find((j) => j.id === selectedJunctionId) || jList[0];
      if (current) {
        setSignalState(current.live_signal);
      }
    } catch {
      setBackendOnline(false);
    }
  }, [user, selectedJunctionId]);

  useEffect(() => {
    if (user) {
      refreshAll();
    }
  }, [user, refreshAll]);

  // Real-time 1-second signal clock synced with backend state machine
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(async () => {
      try {
        const s = await api.tickSignal(selectedJunctionId, 1);
        setSignalState(s);
        setBackendOnline(true);
      } catch {
        setBackendOnline(false);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [user, selectedJunctionId]);

  // Periodic health check every 10 seconds
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(async () => {
      try {
        const h = await api.getSystemHealth(false);
        setHealth(h);
        setBackendOnline(true);
      } catch {
        setBackendOnline(false);
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [user]);

  const selectedJunction = junctions.find((j) => j.id === selectedJunctionId) || null;

  return (
    <TrafficContext.Provider
      value={{
        junctions,
        selectedJunctionId,
        setSelectedJunctionId,
        selectedJunction,
        signalState,
        setSignalState,
        health,
        latestVision,
        setLatestVision,
        webcamActive,
        setWebcamActive,
        webcamError,
        setWebcamError,
        backendOnline,
        refreshAll,
      }}
    >
      {children}
    </TrafficContext.Provider>
  );
};

export function useTraffic() {
  const ctx = useContext(TrafficContext);
  if (!ctx) throw new Error('useTraffic must be used inside TrafficProvider');
  return ctx;
}
