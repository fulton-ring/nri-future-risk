import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";
import { Window } from "happy-dom";

register(`data:text/javascript,${encodeURIComponent("export const load = (url, context, next) => url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context);")}`);

const dom = new Window({ url: "http://localhost/" });
for (const key of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Node", "Event", "KeyboardEvent", "MouseEvent", "FocusEvent", "getComputedStyle"] as const)
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom : dom[key as keyof Window] });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LocationAutocomplete } = await import("../src/shared/location-search/LocationAutocomplete.tsx");
type Picked = import("../src/shared/location-search/LocationAutocomplete.tsx").SearchResult;

const census: Record<string, string[]> = {};
const censusQueries: string[] = [];
const point = (address: string) => ({ x: -87.9 - [...address].reduce((sum, c) => sum + c.charCodeAt(0), 0) / 1e5, y: 42.3 });
const appendChild = document.head.appendChild.bind(document.head);
document.head.appendChild = ((node: HTMLScriptElement) => {
  if (!node.src?.includes("geocoding.geo.census.gov")) return appendChild(node);
  const url = new URL(node.src);
  const address = url.searchParams.get("address")!;
  censusQueries.push(address);
  const callbacks = window as unknown as Record<string, (payload: unknown) => void>;
  setTimeout(() => callbacks[url.searchParams.get("callback")!]?.({
    result: { addressMatches: (census[address] ?? []).map((matchedAddress) => ({ matchedAddress, coordinates: point(matchedAddress) })) },
  }), 20);
  return node;
}) as typeof document.head.appendChild;

process.env.VITE_GEOAPIFY_KEY = "test-key";
const geoapifyCoordinates: [number, number] = [-87.9122129, 42.3473481];
const street = (street: string, city: string, state_code: string, postcode: string) => ({
  result_type: "street", street, city, state_code, postcode, lon: geoapifyCoordinates[0], lat: geoapifyCoordinates[1],
});
let geoapify: (text: string, signal: AbortSignal) => Promise<unknown> = async () => ({ results: [] });
const geoapifyQueries: string[] = [];
globalThis.fetch = (async (input: URL, init?: RequestInit) => {
  const text = new URL(input).searchParams.get("text")!;
  geoapifyQueries.push(text);
  return Response.json(await geoapify(text, init!.signal!));
}) as typeof fetch;

const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
async function mount(localResults?: (query: string) => Picked[], places = false) {
  const picked: Picked[] = [];
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(LocationAutocomplete, { onSelect: (place) => void picked.push(place), localResults, places })));
  const input = container.querySelector("input")!;
  return {
    picked,
    input,
    options: () => [...container.querySelectorAll("[role=option]")].map((option) => option.querySelector("strong")!.textContent),
    status: () => container.querySelector("[role=status]")?.textContent ?? "",
    click: async (label: string) => {
      const option = [...container.querySelectorAll("[role=option]")].find((item) => item.querySelector("strong")!.textContent === label);
      await act(async () => option!.querySelector("button")!.click());
      await wait(100);
    },
    key: async (key: string) => {
      await act(async () => input.dispatchEvent(new dom.KeyboardEvent("keydown", { key, bubbles: true }) as unknown as Event));
    },
    type: async (value: string) => {
      await act(async () => {
        input.focus();
        Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
      });
      await wait(450);
    },
    unmount: () => act(async () => root.unmount()),
  };
}

test("Census matches come first, then Geoapify suggestions for the full typed text", async () => {
  census["4318 Eastwood ave gurnee"] = ["4318 EASTWOOD AVE, GURNEE, IL, 60031"];
  geoapify = async () => ({ results: [street("Eastwood Avenue", "Gurnee", "IL", "60031"), street("West Eastwood Avenue", "Gurnee", "IL", "60031")] });
  const view = await mount((query) => query.includes("gurnee") ? [{ id: "county:17097", label: "Lake", detail: "IL", coordinates: [-88, 42.3], kind: "place", source: "Census", areaId: "17097" }] : []);
  await view.type("4318 Eastwood ave gurnee");
  assert.deepEqual(view.options(), ["Lake", "4318 EASTWOOD AVE", "4318 Eastwood Avenue", "4318 West Eastwood Avenue"]);
  assert.equal(geoapifyQueries.at(-1), "4318 Eastwood ave gurnee");
  assert.equal(view.picked.length, 0);
  await view.unmount();
});

