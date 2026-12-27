import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, AlertCircle, Lock, ShieldCheck, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(username, password);
      navigate('/', { replace: true });
    } catch (err: any) {
      setError(err?.message || 'Unable to authenticate with backend.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-navy-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-navy-900 border border-navy-700 rounded-2xl p-6 shadow-2xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-teal-400 to-blue-600 flex items-center justify-center">
            <Activity className="w-6 h-6 text-navy-950" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-white tracking-wide">SMARTFLOW AI</h1>
            <p className="text-xs text-teal-400 font-medium">Intelligent Traffic Light Control System</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">Username</label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full bg-navy-800 border border-navy-600 rounded-lg pl-9 pr-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter operator/admin password"
                className="w-full bg-navy-800 border border-navy-600 rounded-lg pl-9 pr-3 py-2 text-sm text-white focus:outline-none focus:border-teal-400"
                required
              />
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 bg-rose-500/15 border border-rose-500/50 rounded-lg p-3 text-xs text-rose-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-navy-950 font-bold py-2.5 rounded-lg text-sm transition-colors"
          >
            {submitting ? 'Authenticating...' : 'Sign In to Control Room'}
          </button>
        </form>

        <div className="mt-5 p-3 rounded-xl bg-navy-950/80 border border-navy-700/70 text-[11px] text-slate-400 space-y-1">
          <div className="flex items-center gap-1.5 text-teal-300 font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" /> Protected JWT Control Plane
          </div>
          <p>
            Default local evaluation accounts are bootstrapped on first DB init (<code className="text-slate-200">admin</code> /{' '}
            <code className="text-slate-200">SmartFlow@2026</code> or <code className="text-slate-200">operator</code> /{' '}
            <code className="text-slate-200">Operator@2026</code>, configurable via <code className="text-slate-200">.env</code>).
          </p>
        </div>
      </div>
    </div>
  );
};
