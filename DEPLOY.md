# Deploying Canopy Demo to Vercel (`DEPLOY.md`)

## 1. One-Click Import on Vercel
1. Open [vercel.com/new](https://vercel.com/new) and select **`Richard-07-tech/canopy-demo`**.
2. Vercel reads `vercel.json` automatically:
   - **Build Command:** `cd frontend && npm ci && npm run build`
   - **Output Directory:** `frontend/dist`
   - **Python Runtime:** `3.12` (from `.python-version`)
   - **API Rewrite:** `/api/(.*)` → `/api/index.py` (same origin — no CORS configuration required)
   - **Included Sample Data:** `data_sample/**` (`32.77 MB`)
3. Click **Deploy**.

## 2. Optional Environment Variables
| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | `/api` | Same-origin Vercel function path. Override only if hosting the API separately. |
| `VITE_SHOW_CONTACT_DETAILS` | `false` | Set to `true` in Vercel Project Settings → Environment Variables and redeploy to show personal phone numbers and email addresses on the landing page team cards. When `false`, only photo, name, and institution are shown. |
| `CANOPY_DEV_SAMPLE` | `1` | Fixed to `1` in `api/index.py` for this 14-tile demo. |
| `CANOPY_ALLOW_NO_BOUNDARIES` | `1` | Fixed to `1` so GADM 4.1 boundaries (non-commercial, no redistribution) are never bundled; API responses include the explicit `"boundaries not loaded"` warning. |
| `CANOPY_SPATIAL_INDEX` | `1` | Enables the Shapely 2 `STRtree` + COG block-skipping exact engine (`0` reverts to legacy linear scan). |
| `GDAL_CACHEMAX` | `128` | Caps GDAL raster block cache to 128 MB for predictable serverless memory. |

## 3. Verified Vercel Limits & Measurements
Checked against Vercel's official Python runtime & Functions documentation:
- Docs: `https://vercel.com/docs/functions/runtimes/python` and `https://vercel.com/docs/functions/limitations`
- **Python versions supported:** `3.12` (default), `3.13`, `3.14` (this repo pins `3.12`).
- **Bundle size:** Linux `x86_64` unzipped dependencies (`225.18 MB`) + code (`0.10 MB`) + `data_sample/` (`32.77 MB`) = **`258.05 MB`**, which is **51.6%** of Vercel's **500 MB** Python function bundle limit (if your Vercel workspace enforces a legacy 250 MB cap, set `VERCEL_SUPPORT_LARGE_FUNCTIONS=1` or use the Docker fallback below).
- **Cold / warm latency (measured in a fresh process):**
  - Module import + warm-load: `505.4 ms`
  - Cold `/api/health`: `4.3 ms` (~`0.51 s` total vs `60 s` `maxDuration` / `300 s` Hobby limit)
  - Warm `/api/agb`: `2.6 ms`
  - Warm 5 km circle (`/api/stats/circle`): `4.4 ms`
  - Warm largest sample polygon (`782,899` pixels, 9 deg²): `37.5 ms`
  - Tile PNG (`/api/tiles/8/182/120.png`): `27.7 ms`, `113.9 KB` (well under `4.5 MB` response limit), sent with `Cache-Control: public, max-age=86400, s-maxage=31536000, immutable` so Vercel's CDN caches repeat tile requests.

## 4. Boundary Licence Decision
Option **(a)** (`CANOPY_ALLOW_NO_BOUNDARIES=1`) is used: GADM 4.1 prohibits redistribution, so GADM files are neither committed nor downloaded at build time. The API explicitly warns `"boundaries not loaded"` in `/health`, `/stats`, and zonal responses.

## 5. Optional Container Fallback (`backend/Dockerfile`)
If you ever prefer hosting the API on Render, Fly.io, or Google Cloud Run (e.g., if moving to the full 148-tile 258 MB COG later):
```bash
docker build -f backend/Dockerfile -t canopy-demo-api .
docker run -p 8011:8011 canopy-demo-api
```
Then set `VITE_API_BASE_URL=https://<your-api-host>` in Vercel for the frontend.
