"""FastAPI Prediction Service for Canopy India v5 Aboveground Biomass (AGB) Estimation.

Serves India-wide v5 COG predictions with fallback to the original Nilgiri prototype:
- GET /health
- GET /agb?lat={lat}&lon={lon}
- GET /agb/region?bbox=min_lon,min_lat,max_lon,max_lat  (or min_lat/min_lon/max_lat/max_lon)
- GET /tiles/{z}/{x}/{y}.png
- GET /states
- GET /states/geojson
- GET /coverage
"""
from __future__ import annotations

from contextlib import asynccontextmanager
import csv
from functools import lru_cache
import io
import json
import logging
import math
import os
from pathlib import Path
from threading import Lock
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
import numpy as np
import pandas as pd
from PIL import Image
import rasterio
from rasterio.crs import CRS
from rasterio.enums import Resampling
from rasterio.transform import from_bounds as transform_from_bounds
from rasterio.warp import reproject
from rasterio.windows import from_bounds as window_from_bounds
from shapely.geometry import Point, box, mapping, shape
from shapely.prepared import prep

logger = logging.getLogger("biomass_api")
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")

PROJECT_ROOT = Path(__file__).resolve().parent.parent
INDIA_DIR = Path(os.environ.get("CANOPY_INDIA_DIR", str(PROJECT_ROOT.parent.parent / "india")))

REGIONS = [
    "western_ghats",
    "moist_deciduous",
    "dry_deciduous",
    "northern_western_ghats",
    "north_east",
    "himalaya_west",
]

REGION_ROOTS = {
    "western_ghats": INDIA_DIR,
    "moist_deciduous": INDIA_DIR / "moist_deciduous",
    "dry_deciduous": INDIA_DIR / "dry_deciduous",
    "northern_western_ghats": INDIA_DIR / "northern_western_ghats",
    "north_east": INDIA_DIR / "north_east",
    "himalaya_west": INDIA_DIR / "himalaya_west",
}

REGION_LABELS = {
    "western_ghats": "Western Ghats (South)",
    "moist_deciduous": "Moist Deciduous (East)",
    "dry_deciduous": "Dry Deciduous (Central)",
    "northern_western_ghats": "Northern Western Ghats",
    "north_east": "North-East India",
    "himalaya_west": "Western Himalaya",
}

STATE: dict[str, Any] = {
    "mode": "uninitialized",
    "cog": None,
    "cog_lock": Lock(),
    "cog_bounds": None,
    "india_prep": None,
    "states_spatial": [],       # list of (name, prep_geom, bbox)
    "states_table": [],         # list of dicts for /states
    "states_by_name": {},       # name -> dict
    "states_geojson": None,     # simplified FeatureCollection
    "tiles_list": [],           # list of (tile_id, region, min_lon, min_lat, max_lon, max_lat)
    "coverage_geojson": None,
    "region_meta": {},          # region -> {model_type, loto_r2, loto_rmse, cv_1deg_rmse, confidence_tier, ...}
    "v5_summary": {},
    # Fallback Nilgiri prototype state
    "fallback_df": None,
    "fallback_tree": None,
    "fallback_bounds": {"min_lat": 11.20, "max_lat": 11.90, "min_lon": 76.20, "max_lon": 76.90},
}

# Pre-encoded 256x256 transparent PNG for out-of-bounds map tiles
_EMPTY_PNG_BUF = io.BytesIO()
Image.new("RGBA", (256, 256), (0, 0, 0, 0)).save(_EMPTY_PNG_BUF, format="PNG")
EMPTY_TILE_PNG = _EMPTY_PNG_BUF.getvalue()

# Perceptually ordered, colorblind-safe botanical ramp for AGB [0 .. 250 Mg/ha]:
# mineral slate-blue -> deep teal -> botanical sage -> warm olive-gold -> sienna ochre
_PALETTE_STOPS = np.array([
    [45, 88, 104],
    [59, 130, 125],
    [110, 163, 123],
    [185, 186, 101],
    [217, 130, 59],
], dtype=np.float32)

