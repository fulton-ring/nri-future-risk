import { formatNumber } from './format';
import type { ExpressionSpecification } from 'maplibre-gl';
import { release } from "../data/releases";
export const RELEASE = release.id;
export const hazards = {
  WFIR: "Wildfire",
  DRGT: "Drought",
  EXHT: "Extreme heat",
  CFLD: "Coastal flooding",
  HRCN: "Hurricane",
} as const;
export const metrics = {
  loss: "Annual loss rating",
  multiplier: "Change in annual loss",
  risk: "Risk rating",
} as const;
export type Hazard = keyof typeof hazards;
export type Metric = keyof typeof metrics;
export type Period = "base" | "mid" | "late";
export type Model = "L95" | "L99" | "N95" | "N99";
export type Values = Record<string, string | number | null>;
export type ViewState = {
  hazard: Hazard;
  metric: Metric;
  period: Period;
  emissions: "lower" | "higher";
  model: Model;
  county: string;
  opacity: number;
  terrain: boolean;
  /** Inclusive range of the five map classes (0 = lowest) shown at full strength; others fade. */
  classes: [number, number];
  camera?: { lat: number; lng: number; zoom: number };
};
export type HeatDetails = {historicalDaysPerYear:number; futureDaysPerYear:number; rawMultiplier:number; appliedMultiplier:number};
export type County = {
  id: string;
  name: string;
  state: string;
  bounds: [number, number, number, number];
  values: Values;
  vintage?: string;
  heatCalculations?: Record<string, HeatDetails>;
};
export type Value = string | number | null;
export const ratingNames = [
  "Very Low",
  "Relatively Low",
  "Relatively Moderate",
  "Relatively High",
  "Very High",
];
export const palette = ["#edf0c8", "#c6dba0", "#eab76b", "#cd7753", "#97433f"];
export const multiplierStops = [1, 1.5, 2, 4];
export function releaseHazards(status = release.status): Hazard[] {
  return status === "analysis" ? ["WFIR", "DRGT", "EXHT"] : Object.keys(hazards) as Hazard[];
}
export function releaseModels(status = release.status): Model[] {
  return status === "analysis" ? ["L95", "L99"] : ["L95", "L99", "N95", "N99"];
}
export const ALL_CLASSES: [number, number] = [0, 4];
/** Short names for the five map classes, as the legend chart labels them. */
export const classLabels = (metric: Metric) =>
  metric === "multiplier" ? ["≤1×", "1–1.5×", "1.5–2×", "2–4×", ">4×"] : ["Very low", "Low", "Moderate", "High", "Very high"];
