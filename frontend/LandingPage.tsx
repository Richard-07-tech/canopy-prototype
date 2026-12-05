import { useState } from "react";
import type { HealthResponse } from "./clientApi";

interface LandingPageProps {
  health: HealthResponse | null;
  backendHealthy: boolean;
  onOpenExplorer: () => void;
}

const API_PAYLOADS: Record<
  "health" | "agb" | "region",
  { label: string; route: string; status: string; note: string; body: string }
> = {
  health: {
    label: "GET /health",
    route: "GET /health",
    status: "200 OK",
    note: "FastAPI loads agb_grid.parquet into scipy.spatial.cKDTree on startup.",
    body: `{
  "status": "healthy",
  "model_version": "v4_random_forest",
  "grid_resolution_m": 250,
  "total_cells": 97344,
  "forest_cells": 64753,
  "mean_forest_agb_mg_ha": 59.07,
  "mean_forest_canopy_density_pct": 79.7
}`,
  },
  agb: {
    label: "GET /agb",
    route: "GET /agb?lat=11.50&lon=76.50",
    status: "200 OK",
    note: "Returns 400 outside Nilgiri bounds or 422 with nearest forest distance.",
    body: `{
  "agb_mg_ha": 57.07,
  "carbon_tons_per_ha": 26.82,
  "co2_equivalent_tons_per_ha": 98.44,
  "canopy_density_pct": 87.3,
  "ndvi_canopy_proxy": 0.8731,
  "distance_to_cell_m": 81.33
}`,
  },
  region: {
    label: "GET /agb/region",
    route: "GET /agb/region?forest_only=true",
    status: "200 OK",
    note: "Streams bounding-box grid cells for dynamic canvas heatmap rendering.",
    body: `{
  "count": 14820,
  "forest_only": true,
  "bounds": { "min_lat": 11.2, "max_lat": 11.9 },
  "cells": [
    { "lat": 11.6011, "lon": 76.4539, "agb_mg_ha": 58.53 }
  ]
}`,
  },
};

const DATASETS = [
  {
    name: "GEDI L4A",
    detail: "Ground-truth LiDAR aboveground biomass density (LARSE/GEDI/GEDI04_A_002)",
    source: "NASA",
  },
  {
    name: "Sentinel-2 SR",
    detail: "Optical surface reflectance B2, B3, B4, B8, B11, B12 and NDVI",
    source: "ESA",
  },
  {
    name: "Cloud Score+",
    detail: "QA cloud and cloud-shadow masking on harmonized optical scenes",
    source: "Google",
  },
  {
    name: "Sentinel-1 GRD",
    detail: "C-band SAR backscatter in VV and VH polarizations",
    source: "ESA",
  },
  {
    name: "NASADEM",
    detail: "Elevation and slope terrain features (NASA/NASADEM_HGT/001)",
    source: "NASA JPL",
  },
  {
    name: "ESA WorldCover v200",
    detail: "10 m land cover classification and active forest mask",
    source: "ESA",
  },
];

const HERO_ROWS = [
  { name: "Mudumalai Core", meta: "Canopy 87.3% · NDVI 0.87", agb: "57.07", forest: true, color: "#2d6a4f" },
  { name: "Silent Valley Ridge", meta: "Canopy 91.4% · NDVI 0.91", agb: "84.12", forest: true, color: "#1b4332" },
  { name: "Bandipur Edge", meta: "Canopy 79.7% · NDVI 0.80", agb: "62.45", forest: true, color: "#40916c" },
  { name: "Gudalur Meadow", meta: "Nearest forest 310 m", agb: "0.00", forest: false, color: "#c4a15b" },
  { name: "Moyar Valley", meta: "Canopy 72.1% · NDVI 0.72", agb: "41.80", forest: true, color: "#52b788" },
  { name: "Sigur Plateau", meta: "Canopy 68.5% · NDVI 0.69", agb: "38.90", forest: true, color: "#74c69d" },
];

