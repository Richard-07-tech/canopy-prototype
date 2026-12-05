import { useState, useEffect, useCallback } from "react";
import { MapContainer, TileLayer, GeoJSON, CircleMarker, Popup, useMapEvents, useMap } from "react-leaflet";
import {
  API_BASE_URL,
  fetchHealth,
  fetchAgb,
  fetchStates,
  fetchCoverageGeoJson,
  fetchStatesGeoJson,
  getBiomassTileUrl,
  NetworkError,
  OutsideIndiaError,
  OutsideCoverageError,
  NonForestError,
  BackendNotReadyError,
  type HealthResponse,
  type AgbResponse,
  type StateRow,
} from "./clientApi";
import LandingPage from "./LandingPage";

// ─── Types ────────────────────────────────────────────────────────────────────

interface LayerState {
  biomass: boolean;
  coverage: boolean;
  states: boolean;
  satellite: boolean;
}

type SelectionError =
  | { type: "outside-india"; message: string; warnings: string[] }
  | { type: "outside-coverage"; message: string; state?: string; warnings: string[] }
  | { type: "non-forest"; message: string; state?: string; regionLabel?: string; warnings: string[] }
  | { type: "backend-not-ready"; message: string }
  | { type: "network"; message: string };

type AppView = "explorer" | "landing";
type SideTab = "inspector" | "states";

const INDIA_CENTER: [number, number] = [22.0, 82.5];
const INDIA_ZOOM = 5;

