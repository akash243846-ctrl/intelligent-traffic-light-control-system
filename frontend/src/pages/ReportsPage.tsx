import React, { useEffect, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { api, getStoredToken, resolveBackendUrl } from '../services/api';
import { useTraffic } from '../context/TrafficContext';

export const ReportsPage: React.FC = () => {
  const { selectedJunctionId } = useTraffic();
  const [report, setReport] = useState<any>(null);

  useEffect(() => {
    api.getReportSummary(selectedJunctionId).then(setReport).catch(() => {});
  }, [selectedJunctionId]);

  const handleDownloadCsv = async () => {
    const token = getStoredToken() || '';
    const res = await fetch(api.downloadCsvUrl(selectedJunctionId), {
      headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `smartflow_junction_${selectedJunctionId}_report.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-white">Performance Reports & Data Export</h1>
          <p className="text-xs text-slate-400">
            Export real SQLite traffic density records, class counts, wait estimates, and fixed-time vs adaptive timing comparisons.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={resolveBackendUrl('/api/v1/reports/project-report-docx')}
            download="SMARTFLOW_AI_Project_Report.docx"
            className="px-4 py-2 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 font-bold text-xs flex items-center gap-1.5"
          >
            <FileText className="w-4 h-4" /> Word Report (.DOCX)
          </a>
          <button
            onClick={handleDownloadCsv}
            className="px-4 py-2 rounded-lg bg-teal-500 hover:bg-teal-400 text-navy-950 font-bold text-xs flex items-center gap-1.5"
          >
            <Download className="w-4 h-4" /> Export CSV Report
          </button>
        </div>
      </div>

      {report && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3 text-xs">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <FileText className="w-4 h-4 text-teal-400" /> Fixed-Time vs Adaptive Control Comparison
            </div>
            {report.fixed_vs_adaptive ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-navy-900 rounded-lg p-3 border border-navy-700">
                    <div className="text-slate-400">Fixed-Time Delay</div>
                    <div className="text-lg font-bold text-amber-300">
                      {report.fixed_vs_adaptive.fixed_time.weighted_avg_delay_s}s
                    </div>
                  </div>
                  <div className="bg-navy-900 rounded-lg p-3 border border-navy-700">
                    <div className="text-slate-400">Adaptive AI Delay</div>
                    <div className="text-lg font-bold text-emerald-400">
                      {report.fixed_vs_adaptive.adaptive.weighted_avg_delay_s}s
                    </div>
                  </div>
                </div>
                <div className="text-slate-300">
                  Measured Delay Reduction: <strong className="text-teal-300">{report.fixed_vs_adaptive.delay_reduction_pct}%</strong>
                </div>
                <div className="text-[11px] text-slate-400">{report.fixed_vs_adaptive.methodology}</div>
              </div>
            ) : null}
          </div>

          <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-2 text-xs">
            <h3 className="text-sm font-semibold text-white">Recorded Event Totals (SQLite)</h3>
            <div className="grid grid-cols-2 gap-2">
              <div className="bg-navy-900 rounded-lg p-2.5 border border-navy-700">
                Detections: <strong className="text-white">{report.analytics.total_detection_events}</strong>
              </div>
              <div className="bg-navy-900 rounded-lg p-2.5 border border-navy-700">
                Density Logs: <strong className="text-white">{report.analytics.total_density_records}</strong>
              </div>
              <div className="bg-navy-900 rounded-lg p-2.5 border border-navy-700">
                Signal Changes: <strong className="text-white">{report.analytics.total_signal_events}</strong>
              </div>
              <div className="bg-navy-900 rounded-lg p-2.5 border border-navy-700">
                Emergencies: <strong className="text-white">{report.analytics.total_emergency_events}</strong>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
