import { useState, useEffect, useCallback, useRef } from "react";
import { MapContainer, TileLayer, GeoJSON, CircleMarker, Popup, useMapEvents, useMap } from "react-leaflet";
import type L from "leaflet";
import {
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
  type ConfidenceTier,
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
type ThemeMode = "light" | "dark";

const INDIA_CENTER: [number, number] = [22.2, 82.8];
const INDIA_ZOOM = 5;

const QUICK_JUMPS: { label: string; lat: number; lon: number; zoom: number }[] = [
  { label: "All India", lat: 22.2, lon: 82.8, zoom: 5 },
  { label: "Western Ghats", lat: 11.45, lon: 76.55, zoom: 8 },
  { label: "North-East", lat: 25.6, lon: 93.6, zoom: 7 },
  { label: "Western Himalaya", lat: 30.15, lon: 78.6, zoom: 8 },
  { label: "Moist Deciduous", lat: 20.5, lon: 84.0, zoom: 7 },
  { label: "Dry Deciduous", lat: 21.8, lon: 78.5, zoom: 7 },
];

// ─── Consistent 1.5px Stroke Icons (No Emoji) ─────────────────────────────────

function IconLayers({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <polygon points="12 2 2 7 12 12 22 7 12 2" />
      <polyline points="2 12 12 17 22 12" />
      <polyline points="2 17 12 22 22 17" />
    </svg>
  );
}

function IconSun({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function IconMoon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  );
}

function IconAlert({ className = "h-3.5 w-3.5 shrink-0" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function IconCrosshair({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="8" />
      <line x1="12" y1="2" x2="12" y2="6" />
      <line x1="12" y1="18" x2="12" y2="22" />
      <line x1="2" y1="12" x2="6" y2="12" />
      <line x1="18" y1="12" x2="22" y2="12" />
    </svg>
  );
}

function IconSearch({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

// ─── Subcomponents ────────────────────────────────────────────────────────────

function ConfidenceBadge({ tier, r2 }: { tier: ConfidenceTier; r2?: number | null }) {
  const style =
    tier === "Higher confidence"
      ? { background: "var(--conf-high-bg)", color: "var(--conf-high-ink)", borderColor: "var(--conf-high-border)" }
      : tier === "Medium confidence"
      ? { background: "var(--conf-med-bg)", color: "var(--conf-med-ink)", borderColor: "var(--conf-med-border)" }
      : { background: "var(--conf-low-bg)", color: "var(--conf-low-ink)", borderColor: "var(--conf-low-border)" };

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap"
      style={style}
    >
      <span>{tier}</span>
      {r2 != null && <span className="font-mono-num opacity-80">R² {r2.toFixed(2)}</span>}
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
    map.flyTo([target.lat, target.lon], target.zoom, { duration: 0.65 });
  }, [map, target]);
  return null;
}

function AutoOpenMarker({
  position,
  children,
}: {
  position: [number, number];
  children: React.ReactNode;
}) {
  const markerRef = useRef<L.CircleMarker | null>(null);
  useEffect(() => {
    if (markerRef.current) {
      markerRef.current.openPopup();
    }
  }, [position]);

  return (
    <CircleMarker
      ref={markerRef}
      center={position}
      radius={7}
      pathOptions={{
        color: "#ffffff",
        fillColor: "#215a3f",
        fillOpacity: 1,
        weight: 2.5,
      }}
    >
      <Popup
        maxWidth={290}
        minWidth={220}
        autoPanPaddingTopLeft={[48, 56]}
        autoPanPaddingBottomRight={[20, 74]}
      >
        {children}
      </Popup>
    </CircleMarker>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function App() {
  const [view, setView] = useState<AppView>("explorer");
  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem("canopy-theme");
      if (saved === "light" || saved === "dark") return saved;
    }
    return "light";
  });

  const [sideTab, setSideTab] = useState<SideTab>("inspector");
  const [layersOpen, setLayersOpen] = useState(false);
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

  // Apply theme attribute
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    window.localStorage.setItem("canopy-theme", theme);
  }, [theme]);

  // Initial API fetches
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
        setAgbError({ type: "network", message: err instanceof Error ? err.message : "Unexpected error" });
      }
    } finally {
      setLoadingAgb(false);
    }
  }, []);

  // Expose window helper for automated checks / keyboard coordinate inspection
  useEffect(() => {
    (window as any).__canopyInspect = (lat: number, lon: number) => {
      handleMapClick(lat, lon);
      setFlyTarget({ lat, lon, zoom: 8, seq: Date.now() });
    };
    return () => {
      delete (window as any).__canopyInspect;
    };
  }, [handleMapClick]);

  if (view === "landing") {
    return <LandingPage onOpenExplorer={() => setView("explorer")} health={health} backendHealthy={Boolean(health)} />;
  }

  const filteredStates = statesList.filter((s) =>
    s.state.toLowerCase().includes(stateFilter.trim().toLowerCase())
  );

  const treeCoverArea = health?.tree_cover_area_km2 ?? health?.forest_area_km2 ?? 437034;
  const totalCarbon = health?.total_carbon_mt_c ?? 2449.6;

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden"
      style={{ background: "var(--bg)", color: "var(--ink)" }}
    >
      <a
        href="#inspector-panel"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[1000] focus:rounded focus:px-3 focus:py-1.5 focus:text-xs"
        style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
      >
        Skip to inspector panel
      </a>

      {/* Top Navigation Bar */}
      <header
        className="flex h-13 shrink-0 items-center justify-between gap-3 border-b px-3.5 sm:px-5"
        style={{ background: "var(--surface)", borderColor: "var(--border)" }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs font-semibold tracking-tight"
            style={{ background: "var(--accent)", color: "var(--accent-ink)" }}
            aria-hidden="true"
          >
            Cn
          </div>
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <h1 className="truncate text-[15px] font-semibold tracking-[-0.015em]">Canopy India</h1>
              <span
                className="font-mono-num rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{ background: "var(--surface-subtle)", color: "var(--ink-secondary)" }}
              >
                v5 · 250 m
              </span>
            </div>
            <p className="hidden truncate text-[11px] sm:block" style={{ color: "var(--ink-muted)" }}>
              6 regions · 111 tiles · {Math.round(treeCoverArea).toLocaleString()} km² mapped tree-cover area ·{" "}
              {totalCarbon.toLocaleString()} Mt C
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <span
            className="hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium md:inline-flex"
            style={{
              background: health ? "var(--conf-high-bg)" : "var(--err-bg)",
              color: health ? "var(--conf-high-ink)" : "var(--err-ink)",
              borderColor: health ? "var(--conf-high-border)" : "var(--err-border)",
            }}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            {health ? "API ready" : backendErr ? "API offline" : "Connecting"}
          </span>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            className="ui-press inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border-strong)",
              color: "var(--ink-secondary)",
            }}
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
          >
            {theme === "light" ? <IconMoon className="h-3.5 w-3.5" /> : <IconSun className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{theme === "light" ? "Dark" : "Light"}</span>
          </button>

          <button
            type="button"
            onClick={() => setView("landing")}
            className="ui-press h-8 rounded-md border px-2.5 text-xs font-medium"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border-strong)",
              color: "var(--ink-secondary)",
            }}
          >
            Overview
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        {/* Map Canvas */}
        <main className="relative h-[52vh] min-h-[340px] shrink-0 lg:h-auto lg:min-h-0 lg:flex-1">
          <MapContainer
            center={INDIA_CENTER}
            zoom={INDIA_ZOOM}
            minZoom={4}
            maxZoom={14}
            className="h-full w-full"
            preferCanvas={true}
          >
            {/* Base Map */}
            {layers.satellite ? (
              <TileLayer
                attribution="Tiles &copy; Esri"
                url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              />
            ) : theme === "light" ? (
              <TileLayer
                attribution="&copy; CARTO"
                url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
              />
            ) : (
              <TileLayer
                attribution="&copy; CARTO"
                url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
              />
            )}

            {/* Biomass v5 COG Raster Tiles (Default ON) */}
            {layers.biomass && (
              <TileLayer url={getBiomassTileUrl()} opacity={0.86} maxNativeZoom={12} zIndex={20} />
            )}

            {/* GADM 4.1 State Boundaries */}
            {layers.states && statesGeo && (
              <GeoJSON
                key={`states-${theme}-${layers.satellite}`}
                data={statesGeo}
                style={() => ({
                  color: layers.satellite || theme === "dark" ? "#e2e8f0" : "#475569",
                  weight: 0.9,
                  opacity: layers.satellite ? 0.52 : 0.45,
                  fillOpacity: 0,
                })}
                interactive={false}
              />
            )}

            {/* Covered 1x1° Tile Footprints */}
            {layers.coverage && coverageGeo && (
              <GeoJSON
                key="coverage-footprints"
                data={coverageGeo}
                style={() => ({
                  color: "#d9823b",
                  weight: 1.3,
                  opacity: 0.85,
                  fillColor: "#d9823b",
                  fillOpacity: 0.08,
                })}
                interactive={false}
              />
            )}

            <MapClickHandler onSelect={handleMapClick} />
            <MapFlyController target={flyTarget} />

            {/* Active Clicked Point + Popup */}
            {clickedPos && (
              <AutoOpenMarker position={clickedPos}>
                <div className="text-xs" style={{ color: "var(--ink)" }}>
                  {loadingAgb && (
                    <div className="space-y-2 py-1">
                      <div className="skeleton-bar h-3.5 w-32" />
                      <div className="skeleton-bar h-6 w-44" />
                      <div className="skeleton-bar h-3 w-48" />
                    </div>
                  )}

                  {agbData && (
                    <div className="space-y-2">
                      {/* Compact readout on narrow phones so the map never clips; full readout is right below */}
                      <div className="pr-5 sm:hidden">
                        <div className="text-[12px] font-semibold leading-tight">{agbData.state}</div>
                        <div className="font-mono-num mt-0.5 text-[12px] font-semibold">
                          {agbData.agb_mg_ha} Mg/ha{" "}
                          <span className="font-sans text-[11px] font-normal" style={{ color: "var(--ink-muted)" }}>
                            (±{agbData.typical_error_mg_ha})
                          </span>
                        </div>
                      </div>

                      <div className="hidden space-y-2 sm:block">
                      <div className="flex flex-wrap items-start justify-between gap-2 pr-5">
                        <div>
                          <div className="text-[13px] font-semibold leading-snug">{agbData.state}</div>
                          <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                            {agbData.region_label} · {agbData.tile_id}
                          </div>
                        </div>
                        <ConfidenceBadge tier={agbData.confidence_tier} r2={agbData.loto_r2} />
                      </div>

                      <div
                        className="rounded-md border px-2.5 py-2"
                        style={{ background: "var(--surface-subtle)", borderColor: "var(--border)" }}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-mono-num text-lg font-semibold leading-none">
                            {agbData.agb_mg_ha} <span className="text-[11px] font-normal">Mg/ha</span>
                          </span>
                          <span className="font-mono-num text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                            {agbData.carbon_t_ha} t C · {agbData.co2e_t_ha} t CO₂e/ha
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                          Typical error about ± {agbData.typical_error_mg_ha} Mg/ha (held-out tiles)
                        </p>
                        {agbData.model_spread_mg_ha != null && (
                          <p className="mt-0.5 text-[10px]" style={{ color: "var(--ink-muted)" }}>
                            Model spread across trees: ± {agbData.model_spread_mg_ha} Mg/ha
                          </p>
                        )}
                      </div>

                      <p className="text-[11px] leading-snug" style={{ color: "var(--ink-muted)" }}>
                        {agbData.confidence_explanation}
                      </p>

                      {agbData.warnings.length > 0 && (
                        <div
                          className="space-y-1 rounded-md border px-2.5 py-2 text-[11px]"
                          style={{
                            background: "var(--warn-bg)",
                            color: "var(--warn-ink)",
                            borderColor: "var(--warn-border)",
                          }}
                        >
                          {agbData.warnings.map((w, i) => (
                            <div key={i} className="flex items-start gap-1.5">
                              <IconAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{w}</span>
                            </div>
                          ))}
                        </div>
                      )}
                      </div>
                    </div>
                  )}

                  {agbError && (
                    <div
                      className="space-y-1 rounded-md border px-2.5 py-2 text-[11px]"
                      style={{
                        background: "var(--err-bg)",
                        color: "var(--err-ink)",
                        borderColor: "var(--err-border)",
                      }}
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        <IconAlert className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {agbError.type === "outside-india"
                            ? "Outside India"
                            : agbError.type === "outside-coverage"
                            ? `Outside covered tiles${agbError.state ? ` (${agbError.state})` : ""}`
                            : agbError.type === "non-forest"
                            ? "No tree cover here"
                            : "Unable to sample point"}
                        </span>
                      </div>
                      <p className="leading-snug">{agbError.message}</p>
                    </div>
                  )}
                </div>
              </AutoOpenMarker>
            )}
          </MapContainer>

          {/* Floating Layer Drawer Trigger + Panel (clean on desktop & 390px phone) */}
          <div className="pointer-events-auto absolute top-3 right-3 z-[400] flex flex-col items-end gap-2">
            <button
              type="button"
              onClick={() => setLayersOpen((o) => !o)}
              aria-expanded={layersOpen}
              aria-controls="map-layers-popover"
              className="ui-press inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium"
              style={{
                background: "var(--surface)",
                borderColor: "var(--border-strong)",
                color: "var(--ink)",
                boxShadow: "var(--shadow-float)",
              }}
            >
              <IconLayers className="h-3.5 w-3.5" />
              <span>Layers &amp; Regions</span>
            </button>

            {layersOpen && (
              <div
                id="map-layers-popover"
                className="popover-enter w-60 rounded-lg border p-3 text-xs"
                style={{
                  background: "var(--surface)",
                  borderColor: "var(--border-strong)",
                  color: "var(--ink)",
                  boxShadow: "var(--shadow-float)",
                }}
              >
                <div className="mb-2 text-[11px] font-semibold" style={{ color: "var(--ink-secondary)" }}>
                  Map layers
                </div>
                <div className="space-y-1.5">
                  {(
                    [
                      ["biomass", "Biomass v5 tiles"],
                      ["coverage", "Tile footprints (111)"],
                      ["states", "State boundaries"],
                      ["satellite", "Satellite base map"],
                    ] as [keyof LayerState, string][]
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center justify-between rounded px-1.5 py-1 hover:bg-black/5"
                    >
                      <span>{label}</span>
                      <input
                        type="checkbox"
                        checked={layers[key]}
                        onChange={() => setLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                    </label>
                  ))}
                </div>

                <div
                  className="mt-3 border-t pt-2.5 text-[11px] font-semibold"
                  style={{ borderColor: "var(--border)", color: "var(--ink-secondary)" }}
                >
                  Jump to region
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  {QUICK_JUMPS.map((q) => (
                    <button
                      key={q.label}
                      type="button"
                      onClick={() => {
                        if (q.label === "All India") {
                          setClickedPos(null);
                        }
                        setFlyTarget({ lat: q.lat, lon: q.lon, zoom: q.zoom, seq: Date.now() });
                        setLayersOpen(false);
                      }}
                      className="ui-press rounded-md border px-2 py-1 text-left text-[11px] font-medium"
                      style={{
                        background: "var(--surface-subtle)",
                        borderColor: "var(--border)",
                        color: "var(--ink)",
                      }}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Floating Biomass Colour Scale Legend */}
          <div
            className="pointer-events-auto absolute bottom-3 left-3 z-[400] w-52 rounded-lg border px-3 py-2.5 sm:w-56"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border-strong)",
              boxShadow: "var(--shadow-float)",
            }}
          >
            <div className="mb-1.5 flex items-baseline justify-between">
              <span className="text-[11px] font-semibold" style={{ color: "var(--ink)" }}>
                Above-ground biomass
              </span>
              <span className="font-mono-num text-[10px]" style={{ color: "var(--ink-muted)" }}>
                Mg/ha
              </span>
            </div>
            <div
              className="mb-1.5 h-2.5 w-full rounded-sm"
              style={{
                background: "linear-gradient(to right, #2d5868, #3b827d, #6ea37b, #b9ba65, #d9823b)",
              }}
            />
            <div
              className="font-mono-num flex justify-between text-[10px]"
              style={{ color: "var(--ink-muted)" }}
            >
              <span>0</span>
              <span>60</span>
              <span>125</span>
              <span>190</span>
              <span>250+</span>
            </div>
          </div>
        </main>

        {/* Right Side Panel (Inspector + States) */}
        <aside
          id="inspector-panel"
          aria-label="Biomass inspector and state summaries"
          className="flex w-full shrink-0 flex-col border-t lg:w-[410px] lg:border-t-0 lg:border-l"
          style={{ background: "var(--surface)", borderColor: "var(--border)" }}
        >
          {/* Tabs */}
          <div
            role="tablist"
            aria-label="Panel view"
            className="grid shrink-0 grid-cols-2 border-b px-3 pt-2"
            style={{ background: "var(--surface-subtle)", borderColor: "var(--border)" }}
          >
            <button
              role="tab"
              type="button"
              aria-selected={sideTab === "inspector"}
              onClick={() => setSideTab("inspector")}
              className="ui-press border-b-2 pb-2.5 text-xs font-semibold"
              style={{
                borderColor: sideTab === "inspector" ? "var(--accent)" : "transparent",
                color: sideTab === "inspector" ? "var(--accent)" : "var(--ink-muted)",
              }}
            >
              Point Inspector
            </button>
            <button
              role="tab"
              type="button"
              aria-selected={sideTab === "states"}
              onClick={() => setSideTab("states")}
              className="ui-press border-b-2 pb-2.5 text-xs font-semibold"
              style={{
                borderColor: sideTab === "states" ? "var(--accent)" : "transparent",
                color: sideTab === "states" ? "var(--accent)" : "var(--ink-muted)",
              }}
            >
              States ({statesList.length})
            </button>
          </div>

          {/* Scrollable Panel Content */}
          <div className="min-h-0 flex-1 overflow-y-auto p-4" aria-live="polite">
            {sideTab === "inspector" ? (
              <div className="space-y-4">
                {!clickedPos && (
                  <div
                    className="rounded-lg border p-4 text-xs leading-relaxed"
                    style={{ background: "var(--surface-subtle)", borderColor: "var(--border)" }}
                  >
                    <div className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold">
                      <IconCrosshair className="h-4 w-4 text-[var(--accent)]" />
                      <span>Click any mapped cell on the map</span>
                    </div>
                    <p style={{ color: "var(--ink-secondary)" }}>
                      Inspect 250 m above-ground biomass, carbon, CO₂e, typical held-out error, regional validation
                      confidence, and steep-slope or partial-coverage warnings.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {[
                        { name: "Kerala (Western Ghats)", lat: 11.0976, lon: 76.1648 },
                        { name: "Odisha (Partial state)", lat: 20.5928, lon: 83.2143 },
                        { name: "Uttarakhand (Steep >30°)", lat: 29.8679, lon: 78.853 },
                      ].map((sample) => (
                        <button
                          key={sample.name}
                          type="button"
                          onClick={() => {
                            handleMapClick(sample.lat, sample.lon);
                            setFlyTarget({ lat: sample.lat, lon: sample.lon, zoom: 8, seq: Date.now() });
                          }}
                          className="ui-press rounded-md border px-2 py-1 text-[11px] font-medium"
                          style={{
                            background: "var(--surface)",
                            borderColor: "var(--border-strong)",
                            color: "var(--ink-secondary)",
                          }}
                        >
                          Try {sample.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {loadingAgb && (
                  <div className="space-y-3 py-2" aria-label="Loading biomass data">
                    <div className="skeleton-bar h-5 w-40" />
                    <div className="skeleton-bar h-20 w-full" />
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="skeleton-bar h-16 w-full" />
                      <div className="skeleton-bar h-16 w-full" />
                    </div>
                  </div>
                )}

                {agbData && (
                  <div className="space-y-4">
                    {/* Location & Confidence Header */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-lg font-semibold tracking-[-0.015em]">{agbData.state}</h2>
                        <ConfidenceBadge tier={agbData.confidence_tier} r2={agbData.loto_r2} />
                      </div>
                      <p className="text-xs" style={{ color: "var(--ink-muted)" }}>
                        {agbData.region_label} · Tile <span className="font-mono-num">{agbData.tile_id}</span> ·{" "}
                        <span className="font-mono-num">
                          {agbData.grid_cell_lat.toFixed(4)}°N, {agbData.grid_cell_lon.toFixed(4)}°E
                        </span>
                      </p>
                      <p className="text-xs leading-snug" style={{ color: "var(--ink-secondary)" }}>
                        {agbData.confidence_explanation}
                      </p>
                    </div>

                    {/* Primary Biomass Metric Block (no nested cards) */}
                    <div
                      className="rounded-lg border p-4"
                      style={{ background: "var(--surface-subtle)", borderColor: "var(--border)" }}
                    >
                      <div className="text-xs font-medium" style={{ color: "var(--ink-muted)" }}>
                        Above-ground biomass
                      </div>
                      <div className="mt-1 flex items-baseline gap-2">
                        <span className="font-mono-num text-[28px] font-semibold leading-none tracking-[-0.02em]">
                          {agbData.agb_mg_ha}
                        </span>
                        <span className="text-xs font-medium" style={{ color: "var(--ink-secondary)" }}>
                          Mg/ha
                        </span>
                      </div>
                      <p className="mt-2 text-xs font-medium" style={{ color: "var(--ink)" }}>
                        Typical error about ± {agbData.typical_error_mg_ha} Mg/ha (held-out tiles)
                      </p>
                      {agbData.model_spread_mg_ha != null && (
                        <p className="mt-0.5 text-[11px]" style={{ color: "var(--ink-muted)" }}>
                          Model spread across trees: ± {agbData.model_spread_mg_ha} Mg/ha (not true field error)
                        </p>
                      )}

                      <div
                        className="mt-3.5 grid grid-cols-2 gap-3 border-t pt-3"
                        style={{ borderColor: "var(--border)" }}
                      >
                        <div>
                          <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                            Carbon density
                          </div>
                          <div className="font-mono-num mt-0.5 text-base font-semibold">
                            {agbData.carbon_t_ha}{" "}
                            <span className="text-[11px] font-normal" style={{ color: "var(--ink-muted)" }}>
                              t C/ha
                            </span>
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                            CO₂ equivalent
                          </div>
                          <div className="font-mono-num mt-0.5 text-base font-semibold">
                            {agbData.co2e_t_ha}{" "}
                            <span className="text-[11px] font-normal" style={{ color: "var(--ink-muted)" }}>
                              t/ha
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Warnings */}
                    {agbData.warnings.length > 0 && (
                      <div
                        className="space-y-1.5 rounded-lg border p-3 text-xs"
                        style={{
                          background: "var(--warn-bg)",
                          color: "var(--warn-ink)",
                          borderColor: "var(--warn-border)",
                        }}
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
                          <IconAlert className="h-4 w-4 shrink-0" />
                          <span>Interpretation warnings</span>
                        </div>
                        {agbData.warnings.map((w, i) => (
                          <p key={i} className="leading-snug">
                            {w}
                          </p>
                        ))}
                      </div>
                    )}

                    {/* Technical Metadata List */}
                    <dl
                      className="divide-y divide-[var(--border)] rounded-lg border text-xs"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <div className="flex justify-between px-3 py-2">
                        <dt style={{ color: "var(--ink-muted)" }}>Regional model</dt>
                        <dd className="font-mono-num font-medium">{agbData.model_type}</dd>
                      </div>
                      <div className="flex justify-between px-3 py-2">
                        <dt style={{ color: "var(--ink-muted)" }}>Held-out LOTO R²</dt>
                        <dd className="font-mono-num font-medium">
                          {agbData.loto_r2 != null ? agbData.loto_r2.toFixed(4) : "—"}
                        </dd>
                      </div>
                      <div className="flex justify-between px-3 py-2">
                        <dt style={{ color: "var(--ink-muted)" }}>1° block CV RMSE</dt>
                        <dd className="font-mono-num font-medium">
                          {agbData.typical_error_mg_ha} Mg/ha
                        </dd>
                      </div>
                      {agbData.slope_deg != null && (
                        <div className="flex justify-between px-3 py-2">
                          <dt style={{ color: "var(--ink-muted)" }}>Terrain slope</dt>
                          <dd className="font-mono-num font-medium">{agbData.slope_deg}°</dd>
                        </div>
                      )}
                    </dl>
                  </div>
                )}

                {agbError && (
                  <div
                    className="space-y-1.5 rounded-lg border p-3.5 text-xs"
                    style={{
                      background: "var(--err-bg)",
                      color: "var(--err-ink)",
                      borderColor: "var(--err-border)",
                    }}
                  >
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                      <IconAlert className="h-4 w-4 shrink-0" />
                      <span>
                        {agbError.type === "outside-india"
                          ? "Outside India"
                          : agbError.type === "outside-coverage"
                          ? `Outside covered tiles${agbError.state ? ` (${agbError.state})` : ""}`
                          : agbError.type === "non-forest"
                          ? "No tree cover at this cell"
                          : "Unable to sample coordinate"}
                      </span>
                    </div>
                    <p className="leading-relaxed">{agbError.message}</p>
                    <p className="pt-1 text-[11px] opacity-85">
                      Tip: Toggle &ldquo;Tile footprints (111)&rdquo; in Layers &amp; Regions to see mapped boundaries.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              /* States Table Tab */
              <div className="space-y-3">
                <div className="relative">
                  <span
                    className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    <IconSearch />
                  </span>
                  <input
                    type="search"
                    value={stateFilter}
                    onChange={(e) => setStateFilter(e.target.value)}
                    placeholder="Filter states or UTs..."
                    aria-label="Filter states or union territories"
                    className="w-full rounded-md border py-1.5 pr-3 pl-8 text-xs"
                    style={{
                      background: "var(--surface-subtle)",
                      borderColor: "var(--border-strong)",
                      color: "var(--ink)",
                    }}
                  />
                </div>

                <p className="text-[11px] leading-snug" style={{ color: "var(--ink-muted)" }}>
                  Sorted by mapped tree-cover area. States below 80% tile coverage are greyed out and labelled{" "}
                  <strong>within covered area only</strong>; only COMPLETE states reflect full state totals.
                </p>

                <div className="overflow-x-auto rounded-lg border" style={{ borderColor: "var(--border)" }}>
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead
                      style={{
                        background: "var(--surface-subtle)",
                        color: "var(--ink-secondary)",
                      }}
                    >
                      <tr className="border-b" style={{ borderColor: "var(--border)" }}>
                        <th className="px-2.5 py-2 font-semibold">State</th>
                        <th className="px-2 py-2 text-right font-semibold">Tree-cover km²</th>
                        <th className="px-2 py-2 text-right font-semibold">Carbon Mt C</th>
                        <th className="px-2 py-2 text-right font-semibold">Cov</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {filteredStates.map((st) => {
                        const isPartial = st.partial;
                        const areaVal = st.tree_cover_area_km2 ?? st.forest_area_km2;
                        return (
                          <tr
                            key={st.state}
                            style={{
                              color: isPartial ? "var(--ink-partial)" : "var(--ink)",
                              background: isPartial ? "var(--surface-subtle)" : "var(--surface)",
                              opacity: isPartial ? 0.84 : 1,
                            }}
                          >
                            <td className="px-2.5 py-2">
                              <div className="font-medium leading-tight">{st.state}</div>
                              {st.status === "PARTIAL" && (
                                <div className="mt-0.5 text-[10px] italic">within covered area only</div>
                              )}
                              {st.status === "UNCOVERED" && (
                                <div className="mt-0.5 text-[10px] italic">not covered</div>
                              )}
                              {st.status === "COMPLETE" && (
                                <div
                                  className="mt-0.5 text-[10px] font-medium"
                                  style={{ color: "var(--conf-high-ink)" }}
                                >
                                  full state covered
                                </div>
                              )}
                            </td>
                            <td className="font-mono-num px-2 py-2 text-right">
                              {areaVal > 0 ? Math.round(areaVal).toLocaleString() : "—"}
                            </td>
                            <td className="font-mono-num px-2 py-2 text-right">
                              {st.total_carbon_mt_c > 0 ? st.total_carbon_mt_c.toFixed(1) : "—"}
                            </td>
                            <td className="font-mono-num px-2 py-2 text-right">{st.coverage_pct.toFixed(1)}%</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Persistent Methods Note */}
          <footer
            className="shrink-0 border-t px-4 py-2.5 text-[11px] leading-snug"
            style={{
              background: "var(--surface-subtle)",
              borderColor: "var(--border)",
              color: "var(--ink-muted)",
            }}
          >
            <strong style={{ color: "var(--ink-secondary)" }}>Methods:</strong> Above-ground biomass estimated from
            GEDI + Sentinel-1/2 + terrain with random forests; not field-measured; counts all tree cover (may include
            plantations); partial coverage of India.
          </footer>
        </aside>
      </div>
    </div>
  );
}
