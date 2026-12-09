import assert from "node:assert/strict";
import { test } from "node:test";
import { expression } from "@maplibre/maplibre-gl-style-spec";
import {
  ALL_CLASSES,
  classIndex,
  colorFor,
  fillOpacityExpression,
  FADED_OPACITY,
  isFiltered,
  metricClassExpression,
  metricField,
  palette,
  ratingNames,
  readState,
  scenarioKey,
  writeState,
  type Metric,
  type ViewState,
} from "../src/lib/risk.ts";

const evaluate = (spec: unknown, properties: Record<string, unknown>, state: Record<string, unknown> = {}) => {
  const compiled = expression.createExpression(spec, "layers[0].paint.fill-opacity");
  assert.equal(compiled.result, "success", JSON.stringify(compiled.value));
  return (compiled.value as { evaluate: (g: unknown, f: unknown, s: unknown) => unknown })
    .evaluate({ zoom: 5 }, { type: "Polygon", properties }, state);
};

test("the class range round-trips through the URL and rejects bad values", () => {
  assert.deepEqual(readState("?metric=loss").classes, ALL_CLASSES);
  assert.deepEqual(readState("?classes=3-4").classes, [3, 4]);
  assert.deepEqual(readState("?classes=2-2").classes, [2, 2]);
  for (const bad of ["4-1", "0-5", "x", "1-", ""]) assert.deepEqual(readState(`?classes=${bad}`).classes, ALL_CLASSES);
  assert.match(writeState(readState("?classes=3-4")), /classes=3-4/);
  assert.doesNotMatch(writeState(readState("?metric=loss")), /classes=/);
  assert.equal(isFiltered({ classes: [0, 4] }), false);
  assert.equal(isFiltered({ classes: [1, 4] }), true);
});

test("classIndex picks the same class the map colors", () => {
  for (const [i, name] of ratingNames.entries()) {
    assert.equal(classIndex(name, "loss"), i);
    assert.equal(colorFor(name, "loss"), palette[i]);
  }
  for (const [value, cls] of [[0.9, 0], [1, 0], [1.2, 1], [1.5, 1], [1.7, 2], [2, 2], [3, 3], [4, 3], [6, 4]] as const) {
    assert.equal(classIndex(value, "multiplier"), cls);
    assert.equal(colorFor(value, "multiplier"), palette[cls]);
  }
  for (const status of [null, "No Rating", "Not Applicable", "Insufficient Data", "No Expected Annual Losses"])
    assert.equal(classIndex(status, "loss"), -1);
});

test("the map's class expression agrees with classIndex", () => {
  for (const metric of ["loss", "risk", "multiplier"] as Metric[]) {
    const view = readState(`?metric=${metric}&period=mid`);
    const field = metricField(view);
    const samples: unknown[] = metric === "multiplier" ? [0.9, 1, 1.2, 1.5, 2, 3, 4, 6, null] : [...ratingNames, "No Rating", "Not Applicable", null];
    for (const value of samples) {
      const properties = value === null ? {} : { [field]: value };
      assert.equal(evaluate(metricClassExpression(view), properties), classIndex(value as never, metric), `${metric} ${value}`);
    }
    if (metric === "multiplier") {
      const unrated = { [field]: 2, [`${scenarioKey(view)}_DELTAR`]: "No Rating" };
      assert.equal(evaluate(metricClassExpression(view), unrated), -1);
    }
  }
});

test("places outside the range fade; hover still dims places inside it", () => {
  const view: ViewState = { ...readState("?metric=loss&period=mid&opacity=0.7"), classes: [3, 4] };
  const field = metricField(view);
  assert.equal(evaluate(fillOpacityExpression(view), { [field]: "Very High" }), 0.7);
  assert.equal(evaluate(fillOpacityExpression(view), { [field]: "Relatively Low" }), FADED_OPACITY);
  assert.equal(evaluate(fillOpacityExpression(view), { [field]: "No Rating" }), FADED_OPACITY);
  const all = { ...view, classes: ALL_CLASSES };
  assert.equal(evaluate(fillOpacityExpression(all), { [field]: "Relatively Low" }), 0.7);
});
