import React, { useEffect, useState } from 'react';
import { DollarSign, Lock, Save, Sliders } from 'lucide-react';
import { api } from '../services/api';

export const SettingsPage: React.FC = () => {
  const [settings, setSettings] = useState<any>(null);
  const [thresholds, setThresholds] = useState<any>({ low_max: 25, medium_max: 55, high_max: 80, lane_capacity_pcu: 14 });
  const [costModel, setCostModel] = useState<any>({});
  const [privacy, setPrivacy] = useState<any>({});
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSettings()
      .then((res) => {
        setSettings(res);
        if (res.density_thresholds?.value) setThresholds(res.density_thresholds.value);
        if (res.cost_estimator?.value) setCostModel(res.cost_estimator.value);
        if (res.privacy_policy?.value) setPrivacy(res.privacy_policy.value);
      })
      .catch(() => {});
  }, []);

  const saveKey = async (key: string, val: Record<string, any>) => {
    await api.updateSetting(key, val);
    setMsg(`Saved '${key}' configuration to SQLite.`);
  };

  const totalOptionalHardware =
    Number(costModel.optional_outdoor_ip_camera || 0) +
    Number(costModel.optional_mounting_poe_switch || 0) +
    Number(costModel.optional_ups_enclosure || 0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-white">Thresholds, Privacy Controls & Configurable Cost Model</h1>
        <p className="text-xs text-slate-400">
          Customize congestion classification bounds, privacy-by-design toggles, and editable software/hardware cost assumptions.
        </p>
      </div>

      {msg && <div className="bg-teal-500/15 border border-teal-500/40 rounded-lg px-3 py-2 text-xs text-teal-200">{msg}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Congestion Thresholds */}
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Sliders className="w-4 h-4 text-teal-400" /> Density Thresholds
          </div>
          {(['low_max', 'medium_max', 'high_max', 'lane_capacity_pcu'] as const).map((field) => (
            <div key={field}>
              <label className="block text-slate-300 mb-1 capitalize">{field.replace(/_/g, ' ')}</label>
              <input
                type="number"
                value={thresholds[field] ?? 0}
                onChange={(e) => setThresholds({ ...thresholds, [field]: Number(e.target.value) })}
                className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-1.5 text-white"
              />
            </div>
          ))}
          <button
            onClick={() => saveKey('density_thresholds', thresholds)}
            className="w-full py-2 rounded-lg bg-teal-500 hover:bg-teal-400 text-navy-950 font-bold flex items-center justify-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Save Thresholds
          </button>
        </div>

        {/* Privacy Controls */}
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Lock className="w-4 h-4 text-blue-400" /> Privacy Defaults (Mitigation #17)
          </div>
          <label className="flex items-center gap-2 text-slate-200">
            <input
              type="checkbox"
              checked={Boolean(privacy.local_inference_only)}
              onChange={(e) => setPrivacy({ ...privacy, local_inference_only: e.target.checked })}
              className="accent-teal-500"
            />
            Local Inference Only (No Cloud Video Upload)
          </label>
          <label className="flex items-center gap-2 text-slate-200">
            <input
              type="checkbox"
              checked={!privacy.store_raw_video}
              onChange={(e) => setPrivacy({ ...privacy, store_raw_video: !e.target.checked })}
              className="accent-teal-500"
            />
            Do Not Store Raw Webcam Video Frames
          </label>
          <label className="flex items-center gap-2 text-slate-200">
            <input
              type="checkbox"
              checked={Boolean(privacy.plate_recognition_disabled)}
              onChange={(e) => setPrivacy({ ...privacy, plate_recognition_disabled: e.target.checked })}
              className="accent-teal-500"
            />
            Disable License Plate Recognition (ANPR Off)
          </label>
          <button
            onClick={() => saveKey('privacy_policy', privacy)}
            className="w-full py-2 rounded-lg bg-navy-700 hover:bg-navy-600 border border-navy-500 text-teal-300 font-bold flex items-center justify-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Save Privacy Policy
          </button>
        </div>

        {/* Configurable Cost Estimator */}
        <div className="bg-navy-800/80 border border-navy-600/70 rounded-xl p-4 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <DollarSign className="w-4 h-4 text-emerald-400" /> Configurable Pilot Cost Model
          </div>
          <div className="bg-navy-900 border border-navy-700 rounded-lg p-2.5">
            <div className="text-slate-400">Software + Laptop Webcam Demo</div>
            <div className="text-lg font-extrabold text-emerald-400">INR 0 (Zero Hardware Cost)</div>
          </div>
          {(['optional_outdoor_ip_camera', 'optional_mounting_poe_switch', 'optional_ups_enclosure'] as const).map((k) => (
            <div key={k}>
              <label className="block text-slate-300 mb-1 capitalize">{k.replace(/_/g, ' ')} (Editable INR)</label>
              <input
                type="number"
                value={costModel[k] ?? 0}
                onChange={(e) => setCostModel({ ...costModel, [k]: Number(e.target.value) })}
                className="w-full bg-navy-900 border border-navy-600 rounded-lg px-3 py-1.5 text-white"
              />
            </div>
          ))}
          <div className="text-[11px] text-slate-400">
            Optional Field Hardware Estimate: <strong className="text-white">INR {totalOptionalHardware}</strong> (user-editable placeholder; replace with vendor quotes).
          </div>
          <button
            onClick={() => saveKey('cost_estimator', costModel)}
            className="w-full py-2 rounded-lg bg-navy-700 hover:bg-navy-600 border border-navy-500 text-teal-300 font-bold flex items-center justify-center gap-1"
          >
            <Save className="w-3.5 h-3.5" /> Save Cost Parameters
          </button>
        </div>
      </div>
    </div>
  );
};
