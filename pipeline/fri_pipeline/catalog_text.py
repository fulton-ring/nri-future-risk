"""Authoritative titles and descriptions for every Future Risk Index catalog document."""

import re

ROOT_ID = "future-risk-index-results"
COLLECTION = "future-risk-index"

ROOT = {
    "title": "Future Risk Index results",
    "description": (
        "Public, versioned results of the Future Risk Index, which projects how drought, "
        "wildfire and extreme heat could change FEMA National Risk Index losses and risk under "
        "two climate scenarios. Alongside the results are the FEMA baselines, Census boundaries "
        "and climate inputs used to compute them, with original source files, checksums and "
        "provenance. Maintained by Public Environmental Data Partners and Fulton Ring."
    ),
}

COLLECTION_TEXT = {
    "title": "Future Risk Index",
    "description": (
        "Future Risk Index projections for US counties and census tracts and every input "
        "needed to reproduce them: FEMA National Risk Index baselines, Census cartographic "
        "boundaries, LOCA2 and NASA NEX-GDDP-CMIP6 climate projections, NASA fire weather "
        "index projections and LANDFIRE fuel models. Each dataset is versioned; every version "
        "records its own baseline, sources, checksums and publication status."
    ),
}

DATASETS = {
    "fri": {
        "title": "Future Risk Index results",
        "description": (
            "Projected drought (DRGT), wildfire (WFIR) and extreme heat (EXHT at the 95th and "
            "99th percentiles) risk for US counties and census tracts under SSP2-4.5 and "
            "SSP5-8.5, for mid-century (2036–2065) and late-century (2070–2099). Hazard "
            "multipliers, recalculated for the contiguous US from the LOCA2, NEX-GDDP-CMIP6, "
            "fire weather index and LANDFIRE datasets in this collection, scale a fixed FEMA "
            "National Risk Index baseline into projected annual losses, risk values, risk "
            "scores and ratings. Versions include FEMA's December 2024 archive and its NRI "
            "v1.19 county reconstruction; the NRI v1.20 county and tract recalculation is under "
            "review. Baseline exposure, population, social vulnerability and community "
            "resilience stay fixed, so the results do not model growth, development or "
            "adaptation. The exact weights, area IDs and fuel shares behind each calculation "
            "are kept as model inputs."
        ),
        "files": {
            "counties": {
                "title": "Future Risk Index — counties",
                "description": (
                    "County Future Risk Index results as GeoParquet with rating thresholds, "
                    "validation and provenance. Versions include FEMA's December 2024 archive "
                    "(NRI v1.19 baseline) published without recalculation, reconstructions of "
                    "that archive on the v1.19 baseline, and the NRI v1.20 recalculation for "
                    "3,232 county equivalents with Connecticut as its nine planning regions, "
                    "which is under review. Drought, wildfire and LOCA2 extreme heat multipliers "
                    "are recalculated for contiguous US counties under SSP2-4.5 and SSP5-8.5 for "
                    "2036–2065 and 2070–2099."
                ),
            },
            "tracts": {
                "title": "Future Risk Index — census tracts",
                "description": (
                    "Census tract Future Risk Index results on the FEMA National Risk Index "
                    "v1.20 baseline for 85,154 tracts, as GeoParquet with rating thresholds, "
                    "validation and provenance; this recalculation is under review. Drought, "
                    "wildfire and LOCA2 extreme heat multipliers use the same 0.25-degree "
                    "climate weighting as counties, so tracts differ in exposure and "
                    "vulnerability rather than climate resolution, and wildfire uses the "
                    "county-fitted exponent. Projected risk scores rank supported contiguous US "
                    "tracts within each scenario; tracts outside the contiguous US keep their "
                    "baselines without future projections."
                ),
            },
            "model-inputs": {
                "title": "Future Risk Index — model inputs",
                "description": (
                    "Exact prepared inputs of a Future Risk Index calculation, kept so it can be "
                    "repeated without rebuilding them: sparse county and census tract weights "
                    "onto the NEX-GDDP-CMIP6 and LOCA2 grids (0.25-degree boxes), the area IDs "
                    "in weight-row order, county LANDFIRE fuel shares and, for NRI v1.19 "
                    "reconstructions, the complete prepared climate snapshot. Each version "
                    "matches the county and tract results version that used it, with county "
                    "and tract inputs in separate counties/ and tracts/ folders."
                ),
            },
        },
    },
    "nri": {
        "title": "FEMA National Risk Index v1.20 baseline",
        "description": (
            "FEMA's National Risk Index v1.20 (December 2025) county and census tract tables, "
            "downloaded from OpenFEMA and pinned by SHA-256. They supply the fixed hazard annual "
            "losses and risk values that the v1.20 Future Risk Index multiplies by projected "
            "hazard multipliers. Each version keeps "
            "FEMA's original ZIP and a normalized Parquet table in which heat wave (HWAV) fields "
            "are renamed EXHT without changing their values."
        ),
        "files": {
            "counties": {
                "title": "FEMA National Risk Index v1.20 — counties",
                "description": (
                    "FEMA's National Risk Index v1.20 county table (NRI_Table_Counties.zip) for "
                    "3,232 county equivalents, including Connecticut's nine planning regions, as "
                    "downloaded from OpenFEMA. A normalized Parquet copy renames heat wave (HWAV) "
                    "fields to EXHT without changing values. It is the baseline for the v1.20 "
                    "county Future Risk Index."
                ),
            },
            "tracts": {
                "title": "FEMA National Risk Index v1.20 — census tracts",
                "description": (
                    "FEMA's National Risk Index v1.20 census tract table "
                    "(NRI_Table_CensusTracts.zip) for 85,154 tracts, as downloaded from OpenFEMA. "
                    "A normalized Parquet copy renames heat wave (HWAV) fields to EXHT without "
                    "changing values. It is the baseline for the v1.20 tract Future Risk Index."
                ),
            },
        },
    },
    "census-boundaries": {
        "title": "Census cartographic boundaries",
        "description": (
            "US Census Bureau 1:500,000 cartographic boundary files that supply the county and "
            "tract polygons for Future Risk Index results. NRI v1.20 versions use the 2024 "
            "county and per-state tract files, with full-resolution 2024 TIGER/Line tracts for "
            "Florida, and include the exact normalized boundaries as GeoParquet; earlier NRI "
            "v1.19 reconstruction versions use the 2020 county file. Original Census ZIPs are "
            "kept with each version."
        ),
        "files": {
            "counties": {
                "title": "Census cartographic boundaries — counties",
                "description": (
                    "US Census Bureau 1:500,000 cartographic boundary county file: "
                    "cb_2024_us_county_500k for NRI v1.20 versions, with Connecticut's nine "
                    "planning regions, and cb_2020_us_county_500k for earlier NRI v1.19 "
                    "reconstruction versions. NRI v1.20 versions also include the exact "
                    "normalized county boundaries, as GeoParquet, joined to the FEMA NRI table "
                    "for the Future Risk Index."
                ),
            },
            "tracts": {
                "title": "Census cartographic boundaries — census tracts",
                "description": (
                    "US Census Bureau 2024 1:500,000 cartographic boundary tract files for each "
                    "state and territory (cb_2024_SS_tract_500k). Florida uses the "
                    "full-resolution 2024 TIGER/Line tract file because the cartographic file "
                    "omits tract 12057980100. Includes the exact normalized tract boundaries, as "
                    "GeoParquet, joined to the FEMA NRI v1.20 tract table for the Future Risk "
                    "Index."
                ),
            },
        },
    },
    "loca2": {
        "title": "LOCA2 daily minimum temperature (MPI-ESM1-2-HR)",
        "description": (
            "Daily minimum near-surface air temperature (tasmin) from LOCA2 statistically "
            "downscaled CMIP6 projections at 1/16 degree for MPI-ESM1-2-HR (r1i1p1f1), in two "
            "files: the raw daily source NetCDF files from UC San Diego and the prepared "
            "daily-minimum-temperature histograms computed from them for 220,047 grid cells. "
            "The Future Risk Index uses the histograms for extreme heat: future days above the "
            "historical 95th or 99th percentile and a 23.07 °C floor, weighted to counties and "
            "tracts with 0.25-degree boxes."
        ),
        "files": {
            "raw-daily": {
                "title": "LOCA2 daily minimum temperature — raw daily NetCDF",
                "description": (
                    "The seven raw daily tasmin source NetCDF files for MPI-ESM1-2-HR "
                    "(r1i1p1f1) at 1/16 degree, exactly as downloaded from UC San Diego: "
                    "historical 1950–2014 and SSP2-4.5 and SSP5-8.5 2015–2100, in files of up "
                    "to 65 years. Each file keeps its original URL, size and SHA-256. The "
                    "prepared histograms of the same version are computed from these files."
                ),
            },
            "prepared-histograms": {
                "title": "LOCA2 daily minimum temperature — prepared histograms",
                "description": (
                    "Five Zarr stores of prepared daily-minimum-temperature histograms computed "
                    "from the raw daily LOCA2 files, one per scenario and period (historical "
                    "1976–2005; SSP2-4.5 and SSP5-8.5 2036–2065 and 2070–2099), counting days "
                    "per 0.1 °C bin for 220,047 grid cells plus a final no-data row. They are "
                    "lossless copies of the arrays the Future Risk Index used for extreme heat."
                ),
            },
            "loca2": {
                "title": "LOCA2 daily minimum temperature (MPI-ESM1-2-HR)",
                "description": (
                    "Daily minimum near-surface air temperature (tasmin) from LOCA2 "
                    "statistically downscaled CMIP6 projections at 1/16 degree for "
                    "MPI-ESM1-2-HR (r1i1p1f1). Each version keeps the seven raw daily source "
                    "NetCDF files from UC San Diego (historical 1950–2014; SSP2-4.5 and SSP5-8.5 "
                    "2015–2100) and five Zarr stores of prepared daily-minimum-temperature "
                    "histograms, one per scenario and period (1976–2005, 2036–2065 and "
                    "2070–2099), counting days per 0.1 °C bin for 220,047 grid cells. The Future "
                    "Risk Index uses the histograms for extreme heat: future days above the "
                    "historical 95th or 99th percentile and a 23.07 °C floor, weighted to "
                    "counties and tracts with 0.25-degree boxes."
                ),
            },
        },
    },
    "nex-gddp-cmip6": {
        "title": "NASA NEX-GDDP-CMIP6 temperature and precipitation (MPI-ESM1-2-HR)",
        "description": (
            "Daily near-surface air temperature (tas) and precipitation (pr) from NASA Earth "
            "Exchange Global Daily Downscaled Projections (NEX-GDDP-CMIP6 v2.0, 0.25 degree) "
            "for MPI-ESM1-2-HR (r1i1p1f1), in two files: the raw daily source NetCDF files "
            "from NASA's public AWS bucket and the prepared monthly means computed from them "
            "for 13,737 grid cells. The Future Risk Index uses the monthly means for drought: "
            "a three-month SPEI from Thornthwaite potential evapotranspiration, counting every "
            "day of a month at or below −1.6 as a drought day and comparing future rates with "
            "1985–2014."
        ),
        "files": {
            "raw-daily": {
                "title": "NEX-GDDP-CMIP6 temperature and precipitation — raw daily NetCDF",
                "description": (
                    "The raw daily source NetCDF files of near-surface air temperature (tas) "
                    "and precipitation (pr) from NEX-GDDP-CMIP6 v2.0 at 0.25 degree for "
                    "MPI-ESM1-2-HR (r1i1p1f1), exactly as downloaded from NASA's public AWS "
                    "bucket: one global file of 365 or 366 days per variable, scenario and year "
                    "(historical 1950–2014; SSP2-4.5 and SSP5-8.5 2015–2100). Each file keeps "
                    "its original URL, size and SHA-256. The prepared monthly means of the same "
                    "version are computed from these files."
                ),
            },
            "prepared-monthly-means": {
                "title": "NEX-GDDP-CMIP6 temperature and precipitation — prepared monthly means",
                "description": (
                    "Four Zarr stores of prepared monthly mean temperature (°C) and "
                    "precipitation (mm/day) for January 1950 to December 2100, one per variable "
                    "and scenario (historical joined to SSP2-4.5 or SSP5-8.5), over 13,737 grid "
                    "cells, computed from the raw daily NEX-GDDP-CMIP6 files. They are lossless "
                    "copies of the arrays the Future Risk Index used for drought."
                ),
            },
            "nex-gddp-cmip6": {
                "title": "NASA NEX-GDDP-CMIP6 temperature and precipitation (MPI-ESM1-2-HR)",
                "description": (
                    "Daily near-surface air temperature (tas) and precipitation (pr) from NASA "
                    "Earth Exchange Global Daily Downscaled Projections (NEX-GDDP-CMIP6 v2.0, "
                    "0.25 degree) for MPI-ESM1-2-HR (r1i1p1f1). Each version keeps the raw daily "
                    "source NetCDF files from NASA's public AWS bucket, one per variable, "
                    "scenario and year (historical 1950–2014; SSP2-4.5 and SSP5-8.5 2015–2100), "
                    "and four Zarr stores of prepared monthly means (°C and mm/day) for "
                    "1950–2100, one per variable and scenario, over 13,737 grid cells. The "
                    "Future Risk Index uses the monthly means for drought: a three-month SPEI "
                    "from Thornthwaite potential evapotranspiration, counting every day of a "
                    "month at or below −1.6 as a drought day and comparing future rates with "
                    "1985–2014."
                ),
            },
        },
    },
    "nex-gddp-fwi": {
        "title": "NASA NEX-GDDP-CMIP6 fire weather index (FWI)",
        "description": (
            "Yearly fire weather index (FWI) metrics from NASA's NEX-GDDP-CMIP6 impacts archive "
            "(data.nas.nasa.gov/gddpimpact), as multi-model ensemble percentiles, in two files: "
            "the raw annual source NetCDF files and the prepared annual FWI values computed "
            "from them for 13,737 grid cells. The Future Risk Index raises the ratio of future "
            "to historical county FWI to a fitted exponent (gamma) for its wildfire multiplier."
        ),
        "files": {
            "raw-annual": {
                "title": "NEX-GDDP-CMIP6 fire weather index — raw annual NetCDF",
                "description": (
                    "The raw annual fire weather index source NetCDF files from NASA's "
                    "NEX-GDDP-CMIP6 impacts archive (data.nas.nasa.gov/gddpimpact): one global "
                    "0.25-degree file of yearly FWI metrics per scenario and year, for "
                    "historical 1976–2005 and SSP2-4.5 and SSP5-8.5 2036–2065 and 2070–2099. "
                    "Current versions keep the ensemble 50th percentile (MME50) files. Each "
                    "file keeps its original URL, size and SHA-256."
                ),
            },
            "prepared-annual": {
                "title": "NEX-GDDP-CMIP6 fire weather index — prepared annual values",
                "description": (
                    "Five Zarr stores of prepared annual fire weather index values computed "
                    "from the raw annual NetCDF files, one per scenario and period (historical "
                    "1976–2005; SSP2-4.5 and SSP5-8.5 2036–2065 and 2070–2099), over 13,737 grid "
                    "cells. Current versions use the MME50 annual mean with all 30 years per "
                    "period. They are lossless copies of the arrays the Future Risk Index used "
                    "for its wildfire multiplier."
                ),
            },
            "nex-gddp-fwi": {
                "title": "NASA NEX-GDDP-CMIP6 fire weather index (FWI)",
                "description": (
                    "Yearly fire weather index (FWI) metrics from NASA's NEX-GDDP-CMIP6 impacts "
                    "archive (data.nas.nasa.gov/gddpimpact), as multi-model ensemble "
                    "percentiles. Each version keeps the raw yearly source NetCDF files "
                    "(historical 1976–2005; SSP2-4.5 and SSP5-8.5 2036–2065 and 2070–2099) and "
                    "five Zarr stores of prepared annual FWI values, one per scenario and "
                    "period, over 13,737 grid cells. Current versions use the ensemble 50th "
                    "percentile (MME50) annual mean with all 30 years per period, while the "
                    "October 2026 analysis version used MME75 without 19 years then missing "
                    "from NASA's catalog. The Future Risk Index raises the ratio of future to "
                    "historical county FWI to a fitted exponent (gamma) for its wildfire "
                    "multiplier."
                ),
            },
        },
    },
    "landfire": {
        "title": "LANDFIRE 2022 fuel models (FBFM40)",
        "description": (
            "LANDFIRE 2022 (LF2022) Scott and Burgan 40 fire behavior fuel models (FBFM40) for "
            "the contiguous US, exported from the USGS LANDFIRE image service as four 500 m "
            "GeoTIFF tiles in EPSG:5070. The Future Risk Index calculates county fuel-type and "
            "burnable shares from these tiles as controls and weights in the regression that "
            "fits its wildfire exponent (gamma)."
        ),
        "files": {
            "fbfm40": {
                "title": "LANDFIRE 2022 fuel models (FBFM40) — GeoTIFF tiles",
                "description": (
                    "Four 500 m GeoTIFF tiles in EPSG:5070 covering the contiguous US with "
                    "LANDFIRE 2022 (LF2022) Scott and Burgan 40 fire behavior fuel model codes, "
                    "exactly as exported from the USGS LANDFIRE image service. Each tile keeps "
                    "its original request URL, size and SHA-256. County fuel shares in the "
                    "Future Risk Index model inputs are calculated from these tiles."
                ),
            },
            "landfire": {
                "title": "LANDFIRE 2022 fuel models (FBFM40)",
                "description": (
                    "LANDFIRE 2022 (LF2022) Scott and Burgan 40 fire behavior fuel models "
                    "(FBFM40) for the contiguous US, exported from the USGS LANDFIRE image "
                    "service as four 500 m GeoTIFF tiles in EPSG:5070. The Future Risk Index "
                    "calculates county fuel-type and burnable shares from these tiles as "
                    "controls and weights in the regression that fits its wildfire exponent "
                    "(gamma)."
                ),
            },
        },
    },
}