def _build_lut() -> np.ndarray:
    lut = np.zeros((256, 4), dtype=np.uint8)
    for i in range(256):
        t = i / 255.0
        pos = t * (len(_PALETTE_STOPS) - 1)
        idx = min(len(_PALETTE_STOPS) - 2, int(pos))
        mix = pos - idx
        rgb = _PALETTE_STOPS[idx] * (1.0 - mix) + _PALETTE_STOPS[idx + 1] * mix
        lut[i, 0] = int(round(rgb[0]))
        lut[i, 1] = int(round(rgb[1]))
        lut[i, 2] = int(round(rgb[2]))
        lut[i, 3] = 220
    return lut

COLOR_LUT = _build_lut()


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    R = 6371000.0
    phi1, phi2 = np.radians(lat1), np.radians(lat2)
    dphi = np.radians(lat2 - lat1)
    dlam = np.radians(lon2 - lon1)
    a = np.sin(dphi / 2.0) ** 2 + np.cos(phi1) * np.cos(phi2) * np.sin(dlam / 2.0) ** 2
    return float(2.0 * R * np.arctan2(np.sqrt(a), np.sqrt(1.0 - a)))


def confidence_tier_from_r2(r2: float) -> str:
    if r2 >= 0.40:
        return "Higher confidence"
    if r2 >= 0.30:
        return "Medium confidence"
    return "Lower confidence"


def confidence_explanation_from_r2(r2: float) -> str:
    pct = max(0, int(round(r2 * 100)))
    return f"Explains about {pct}% of the cell-to-cell variation in tiles the model hadn't seen."


def _pretty_state_name(raw: str) -> str:
    mapping_fix = {
        "ArunachalPradesh": "Arunachal Pradesh",
        "MadhyaPradesh": "Madhya Pradesh",
        "TamilNadu": "Tamil Nadu",
        "HimachalPradesh": "Himachal Pradesh",
        "UttarPradesh": "Uttar Pradesh",
        "AndhraPradesh": "Andhra Pradesh",
        "WestBengal": "West Bengal",
        "JammuandKashmir": "Jammu & Kashmir",
        "AndamanandNicobar": "Andaman & Nicobar",
        "DadraandNagarHaveli": "Dadra & Nagar Haveli",
        "DamanandDiu": "Daman & Diu",
        "NCTofDelhi": "NCT of Delhi",
    }
    return mapping_fix.get(raw, raw)


