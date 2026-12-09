import { useId } from "react";
import { Slider } from "../ui/slider";
import FieldHelp from "./FieldHelp";
import { ALL_CLASSES, classLabels, classRangeLabel, isFiltered, type ViewState } from "../../lib/risk";

/** Picks a range of the map measure's five classes; places outside it fade on the map and leave the table. */
export default function ClassFilter({ view, onChange }: { view: ViewState; onChange: (change: Partial<ViewState>) => void }) {
  const id = useId();
  const labels = classLabels(view.metric);
  const filtered = isFiltered(view);
  return (
    <div className="control-field class-filter" role="group" aria-labelledby={`${id}-label`}>
      <div className="field-label-row">
        <span id={`${id}-label`} className="field-label">Show classes</span>
        <FieldHelp label="Show classes">
          Drag the handles to highlight a range of the map measure’s five classes. Places outside it fade on
          the map and are left out of the table. Changing the map measure shows all classes again.
        </FieldHelp>
        {filtered && (
          <button type="button" className="class-filter-reset" onClick={() => onChange({ classes: ALL_CLASSES })}>
            Show all
          </button>
        )}
      </div>
      <Slider
        min={0}
        max={4}
        step={1}
        minStepsBetweenThumbs={0}
        value={view.classes}
        onValueChange={(v) => onChange({ classes: [v[0] ?? 0, v[1] ?? 4] })}
        aria-label={`Classes shown: ${classRangeLabel(view)}`}
        className="class-filter-slider"
      />
      <ol className="class-filter-ticks" aria-hidden="true">
        {labels.map((label, i) => (
          <li key={label} data-active={i >= view.classes[0] && i <= view.classes[1]}>{label}</li>
        ))}
      </ol>
    </div>
  );
}