LEGACY_FILES = {
    "loca2": "loca2",
    "nex-gddp-cmip6": "nex-gddp-cmip6",
    "nex-gddp-fwi": "nex-gddp-fwi",
    "landfire": "landfire",
}

COPIED_VERSIONS = {
    **{
        f"{COLLECTION}/{dataset}/{file}/v20261109T201655Z": (
            (f"{COLLECTION}/{dataset}/{LEGACY_FILES[dataset]}/v20261109T201655Z",),
            ("_releases/v20261109T201655Z.json",),
        )
        for dataset, file in (
            ("loca2", "raw-daily"),
            ("loca2", "prepared-histograms"),
            ("nex-gddp-cmip6", "raw-daily"),
            ("nex-gddp-cmip6", "prepared-monthly-means"),
            ("nex-gddp-fwi", "raw-annual"),
            ("nex-gddp-fwi", "prepared-annual"),
            ("landfire", "fbfm40"),
        )
    },
    f"{COLLECTION}/fri/model-inputs/v20261111T211638Z": (
        (
            f"{COLLECTION}/fri/counties/v20261111T211638Z",
            f"{COLLECTION}/fri/tracts/v20261111T211638Z",
        ),
        (
            "_releases/v20261111T211638Z.json",
            "releases/reviews/fri-v120-20261111211638/public-review.json",
            "releases/reviews/fri-v120-20261111211638/result-manifest.json",
        ),
    ),
}