function CanopyMark() {
  return (
    <span
      className="inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#dafa9c]"
      aria-hidden="true"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-[#dafa9c]" />
    </span>
  );
}

function ArrowIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M2.5 7h8.5M7.5 3.5 11 7l-3.5 3.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function LandingPage({
  health,
  backendHealthy,
  onOpenExplorer,
}: LandingPageProps) {
  const [activeTab, setActiveTab] = useState<"health" | "agb" | "region">("health");
  const [previewLayers, setPreviewLayers] = useState({
    satellite: true,
    heatmap: true,
    boundary: true,
    forestOnly: true,
  });

  const totalCells = (health?.total_cells ?? 97344).toLocaleString();
  const forestCells = (health?.forest_cells ?? 64753).toLocaleString();
  const meanAgb = (health?.mean_forest_agb_mg_ha ?? 59.07).toFixed(2);
  const meanCanopy = (health?.mean_forest_canopy_density_pct ?? 79.7).toFixed(1);
  const payload = API_PAYLOADS[activeTab];

  return (
    <div className="min-h-screen bg-[#0f0f0f] text-[#f4f6f4] selection:bg-[#dafa9c] selection:text-[#0f0f0f]">
      {/* Fixed Split Navigation */}
      <header className="fixed inset-x-0 top-0 z-30 h-[72px] border-b border-white/10 bg-[#0f0f0f]/95 backdrop-blur-md">
        <div className="mx-auto grid h-full max-w-[1280px] grid-cols-3 items-center px-6 md:px-10">
          <nav className="hidden items-center gap-6 text-[15px] font-medium text-white/80 md:flex" aria-label="Main">
            <a href="#explorer" className="transition-colors hover:text-white">
              Explorer
            </a>
            <a href="#datasets" className="transition-colors hover:text-white">
              Datasets
            </a>
            <a href="#api" className="transition-colors hover:text-white">
              API
            </a>
            <a href="#faq" className="transition-colors hover:text-white">
              Questions
            </a>
          </nav>

          <a
            href="#top"
            className="flex items-center gap-2.5 text-[20px] font-medium tracking-[-0.02em] text-white md:justify-self-center"
          >
            <CanopyMark />
            <span>Canopy</span>
          </a>

          <div className="col-span-2 flex items-center justify-end gap-3 md:col-span-1">
            {backendHealthy && (
              <span className="hidden items-center gap-1.5 rounded border border-[#dafa9c]/25 bg-[#dafa9c]/10 px-2.5 py-1 font-mono text-xs text-[#dafa9c] lg:inline-flex">
                <span className="h-1.5 w-1.5 rounded-full bg-[#dafa9c]" />
                API Live
              </span>
            )}
            <button
              type="button"
              onClick={onOpenExplorer}
              className="btn-tactile inline-flex h-11 cursor-pointer items-center gap-2 rounded bg-[#dafa9c] px-5 text-[15px] font-medium text-[#0f0f0f] hover:bg-[#e5fca8]"
            >
              <span>Open Live Map</span>
              <ArrowIcon />
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="pt-[72px]">
        {/* HERO */}
        <section className="mx-auto flex min-h-[calc(100svh-72px)] max-w-[1280px] items-center px-6 py-12 md:px-10">
          <div className="grid items-start gap-12 lg:grid-cols-12">
            <div className="lg:col-span-5 lg:pt-4">
              <h1 className="text-[40px] leading-[1.03] font-normal tracking-[-0.035em] text-white sm:text-[56px] lg:text-[64px]">
                Forest biomass monitoring for the Nilgiris
              </h1>
              <p className="mt-6 max-w-[46ch] text-[18px] leading-[1.55] text-[#c7cfc9]">
                Canopy estimates aboveground biomass, carbon stock and canopy density across{" "}
                <span className="font-mono text-white tabular-nums">{forestCells}</span> forest cells in the
                Nilgiri Biosphere Reserve at 250 m resolution.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onOpenExplorer}
                  className="btn-tactile inline-flex h-11 cursor-pointer items-center gap-2 rounded bg-[#dafa9c] px-6 text-[15px] font-medium text-[#0f0f0f] hover:bg-[#e5fca8]"
                >
                  <span>Open Live Map</span>
                  <ArrowIcon />
                </button>
                <a
                  href="#api"
                  className="btn-tactile inline-flex h-11 items-center rounded border border-white/15 bg-white/[0.04] px-6 text-[15px] font-medium text-white hover:border-white/25 hover:bg-white/[0.08]"
                >
                  Read API reference
                </a>
              </div>
              <p className="mt-6 text-sm text-[#98a19a]">
                Built with FastAPI, React, Vite, Leaflet and Google Earth Engine.
              </p>
            </div>

            {/* Hero Collage Frame */}
            <div
              className="relative overflow-hidden rounded-lg border border-white/10 p-6 sm:p-10 lg:col-span-6 lg:col-start-7"
              style={{
                background:
                  "radial-gradient(75% 65% at 15% 10%, rgba(218, 250, 156, 0.22), transparent 70%), radial-gradient(65% 55% at 92% 96%, rgba(31, 122, 77, 0.35), transparent 72%), #16211b",
              }}
            >
              {/* Main Grid Window */}
              <div className="overflow-hidden rounded-md border border-white/12 bg-[#121513] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)]">
                <div className="flex h-10 items-center gap-2.5 border-b border-white/8 px-3.5 text-xs text-[#98a19a]">
                  <span className="flex gap-1.5" aria-hidden="true">
                    <i className="h-2.5 w-2.5 rounded-full bg-white/20" />
                    <i className="h-2.5 w-2.5 rounded-full bg-white/20" />
                    <i className="h-2.5 w-2.5 rounded-full bg-white/20" />
                  </span>
                  <span className="truncate font-mono">Canopy · Nilgiri Reserve · 250 m grid</span>
                </div>
                <div className="grid sm:grid-cols-[136px_1fr]">
                  <div className="hidden flex-col gap-1 border-r border-white/8 p-3 text-xs text-[#98a19a] sm:flex">
                    <span className="rounded bg-[#dafa9c]/15 px-2.5 py-1.5 font-medium text-[#dafa9c]">
                      Biomass grid
                    </span>
                    <span className="px-2.5 py-1.5">Heatmap</span>
                    <span className="px-2.5 py-1.5">Study box</span>
                    <span className="px-2.5 py-1.5">API health</span>
                    <span className="mt-3 px-2.5 text-[11px] text-white/40">Model</span>
                    <span className="px-2.5 py-1">RF v4</span>
                    <span className="px-2.5 py-1">cKDTree</span>
                  </div>
                  <div className="p-4">
                    <div className="flex items-center justify-between gap-2 pb-3">
                      <span className="text-sm font-medium text-white">Spatial grid cells</span>
                      <button
                        type="button"
                        onClick={onOpenExplorer}
                        className="btn-tactile cursor-pointer rounded bg-[#dafa9c] px-2.5 py-1 text-xs font-medium text-[#0f0f0f]"
                      >
                        Focus area
                      </button>
                    </div>
                    <div className="divide-y divide-white/8 border-t border-white/8">
                      {HERO_ROWS.map((row) => (
                        <div
                          key={row.name}
                          className="grid grid-cols-[20px_1fr_auto_auto] items-center gap-2.5 py-2 text-xs"
                        >
                          <span
                            className="h-5 w-5 rounded-[3px] border border-white/15"
                            style={{ backgroundColor: row.color }}
                          />
                          <div className="min-w-0">
                            <div className="truncate font-medium text-white">{row.name}</div>
                            <div className="truncate text-[11px] text-[#98a19a]">{row.meta}</div>
                          </div>
                          <span className="font-mono text-white/90 tabular-nums">{row.agb}</span>
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                              row.forest
                                ? "bg-[#dafa9c]/15 text-[#dafa9c]"
                                : "bg-amber-400/15 text-amber-300"
                            }`}
                          >
                            {row.forest ? "Forest" : "Non-forest"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Floating Point Estimate Card */}
              <div className="mt-4 rounded-md border border-white/15 bg-[#0f1310]/95 p-4 shadow-[0_18px_40px_-14px_rgba(0,0,0,0.75)] sm:absolute sm:bottom-6 sm:left-6 sm:mt-0 sm:w-[300px]">
                <div className="flex items-center justify-between pb-2">
                  <span className="text-sm font-medium text-white">Point estimate</span>
                  <span className="rounded bg-[#dafa9c]/15 px-2 py-0.5 font-mono text-xs text-[#dafa9c]">
                    200 OK
                  </span>
                </div>
                <div className="divide-y divide-white/8 text-xs text-[#c7cfc9]">
                  <div className="flex items-center gap-2 py-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#dafa9c]" />
                    <span>
                      <strong className="font-mono font-medium text-white">57.07 Mg/ha</strong>{" "}
                      aboveground biomass
                    </span>
                  </div>
                  <div className="flex items-center gap-2 py-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#dafa9c]" />
                    <span>
                      <strong className="font-mono font-medium text-white">26.82 t/ha</strong> carbon ·{" "}
                      <strong className="font-mono font-medium text-white">98.44 t/ha</strong> CO₂e
                    </span>
                  </div>
                  <div className="flex items-center gap-2 py-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#dafa9c]" />
                    <span>
                      <strong className="font-mono font-medium text-white">87.3%</strong> canopy · 81 m to
                      cell
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* EXPLORER PREVIEW */}
        <section id="explorer" className="mx-auto max-w-[1280px] px-6 py-20 md:px-10">
          <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
            <div className="max-w-[64ch]">
              <h2 className="text-[32px] leading-[1.1] font-normal tracking-[-0.03em] text-white sm:text-[44px]">
                Explore biomass across {forestCells} forest cells.{" "}
                <span className="text-[#98a19a]">Click any point for instant metrics.</span>
              </h2>
              <p className="mt-4 text-base leading-relaxed text-[#c7cfc9]">
                The Leaflet dashboard toggles Google Satellite imagery, a canvas biomass heatmap and the
                emerald dashed study boundary over the precomputed spatial grid.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenExplorer}
              className="btn-tactile inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 self-start rounded border border-[#dafa9c]/35 bg-[#dafa9c]/10 px-5 text-sm font-medium text-[#dafa9c] hover:bg-[#dafa9c]/20 md:self-auto"
            >
              <span>Launch interactive map</span>
              <ArrowIcon />
            </button>
          </div>

          <div className="mt-10 grid overflow-hidden rounded-lg border border-white/12 bg-[#141715] lg:grid-cols-12">
            <div className="divide-y divide-white/8 border-b border-white/10 p-5 lg:col-span-5 lg:border-r lg:border-b-0">
              <div className="pb-3 text-xs font-mono text-[#98a19a]">
                Spatial query states · /agb &amp; /agb/region
              </div>
              {[
                { zone: "Mudumalai", detail: "57.07 Mg/ha · 87.3% canopy", code: "200 OK", tone: "ok" },
                { zone: "Silent Valley", detail: "84.12 Mg/ha · 91.4% canopy", code: "200 OK", tone: "ok" },
                { zone: "Gudalur", detail: "Non-forest cell · 310 m to forest", code: "422", tone: "warn" },
                { zone: "Outside box", detail: "Focus study area shortcut", code: "400", tone: "err" },
                { zone: "Bandipur", detail: "62.45 Mg/ha · 79.7% canopy", code: "200 OK", tone: "ok" },
              ].map((item) => (
                <div key={item.zone} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <div className="font-medium text-white">{item.zone}</div>
                    <div className="text-xs text-[#98a19a]">{item.detail}</div>
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-xs ${
                      item.tone === "ok"
                        ? "bg-[#dafa9c]/15 text-[#dafa9c]"
                        : item.tone === "warn"
                        ? "bg-amber-400/15 text-amber-300"
                        : "bg-red-400/15 text-red-300"
                    }`}
                  >
                    {item.code}
                  </span>
                </div>
              ))}
            </div>

            <div className="relative min-h-[360px] bg-[#0c1711] lg:col-span-7">
              <svg
                className="absolute inset-0 h-full w-full"
                viewBox="0 0 720 440"
                preserveAspectRatio="xMidYMid slice"
                aria-hidden="true"
              >
                <defs>
                  <radialGradient id="lp-hm1" cx="46%" cy="46%" r="36%">
                    <stop offset="0%" stopColor="#dafa9c" stopOpacity="0.52" />
                    <stop offset="55%" stopColor="#2d6a4f" stopOpacity="0.34" />
                    <stop offset="100%" stopColor="#0c1711" stopOpacity="0" />
                  </radialGradient>
                  <radialGradient id="lp-hm2" cx="68%" cy="34%" r="28%">
                    <stop offset="0%" stopColor="#52b788" stopOpacity="0.45" />
                    <stop offset="65%" stopColor="#1b4332" stopOpacity="0.25" />
                    <stop offset="100%" stopColor="#0c1711" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <rect width="720" height="440" fill="#0c1711" />
                <path
                  d="M0 100 Q180 65 360 120 T720 95 M0 200 Q200 165 400 215 T720 185 M0 310 Q220 275 430 325 T720 295"
                  fill="none"
                  stroke="#1e3528"
                  strokeWidth="1"
                />
                <rect width="720" height="440" fill="url(#lp-hm1)" />
                <rect width="720" height="440" fill="url(#lp-hm2)" />
                <rect
                  x="76"
                  y="68"
                  width="568"
                  height="304"
                  fill="none"
                  stroke="#34d399"
                  strokeWidth="2"
                  strokeDasharray="8 6"
                />
                <circle
                  cx="342"
                  cy="202"
                  r="18"
                  fill="#dafa9c"
                  fillOpacity="0.18"
                  stroke="#dafa9c"
                  strokeWidth="1.5"
                />
                <circle cx="342" cy="202" r="5" fill="#dafa9c" />
              </svg>

              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0c1711]/85 px-4 py-3 text-xs">
                <div className="flex flex-wrap gap-2">
                  <span className="rounded border border-[#dafa9c]/35 bg-[#dafa9c]/15 px-2.5 py-0.5 text-[#dafa9c]">
                    Biomass heatmap
                  </span>
                  <span className="rounded border border-[#dafa9c]/35 bg-[#dafa9c]/15 px-2.5 py-0.5 text-[#dafa9c]">
                    Study boundary
                  </span>
                  <span className="rounded bg-white/8 px-2.5 py-0.5 text-white/80">Satellite</span>
                </div>
                <span className="font-mono text-[#dafa9c]">v4_random_forest</span>
              </div>

              <div className="absolute bottom-4 left-4 z-10 w-[min(310px,calc(100%-32px))] rounded border border-[#dafa9c]/30 bg-[#0f1310]/95 p-4">
                <div className="mb-2.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-white">Active forest cell</span>
                  <span className="font-mono text-[#dafa9c]">200 OK · 81 m</span>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-[#98a19a]">Aboveground biomass</div>
                    <div className="mt-0.5 font-mono text-sm font-medium text-white tabular-nums">
                      57.07 Mg/ha
                    </div>
                  </div>
                  <div>
                    <div className="text-[#98a19a]">Carbon stock</div>
                    <div className="mt-0.5 font-mono text-sm font-medium text-white tabular-nums">
                      26.82 t/ha
                    </div>
                  </div>
                  <div>
                    <div className="text-[#98a19a]">CO₂ equivalent</div>
                    <div className="mt-0.5 font-mono text-sm font-medium text-white tabular-nums">
                      98.44 t/ha
                    </div>
                  </div>
                  <div>
                    <div className="text-[#98a19a]">Canopy density</div>
                    <div className="mt-0.5 font-mono text-sm font-medium text-white tabular-nums">
                      87.3%
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* CAPABILITIES 2x2 */}
        <section id="features" className="mx-auto max-w-[1280px] px-6 py-20 md:px-10">
          <h2 className="max-w-[28ch] text-[32px] leading-[1.1] font-normal tracking-[-0.03em] text-white sm:text-[44px]">
            Built for fast spatial queries.{" "}
            <span className="text-[#98a19a]">Layer controls, clear states and indexed cells.</span>
          </h2>

          <div className="mt-10 grid gap-6 md:grid-cols-2">
            {/* Card 1: Interactive Layer Toggles */}
            <article className="flex flex-col justify-between rounded-lg border border-white/10 bg-[#161816] p-6">
              <div>
                <h3 className="text-xl font-medium text-white">Toggle satellite and biomass layers</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#98a19a]">
                  Switch Google Satellite imagery, the dynamic canvas heatmap and the dashed study boundary
                  without reloading the viewport.
                </p>
              </div>
              <div className="mt-6 rounded-md border border-white/10 bg-[#111311] p-4">
                <div className="mb-3 flex items-center justify-between text-xs text-[#98a19a]">
                  <span className="font-medium text-white">Map layers</span>
                  <span className="font-mono">
                    {Object.values(previewLayers).filter(Boolean).length} of 4 on
                  </span>
                </div>
                <div className="divide-y divide-white/8">
                  {(
                    [
                      ["satellite", "Google Satellite imagery", "Base optical tiles"],
                      ["heatmap", "Biomass heatmap canvas", "Viewport grid cells"],
                      ["boundary", "Study area boundary", "Emerald dashed frame"],
                      ["forestOnly", "Forest cells only", "ESA WorldCover mask"],
                    ] as const
                  ).map(([key, title, sub]) => {
                    const active = previewLayers[key];
                    return (
                      <div key={key} className="flex items-center justify-between py-2.5">
                        <div>
                          <div className="text-sm text-white">{title}</div>
                          <div className="text-xs text-[#98a19a]">{sub}</div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={active}
                          aria-label={title}
                          onClick={() =>
                            setPreviewLayers((prev) => ({ ...prev, [key]: !prev[key] }))
                          }
                          className={`relative h-5 w-9 cursor-pointer rounded-full transition-colors duration-150 ${
                            active ? "bg-[#dafa9c]" : "bg-white/15"
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full transition-transform duration-150 ${
                              active ? "translate-x-4 bg-[#0f0f0f]" : "translate-x-0 bg-white/80"
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </article>

            {/* Card 2: Query Error States */}
            <article className="flex flex-col justify-between rounded-lg border border-white/10 bg-[#161816] p-6">
              <div>
                <h3 className="text-xl font-medium text-white">Separate every query error state</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#98a19a]">
                  Distinct UI states handle out-of-bounds clicks with Focus Study Area, non-forest points
                  with nearest forest distance and backend status.
                </p>
              </div>
              <div className="mt-6 flex flex-col gap-2.5">
                <div className="flex items-center justify-between rounded-md border border-[#dafa9c]/25 bg-[#121a15] px-4 py-3">
                  <div>
                    <div className="text-sm font-medium text-white">200 OK · Forest cell</div>
                    <div className="text-xs text-[#98a19a]">57.07 Mg/ha AGB · 26.82 t/ha carbon</div>
                  </div>
                  <span className="font-mono text-xs text-[#dafa9c]">81 m</span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-amber-400/25 bg-amber-400/[0.06] px-4 py-3">
                  <div>
                    <div className="text-sm font-medium text-white">422 · Non-forest cell</div>
                    <div className="text-xs text-[#98a19a]">
                      Inside study box · nearest forest 310 m away
                    </div>
                  </div>
                  <span className="font-mono text-xs text-amber-300">310 m</span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-white/12 bg-[#111311] px-4 py-3">
                  <div>
                    <div className="text-sm font-medium text-white">400 · Outside study area</div>
                    <div className="text-xs text-[#98a19a]">
                      Point lies outside Nilgiri Reserve bounds
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenExplorer}
                    className="btn-tactile cursor-pointer rounded bg-[#dafa9c] px-2.5 py-1 text-xs font-medium text-[#0f0f0f]"
                  >
                    Focus
                  </button>
                </div>
              </div>
            </article>
          </div>
        </section>

        {/* DATASETS & MODEL VALIDATION */}
        <section id="datasets" className="mx-auto max-w-[1280px] px-6 py-20 md:px-10">
          <div className="max-w-[60ch]">
            <h2 className="text-[32px] leading-[1.1] font-normal tracking-[-0.03em] text-white sm:text-[44px]">
              Six Earth observation datasets.{" "}
              <span className="text-[#98a19a]">Processed in Google Earth Engine.</span>
            </h2>
            <p className="mt-4 text-base leading-relaxed text-[#c7cfc9]">
              A Random Forest regressor trains on coincident GEDI L4A LiDAR footprints paired with
              Sentinel-2 optical, Sentinel-1 SAR, NASADEM terrain and ESA WorldCover masks.
            </p>
          </div>

          <div className="mt-10 grid items-start gap-10 lg:grid-cols-12">
            <ul className="divide-y divide-white/10 border-y border-white/10 lg:col-span-7">
              {DATASETS.map((ds) => (
                <li key={ds.name} className="flex items-start justify-between gap-4 py-4">
                  <div>
                    <div className="text-[15px] font-medium text-white">{ds.name}</div>
                    <div className="mt-0.5 text-sm text-[#98a19a]">{ds.detail}</div>
                  </div>
                  <span className="shrink-0 font-mono text-xs text-[#dafa9c]">{ds.source}</span>
                </li>
              ))}
            </ul>

            <div className="grid grid-cols-2 gap-5 lg:col-span-5">
              {[
                { value: totalCells, label: "Total grid cells (250 m)" },
                { value: forestCells, label: "Active forest cells indexed" },
                { value: `${meanAgb}`, label: "Mean forest AGB (Mg/ha)" },
                { value: `${meanCanopy}%`, label: "Mean forest canopy density" },
                { value: "0.3615", label: "Recorded Test R² (Opt+SAR)" },
                { value: "38.39", label: "Recorded Test MAE (Mg/ha)" },
              ].map((stat) => (
                <div key={stat.label} className="border-t border-white/12 pt-4">
                  <div className="font-mono text-[28px] font-medium tracking-[-0.02em] text-[#dafa9c] tabular-nums">
                    {stat.value}
                  </div>
                  <div className="mt-1 text-xs leading-relaxed text-[#98a19a]">{stat.label}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* API ENDPOINTS */}
        <section id="api" className="mx-auto max-w-[1280px] px-6 py-20 md:px-10">
          <div className="max-w-[60ch]">
            <h2 className="text-[32px] leading-[1.1] font-normal tracking-[-0.03em] text-white sm:text-[44px]">
              FastAPI endpoints for biomass queries.{" "}
              <span className="text-[#98a19a]">Health, point and region routes.</span>
            </h2>
            <p className="mt-4 text-base leading-relaxed text-[#c7cfc9]">
              FastAPI serves typed JSON responses backed by a precomputed Parquet grid and{" "}
              <code className="font-mono text-white">scipy.spatial.cKDTree</code> spatial index.
            </p>
          </div>

          <div className="mt-10 grid items-start gap-8 lg:grid-cols-12">
            <div className="divide-y divide-white/10 border-y border-white/10 lg:col-span-5">
              {(["health", "agb", "region"] as const).map((key) => {
                const item = API_PAYLOADS[key];
                const isSelected = activeTab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveTab(key)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-4 px-3 py-4 text-left transition-colors ${
                      isSelected ? "bg-white/[0.05]" : "hover:bg-white/[0.02]"
                    }`}
                  >
                    <div>
                      <div className="font-mono text-sm font-medium text-white">{item.label}</div>
                      <div className="mt-0.5 text-xs text-[#98a19a]">{item.note}</div>
                    </div>
                    <span
                      className={`shrink-0 font-mono text-xs ${
                        isSelected ? "text-[#dafa9c]" : "text-[#98a19a]"
                      }`}
                    >
                      {item.status}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="overflow-hidden rounded-lg border border-white/12 bg-[#141715] lg:col-span-7">
              <div className="flex items-center justify-between border-b border-white/8 px-4 py-3 text-xs">
                <span className="font-mono text-white">{payload.route}</span>
                <span className="rounded bg-[#dafa9c]/15 px-2 py-0.5 font-mono text-[#dafa9c]">
                  {payload.status}
                </span>
              </div>
              <pre className="overflow-x-auto p-5 font-mono text-[13px] leading-relaxed text-[#dce5de]">
                <code>{payload.body}</code>
              </pre>
            </div>
          </div>
        </section>

        {/* FAQ & ARCHITECTURE */}
        <section id="faq" className="mx-auto max-w-[1280px] px-6 py-20 md:px-10">
          <h2 className="text-[32px] leading-[1.1] font-normal tracking-[-0.03em] text-white sm:text-[44px]">
            Technical questions
          </h2>
          <div className="mt-10 grid items-start gap-10 lg:grid-cols-12">
            <div className="divide-y divide-white/10 border-y border-white/10 lg:col-span-6">
              {[
                [
                  "Which region does Canopy cover?",
                  `Canopy covers the Nilgiri Biosphere Reserve (11.20°–11.90°N, 76.20°–76.90°E) across ${totalCells} precomputed 250 m cells, including ${forestCells} active forest cells.`,
                ],
                [
                  "What happens when you click a non-forest cell?",
                  "The /agb endpoint returns HTTP 422 Unprocessable Entity along with the matched cell coordinates and distance in meters to the nearest forest cell.",
                ],
                [
                  "How does Canopy handle clicks outside the reserve?",
                  "Both client-side bounds validation and the API return a clear Outside Study Area state with a Focus Study Area action to recenter the map.",
                ],
                [
                  "What license covers Canopy software?",
                  "Canopy is open-source software released under the MIT License.",
                ],
              ].map(([q, a]) => (
                <div key={q} className="py-5">
                  <h3 className="text-base font-medium text-white">{q}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#98a19a]">{a}</p>
                </div>
              ))}
            </div>

            <div className="rounded-lg border border-white/12 bg-[#141715] p-6 font-mono text-[13px] leading-relaxed lg:col-span-6">
              <div className="mb-4 flex items-center justify-between border-b border-white/8 pb-3 text-xs text-[#98a19a]">
                <span>canopy-prototype/</span>
                <span className="text-[#dafa9c]">Project layout</span>
              </div>
              <pre className="overflow-x-auto text-[#dce5de]">
{`frontend/
├── LandingPage.tsx   # Overview & architecture
├── App.tsx           # Leaflet map, layers & state
├── clientApi.ts      # Typed FastAPI client
└── index.css         # Dark geospatial design tokens

backend/
├── api/main.py       # FastAPI endpoints & cKDTree
├── config/config.yaml
├── data/processed/
│   └── agb_grid.parquet
└── models/
    └── agb_model_final_v4.joblib`}
              </pre>
            </div>
          </div>
        </section>
      </main>

      {/* CLOSING CTA & FOOTER */}
      <footer className="border-t border-white/10 bg-[#0a0b0a]">
        <div className="mx-auto max-w-[1280px] px-6 py-20 md:px-10">
          <div className="max-w-[54ch]">
            <h2 className="text-[36px] leading-[1.08] font-normal tracking-[-0.03em] text-white sm:text-[48px]">
              Explore the Nilgiri canopy live
            </h2>
            <p className="mt-3 text-base text-[#98a19a]">
              Inspect {forestCells} active forest cells, toggle satellite and biomass heatmap layers, and
              query instant carbon stock estimates.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenExplorer}
            className="btn-tactile mt-8 flex h-16 w-full cursor-pointer items-center justify-between rounded bg-[#dafa9c] px-6 text-lg font-medium text-[#0f0f0f] hover:bg-[#e5fca8]"
          >
            <span>Open Live Map</span>
            <ArrowIcon />
          </button>

          <div className="mt-16 flex flex-col items-start justify-between gap-4 border-t border-white/10 pt-8 text-xs text-[#98a19a] sm:flex-row sm:items-center">
            <div className="flex items-center gap-2.5 text-sm font-medium text-white">
              <CanopyMark />
              <span>Canopy</span>
              <span className="text-[#98a19a] font-normal">· Nilgiri Forest Biomass &amp; Carbon</span>
            </div>
            <div>&copy; 2026 Canopy · MIT License</div>
          </div>
        </div>
      </footer>
    </div>
  );
}
