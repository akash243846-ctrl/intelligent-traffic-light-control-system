import React, { useEffect, useState } from 'react';
import { BrainCircuit, CheckCircle2, Database } from 'lucide-react';
import { api } from '../services/api';

export const ModelTrainingPage: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = () => {
    api.getModels().then(setData).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const activate = async (versionTag: string) => {
    setMsg(null);
    try {
      await api.activateModel(versionTag);
      setMsg(`Switched active inference weights to ${versionTag}`);
      load();
    } catch (err: any) {
      setMsg(err?.message || 'Failed to switch model weights');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-white">Model Versioning, Datasets & Evaluation Metrics</h1>
        <p className="text-xs text-slate-400">
          Inspect Ultralytics YOLO Nano weights, real measured validation metrics (mAP50, Precision, Recall, FPS), and India Driving Dataset / BDD100K pipelines.
        </p>
      </div>

      {msg && <div className="bg-teal-500/15 border border-teal-500/40 rounded-lg px-3 py-2 text-xs text-teal-200">{msg}</div>}

      <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 overflow-x-auto">
        <div className="flex items-center gap-2 mb-3">
          <BrainCircuit className="w-4 h-4 text-teal-400" />
          <h3 className="text-sm font-semibold text-white">Registered Model Versions</h3>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="text-slate-400 border-b border-navy-700">
            <tr>
              <th className="py-2 pr-3">Version Tag</th>
              <th className="py-2 pr-3">Dataset</th>
              <th className="py-2 pr-3">Precision</th>
              <th className="py-2 pr-3">Recall</th>
              <th className="py-2 pr-3">mAP50</th>
              <th className="py-2 pr-3">mAP50-95</th>
              <th className="py-2 pr-3">FPS / Latency</th>
              <th className="py-2">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-navy-700/60">
            {(data?.models || []).map((m: any) => (
              <tr key={m.id}>
                <td className="py-2.5 pr-3">
                  <div className="font-bold text-white">{m.version_tag}</div>
                  <div className="text-[10px] text-slate-400">{m.name}</div>
                </td>
                <td className="py-2.5 pr-3 text-slate-300 max-w-xs">{m.dataset_name}</td>
                <td className="py-2.5 pr-3">{m.precision_val !== null ? `${(m.precision_val * 100).toFixed(1)}%` : 'Not evaluated'}</td>
                <td className="py-2.5 pr-3">{m.recall_val !== null ? `${(m.recall_val * 100).toFixed(1)}%` : '—'}</td>
                <td className="py-2.5 pr-3 text-teal-300 font-semibold">{m.map50 !== null ? `${(m.map50 * 100).toFixed(1)}%` : '—'}</td>
                <td className="py-2.5 pr-3">{m.map50_95 !== null ? `${(m.map50_95 * 100).toFixed(1)}%` : '—'}</td>
                <td className="py-2.5 pr-3">{m.avg_fps ? `${m.avg_fps} FPS (${m.avg_latency_ms}ms)` : 'Measured live'}</td>
                <td className="py-2.5">
                  {m.is_active ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[10px]">
                      <CheckCircle2 className="w-3 h-3" /> ACTIVE
                    </span>
                  ) : (
                    <button
                      onClick={() => activate(m.version_tag)}
                      className="px-2.5 py-1 rounded bg-navy-700 hover:bg-teal-500/20 border border-navy-600 text-teal-300 text-[11px] font-semibold"
                    >
                      Activate
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Database className="w-4 h-4 text-blue-400" /> IDD & BDD100K Dataset Integration
          </div>
          <p className="text-slate-300">
            <strong>Primary Target:</strong> India Driving Dataset (<span className="text-teal-300">idd.insaan.iiit.ac.in</span>) — requires free academic registration & license acceptance before download.
          </p>
          <p className="text-slate-300">
            <strong>Secondary Option:</strong> BDD100K (<span className="text-teal-300">vis.xyz/bdd100k</span>) — Regents non-commercial research terms; JSON annotations with weather/time-of-day tags.
          </p>
          <div className="bg-navy-950 rounded-lg p-3 border border-navy-700 font-mono text-[11px] text-slate-300 space-y-1">
            <div># Convert user-downloaded IDD Detection XML/JSON to YOLO splits:</div>
            <div className="text-teal-300">python ml/prepare_idd.py --idd-root &quot;path/to/IDD_Detection&quot; --max-images 2000</div>
            <div># Or run reproducible fine-tuning + real val() evaluation:</div>
            <div className="text-teal-300">python ml/train_yolo.py --data ml/datasets/traffic_subset/data.yaml --epochs 15</div>
            <div className="text-teal-300">python ml/evaluate_yolo.py --weights ml/weights/best.pt --data ...</div>
          </div>
        </div>

        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-2 text-xs">
          <h3 className="text-sm font-semibold text-white">Local Weights & Datasets on Disk</h3>
          <div>
            <span className="text-slate-400">Weights Directory:</span>{' '}
            <span className="text-teal-300 font-mono">{(data?.available_weight_files || []).join(', ') || 'None'}</span>
          </div>
          <div>
            <span className="text-slate-400">Prepared Datasets:</span>{' '}
            <span className="text-blue-300 font-mono">{(data?.available_datasets || []).join(', ') || 'None yet'}</span>
          </div>
          {data?.latest_evaluation_report && (
            <div className="mt-2 bg-navy-900 rounded-lg p-3 border border-navy-700 space-y-1">
              <div className="font-bold text-white">Latest Measured Validation Report</div>
              <pre className="text-[11px] text-slate-300 overflow-x-auto">
                {JSON.stringify(data.latest_evaluation_report, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
