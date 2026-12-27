const API_BASE = (import.meta.env.VITE_API_BASE || '/api/v1').replace(/\/+$/, '');

export function resolveBackendUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (API_BASE.startsWith('http://') || API_BASE.startsWith('https://')) {
    const origin = API_BASE.replace(/\/api\/v1$/i, '').replace(/\/+$/, '');
    return path.startsWith('/') ? `${origin}${path}` : `${API_BASE}/${path.replace(/^\/+/, '')}`;
  }
  return path.startsWith('/') ? path : `${API_BASE}/${path.replace(/^\/+/, '')}`;
}

export function getStoredToken(): string | null {
  return localStorage.getItem('smartflow_token');
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem('smartflow_token', token);
  } else {
    localStorage.removeItem('smartflow_token');
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (res.status === 401) {
    setStoredToken(null);
    window.dispatchEvent(new Event('smartflow-unauthorized'));
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      msg = err.detail || msg;
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(msg, res.status);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

export const api = {
  autoLocalSession: () =>
    request<{ access_token: string; user: any }>('/auth/local-session', {
      method: 'POST',
    }),
  login: (username: string, password: string) =>
    request<{ access_token: string; user: any }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  me: () => request<any>('/auth/me'),

  getJunctions: () => request<any[]>('/junctions'),
  createJunction: (payload: any) =>
    request<any>('/junctions', { method: 'POST', body: JSON.stringify(payload) }),
  updateJunction: (id: number, payload: any) =>
    request<any>(`/junctions/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  updateCameraConfig: (junctionId: number, lane: string, payload: any) =>
    request<any>(`/junctions/${junctionId}/cameras/${lane}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  setVirtualLane: (junctionId: number, payload: any) =>
    request<any>(`/junctions/${junctionId}/virtual-lane`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  detectFrame: (junctionId: number, payload: any) =>
    request<any>(`/monitoring/detect-frame/${junctionId}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  detectVideo: (junctionId: number, formData: FormData) =>
    request<any>(`/monitoring/detect-video/${junctionId}`, {
      method: 'POST',
      body: formData,
    }),
  analyzeCctv: (junctionId: number, formData: FormData) =>
    request<any>(`/monitoring/analyze-cctv/${junctionId}`, {
      method: 'POST',
      body: formData,
    }),
  listSampleCctv: () => request<Array<{ filename: string; size_mb: number; download_url: string }>>('/monitoring/sample-cctv'),
  reportCameraStatus: (junctionId: number, payload: { lane_direction: string; is_connected: boolean; device_label?: string; health_note: string }) =>
    request<any>(`/monitoring/camera-status/${junctionId}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSignalState: (junctionId: number) => request<any>(`/signals/${junctionId}`),
  tickSignal: (junctionId: number, elapsed_seconds = 1) =>
    request<any>(`/signals/${junctionId}/tick`, {
      method: 'POST',
      body: JSON.stringify({ elapsed_seconds }),
    }),
  switchSignalMode: (junctionId: number, mode: string, reason = '') =>
    request<any>(`/signals/${junctionId}/mode`, {
      method: 'POST',
      body: JSON.stringify({ mode, reason }),
    }),
  getSignalHistory: (junctionId: number, limit = 40) =>
    request<any[]>(`/signals/${junctionId}/history?limit=${limit}`),
  getSignalComparison: (junctionId: number) =>
    request<any>(`/signals/${junctionId}/comparison`),

  getEmergencies: () => request<any>('/emergency'),
  triggerEmergency: (payload: any) =>
    request<any>('/emergency/trigger', { method: 'POST', body: JSON.stringify(payload) }),
  clearEmergency: (eventId: number) =>
    request<any>(`/emergency/${eventId}/clear`, { method: 'POST' }),
  autoClearEmergency: (junctionId: number, reason?: string) =>
    request<any>(
      `/emergency/auto-clear/${junctionId}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`,
      { method: 'POST' }
    ),

  getPedestrians: (junctionId: number) => request<any>(`/pedestrians?junction_id=${junctionId}`),
  requestPedestrianCrossing: (payload: any) =>
    request<any>('/pedestrians/request', { method: 'POST', body: JSON.stringify(payload) }),

  getAnalyticsSummary: (junctionId?: number) =>
    request<any>(`/analytics/summary${junctionId ? `?junction_id=${junctionId}` : ''}`),
  getDetections: (junctionId?: number, vehicleClass?: string) => {
    const params = new URLSearchParams();
    if (junctionId) params.set('junction_id', String(junctionId));
    if (vehicleClass) params.set('vehicle_class', vehicleClass);
    return request<any[]>(`/analytics/detections?${params.toString()}`);
  },
  getPrediction: (junctionId: number, laneDirection: string) =>
    request<any>(`/analytics/predict?junction_id=${junctionId}&lane_direction=${laneDirection}`),
  getCoordination: (platoonSpeed = 40) =>
    request<any>(`/analytics/coordination?platoon_speed_kmh=${platoonSpeed}`),

  getModels: () => request<any>('/models'),
  activateModel: (version_tag: string) =>
    request<any>('/models/activate', { method: 'POST', body: JSON.stringify({ version_tag }) }),

  getReportSummary: (junctionId: number) => request<any>(`/reports/summary?junction_id=${junctionId}`),
  downloadCsvUrl: (junctionId?: number) =>
    `${API_BASE}/reports/export/csv${junctionId ? `?junction_id=${junctionId}` : ''}`,

  getSystemHealth: (persist = false) => request<any>(`/system/health?persist=${persist}`),
  getSystemHealthHistory: () => request<any[]>('/system/health/history'),
  getSettings: () => request<any>('/system/settings'),
  updateSetting: (key: string, value: Record<string, any>) =>
    request<any>(`/system/settings/${key}`, {
      method: 'PUT',
      body: JSON.stringify({ value }),
    }),
};

export function createDetectionWebSocket(junctionId: number): WebSocket {
  const token = getStoredToken() || '';
  const wsPath = resolveBackendUrl(`/api/v1/monitoring/ws/detect/${junctionId}?token=${encodeURIComponent(token)}`);
  if (/^https?:\/\//i.test(wsPath)) {
    return new WebSocket(wsPath.replace(/^http/i, 'ws'));
  }
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const host = window.location.host;
  return new WebSocket(`${proto}://${host}${wsPath}`);
}