export const classRangeLabel = (state: Pick<ViewState, "classes" | "metric">) => {
  const labels = classLabels(state.metric), [low, high] = state.classes;
  return low === high ? labels[low] : `${labels[low]} – ${labels[high]}`;
};
export const isFiltered = (state: Pick<ViewState, "classes">) => state.classes[0] > 0 || state.classes[1] < 4;
function readClasses(value: string | null): [number, number] {
  const match = /^([0-4])-([0-4])$/.exec(value ?? "");
  if (!match) return ALL_CLASSES;
  const [low, high] = [Number(match[1]), Number(match[2])];
  return low <= high ? [low, high] : ALL_CLASSES;
}
export function readState(search: string, status = release.status): ViewState {
  const p = new URLSearchParams(search);
  const hazard = p.get("hazard") as Hazard;
  const metric = p.get("metric") as Metric;
  const period = p.get("period");
  const model = p.get("model") as Model;
  const state: ViewState = {
    hazard: releaseHazards(status).includes(hazard)
      ? hazard
      : "WFIR",
    metric: Object.prototype.hasOwnProperty.call(metrics, metric)
      ? metric
      : "loss",
    period: period === "base" || period === "late" ? period : "mid",
    emissions: p.get("emissions") === "higher" ? "higher" : "lower",
    model: releaseModels(status).includes(model) ? model : "L95",
    county: /^(?:\d{5}|\d{11})$/.test(p.get("county") || "") ? p.get("county")! : "",
    opacity:
      p.has("opacity") &&
      p.get("opacity") !== "" &&
      Number.isFinite(Number(p.get("opacity"))) &&
      Number(p.get("opacity")) >= 0 &&
      Number(p.get("opacity")) <= 1
        ? Number(p.get("opacity"))
        : 0.7,
    terrain: p.get("terrain") !== "0",
    classes: readClasses(p.get("classes")),
  };
  if (state.period === "base" && state.metric === "multiplier")
    state.period = "mid";
  const lat = Number(p.get("lat")),
    lng = Number(p.get("lng")),
    zoom = Number(p.get("zoom"));
  if (
    p.has("lat") &&
    p.has("lng") &&
    p.has("zoom") &&
    [lat, lng, zoom].every(Number.isFinite) &&
    Math.abs(lat) <= 85 &&
    Math.abs(lng) <= 180 &&
    zoom >= 1 &&
    zoom <= 12
  )
    state.camera = { lat, lng, zoom };
  return state;
}
export function writeState(state: ViewState): string {
  const p = new URLSearchParams({
    release: RELEASE,
    hazard: state.hazard,
    metric: state.metric,
    period: state.period,
    emissions: state.emissions,
    model: state.model,
    opacity: String(state.opacity),
    terrain: state.terrain ? "1" : "0",
  });
  if (state.county) p.set("county", state.county);
  if (isFiltered(state)) p.set("classes", state.classes.join("-"));
  if (state.camera)
    for (const [key, value] of Object.entries(state.camera))
      p.set(key, String(value));
  return `?${p}`;
}
export function scenarioKey(state: ViewState): string {
  return `${state.hazard}${state.hazard === "EXHT" ? `_${state.model}` : ""}_${state.period === "late" ? "LATE" : "MID"}_${state.emissions.toUpperCase()}`;
}
export function metricField(state: ViewState): string {
  if (state.period === "base")
    return `${state.hazard}_${state.metric === "loss" ? "EALR" : "RISKR"}`;
  return `${scenarioKey(state)}_${state.metric === "loss" ? "PALR" : state.metric === "risk" ? "PRISKR" : "HM"}`;
}
export function metricValue(values: Values, state: ViewState): Value {
  const key = scenarioKey(state);
  if (state.metric === "multiplier" && values[`${key}_DELTAR`] === "No Rating")
    return "No Rating";
  const value = values[metricField(state)] ?? null;
  return state.metric !== "multiplier" && value === "No Rating" &&
    values[`${state.hazard}_EALR`] === "No Expected Annual Losses"
    ? "No Expected Annual Losses" : value;
}
export function colorFor(value: Value, metric: Metric): string {
  if (value === null || value === "Insufficient Data") return "#b6b3ac";
  if (value === "Not Applicable") return "#e5e0d8";
  if (value === "No Rating") return "#fffff8";
  if (value === "No Expected Annual Losses") return "#d9e6e8";
  if (metric === "multiplier" && typeof value === "number")
    return palette[multiplierStops.filter((stop) => value > stop).length];
  const index = ratingNames.findIndex(
    (name) => typeof value === "string" && value.startsWith(name),
  );
  return index < 0 ? "#b6b3ac" : palette[index];
}
/** The map class (0–4) a value is drawn in, or -1 for unrated and missing values. Matches colorFor. */
export function classIndex(value: Value, metric: Metric): number {
  if (metric === "multiplier" && typeof value === "number")
    return multiplierStops.filter((stop) => value > stop).length;
  return ratingNames.findIndex((name) => typeof value === "string" && value.startsWith(name));
}
/** Map-side classIndex for the current measure, as a MapLibre expression. */
export function metricClassExpression(state: ViewState): ExpressionSpecification {
  const field = metricField(state);
  const raw = ["get", field];
  const expression: unknown[] = ["case"];
  if (state.metric === "multiplier")
    expression.push(["==", ["get", `${scenarioKey(state)}_DELTAR`], "No Rating"], -1);
  expression.push(["any", ["!", ["has", field]], ["==", raw, null]], -1);
  for (const [i, name] of ratingNames.entries())
    expression.push(["==", ["slice", ["to-string", raw], 0, name.length], name], i);
  if (state.metric === "multiplier") {
    expression.push(["!=", ["typeof", raw], "number"], -1);
    for (const [i, stop] of multiplierStops.entries())
      expression.push(["<=", raw, stop], i);
    expression.push(4);
  } else expression.push(-1);
  return expression as ExpressionSpecification;
}
/** Opacity for faded places outside the class range: enough to keep the map's shape, not its color. */
export const FADED_OPACITY = 0.1;
/** Fill opacity: dimmer on hover, faded outside the selected class range. */
export function fillOpacityExpression(state: ViewState): ExpressionSpecification {
  const normal = ["case", ["boolean", ["feature-state", "hover"], false], Math.max(0, state.opacity - 0.22), state.opacity];
  if (!isFiltered(state)) return normal as ExpressionSpecification;
  const cls = metricClassExpression(state);
  return ["case", ["all", [">=", cls, state.classes[0]], ["<=", cls, state.classes[1]]], normal, FADED_OPACITY] as unknown as ExpressionSpecification;
}
/** Keep PMTiles fill status consistent with the table, tooltip and profile. */
export function metricColorExpression(state: ViewState): ExpressionSpecification {
  const field = metricField(state);
  const raw = ["get", field];
  const value = state.metric === "multiplier" ? raw : [
    "case",
    ["all", ["==", raw, "No Rating"], ["==", ["get", `${state.hazard}_EALR`], "No Expected Annual Losses"]],
    "No Expected Annual Losses", raw,
  ];
  const expression: unknown[] = ["case"];
  if (state.metric === "multiplier") expression.push(
    ["==", ["get", `${scenarioKey(state)}_DELTAR`], "No Rating"], colorFor("No Rating", state.metric),
  );
  expression.push(["any", ["!", ["has", field]], ["==", raw, null]], colorFor(null, state.metric));
  for (const status of ["Insufficient Data", "Not Applicable", "No Rating", "No Expected Annual Losses"])
    expression.push(["==", value, status], colorFor(status, state.metric));
  for (const [i, name] of ratingNames.entries())
    expression.push(["==", ["slice", ["to-string", value], 0, name.length], name], palette[i]);
  if (state.metric === "multiplier") {
    for (const [i, stop] of multiplierStops.entries())
      expression.push(["<=", ["number", value, 0], stop], palette[i]);
    expression.push(palette[4]);
  } else expression.push(colorFor(null, state.metric));
  return expression as ExpressionSpecification;
}

