/**
 * Client API for the Canopy India v5 FastAPI Biomass backend.
 */

const RAW_BASE_URL = import.meta.env.VITE_API_BASE_URL;
export const API_BASE_URL =
  (RAW_BASE_URL ? String(RAW_BASE_URL).trim().replace(/\/+$/, "") : "") || "http://127.0.0.1:8001";

// ─── Error Types ──────────────────────────────────────────────────────────────

export class NetworkError extends Error {
  constructor() {
    super(`Cannot reach backend at ${API_BASE_URL} — check that the local API server is running.`);
    this.name = "NetworkError";
  }
}

export class OutsideIndiaError extends Error {
  warnings: string[];
  constructor(message: string, warnings: string[] = []) {
    super(message);
    this.name = "OutsideIndiaError";
    this.warnings = warnings;
  }
}

export class OutsideCoverageError extends Error {
  state?: string;
  warnings: string[];
  constructor(message: string, state?: string, warnings: string[] = []) {
    super(message);
    this.name = "OutsideCoverageError";
    this.state = state;
    this.warnings = warnings;
  }
}

export class NonForestError extends Error {
  gridCellLat?: number;
  gridCellLon?: number;
  distanceToCellM?: number;
  regionLabel?: string;
  state?: string;
  warnings: string[];

  constructor(detail: {
    message: string;
    grid_cell_lat?: number;
    grid_cell_lon?: number;
    distance_to_cell_m?: number;
    region_label?: string;
    state?: string;
    warnings?: string[];
  }) {
    super(detail.message);
    this.name = "NonForestError";
    this.gridCellLat = detail.grid_cell_lat;
    this.gridCellLon = detail.grid_cell_lon;
    this.distanceToCellM = detail.distance_to_cell_m;
    this.regionLabel = detail.region_label;
    this.state = detail.state;
    this.warnings = detail.warnings ?? [];
  }
}

export class BackendNotReadyError extends Error {
  constructor(detail: string) {
    super(detail || "Backend data not ready.");
    this.name = "BackendNotReadyError";
  }
}

// ─── Response Types ───────────────────────────────────────────────────────────

export type ConfidenceTier = "Higher confidence" | "Medium confidence" | "Lower confidence";

export interface StudyRegion {
  min_lat: number;
  max_lat: number;
  min_lon: number;
  max_lon: number;
}

export interface RegionMeta {
  region: string;
  label: string;
  model_type: string;
  loto_r2: number;
  loto_rmse: number;
  cv_1deg_r2: number;
  cv_1deg_rmse: number;
  confidence_tier: ConfidenceTier;
  confidence_explanation: string;
}

export interface HealthResponse {
  status: string;
  mode: string;
  model_version: string;
  study_region: StudyRegion;
  grid_resolution_m: number;
  covered_tiles?: number;
  tree_cover_area_km2?: number;
  forest_area_km2?: number;
  total_carbon_mt_c?: number;
  total_co2e_mt?: number;
  mean_tree_cover_agb_mg_ha?: number;
  mean_forest_agb_mg_ha: number;
  total_cells?: number;
  forest_cells?: number;
  mean_forest_canopy_density_pct?: number | null;
  mean_forest_ndvi_canopy_proxy?: number | null;
  regions?: Record<string, RegionMeta>;
}

export interface AgbResponse {
  agb_mg_ha: number;
  carbon_t_ha: number;
  co2e_t_ha: number;
  typical_error_mg_ha: number;
  model_spread_mg_ha: number | null;
  region: string;
  region_label: string;
  tile_id: string;
  model_type: string;
  state: string;
  state_status: "COMPLETE" | "PARTIAL" | "UNCOVERED";
  confidence_tier: ConfidenceTier;
  confidence_explanation: string;
  loto_r2: number | null;
  loto_rmse: number | null;
  cv_1deg_rmse: number | null;
  slope_deg: number | null;
  warnings: string[];
  grid_cell_lat: number;
  grid_cell_lon: number;
  distance_to_cell_m: number;
}

export interface StateRow {
  state: string;
  state_area_km2: number;
  tree_cover_area_km2: number;
  forest_area_km2: number;
  mean_agb_mg_ha: number;
  total_carbon_mt_c: number;
  total_co2e_mt: number;
  coverage_pct: number;
  status: "COMPLETE" | "PARTIAL" | "UNCOVERED";
  partial: boolean;
}

export interface StatesResponse {
  boundary_source: string;
  total_states: number;
  summary: {
    forest_area_km2?: number;
    total_carbon_mt_c?: number;
    total_co2e_mt?: number;
    agb_mean?: number;
  };
  states: StateRow[];
}

// ─── Fetch Helpers ────────────────────────────────────────────────────────────

async function handleResponse<T>(res: Response): Promise<T> {
  if (res.ok) return res.json() as Promise<T>;

  let body: any = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  const detail = body?.detail;
  const msg = typeof detail === "string" ? detail : detail?.message || res.statusText;
  const warnings: string[] = Array.isArray(detail?.warnings) ? detail.warnings : [];

  if (res.status === 400) {
    throw new OutsideIndiaError(msg, warnings);
  }
  if (res.status === 404) {
    throw new OutsideCoverageError(msg, detail?.state, warnings);
  }
  if (res.status === 422) {
    if (detail && typeof detail === "object") {
      throw new NonForestError(detail);
    }
    throw new NonForestError({ message: msg });
  }
  if (res.status === 503) {
    throw new BackendNotReadyError(msg);
  }

  throw new Error(`API error ${res.status}: ${msg}`);
}

async function apiGet<T>(path: string): Promise<T> {
  const fullUrl = `${API_BASE_URL}${path}`;
  let res: Response;
  try {
    res = await fetch(fullUrl);
  } catch {
    throw new NetworkError();
  }
  return handleResponse<T>(res);
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function fetchHealth(): Promise<HealthResponse> {
  return apiGet<HealthResponse>("/health");
}

export function fetchAgb(lat: number, lon: number): Promise<AgbResponse> {
  const params = new URLSearchParams({ lat: String(lat), lon: String(lon) });
  return apiGet<AgbResponse>(`/agb?${params}`);
}

export function fetchStates(): Promise<StatesResponse> {
  return apiGet<StatesResponse>("/states");
}

export function fetchCoverageGeoJson(): Promise<any> {
  return apiGet<any>("/coverage");
}

export function fetchStatesGeoJson(): Promise<any> {
  return apiGet<any>("/states/geojson");
}

export function getBiomassTileUrl(): string {
  return `${API_BASE_URL}/tiles/{z}/{x}/{y}.png`;
}