def retired_original(source) -> bool:
    """Combined source versions are removed once their split copies are verified."""
    _, dataset, file, _ = source.split("/")
    return LEGACY_FILES.get(dataset) == file


def copied_version_note(sources, manifests) -> str:
    if all(retired_original(source) for source in sources):
        state = (
            ", which were removed from their original combined paths after these copies were "
            "verified; they were pinned by "
        )
    else:
        state = (
            ", which remain unchanged at their original paths; "
            + ("those collections are" if len(sources) != 1 else "that collection is")
            + " pinned by "
        )
    return (
        "Its files are server-side copies, verified by checksum, of files first published in "
        + " and ".join(sources)
        + state
        + ", ".join(manifests)
        + "."
    )


VERSION_NOTES = {
    "future-risk-index/fri/counties/v20241205T000000Z": (
        "This version is FEMA's December 2024 Future Risk Index archive (NRI v1.19 baseline), "
        "published without recalculation."
    ),
    **{
        identity: copied_version_note(sources, manifests)
        for identity, (sources, manifests) in COPIED_VERSIONS.items()
    },
}


SCENARIOS = {"historical": "historical", "ssp245": "SSP2-4.5", "ssp585": "SSP5-8.5"}
PERIODS = {"historical": "1976–2005", "MID": "2036–2065", "LATE": "2070–2099"}
PREPARED = {
    "loca2": "Prepared daily-minimum-temperature histograms",
    "fwi": "Prepared annual fire weather index",
}
MONTHLY = {"tas": "temperature", "pr": "precipitation"}


