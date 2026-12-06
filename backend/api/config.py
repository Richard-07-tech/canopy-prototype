"""Centralized configuration for the Canopy India v6 API.

All file paths, CORS origins, and runtime limits are loaded from environment
variables with sensible defaults relative to the workspace root so nothing is
hard-coded inside endpoint logic.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import os
from pathlib import Path

# backend/api/config.py -> backend/ -> canopy-prototype/ -> workspace root
BACKEND_DIR = Path(__file__).resolve().parent.parent
WORKSPACE_ROOT = BACKEND_DIR.parent.parent
DEFAULT_INDIA_DIR = WORKSPACE_ROOT / "india"

ALL_REGIONS = [
    "western_ghats",
    "moist_deciduous",
    "dry_deciduous",
    "northern_western_ghats",
    "north_east",
    "himalaya_west",
    "south_india",
]

REGION_LABELS = {
    "western_ghats": "Western Ghats (South)",
    "moist_deciduous": "Moist Deciduous (East)",
    "dry_deciduous": "Dry Deciduous (Central)",
    "northern_western_ghats": "Northern Western Ghats",
    "north_east": "North-East India",
    "himalaya_west": "Western Himalaya",
    "south_india": "South India",
}

DEFAULT_CORS_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8080",
    "http://127.0.0.1:8080",
]


def _parse_cors_origins(raw: str | None) -> list[str]:
    if not raw:
        return list(DEFAULT_CORS_ORIGINS)
    origins = [o.strip() for o in raw.split(",") if o.strip()]
    return origins or list(DEFAULT_CORS_ORIGINS)


@dataclass(frozen=True)
class CanopyConfig:
    data_version: str
    india_dir: Path
    cog_path: Path
    state_csv_path: Path
    adm0_path: Path
    adm1_path: Path
    v5_validation_report_path: Path
    v6_report_path: Path
    south_tile_flags_path: Path
    error_by_scale_path: Path
    esa_cci_crosscheck_path: Path
    gap_diagnosis_path: Path
    himalaya_features_dir: Path
    region_tile_index_paths: dict[str, Path] = field(default_factory=dict)
    cors_origins: list[str] = field(default_factory=lambda: list(DEFAULT_CORS_ORIGINS))
    stats_max_bbox_deg_area: float = 25.0
    batch_max_points: int = 100
    strict_startup: bool = True

    def required_files(self) -> dict[str, Path]:
        req = {
            "cog_path": self.cog_path,
            "state_csv_path": self.state_csv_path,
            "adm0_path": self.adm0_path,
            "adm1_path": self.adm1_path,
            "v5_validation_report_path": self.v5_validation_report_path,
            "v6_report_path": self.v6_report_path,
            "south_tile_flags_path": self.south_tile_flags_path,
            "error_by_scale_path": self.error_by_scale_path,
            "esa_cci_crosscheck_path": self.esa_cci_crosscheck_path,
            "gap_diagnosis_path": self.gap_diagnosis_path,
        }
        for reg, path in self.region_tile_index_paths.items():
            req[f"tile_index:{reg}"] = path
        return req


def load_config() -> CanopyConfig:
    india_dir = Path(os.environ.get("CANOPY_INDIA_DIR", str(DEFAULT_INDIA_DIR))).resolve()

    region_roots = {
        "western_ghats": india_dir,
        "moist_deciduous": india_dir / "moist_deciduous",
        "dry_deciduous": india_dir / "dry_deciduous",
        "northern_western_ghats": india_dir / "northern_western_ghats",
        "north_east": india_dir / "north_east",
        "himalaya_west": india_dir / "himalaya_west",
        "south_india": india_dir / "south_india",
    }
    tile_index_paths = {reg: root / "tile_index.csv" for reg, root in region_roots.items()}

    return CanopyConfig(
        data_version=os.environ.get("CANOPY_DATA_VERSION", "v6"),
        india_dir=india_dir,
        cog_path=Path(
            os.environ.get(
                "CANOPY_COG_PATH",
                str(india_dir / "outputs" / "india_combined_biomass_mosaic_v6_cog.tif"),
            )
        ),
        state_csv_path=Path(
            os.environ.get(
                "CANOPY_STATE_CSV_PATH",
                str(india_dir / "outputs" / "india_state_biomass_v6.csv"),
            )
        ),
        adm0_path=Path(
            os.environ.get(
                "CANOPY_ADM0_PATH",
                str(india_dir / "boundaries" / "gadm41_IND_0.json"),
            )
        ),
        adm1_path=Path(
            os.environ.get(
                "CANOPY_ADM1_PATH",
                str(india_dir / "boundaries" / "gadm41_IND_1.json"),
            )
        ),
        v5_validation_report_path=Path(
            os.environ.get(
                "CANOPY_V5_VALIDATION_REPORT_PATH",
                str(india_dir / "v5_validation_report.json"),
            )
        ),
        v6_report_path=Path(
            os.environ.get(
                "CANOPY_V6_REPORT_PATH",
                str(india_dir / "south_india" / "outputs" / "v6_pipeline_report.json"),
            )
        ),
        south_tile_flags_path=Path(
            os.environ.get(
                "CANOPY_SOUTH_TILE_FLAGS_PATH",
                str(india_dir / "south_india" / "tile_flags_v6.csv"),
            )
        ),
        error_by_scale_path=Path(
            os.environ.get(
                "CANOPY_ERROR_BY_SCALE_PATH",
                str(india_dir / "outputs" / "error_by_scale_v7.json"),
            )
        ),
        esa_cci_crosscheck_path=Path(
            os.environ.get(
                "CANOPY_ESA_CCI_PATH",
                str(india_dir / "outputs" / "esa_cci_crosscheck_v9.json"),
            )
        ),
        gap_diagnosis_path=Path(
            os.environ.get(
                "CANOPY_GAP_DIAGNOSIS_PATH",
                str(india_dir / "outputs" / "gap_diagnosis_v10.json"),
            )
        ),
        himalaya_features_dir=Path(
            os.environ.get(
                "CANOPY_HIMALAYA_FEATURES_DIR",
                str(india_dir / "himalaya_west" / "tiles" / "features"),
            )
        ),
        region_tile_index_paths=tile_index_paths,
        cors_origins=_parse_cors_origins(os.environ.get("CANOPY_CORS_ORIGINS")),
        stats_max_bbox_deg_area=float(os.environ.get("CANOPY_STATS_MAX_BBOX_DEG_AREA", "25.0")),
        batch_max_points=int(os.environ.get("CANOPY_BATCH_MAX_POINTS", "100")),
        strict_startup=os.environ.get("CANOPY_STRICT_STARTUP", "true").lower() in ("1", "true", "yes"),
    )