def _load_india_v5() -> bool:
    cog_path = INDIA_DIR / "outputs" / "india_combined_biomass_mosaic_v5_cog.tif"
    if not cog_path.exists():
        cog_path = INDIA_DIR / "outputs" / "india_combined_biomass_mosaic_v5.tif"
    if not cog_path.exists():
        return False

    logger.info("Loading India v5 COG from %s...", cog_path)
    cog = rasterio.open(cog_path)
    STATE["cog"] = cog
    b = cog.bounds
    STATE["cog_bounds"] = {"min_lon": b.left, "min_lat": b.bottom, "max_lon": b.right, "max_lat": b.top}

    # 1. Load validation report for per-region confidence tiers & held-out error metrics
    v5_json_path = INDIA_DIR / "v5_validation_report.json"
    if v5_json_path.exists():
        v5_data = json.loads(v5_json_path.read_text(encoding="utf-8"))
        STATE["v5_summary"] = v5_data.get("step1_v5_combined", {})
        cv_data = v5_data.get("step3_stricter_cv", {})
        for reg, info in cv_data.items():
            loto = info.get("cv_loto", {})
            b1 = info.get("cv_1deg", {})
            loto_r2 = float(loto.get("r2", 0.0))
            STATE["region_meta"][reg] = {
                "region": reg,
                "label": REGION_LABELS.get(reg, reg),
                "model_type": info.get("model_type", "rf"),
                "loto_r2": loto_r2,
                "loto_rmse": float(loto.get("rmse", 0.0)),
                "cv_1deg_r2": float(b1.get("r2", 0.0)),
                "cv_1deg_rmse": float(b1.get("rmse", 0.0)),
                "confidence_tier": confidence_tier_from_r2(loto_r2),
                "confidence_explanation": confidence_explanation_from_r2(loto_r2),
            }

    # 2. Load India Admin-0 boundary
    adm0_path = INDIA_DIR / "boundaries" / "gadm41_IND_0.json"
    if adm0_path.exists():
        adm0 = json.loads(adm0_path.read_text(encoding="utf-8"))
        from shapely.ops import unary_union
        geoms = [shape(f["geometry"]).buffer(0) for f in adm0["features"]]
        STATE["india_prep"] = prep(unary_union(geoms))

    # 3. Load per-state CSV (aggregating split GADM polygons like ArunachalPradesh)
    csv_path = INDIA_DIR / "outputs" / "india_state_biomass_v5.csv"
    agg: dict[str, dict[str, Any]] = {}
    if csv_path.exists():
        with open(csv_path, "r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                name = _pretty_state_name(row["state"])
                st_area = float(row["state_area_km2"])
                cov_pct = float(row["tile_coverage_pct"])
                cov_area = st_area * cov_pct / 100.0
                f_area = float(row["forest_area_km2"])
                agb = float(row["mean_agb_mg_ha"])
                carb = float(row["total_carbon_mt_c"])
                if name not in agg:
                    agg[name] = {
                        "state": name,
                        "state_area_km2": st_area,
                        "covered_area_km2": cov_area,
                        "tree_cover_area_km2": f_area,
                        "agb_area_sum": agb * f_area,
                        "total_carbon_mt_c": carb,
                    }
                else:
                    a = agg[name]
                    a["state_area_km2"] += st_area
                    a["covered_area_km2"] += cov_area
                    a["tree_cover_area_km2"] += f_area
                    a["agb_area_sum"] += agb * f_area
                    a["total_carbon_mt_c"] += carb

    states_table = []
    for name, a in agg.items():
        cov_pct = (a["covered_area_km2"] / a["state_area_km2"] * 100.0) if a["state_area_km2"] > 0 else 0.0
        tc_area = a["tree_cover_area_km2"]
        mean_agb = (a["agb_area_sum"] / tc_area) if tc_area > 0 else 0.0
        status = "COMPLETE" if cov_pct >= 80.0 else ("PARTIAL" if cov_pct > 0.5 else "UNCOVERED")
        rec = {
            "state": name,
            "state_area_km2": round(a["state_area_km2"], 1),
            "tree_cover_area_km2": round(tc_area, 1),
            "forest_area_km2": round(tc_area, 1),  # backwards-compat alias
            "mean_agb_mg_ha": round(mean_agb, 2),
            "total_carbon_mt_c": round(a["total_carbon_mt_c"], 2),
            "total_co2e_mt": round(a["total_carbon_mt_c"] * 3.67, 2),
            "coverage_pct": round(cov_pct, 1),
            "status": status,
            "partial": status != "COMPLETE",
        }
        states_table.append(rec)
        STATE["states_by_name"][name] = rec
    states_table.sort(key=lambda r: r["tree_cover_area_km2"], reverse=True)
    STATE["states_table"] = states_table

    # 4. Load Admin-1 state geometries for point-in-polygon + simplified GeoJSON for frontend
    adm1_path = INDIA_DIR / "boundaries" / "gadm41_IND_1.json"
    if adm1_path.exists():
        adm1 = json.loads(adm1_path.read_text(encoding="utf-8"))
        simp_features = []
        for feat in adm1["features"]:
            raw_name = feat["properties"].get("NAME_1", "Unknown")
            name = _pretty_state_name(raw_name)
            g = shape(feat["geometry"])
            if not g.is_valid:
                g = g.buffer(0)
            STATE["states_spatial"].append((name, prep(g), g.bounds))
            st_info = STATE["states_by_name"].get(name, {})
            simp = g.simplify(0.02, preserve_topology=True)
            simp_features.append({
                "type": "Feature",
                "properties": {
                    "state": name,
                    "status": st_info.get("status", "UNCOVERED"),
                    "coverage_pct": st_info.get("coverage_pct", 0.0),
                    "tree_cover_area_km2": st_info.get("tree_cover_area_km2", 0.0),
                },
                "geometry": mapping(simp),
            })
        STATE["states_geojson"] = {"type": "FeatureCollection", "features": simp_features}

    # 5. Load covered tile footprints from all 6 tile_index.csv files
    cov_features = []
    for reg in REGIONS:
        idx_path = REGION_ROOTS[reg] / "tile_index.csv"
        if not idx_path.exists():
            continue
        rmeta = STATE["region_meta"].get(reg, {})
        with open(idx_path, "r", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                if r.get("features_status") in ("SKIPPED_LOW_FOREST", "SKIPPED_BUDGET_CAP"):
                    continue
                min_lon, min_lat = float(r["min_lon"]), float(r["min_lat"])
                max_lon, max_lat = float(r["max_lon"]), float(r["max_lat"])
                tid = r["tile_id"]
                STATE["tiles_list"].append((tid, reg, min_lon, min_lat, max_lon, max_lat))
                cov_features.append({
                    "type": "Feature",
                    "properties": {
                        "tile_id": tid,
                        "region": reg,
                        "region_label": REGION_LABELS.get(reg, reg),
                        "confidence_tier": rmeta.get("confidence_tier", "Medium confidence"),
                    },
                    "geometry": mapping(box(min_lon, min_lat, max_lon, max_lat)),
                })
    STATE["coverage_geojson"] = {"type": "FeatureCollection", "features": cov_features}
    STATE["mode"] = "india_v5"
    logger.info(
        "India v5 API ready: %d tiles across %d regions, %d states, COG=%s",
        len(STATE["tiles_list"]),
        len(REGIONS),
        len(STATE["states_table"]),
        cog_path.name,
    )
    return True


def _load_nilgiri_fallback() -> None:
    from scipy.spatial import cKDTree
    grid_path = PROJECT_ROOT / "data/processed/agb_grid.parquet"
    if not grid_path.exists():
        logger.warning("Fallback Nilgiri parquet not found at %s.", grid_path)
        return
    df = pd.read_parquet(grid_path)
    STATE["fallback_df"] = df
    STATE["fallback_tree"] = cKDTree(df[["lat", "lon"]].to_numpy())
    if STATE["mode"] == "uninitialized":
        STATE["mode"] = "nilgiri_fallback"
    logger.info("Nilgiri fallback grid loaded (%d cells).", len(df))


@asynccontextmanager
async def lifespan(app: FastAPI):
    ok = _load_india_v5()
    if not ok:
        logger.warning("India v5 COG not found; falling back to Nilgiri prototype.")
        _load_nilgiri_fallback()
    yield
    if STATE["cog"] is not None:
        STATE["cog"].close()
    logger.info("Shutting down Biomass API.")


app = FastAPI(
    title="Canopy India v5 Biomass & Carbon Stock API",
    description="FastAPI service serving India-wide v5 250 m Aboveground Biomass (AGB) COG, raster tiles, tree-cover area summaries by state, and held-out spatial validation metrics.",
    version="2.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _find_state(lon: float, lat: float) -> str | None:
    pt = Point(lon, lat)
    for name, pgeom, (bx0, by0, bx1, by1) in STATE["states_spatial"]:
        if bx0 <= lon <= bx1 and by0 <= lat <= by1 and pgeom.contains(pt):
            return name
    return None


def _find_tile(lon: float, lat: float) -> tuple[str, str] | None:
    for tid, reg, x0, y0, x1, y1 in STATE["tiles_list"]:
        if x0 <= lon <= x1 and y0 <= lat <= y1:
            return tid, reg
    return None


def _sample_himalaya_slope(tile_id: str, lon: float, lat: float) -> float | None:
    feat_path = REGION_ROOTS["himalaya_west"] / "tiles" / "features" / f"{tile_id}_features.tif"
    if not feat_path.exists():
        return None
    try:
        with rasterio.open(feat_path) as src:
            # Band 18 is slope in the 22-band shared stack
            val = next(src.sample([(lon, lat)], indexes=[18]))[0]
            return float(val) if np.isfinite(val) else None
    except Exception:
        return None


@app.get("/health", summary="Health and status check")
async def health_check():
    if STATE["mode"] == "india_v5":
        s = STATE["v5_summary"]
        tc_km2 = s.get("forest_area_km2", 437034.0)
        return {
            "status": "healthy",
            "mode": "india_v5",
            "model_version": "india_v5_regional_cog",
            "study_region": {"min_lat": 6.5, "max_lat": 35.5, "min_lon": 68.0, "max_lon": 97.5},
            "cog_bounds": STATE["cog_bounds"],
            "grid_resolution_m": 250,
            "covered_tiles": len(STATE["tiles_list"]),
            "tree_cover_area_km2": tc_km2,
            "forest_area_km2": tc_km2,
            "total_carbon_mt_c": s.get("total_carbon_mt_c", 2449.6),
            "total_co2e_mt": s.get("total_co2e_mt", 8990.0),
            "mean_tree_cover_agb_mg_ha": s.get("agb_mean", 119.3),
            "mean_forest_agb_mg_ha": s.get("agb_mean", 119.3),
            "regions": STATE["region_meta"],
            "total_cells": len(STATE["tiles_list"]),
            "forest_cells": int(tc_km2 * 16),
            "mean_forest_canopy_density_pct": None,
            "mean_forest_ndvi_canopy_proxy": None,
        }
    if STATE["fallback_df"] is not None:
        df = STATE["fallback_df"]
        fm = df["is_forest"]
        return {
            "status": "healthy",
            "mode": "nilgiri_fallback",
            "model_version": "v4_random_forest_nilgiri",
            "study_region": STATE["fallback_bounds"],
            "grid_resolution_m": 250,
            "total_cells": len(df),
            "forest_cells": int(fm.sum()),
            "mean_forest_agb_mg_ha": round(float(df.loc[fm, "agb_mg_ha"].mean()), 2),
            "mean_forest_canopy_density_pct": None,
            "mean_forest_ndvi_canopy_proxy": None,
        }
    raise HTTPException(status_code=503, detail="Biomass data not loaded.")


@app.get("/agb", summary="Sample India v5 AGB at a coordinate")
async def get_agb(
    lat: float = Query(..., description="Latitude (WGS84)"),
    lon: float = Query(..., description="Longitude (WGS84)"),
):
    if STATE["mode"] != "india_v5":
        raise HTTPException(status_code=503, detail="India v5 COG is not loaded.")

    # 1. Check national India boundary (400 if outside India)
    pt = Point(lon, lat)
    if STATE["india_prep"] is not None and not STATE["india_prep"].contains(pt):
        raise HTTPException(
            status_code=400,
            detail={
                "error": "outside_india",
                "message": f"Point ({lat:.4f}, {lon:.4f}) is outside India's national boundary (GADM 4.1).",
                "warnings": ["Outside India national boundary."],
            },
        )

    state_name = _find_state(lon, lat) or "Unknown"
    state_rec = STATE["states_by_name"].get(state_name, {})
    state_status = state_rec.get("status", "UNCOVERED")

    # 2. Check covered tile footprints (404 if inside India but uncovered)
    tile_hit = _find_tile(lon, lat)
    if tile_hit is None:
        raise HTTPException(
            status_code=404,
            detail={
                "error": "outside_coverage",
                "message": f"Point ({lat:.4f}, {lon:.4f}) is in {state_name}, outside the 111 covered v5 tiles.",
                "state": state_name,
                "state_status": state_status,
                "warnings": [f"Outside covered tiles ({state_name} is not covered at this location)."],
            },
        )

    tile_id, region = tile_hit
    rmeta = STATE["region_meta"].get(region, {})

    # 3. Sample the 4-band COG (streaming single-pixel read)
    cog = STATE["cog"]
    with STATE["cog_lock"]:
        row_idx, col_idx = cog.index(lon, lat)
        if not (0 <= row_idx < cog.height and 0 <= col_idx < cog.width):
            raise HTTPException(
                status_code=404,
                detail={
                    "error": "outside_coverage",
                    "message": f"Point ({lat:.4f}, {lon:.4f}) is outside raster bounds.",
                    "state": state_name,
                    "warnings": ["Outside covered raster bounds."],
                },
            )
        vals = next(cog.sample([(lon, lat)], indexes=[1, 2, 3, 4]))
        cell_lon, cell_lat = cog.xy(row_idx, col_idx)

    agb_val, carbon_val, co2e_val, std_val = [float(v) for v in vals]
    dist_m = round(haversine_m(lat, lon, cell_lat, cell_lon), 1)

    # 4. Non-forest check (422 if NaN or <= 0)
    if not np.isfinite(agb_val) or agb_val <= 0:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "non_forest",
                "message": f"No tree cover at ({lat:.4f}, {lon:.4f}) in {state_name} ({REGION_LABELS.get(region, region)}). Predictions are only computed for ESA WorldCover tree-cover cells.",
                "grid_cell_lat": round(cell_lat, 5),
                "grid_cell_lon": round(cell_lon, 5),
                "distance_to_cell_m": dist_m,
                "region": region,
                "region_label": REGION_LABELS.get(region, region),
                "state": state_name,
                "warnings": ["Non-tree-cover cell (no biomass prediction)."],
            },
        )

    # 5. Typical error (held-out 1-degree-block CV RMSE) + RF tree spread (secondary)
    typical_error = round(float(rmeta.get("cv_1deg_rmse", rmeta.get("loto_rmse", 0.0))), 2)
    model_spread = round(std_val, 2) if (np.isfinite(std_val) and std_val > 0) else None

    warnings: list[str] = []
    slope_deg: float | None = None
    if region == "himalaya_west":
        slope_deg = _sample_himalaya_slope(tile_id, lon, lat)
        if slope_deg is not None and slope_deg > 30.0:
            warnings.append(
                f"Steep Himalayan slope ({slope_deg:.1f}° > 30°): no GEDI training shots exist above 30°, so this prediction is extrapolated."
            )
    if state_status == "PARTIAL":
        warnings.append(
            f"State '{state_name}' has partial tile coverage ({state_rec.get('coverage_pct', 0)}%): state-level totals reflect covered area only."
        )

    loto_r2 = rmeta.get("loto_r2")
    return {
        "agb_mg_ha": round(agb_val, 2),
        "carbon_t_ha": round(carbon_val, 2),
        "co2e_t_ha": round(co2e_val, 2),
        # Backwards-compatible aliases
        "carbon_tons_per_ha": round(carbon_val, 2),
        "co2_equivalent_tons_per_ha": round(co2e_val, 2),
        "typical_error_mg_ha": typical_error,
        "model_spread_mg_ha": model_spread,
        "region": region,
        "region_label": REGION_LABELS.get(region, region),
        "tile_id": tile_id,
        "model_type": rmeta.get("model_type", "rf"),
        "state": state_name,
        "state_status": state_status,
        "confidence_tier": rmeta.get("confidence_tier", "Medium confidence"),
        "confidence_explanation": rmeta.get("confidence_explanation", ""),
        "loto_r2": loto_r2,
        "loto_rmse": rmeta.get("loto_rmse"),
        "cv_1deg_rmse": rmeta.get("cv_1deg_rmse"),
        "slope_deg": round(slope_deg, 1) if slope_deg is not None else None,
        "warnings": warnings,
        "grid_cell_lat": round(cell_lat, 5),
        "grid_cell_lon": round(cell_lon, 5),
        "distance_to_cell_m": dist_m,
    }


@app.get("/agb/region", summary="Downsampled AGB grid for a bounding box")
async def get_agb_region(
    bbox: str | None = Query(None, description="min_lon,min_lat,max_lon,max_lat"),
    min_lat: float | None = Query(None),
    min_lon: float | None = Query(None),
    max_lat: float | None = Query(None),
    max_lon: float | None = Query(None),
    max_dim: int = Query(80, ge=10, le=120, description="Max grid width/height (hard-capped at 120)"),
):
    if STATE["mode"] != "india_v5":
        raise HTTPException(status_code=503, detail="India v5 COG is not loaded.")

    if bbox:
        try:
            parts = [float(p.strip()) for p in bbox.split(",")]
            if len(parts) != 4:
                raise ValueError
            min_lon, min_lat, max_lon, max_lat = parts
        except ValueError:
            raise HTTPException(status_code=400, detail="bbox must be 'min_lon,min_lat,max_lon,max_lat'.")
    elif None in (min_lat, min_lon, max_lat, max_lon):
        raise HTTPException(status_code=400, detail="Provide either bbox or min_lat, min_lon, max_lat, max_lon.")

    assert min_lon is not None and min_lat is not None and max_lon is not None and max_lat is not None
    if min_lat >= max_lat or min_lon >= max_lon:
        raise HTTPException(status_code=400, detail="Invalid bounding box: min must be less than max.")

    cog = STATE["cog"]
    cb = cog.bounds
    q_min_lon = max(min_lon, cb.left)
    q_min_lat = max(min_lat, cb.bottom)
    q_max_lon = min(max_lon, cb.right)
    q_max_lat = min(max_lat, cb.top)

    if q_min_lon >= q_max_lon or q_min_lat >= q_max_lat:
        return {"count": 0, "capped": False, "bounds": {"min_lat": min_lat, "min_lon": min_lon, "max_lat": max_lat, "max_lon": max_lon}, "cells": []}

    with STATE["cog_lock"]:
        win = window_from_bounds(q_min_lon, q_min_lat, q_max_lon, q_max_lat, transform=cog.transform)
        aspect = max(1e-6, win.width / max(1e-6, win.height))
        if aspect >= 1.0:
            out_w = min(max_dim, max(1, int(round(win.width))))
            out_h = max(1, int(round(out_w / aspect)))
        else:
            out_h = min(max_dim, max(1, int(round(win.height))))
            out_w = max(1, int(round(out_h * aspect)))

        arr = cog.read(1, window=win, out_shape=(out_h, out_w), resampling=Resampling.average)

    ys, xs = np.where(np.isfinite(arr) & (arr > 0))
    dlon = (q_max_lon - q_min_lon) / out_w
    dlat = (q_max_lat - q_min_lat) / out_h

    max_cells = 5000
    capped = len(ys) > max_cells
    if capped:
        step = max(1, len(ys) // max_cells)
        ys = ys[::step][:max_cells]
        xs = xs[::step][:max_cells]

    cells = []
    for y_i, x_i in zip(ys, xs):
        agb_v = float(arr[y_i, x_i])
        carb_v = agb_v * 0.47
        cells.append({
            "lat": round(q_max_lat - (y_i + 0.5) * dlat, 5),
            "lon": round(q_min_lon + (x_i + 0.5) * dlon, 5),
            "agb_mg_ha": round(agb_v, 2),
            "carbon_t_ha": round(carb_v, 2),
            "co2e_t_ha": round(carb_v * 3.67, 2),
            "is_tree_cover": True,
            "is_forest": True,
        })

    return {
        "count": len(cells),
        "grid_shape": [out_h, out_w],
        "capped": capped,
        "bounds": {"min_lat": q_min_lat, "min_lon": q_min_lon, "max_lat": q_max_lat, "max_lon": q_max_lon},
        "cells": cells,
    }


def _tile_bounds_3857(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    origin = 20037508.342789244
    tile_span = (2.0 * origin) / (2 ** z)
    minx = -origin + x * tile_span
    maxx = minx + tile_span
    maxy = origin - y * tile_span
    miny = maxy - tile_span
    return minx, miny, maxx, maxy


def _tile_bounds_4326(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    n = 2.0 ** z
    lon_min = x / n * 360.0 - 180.0
    lon_max = (x + 1) / n * 360.0 - 180.0
    lat_max = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))
    lat_min = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y + 1) / n))))
    return lon_min, lat_min, lon_max, lat_max