def prepared_asset_title(name: str) -> str:
    """Title for an analysis-ready Zarr store derived from raw daily or yearly sources."""
    family, first, second = name.split("_", 2)
    if family == "monthly":
        return f"Prepared monthly mean {MONTHLY[first]}, historical and {SCENARIOS[second]} (Zarr)"
    return f"{PREPARED[family]}, {SCENARIOS[first]} {PERIODS[second]} (Zarr)"


def source_asset_title(filename: str) -> str:
    return f"{filename} (raw source file)"


MODEL_INPUTS = {
    "loca2_weights.npz": "LOCA2 grid weights",
    "nex_weights.npz": "NEX-GDDP-CMIP6 grid weights",
    "area_ids.json": "area IDs in weight-row order",
    "fuel_shares.csv": "LANDFIRE fuel shares",
}
LEVELS = {"counties": "County", "tracts": "Census tract"}


def model_input_title(level: str, filename: str) -> str:
    """Title for a prepared weight, ID or fuel-share input; other snapshot files keep their name."""
    if filename in MODEL_INPUTS:
        return f"{LEVELS[level]} {MODEL_INPUTS[filename]} ({filename})"
    return f"{LEVELS[level]} prepared input {filename}"


def dataset_text(dataset: str) -> dict:
    spec = DATASETS[dataset]
    return {"title": spec["title"], "description": spec["description"]}


