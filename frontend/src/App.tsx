import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { TrafficProvider } from './context/TrafficContext';
import { Layout } from './components/Layout';
import { DashboardPage } from './pages/DashboardPage';
import { LiveWebcamPage } from './pages/LiveWebcamPage';
import { CctvAnalyzerPage } from './pages/CctvAnalyzerPage';
import { VehicleDetectionPage } from './pages/VehicleDetectionPage';
import { JunctionManagementPage } from './pages/JunctionManagementPage';
import { TrafficAnalyticsPage } from './pages/TrafficAnalyticsPage';
import { AdaptiveSignalPage } from './pages/AdaptiveSignalPage';
import { EmergencyManagementPage } from './pages/EmergencyManagementPage';
import { PedestrianManagementPage } from './pages/PedestrianManagementPage';
import { MultiJunctionPage } from './pages/MultiJunctionPage';
import { TrafficPredictionPage } from './pages/TrafficPredictionPage';
import { ModelTrainingPage } from './pages/ModelTrainingPage';
import { ReportsPage } from './pages/ReportsPage';
import { SystemHealthPage } from './pages/SystemHealthPage';
import { SettingsPage } from './pages/SettingsPage';

const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-navy-950 flex flex-col items-center justify-center gap-3 text-teal-300 text-sm font-semibold">
        <div className="w-8 h-8 rounded-full border-2 border-teal-400 border-t-transparent animate-spin" />
        <span>Initializing SMARTFLOW AI Control Room...</span>
      </div>
    );
  }
  return <Layout>{children}</Layout>;
};

export function App() {
  return (
    <AuthProvider>
      <TrafficProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Navigate to="/" replace />} />
            <Route path="/" element={<AppShell><DashboardPage /></AppShell>} />
            <Route path="/webcam" element={<AppShell><LiveWebcamPage /></AppShell>} />
            <Route path="/cctv" element={<AppShell><CctvAnalyzerPage /></AppShell>} />
            <Route path="/detections" element={<AppShell><VehicleDetectionPage /></AppShell>} />
            <Route path="/junctions" element={<AppShell><JunctionManagementPage /></AppShell>} />
            <Route path="/analytics" element={<AppShell><TrafficAnalyticsPage /></AppShell>} />
            <Route path="/signals" element={<AppShell><AdaptiveSignalPage /></AppShell>} />
            <Route path="/emergency" element={<AppShell><EmergencyManagementPage /></AppShell>} />
            <Route path="/pedestrians" element={<AppShell><PedestrianManagementPage /></AppShell>} />
            <Route path="/coordination" element={<AppShell><MultiJunctionPage /></AppShell>} />
            <Route path="/prediction" element={<AppShell><TrafficPredictionPage /></AppShell>} />
            <Route path="/models" element={<AppShell><ModelTrainingPage /></AppShell>} />
            <Route path="/reports" element={<AppShell><ReportsPage /></AppShell>} />
            <Route path="/health" element={<AppShell><SystemHealthPage /></AppShell>} />
            <Route path="/settings" element={<AppShell><SettingsPage /></AppShell>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </TrafficProvider>
    </AuthProvider>
  );
}

export default App;
