# Canopy — India Above-Ground Tree-Cover Biomass & Carbon Atlas

Canopy is an interactive map and API for **above-ground biomass (AGB)** of **tree cover** across India at nominal **250 m** resolution (with above-ground carbon = `0.47 × AGB` and CO₂e = `3.67 × C` derived). Models are trained per region with random forest / gradient boosting on **NASA GEDI L4A** footprints and **Sentinel-1/2 + terrain + climate** predictors.

- **Coverage:** Partial coverage of India — **7 regions, 148 tiles** in the full v6 project (`546,934.2 km²` mapped tree cover, `2,822.06 Mt C`). This repository bundles the **14-tile v6 sample COG** (`data_sample/canopy_sample_cog.tif`) so the live API and UI work out of the box without fake data.
- **Honesty & calibration:** **GEDI-calibrated, likely upper-range, not field-verified.** Independent global maps (ESA CCI Biomass 2020) agree on spatial pattern (`r ≈ 0.88` at 1° scale) but read roughly half the absolute level; GEDI itself reads ~1.8× ESA CCI.
- **Team:** Richard Allen Doss (Sairam College of Engineering, Chennai) and Kailash Krishnamoorthy (Shiv Nadar University Chennai).
- **Licence:** Licence: to be decided (no `LICENSE` file is currently included).
- **Legacy v5 demo:** The previous v5 prototype is preserved on tag **`legacy-v5`**.

---

## Repository Layout
```text
├── api/
│   ├── index.py            # FastAPI ASGI entrypoint (mounts under /api for Vercel, works directly too)
│   ├── requirements.txt    # Minimal pinned runtime dependencies (Python 3.12+)
│   ├── .env.example        # Backend environment variable defaults
│   └── _app/               # v6/v7/v12 FastAPI app, zonal polygon/circle API, STRtree spatial index
├── backend/
│   └── Dockerfile          # Optional container deployment (Render / Fly.io / Cloud Run)
├── data_sample/            # 14-tile v6 sample COG (31.77 MB), tile indices, flags, slope sample, reports
├── frontend/               # React + Vite + TypeScript + Leaflet UI (Node 20.19+)
├── vercel.json             # Single-project Vercel config (frontend/dist + /api/* rewrite)
├── .python-version         # 3.12
└── DEPLOY.md               # Vercel & Docker deployment details, bundle size, and limits
```

---

## Run Locally

**Requirements:** Python **3.12+** and Node **20.19+** (tested on Python 3.14 / 3.12 and Node 24).

### 1. Backend (port `8011`)
```bash
python -m venv .venv
# Windows: .\.venv\Scriptsctivate   |   macOS/Linux: source .venv/bin/activate
pip install -r api/requirements.txt uvicorn
uvicorn api.index:app --host 127.0.0.1 --port 8011
```
Verify: `http://127.0.0.1:8011/api/health` (or `/api/docs`).

### 2. Frontend (port `5173`)
```bash
cd frontend
npm ci
VITE_API_BASE_URL=http://127.0.0.1:8011/api npm run dev
```
*(In PowerShell: `$env:VITE_API_BASE_URL="http://127.0.0.1:8011/api"; npm run dev`.)*

---

## Environment Variables & Defaults

| Variable | Default | Description |
| :--- | :--- | :--- |
| `CANOPY_DEV_SAMPLE` | `1` | Runs on the bundled 14-tile sample COG in `data_sample/`. Set `0` with `CANOPY_INDIA_DIR` for full 148-tile data. |
| `CANOPY_ALLOW_NO_BOUNDARIES` | `1` | Runs without GADM 4.1 boundary files (adds explicit `"boundaries not loaded"` warnings). |
| `CANOPY_SPATIAL_INDEX` | `1` | Enables Shapely 2 `STRtree` + COG block-skipping exact zonal queries (`0` = legacy linear scan). |
| `CANOPY_MAX_REQUEST_BYTES` | `1048576` | 1 MiB cap on `POST` request bodies (`413 payload_too_large`). |
| `GDAL_CACHEMAX` | `128` | Caps GDAL raster block cache (MB). |
| `VITE_API_BASE_URL` | `/api` | Frontend API base URL (same-origin `/api` on Vercel). |
| `VITE_SHOW_CONTACT_DETAILS` | `false` | Set `true` at build time to display team contact links on the landing page. |

---

## Deployment
- **Vercel (single project — frontend + `/api/*` Python function):** Configured via `vercel.json` (`buildCommand: cd frontend && npm ci && npm run build`, `outputDirectory: frontend/dist`, Python `3.12`). Import this repo in Vercel and click Deploy.
- **Container / Render fallback:** Use `backend/Dockerfile` to host the API separately and set `VITE_API_BASE_URL=https://<your-api-host>/api` in Vercel.
- Full details, bundle size (`258.05 MB` unzipped vs Vercel's `500 MB` Python limit), and latency measurements are in [DEPLOY.md](DEPLOY.md).

---

## Data Not Included in This Repo
- **Full 148-tile India v6 COG (`258 MB`), trained `.joblib` models, raw Earth Engine exports, and GEDI tables:** Not committed due to size; pipeline scripts and documentation live in `Richard-07-tech/canopy-V5`.
- **GADM 4.1 India boundaries (`gadm41_IND_0.json`, `gadm41_IND_1.json`):** Excluded because GADM's licence prohibits redistribution (academic/non-commercial use only). Users running locally with boundaries must download them directly from `https://gadm.org/`.

---

## Key Limitations
- **Tree cover, not natural forest:** Uses ESA WorldCover class 10, which includes plantations, orchards, and agroforestry.
- **Above-ground only:** Roots, deadwood, litter, and soil organic carbon are excluded.
- **Steep Himalayan slopes (>30°):** Extrapolated beyond GEDI training slope limits; capped at `Lower confidence` with explicit warnings.
- **Value compression:** Regression models tend to under-predict very high biomass and over-predict very low biomass at 250 m cell scale.
- **Partial coverage:** Uncovered areas are never zero-filled; queries outside mapped tiles return `404`.

---

## Attributions
- **Training & predictors:** NASA GEDI L4A, Copernicus Sentinel-1 & Sentinel-2 (+ Cloud Score+), ESA WorldCover, NASADEM, UCSB CHIRPS, ECMWF ERA5-Land; ESA CCI Biomass (independent cross-check only).
- **Boundaries:** GADM 4.1 (fetched by users locally; not redistributed).
- **Basemaps & photography:** OpenStreetMap, Humanitarian OpenStreetMap Team (HOT), Esri World Imagery, and forest hero photography by Paul Summers / Unsplash (credited in the UI footer).