const QUICK_JUMPS: { label: string; lat: number; lon: number; zoom: number }[] = [
  { label: "All India", lat: 22.0, lon: 82.5, zoom: 5 },
  { label: "Western Ghats", lat: 11.45, lon: 76.55, zoom: 8 },
  { label: "North-East", lat: 25.5, lon: 93.5, zoom: 7 },
  { label: "Himalaya West", lat: 30.2, lon: 78.8, zoom: 8 },
  { label: "Moist Deciduous", lat: 20.5, lon: 84.0, zoom: 7 },
  { label: "Dry Deciduous", lat: 21.8, lon: 78.5, zoom: 7 },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function ConfidenceBadge({ tier, r2 }: { tier: "HIGH" | "MODERATE" | "LOW"; r2?: number | null }) {
  const styles = {
    HIGH: "border-emerald-400/40 bg-emerald-500/15 text-emerald-300",
    MODERATE: "border-amber-400/40 bg-amber-500/15 text-amber-300",
    LOW: "border-rose-400/40 bg-rose-500/15 text-rose-300",
  }[tier];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${styles}`}>
      <span>{tier} CONFIDENCE</span>
      {r2 != null && <span className="opacity-75">R² {r2.toFixed(2)}</span>}
    </span>
  );
}

function MapClickHandler({ onSelect }: { onSelect: (lat: number, lon: number) => void }) {
  useMapEvents({
    click(e) {
      onSelect(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function MapFlyController({ target }: { target: { lat: number; lon: number; zoom: number; seq: number } | null }) {
  const map = useMap();
  useEffect(() => {
    if (!target) return;
    map.flyTo([target.lat, target.lon], target.zoom, { duration: 0.7 });
  }, [map, target]);
  return null;
}

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function App() {
  const [view, setView] = useState<AppView>("explorer");
  const [sideTab, setSideTab] = useState<SideTab>("inspector");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [backendErr, setBackendErr] = useState<string | null>(null);

  const [layers, setLayers] = useState<LayerState>({
    biomass: true,
    coverage: false,
    states: true,
    satellite: true,
  });

  const [coverageGeo, setCoverageGeo] = useState<any>(null);
  const [statesGeo, setStatesGeo] = useState<any>(null);
  const [statesList, setStatesList] = useState<StateRow[]>([]);
  const [stateFilter, setStateFilter] = useState("");

  const [clickedPos, setClickedPos] = useState<[number, number] | null>(null);
  const [loadingAgb, setLoadingAgb] = useState(false);
  const [agbData, setAgbData] = useState<AgbResponse | null>(null);
  const [agbError, setAgbError] = useState<SelectionError | null>(null);
  const [flyTarget, setFlyTarget] = useState<{ lat: number; lon: number; zoom: number; seq: number } | null>(null);

  // Initial data load
  useEffect(() => {
    let active = true;
    fetchHealth()
      .then((h) => {
        if (active) {
          setHealth(h);
          setBackendErr(null);
        }
      })
      .catch((err) => {
        if (active) setBackendErr(err instanceof Error ? err.message : "Backend unreachable");
      });

    fetchStates()
      .then((res) => {
        if (active) setStatesList(res.states);
      })
      .catch(() => {});

    fetchCoverageGeoJson()
      .then((geo) => {
        if (active) setCoverageGeo(geo);
      })
      .catch(() => {});

    fetchStatesGeoJson()
      .then((geo) => {
        if (active) setStatesGeo(geo);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const handleMapClick = useCallback(async (lat: number, lon: number) => {
    setClickedPos([lat, lon]);
    setSideTab("inspector");
    setLoadingAgb(true);
    setAgbData(null);
    setAgbError(null);

    try {
      const res = await fetchAgb(lat, lon);
      setAgbData(res);
    } catch (err) {
      if (err instanceof OutsideIndiaError) {
        setAgbError({ type: "outside-india", message: err.message, warnings: err.warnings });
      } else if (err instanceof OutsideCoverageError) {
        setAgbError({ type: "outside-coverage", message: err.message, state: err.state, warnings: err.warnings });
      } else if (err instanceof NonForestError) {
        setAgbError({
          type: "non-forest",
          message: err.message,
          state: err.state,
          regionLabel: err.regionLabel,
          warnings: err.warnings,
        });
      } else if (err instanceof BackendNotReadyError) {
        setAgbError({ type: "backend-not-ready", message: err.message });
      } else if (err instanceof NetworkError) {
        setAgbError({ type: "network", message: err.message });
      } else {
        setAgbError({ type: "network", message: err instanceof Error ? err.message : "Unknown error" });
      }
    } finally {
      setLoadingAgb(false);
    }
  }, []);

  if (view === "landing") {
    return <LandingPage onOpenExplorer={() => setView("explorer")} health={health} backendHealthy={Boolean(health)} />;
  }

  const filteredStates = statesList.filter(
    (s) => s.state.toLowerCase().includes(stateFilter.trim().toLowerCase())
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0e110f] text-[#f4f6f4]">
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between border-b border-white/10 bg-[#121614] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded bg-[#dafa9c]/15 font-mono text-xs font-bold text-[#dafa9c]">
            C5
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-white">
              Canopy India <span className="font-mono text-xs font-normal text-[#dafa9c]">v5</span>
            </h1>
            <p className="text-[11px] text-[#98a19a]">
              250 m Forest Biomass &amp; Carbon Stock · 6 Regions · 111 Tiles · 437,034 km² Mapped Forest
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {health ? (
            <span className="hidden rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300 md:inline-flex">
              ● API Live · {health.total_carbon_mt_c?.toLocaleString() ?? "2,449.6"} Mt C
            </span>
          ) : (
            <span className="rounded-full border border-rose-400/30 bg-rose-500/10 px-2.5 py-1 font-mono text-[11px] text-rose-300">
              {backendErr ? "● API Offline" : "● Connecting..."}
            </span>
          )}
          <button
            onClick={() => setView("landing")}
            className="rounded border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-[#c7cfc9] hover:bg-white/10"
          >
            Overview
          </button>
        </div>
      </header>

      {/* Main Split Layout */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Map Container */}
        <div className="relative min-h-[55vh] flex-1 lg:min-h-0">
          <MapContainer
            center={INDIA_CENTER}
            zoom={INDIA_ZOOM}
            minZoom={4}
            maxZoom={14}
            className="h-full w-full bg-[#0b0e0d]"
            preferCanvas={true}
          >
            {/* Base Map */}
            {layers.satellite ? (
              <TileLayer
                attribution="Tiles &copy; Esri"
                url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              />
            ) : (
              <TileLayer
                attribution="&copy; CARTO"
                url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
              />
            )}

            {/* Biomass v5 COG Raster Tiles (Default ON) */}
            {layers.biomass && (
              <TileLayer
                url={getBiomassTileUrl()}
                opacity={0.85}
                maxNativeZoom={12}
                zIndex={20}
              />
            )}

            {/* GADM 4.1 State Boundaries */}
            {layers.states && statesGeo && (
              <GeoJSON
                key="states-geo"
                data={statesGeo}
                style={() => ({
                  color: "#cbd5e1",
                  weight: 0.9,
                  opacity: 0.45,
                  fillOpacity: 0,
                })}
                interactive={false}
              />
            )}

            {/* Covered 1x1° Tile Footprints */}
            {layers.coverage && coverageGeo && (
              <GeoJSON
                key="coverage-geo"
                data={coverageGeo}
                style={() => ({
                  color: "#dafa9c",
                  weight: 1.2,
                  opacity: 0.7,
                  fillColor: "#dafa9c",
                  fillOpacity: 0.05,
                })}
                interactive={false}
              />
            )}

            <MapClickHandler onSelect={handleMapClick} />
            <MapFlyController target={flyTarget} />

            {/* Clicked Point Marker & Popup */}
            {clickedPos && (
              <CircleMarker
                center={clickedPos}
                radius={6}
                pathOptions={{ color: "#dafa9c", fillColor: "#0e110f", fillOpacity: 0.9, weight: 2.5 }}
              >
                <Popup maxWidth={300}>
                  <div className="min-w-[220px] text-xs text-slate-900">
                    {loadingAgb && <p className="font-medium">Sampling 250 m COG...</p>}
                    {agbData && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">{agbData.state}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              agbData.confidence_tier === "HIGH"
                                ? "bg-emerald-100 text-emerald-800"
                                : agbData.confidence_tier === "MODERATE"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {agbData.confidence_tier}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600">
                          {agbData.region_label} · {agbData.model_type}
                        </p>
                        <div className="grid grid-cols-3 gap-1 rounded bg-slate-100 p-1.5 text-center font-mono">
                          <div>
                            <div className="text-[10px] text-slate-500">AGB</div>
                            <div className="font-bold">{agbData.agb_mg_ha}</div>
                            <div className="text-[9px] text-slate-500">±{agbData.uncertainty_mg_ha}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Carbon</div>
                            <div className="font-bold">{agbData.carbon_t_ha}</div>
                            <div className="text-[9px] text-slate-500">t/ha</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">CO₂e</div>
                            <div className="font-bold">{agbData.co2e_t_ha}</div>
                            <div className="text-[9px] text-slate-500">t/ha</div>
                          </div>
                        </div>
                        {agbData.warnings.length > 0 && (
                          <div className="rounded bg-amber-50 p-1.5 text-[11px] text-amber-900">
                            {agbData.warnings.map((w, i) => (
                              <p key={i}>⚠ {w}</p>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {agbError && (
                      <div className="space-y-1">
                        <p className="font-semibold text-rose-700">
                          {agbError.type === "outside-india"
                            ? "Outside India"
                            : agbError.type === "outside-coverage"
                            ? "Outside Covered Tiles"
                            : agbError.type === "non-forest"
                            ? "Non-Forest Cell"
                            : "Error"}
                        </p>
                        <p className="text-[11px] text-slate-700">{agbError.message}</p>
                      </div>
                    )}
                  </div>
                </Popup>
              </CircleMarker>
            )}
          </MapContainer>

          {/* Floating Layer Control & Quick Region Jump */}
          <div className="pointer-events-auto absolute top-3 right-3 z-[400] flex flex-col gap-2">
            <div className="rounded-md border border-white/15 bg-[#121614]/92 p-2.5 text-xs backdrop-blur-md">
              <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-[#98a19a]">Layers</p>
              {(
                [
                  ["biomass", "Biomass v5 Tiles"],
                  ["coverage", "Tile Footprints (111)"],
                  ["states", "State Boundaries"],
                  ["satellite", "Satellite Base Map"],
                ] as [keyof LayerState, string][]
              ).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 py-0.5 text-[#e2e8e4]">
                  <input
                    type="checkbox"
                    checked={layers[key]}
                    onChange={() => setLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
                    className="accent-[#dafa9c]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <div className="rounded-md border border-white/15 bg-[#121614]/92 p-2 text-xs backdrop-blur-md">
              <p className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-[#98a19a]">Jump to</p>
              <div className="grid grid-cols-2 gap-1">
                {QUICK_JUMPS.map((q) => (
                  <button
                    key={q.label}
                    onClick={() => setFlyTarget({ lat: q.lat, lon: q.lon, zoom: q.zoom, seq: Date.now() })}
                    className="rounded border border-white/10 bg-white/5 px-2 py-1 text-left text-[11px] text-[#d6ded8] hover:bg-white/10"
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Floating Legend */}
          <div className="pointer-events-auto absolute bottom-4 left-3 z-[400] w-56 rounded-md border border-white/15 bg-[#121614]/92 p-3 backdrop-blur-md">
            <p className="mb-1.5 text-[11px] font-medium text-[#c7cfc9]">Biomass density (Mg/ha)</p>
            <div
              className="mb-1 h-2.5 w-full rounded-sm"
              style={{
                background: "linear-gradient(to right, #315b78, #4d92a1, #6f9f86, #c4a15b, #bd674d)",
              }}
            />
            <div className="flex justify-between font-mono text-[10px] text-[#98a19a]">
              <span>0</span>
              <span>125</span>
              <span>250+</span>
            </div>
          </div>
        </div>

        {/* Right Side Panel */}
        <aside className="flex w-full shrink-0 flex-col border-t border-white/10 bg-[#121614] lg:w-[400px] lg:border-t-0 lg:border-l">
          {/* Tabs */}
          <div className="flex border-b border-white/10">
            <button
              onClick={() => setSideTab("inspector")}
              className={`flex-1 py-2.5 text-xs font-medium ${
                sideTab === "inspector"
                  ? "border-b-2 border-[#dafa9c] text-[#dafa9c]"
                  : "text-[#98a19a] hover:text-white"
              }`}
            >
              Point Inspector
            </button>
            <button
              onClick={() => setSideTab("states")}
              className={`flex-1 py-2.5 text-xs font-medium ${
                sideTab === "states"
                  ? "border-b-2 border-[#dafa9c] text-[#dafa9c]"
                  : "text-[#98a19a] hover:text-white"
              }`}
            >
              States ({statesList.length})
            </button>
          </div>

          {/* Tab Body */}
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {sideTab === "inspector" ? (
              <div className="space-y-4">
                {!clickedPos && (
                  <div className="rounded-md border border-white/10 bg-[#161b18] p-4 text-xs text-[#b7c0ba]">
                    <p className="mb-1 font-medium text-white">Click anywhere on the India map</p>
                    <p>
                      Sample 250 m above-ground biomass, carbon stock, CO₂e, uncertainty, regional confidence tier, and
                      terrain/coverage warnings directly from the v5 COG.
                    </p>
                  </div>
                )}

                {loadingAgb && (
                  <div className="rounded-md border border-white/10 bg-[#161b18] p-4 font-mono text-xs text-[#dafa9c]">
                    Sampling COG at {clickedPos?.[0].toFixed(4)}, {clickedPos?.[1].toFixed(4)}...
                  </div>
                )}

                {agbData && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-semibold text-white">{agbData.state}</h2>
                        <p className="text-xs text-[#98a19a]">
                          {agbData.region_label} · Tile {agbData.tile_id}
                        </p>
                      </div>
                      <ConfidenceBadge tier={agbData.confidence_tier} r2={agbData.loto_r2} />
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:grid-cols-1">
                      <div className="rounded-md border border-[#dafa9c]/30 bg-[#142119] p-3.5">
                        <p className="text-[11px] text-[#dafa9c]">Above-Ground Biomass (AGB)</p>
                        <div className="mt-1 flex items-baseline gap-2">
                          <span className="font-mono text-2xl font-semibold text-[#dafa9c]">{agbData.agb_mg_ha}</span>
                          <span className="font-mono text-xs text-[#c7cfc9]">
                            ± {agbData.uncertainty_mg_ha} Mg/ha
                          </span>
                        </div>
                        <p className="mt-1 text-[10px] text-[#98a19a]">
                          Uncertainty:{" "}
                          {agbData.uncertainty_source === "agb_std"
                            ? "RF tree standard deviation (agb_std)"
                            : "Regional LOTO CV RMSE fallback"}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="rounded-md border border-white/10 bg-[#161917] p-3">
                          <p className="text-[11px] text-[#98a19a]">Carbon Stock</p>
                          <p className="mt-1 font-mono text-xl font-medium text-white">
                            {agbData.carbon_t_ha} <span className="text-xs text-[#98a19a]">t C/ha</span>
                          </p>
                        </div>
                        <div className="rounded-md border border-white/10 bg-[#161917] p-3">
                          <p className="text-[11px] text-[#98a19a]">CO₂ Equivalent</p>
                          <p className="mt-1 font-mono text-xl font-medium text-white">
                            {agbData.co2e_t_ha} <span className="text-xs text-[#98a19a]">t/ha</span>
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-md border border-white/10 bg-[#161917] p-3 font-mono text-[11px] text-[#b7c0ba] space-y-1">
                      <div className="flex justify-between">
                        <span className="text-[#8b948e]">Model</span>
                        <span>{agbData.model_type}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8b948e]">LOTO CV RMSE</span>
                        <span>{agbData.loto_rmse ?? "—"} Mg/ha</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-[#8b948e]">Cell Center</span>
                        <span>
                          {agbData.grid_cell_lat.toFixed(4)}, {agbData.grid_cell_lon.toFixed(4)}
                        </span>
                      </div>
                      {agbData.slope_deg != null && (
                        <div className="flex justify-between">
                          <span className="text-[#8b948e]">Slope</span>
                          <span>{agbData.slope_deg}°</span>
                        </div>
                      )}
                    </div>

                    {agbData.warnings.length > 0 && (
                      <div className="rounded-md border border-amber-400/35 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1">
                        <p className="font-semibold text-amber-300">Warnings</p>
                        {agbData.warnings.map((w, i) => (
                          <p key={i}>• {w}</p>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {agbError && (
                  <div className="rounded-md border border-rose-400/35 bg-rose-500/10 p-3.5 text-xs text-rose-200 space-y-1.5">
                    <p className="font-semibold text-rose-300">
                      {agbError.type === "outside-india"
                        ? "Outside India"
                        : agbError.type === "outside-coverage"
                        ? `Outside Covered Tiles${agbError.state ? ` (${agbError.state})` : ""}`
                        : agbError.type === "non-forest"
                        ? "Non-Forest Cell"
                        : "Request Error"}
                    </p>
                    <p>{agbError.message}</p>
                  </div>
                )}
              </div>
            ) : (
              /* State Table Tab */
              <div className="space-y-3">
                <input
                  type="text"
                  value={stateFilter}
                  onChange={(e) => setStateFilter(e.target.value)}
                  placeholder="Filter state..."
                  className="w-full rounded border border-white/15 bg-[#161917] px-2.5 py-1.5 text-xs text-white placeholder-[#7f8a83] focus:border-[#dafa9c] focus:outline-none"
                />
                <p className="text-[11px] text-[#98a19a]">
                  Sorted by mapped forest area. States with &lt;80% tile coverage are greyed out and reflect{" "}
                  <strong className="text-[#c7cfc9]">covered area only</strong>.
                </p>

                <div className="overflow-x-auto rounded-md border border-white/10">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-[#181d1a] font-mono text-[10px] uppercase text-[#98a19a]">
                      <tr>
                        <th className="px-2 py-2">State</th>
                        <th className="px-2 py-2 text-right">Forest km²</th>
                        <th className="px-2 py-2 text-right">Mt C</th>
                        <th className="px-2 py-2 text-right">Cov %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 font-mono">
                      {filteredStates.map((st) => {
                        const isPartial = st.partial;
                        return (
                          <tr
                            key={st.state}
                            className={isPartial ? "bg-[#121614] text-[#7c857f]" : "bg-[#151c17] text-[#eef2ef]"}
                          >
                            <td className="px-2 py-2 font-sans">
                              <div className="font-medium">{st.state}</div>
                              {st.status === "PARTIAL" && (
                                <div className="text-[10px] italic text-[#7c857f]">within covered area only</div>
                              )}
                              {st.status === "UNCOVERED" && (
                                <div className="text-[10px] italic text-[#636b66]">uncovered</div>
                              )}
                            </td>
                            <td className="px-2 py-2 text-right tabular-nums">
                              {st.forest_area_km2 > 0 ? st.forest_area_km2.toLocaleString() : "—"}
                            </td>
                            <td className="px-2 py-2 text-right tabular-nums">
                              {st.total_carbon_mt_c > 0 ? st.total_carbon_mt_c.toFixed(1) : "—"}
                            </td>
                            <td className="px-2 py-2 text-right tabular-nums">{st.coverage_pct.toFixed(0)}%</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Required Visible Methods Note */}
          <footer className="shrink-0 border-t border-white/10 bg-[#0e110f] px-4 py-2.5 text-[10px] leading-relaxed text-[#8d9690]">
            <strong className="text-[#b8c2bc]">Methods note:</strong> Above-ground biomass estimated from GEDI +
            Sentinel-1/2 + terrain with random forests; not field-measured; counts all tree cover (may include
            plantations); partial coverage of India. <span className="font-mono opacity-60">({API_BASE_URL})</span>
          </footer>
        </aside>
      </div>
    </div>
  );
}