@lru_cache(maxsize=512)
def _render_tile_png(z: int, x: int, y: int) -> bytes:
    cog = STATE["cog"]
    if cog is None:
        return EMPTY_TILE_PNG

    lon_min, lat_min, lon_max, lat_max = _tile_bounds_4326(z, x, y)
    cb = cog.bounds
    if lon_max < cb.left or lon_min > cb.right or lat_max < cb.bottom or lat_min > cb.top:
        return EMPTY_TILE_PNG

    minx, miny, maxx, maxy = _tile_bounds_3857(z, x, y)
    dst_transform = transform_from_bounds(minx, miny, maxx, maxy, 256, 256)
    dst_arr = np.full((256, 256), np.nan, dtype=np.float32)

    q_min_lon = max(lon_min, cb.left)
    q_min_lat = max(lat_min, cb.bottom)
    q_max_lon = min(lon_max, cb.right)
    q_max_lat = min(lat_max, cb.top)

    with STATE["cog_lock"]:
        win = window_from_bounds(q_min_lon, q_min_lat, q_max_lon, q_max_lat, transform=cog.transform)
        out_w = min(256, max(1, int(math.ceil(win.width))))
        out_h = min(256, max(1, int(math.ceil(win.height))))
        src_small = cog.read(1, window=win, out_shape=(out_h, out_w), resampling=Resampling.bilinear)
        src_transform = transform_from_bounds(q_min_lon, q_min_lat, q_max_lon, q_max_lat, out_w, out_h)

    if not np.any(np.isfinite(src_small) & (src_small > 0)):
        return EMPTY_TILE_PNG

    reproject(
        source=src_small,
        destination=dst_arr,
        src_transform=src_transform,
        src_crs=cog.crs,
        dst_crs=CRS.from_epsg(3857),
        dst_transform=dst_transform,
        resampling=Resampling.bilinear,
        src_nodata=np.nan,
        dst_nodata=np.nan,
    )

    valid = np.isfinite(dst_arr) & (dst_arr > 0)
    if not np.any(valid):
        return EMPTY_TILE_PNG

    rgba = np.zeros((256, 256, 4), dtype=np.uint8)
    scaled = np.clip((dst_arr[valid] / 250.0) * 255.0, 0, 255).astype(np.uint8)
    rgba[valid] = COLOR_LUT[scaled]

    buf = io.BytesIO()
    Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG", compress_level=1)
    return buf.getvalue()