def file_text(dataset: str, file: str) -> dict:
    files = DATASETS[dataset].get("files", {dataset: DATASETS[dataset]})
    spec = files[file]
    return {"title": spec["title"], "description": spec["description"]}


def text(identity: str) -> dict:
    """Title and description for a catalog or collection id; versions inherit file text."""
    if identity == ROOT_ID:
        return dict(ROOT)
    parts = identity.split("/")
    if parts[0] != COLLECTION or not 1 <= len(parts) <= 4:
        raise KeyError(identity)
    if len(parts) == 1:
        return dict(COLLECTION_TEXT)
    if len(parts) == 2:
        return dataset_text(parts[1])
    value = file_text(parts[1], parts[2])
    if len(parts) == 4:
        if not re.fullmatch(r"v[0-9A-Za-z-]{1,62}", parts[3]):
            raise KeyError(identity)
        if identity in VERSION_NOTES:
            value["description"] += " " + VERSION_NOTES[identity]
    return value


def has_text(identity: str) -> bool:
    try:
        text(identity)
    except KeyError:
        return False
    return True


def readme(title: str, description: str, document: str) -> str:
    """README.md and AGENTS.md body for the folder holding a catalog or collection."""
    return (
        f"# {title}\n\n{description}\n\n"
        f"Read {document} for versioned assets, provenance and publication status. "
        "Review status is distinct from an approved map release.\n"
    )
