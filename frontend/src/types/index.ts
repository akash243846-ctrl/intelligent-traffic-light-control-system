export interface User {
  id: number;
  username: string;
  full_name: string;
  role: 'admin' | 'operator' | 'viewer';
}

export interface CameraConfig {
  id: number;
  lane_direction: 'North' | 'South' | 'East' | 'West';
  source_type: 'webcam' | 'uploaded_video' | 'virtual_lane';
  device_label: string;
  confidence_threshold: number;
  iou_threshold: number;
  inference_fps: number;
  preprocess_clahe: boolean;
  preprocess_gamma: number;
  roi_polygon: number[][];
  counting_line: { y_ratio: number };
  privacy_no_raw_recording: boolean;
  is_connected: boolean;
  avg_brightness: number;
  blur_score: number;
  health_note: string;
}

export interface DetectionBox {
  class: string;
  confidence: number;
  track_id: number | null;
  bbox: [number, number, number, number];
  bbox_px: [number, number, number, number];
  crossed_line: boolean;
}

export interface VisionQuality {
  avg_brightness: number;
  blur_score: number;
  warnings: string[];
  clahe_applied: boolean;
  effective_gamma: number;
  is_frozen?: boolean;
}

export interface VisionOutput {
  frame_index: number;
  frame_width: number;
  frame_height: number;
  inference_ms: number;
  fps: number;
  model_version: string;
  is_custom_trained: boolean;
  supports_autorickshaw: boolean;
  supports_ambulance: boolean;
  detections: DetectionBox[];
  scene_objects?: Array<{ class: string; confidence: number }>;
  active_counts: Record<string, number>;
  vehicle_count: number;
  person_count: number;
  crossed_totals: Record<string, number>;
  total_crossed: number;
  quality: VisionQuality;
}

export interface LaneDensity {
  lane_direction: 'North' | 'South' | 'East' | 'West';
  data_source: 'live_webcam' | 'uploaded_video' | 'virtual_lane';
  vehicle_count: number;
  class_counts: Record<string, number>;
  person_count: number;
  pcu_equivalent: number;
  queue_estimate_m: number;
  occupancy_pct: number;
  wait_estimate_s: number;
  demand_score: number;
  congestion_level: 'Low' | 'Medium' | 'High' | 'Critical';
}

export interface SignalState {
  junction_id: number;
  mode: 'adaptive' | 'fixed_fallback' | 'emergency' | 'manual';
  active_phase: string;
  signals: Record<'North' | 'South' | 'East' | 'West', 'RED' | 'AMBER' | 'GREEN'>;
  pedestrian_state: 'DONT_WALK' | 'WALK' | 'CLEARANCE';
  pedestrian_requested: boolean;
  pedestrian_detected_count: number;
  allocated_green_s: number;
  remaining_s: number;
  reason: string;
  ns_wait_s: number;
  ew_wait_s: number;
  emergency_active: boolean;
  emergency_lane: string | null;
  camera_healthy: boolean;
  constraints: {
    min_green: number;
    max_green: number;
    amber_s: number;
    all_red_s: number;
    max_wait_s: number;
  };
  lanes: Record<'North' | 'South' | 'East' | 'West', LaneDensity>;
  simulation_disclaimer: string;
}

export interface Junction {
  id: number;
  code: string;
  name: string;
  location: string;
  mode: string;
  status: string;
  is_primary_webcam: boolean;
  offset_seconds: number;
  cycle_seconds: number;
  min_green_seconds: number;
  max_green_seconds: number;
  amber_seconds: number;
  all_red_seconds: number;
  max_wait_seconds: number;
  cameras: CameraConfig[];
  live_signal: SignalState;
}

export interface ModelVersion {
  id: number;
  name: string;
  version_tag: string;
  weights_path: string;
  weights_exist: boolean;
  dataset_name: string;
  classes: string[];
  is_active: boolean;
  is_custom_trained: boolean;
  precision_val: number | null;
  recall_val: number | null;
  map50: number | null;
  map50_95: number | null;
  avg_fps: number | null;
  avg_latency_ms: number | null;
  counting_error_pct: number | null;
  notes: string;
  created_at: string;
}

export interface SystemHealth {
  backend_status: string;
  db_status: string;
  cpu_pct: number;
  memory_pct: number;
  memory_used_gb: number;
  memory_total_gb: number;
  disk_free_gb: number;
  gpu_available: boolean;
  gpu_name: string;
  model_loaded: boolean;
  weights_cached_locally: boolean;
  internet_offline_ready: boolean;
  camera_connected: boolean;
  active_ws_clients: number;
  model_info: {
    loaded: boolean;
    weights_path: string;
    version_tag: string;
    is_custom_trained: boolean;
    supported_classes: string[];
    supports_autorickshaw: boolean;
    supports_ambulance: boolean;
  };
}