@app.get("/tiles/{z}/{x}/{y}.png", summary="Slippy-map PNG tiles for India v5 biomass heatmap")
async def get_tile(z: int, x: int, y: int):
    if z < 0 or z > 14 or x < 0 or y < 0 or x >= (1 << z) or y >= (1 << z):
        return Response(content=EMPTY_TILE_PNG, media_type="image/png")
    png_bytes = _render_tile_png(z, x, y)
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@app.get("/states", summary="Per-state India v5 tree-cover area, biomass, and carbon table")
async def get_states():
    return {
        "boundary_source": "GADM 4.1",
        "total_states": len(STATE["states_table"]),
        "summary": STATE["v5_summary"],
        "states": STATE["states_table"],
    }


@app.get("/states/geojson", summary="Simplified GADM 4.1 India state boundaries GeoJSON")
async def get_states_geojson():
    if STATE["states_geojson"] is None:
        raise HTTPException(status_code=503, detail="State boundaries not loaded.")
    return STATE["states_geojson"]


@app.get("/coverage", summary="GeoJSON of covered 1x1 degree tile footprints")
async def get_coverage():
    if STATE["coverage_geojson"] is None:
        raise HTTPException(status_code=503, detail="Coverage footprints not loaded.")
    return STATE["coverage_geojson"]