test("choosing a completion keeps the typed house number and auto-selects the single Census match, never the suggestion's point", async () => {
  census["4318 Eastwood Avenue, Gurnee, IL 60031"] = ["4318 EASTWOOD AVE, GURNEE, IL, 60031"];
  geoapify = async () => ({ results: [street("Eastwood Avenue", "Gurnee", "IL", "60031")] });
  const view = await mount();
  await view.type("4318 Eastwood");
  assert.deepEqual(view.options(), ["4318 Eastwood Avenue"]);
  assert.match(view.status(), /Choose an address/);
  await view.key("ArrowDown");
  await view.key("Enter");
  await wait(100);
  assert.equal(censusQueries.at(-1), "4318 Eastwood Avenue, Gurnee, IL 60031");
  assert.equal(view.picked.length, 1);
  assert.equal(view.picked[0]?.source, "Census");
  assert.equal(view.picked[0]?.label, "4318 EASTWOOD AVE");
  assert.deepEqual(view.picked[0]?.coordinates, [point("4318 EASTWOOD AVE, GURNEE, IL, 60031").x, 42.3]);
  assert.notDeepEqual(view.picked[0]?.coordinates, geoapifyCoordinates);
  assert.equal(view.input.value, "4318 EASTWOOD AVE");
  await view.unmount();
});

test("a completion with several Census matches lists them; with none it asks for a full address", async () => {
  census["100 Main Street, Springfield, MA 01105"] = ["100 MAIN ST, SPRINGFIELD, MA, 01105", "100 MAIN ST, SPRINGFIELD, MA, 01151"];
  geoapify = async () => ({ results: [street("Main Street", "Springfield", "MA", "01105"), street("Elm Street", "Nowhere", "OH", "")] });
  const view = await mount();
  await view.type("100 Main Spring");
  await view.click("100 Main Street");
  assert.equal(view.input.value, "100 Main Street, Springfield, MA 01105");
  assert.deepEqual(view.options(), ["100 MAIN ST", "100 MAIN ST"]);
  assert.equal(view.picked.length, 0);

  await view.type("100 Main Spring");
  await view.click("100 Elm Street");
  assert.equal(view.input.value, "100 Elm Street, Nowhere, OH");
  assert.deepEqual(view.options(), []);
  assert.match(view.status(), /full street address/);
  assert.equal(view.picked.length, 0);
  await view.unmount();
});

test("suggestion failures and stalls never hold back Census results", async () => {
  census["562 Wilson Ave Brooklyn"] = ["562 WILSON AVE, BROOKLYN, NY, 11207"];
  geoapify = async () => { throw new Error("Geoapify is down"); };
  const view = await mount();
  await view.type("562 Wilson Ave Brooklyn");
  assert.deepEqual(view.options(), ["562 WILSON AVE"]);
  assert.equal(view.status(), "");

  census["562 Wilson Avenue Brooklyn"] = ["562 WILSON AVE, BROOKLYN, NY, 11207"];
  geoapify = (_q, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  await view.type("562 Wilson Avenue Brooklyn");
  assert.deepEqual(view.options(), ["562 WILSON AVE"]);
  await view.click("562 WILSON AVE");
  assert.equal(view.picked.length, 1);
  assert.equal(view.picked[0]?.source, "Census");
  await view.unmount();
});

test("with places, cities and neighborhoods are offered and keep their own point", async () => {
  geoapify = async () => ({ results: [{ result_type: "city", address_line1: "Napa, CA", name: "Napa", city: "Napa", state_code: "CA", lon: -122.2855, lat: 38.2971 }] });
  const plain = await mount();
  await plain.type("Napa");
  assert.deepEqual(plain.options(), []);
  await plain.unmount();
  const view = await mount(undefined, true);
  await view.type("Napa");
  assert.deepEqual(view.options(), ["Napa"]);
  await view.click("Napa");
  assert.equal(view.picked.length, 1);
  assert.equal(view.picked[0]?.kind, "place");
  assert.deepEqual(view.picked[0]?.coordinates, [-122.2855, 38.2971]);
  await view.unmount();
});

test("a local county hides Geoapify's copy of the same county", async () => {
  geoapify = async () => ({ results: [{ result_type: "county", address_line1: "Boulder County, CO", name: "Boulder County", state_code: "CO", lon: -105.3, lat: 40.1 }, { result_type: "city", address_line1: "Boulder, CO", name: "Boulder", city: "Boulder", state_code: "CO", lon: -105.27, lat: 40.01 }] });
  const view = await mount(() => [{ id: "county:08013", label: "Boulder County", detail: "CO", coordinates: [-105.4, 40.1], kind: "place", source: "Census", areaId: "08013" }], true);
  await view.type("Boulder");
  assert.deepEqual(view.options(), ["Boulder County", "Boulder"]);
  await view.unmount();
});
