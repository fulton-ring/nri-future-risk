import { useId, useMemo, useState } from "react";
import { List, X } from "lucide-react";
import { countyCalculation } from "../../lib/calculations";
import { areasLabel } from "../../data/releases";
import RatingBins from "../counties/RatingBins";
import { track } from "../../analytics/track";
import {
  classIndex,
  colorFor,
  isFiltered,
  metrics,
  metricValue,
  multiplierStops,
  ratingNames,
  type ViewState,
  type County,
} from "../../lib/risk";

// The chart's value axis, shown as the card heading. Subtitles are optional.
const legendTitles: Record<ViewState["metric"], { title: string; subtitle?: string }> = {
  loss: { title: "Annual loss", subtitle: "$/year, log scale" },
  risk: { title: "Risk index value", subtitle: "Log scale, not a dollar-loss estimate" },
  multiplier: { title: "Change in annual loss", subtitle: "Multiple of baseline annual loss" },
};
export default function Legend({
  view,
  county,
  counties,
  onClassesChange,
}: {
  view: ViewState;
  county?: County;
  counties?: County[];
  onClassesChange?: (classes: [number, number]) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const contentId = useId();
  const titleId = useId();
  const { title, subtitle } = legendTitles[view.metric];
  const values = county ? countyCalculation(county.values, view) : null;
  const value = values
    ? view.metric === "loss"
      ? values.annualLoss
      : view.metric === "risk"
        ? values.riskValue
        : values.multiplier
    : null;
  const source = county ? metricValue(county.values, view) : null;
  const filtered = isFiltered(view);
  const counts = useMemo(() => {
    if (!filtered || !counties?.length) return undefined;
    const shown = counties.filter((c) => {
      const cls = classIndex(metricValue(c.values, view), view.metric);
      return cls >= view.classes[0] && cls <= view.classes[1];
    }).length;
    return { shown, total: counties.length, noun: areasLabel };
  }, [filtered, counties, view]);
  const hasBin =
    typeof source === "number" ||
    (typeof source === "string" &&
      ratingNames.some((name) => source.startsWith(name)));
  return (
    <section
      className="map-legend"
      data-collapsed={!expanded}
      aria-labelledby={titleId}
    >
      <div className="legend-toolbar">
        <div className="legend-heading" hidden={!expanded}>
          <h3 id={titleId}>
            {title}
            <span className="sr-only"> legend ({metrics[view.metric]})</span>
          </h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button
          type="button"
          className="legend-toggle"
          aria-label={expanded ? "Hide legend" : "Show legend"}
          title={expanded ? "Hide legend" : "Show legend"}
          aria-expanded={expanded}
          aria-controls={contentId}
          onClick={() => {
            track("legend_toggled", { open: !expanded });
            setExpanded(!expanded);
          }}
        >
          {expanded ? (
            <X size={18} aria-hidden="true" />
          ) : (
            <List size={18} aria-hidden="true" />
          )}
        </button>
      </div>
      <div id={contentId} hidden={!expanded}>
        <RatingBins view={view} value={hasBin ? value : null} onClassesChange={onClassesChange} counts={counts} />
        <div className="legend-missing">
          {[
            null,
            "No Rating",
            "Not Applicable",
            "No Expected Annual Losses",
          ].map((value, i) => (
            <span key={i}>
              <i style={{ background: colorFor(value, view.metric) }} />
              {
                [
                  "Unavailable",
                  "No rating",
                  "Not applicable",
                  "No modeled baseline losses",
                ][i]
              }
            </span>
          ))}
        </div>
        <span className="sr-only">
          {view.metric === "multiplier"
            ? `Display thresholds: ${multiplierStops.join(", ")}. These are visualization bins, not FEMA risk ratings.`
            : ratingNames.join(", ")}
        </span>
      </div>
    </section>
  );
}