export function describeValue(value: Value, metric: Metric): string {
  if (value === null) return "Data unavailable";
  if (value === "No Expected Annual Losses") return "No modeled baseline losses";
  if (typeof value === "number")
    return metric === "multiplier"
      ? `${formatNumber(value)}×`
      : formatNumber(value);
  return value;
}
export function periodLabel(period: Period): string {
  return period === "base"
    ? "Baseline"
    : period === "mid"
      ? "Mid-century"
      : "Late-century";
}
export function changeLabel(value: Value): string {
  if (typeof value !== "number") return describeValue(value, "multiplier");
  if (value === 1) return "No increase applied";
  const change = (value - 1) * 100;
  return `${Math.abs(change).toLocaleString("en-US", { maximumSignificantDigits: 3 })}% ${change < 0 ? "less" : "more"} than baseline`;
}

export function pathwayLabel(
  hazard: Hazard,
  emissions: ViewState["emissions"],
): string {
  if (hazard === "CFLD")
    return emissions === "lower" ? "Intermediate SLR" : "High SLR";
  if (hazard === "HRCN") return emissions === "lower" ? "RCP 4.5" : "RCP 8.5";
  return emissions === "lower" ? "SSP2-4.5" : "SSP5-8.5";
}

export function featureAreaId(properties: Record<string, unknown>): string | null {
  const id = properties.fips ?? properties.geoid;
  return typeof id === 'string' ? id : null;
}

/** Format source names for people without changing dataset identifiers or labels. */
export function areaName(area: Pick<County, 'name' | 'state'>): string {
  return [area.name.replace(/\s*·\s*/g, ', '), area.state].filter(Boolean).join(', ');
}
