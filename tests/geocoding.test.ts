import assert from "node:assert/strict";
import { test } from "node:test";
import {
  censusVintage,
  parseCensusAddresses,
  parseCensusArea,
  parseGeoapifySuggestions,
  searchPlaces,
  splitAddress,
  suggestLocations,
} from "../src/clients/geocoding";

const census = (geographies: unknown) => ({ result: { geographies } });

test("Census parses address matches defensively", () => {
  const results = parseCensusAddresses({
    result: {
      addressMatches: [
        {
          matchedAddress: "12 MAIN ST, CHICAGO, IL, 60601",
          coordinates: { x: -87.62, y: 41.87 },
        },
        { matchedAddress: "Bad", coordinates: { x: null, y: 41 } },
      ],
    },
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].source, "Census");
  assert.equal(results[0].kind, "address");
  assert.match(results[0].label, /12 MAIN ST/);
  assert.deepEqual(parseCensusAddresses({}), []);
});

test("Census selects native baseline vintage", () => {
  assert.equal(censusVintage("v1.20"), "ACS2024_Current");
  assert.equal(censusVintage("NRI v1.20"), "ACS2024_Current");
  assert.equal(censusVintage("v1.19"), "Census2020_Current");
});

test("Census prefers named exact layers, preserves leading zeros, and derives prefixes safely", () => {
  assert.equal(
    parseCensusArea(
      census({
        "Census Tracts": [{ GEOID: "09110535200" }],
        "Census Block Groups": [{ GEOID: "090010001001" }],
      }),
    ),
    "09110535200",
  );
  assert.equal(
    parseCensusArea(
      census({ "Census Block Groups": [{ GEOID: "170313204001" }] }),
    ),
    "17031320400",
  );
  assert.equal(
    parseCensusArea(census({ Counties: [{ GEOID: "09110" }] }), "counties"),
    "09110",
  );
  assert.equal(
    parseCensusArea(
      census({ "Census Tracts": [{ GEOID: "17031320400" }] }),
      "counties",
    ),
    "17031",
  );
  assert.equal(
    parseCensusArea(
      census({
        "Census Block Groups": [
          { GEOID: "170313204001" },
          { GEOID: "170313204002" },
        ],
      }),
    ),
    "17031320400",
  );
});

test("Census rejects ambiguous, malformed, contradictory and unsupported identifiers", () => {
  for (const geographies of [
    { "Census Tracts": [{ GEOID: "17031320400" }, { GEOID: "17031320500" }] },
    { "Census Tracts": [{ GEOID: "17031320400suffix" }] },
    { "Census Tracts": [{ GEOID: 17031320400 }] },
    { "Census Tracts": [{ GEOID: "99031320400" }] },
    { "Census Tracts": [{ GEOID: "17000320400" }] },
    { "Census Tracts": [{ GEOID: "17031320400", COUNTY: "001" }] },
    { "Census Blocks": [{ GEOID: "170313204001001" }] },
  ])
    assert.equal(parseCensusArea(census(geographies)), null);
  assert.equal(parseCensusArea(null), null);
});

test("browser JSONP resolves named layers with the selected vintage and cleans up", async () => {
  const { resolvePlaceArea } = await import("../src/clients/geocoding");
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    "document",
  );
  const callbacks: Record<string, (payload: unknown) => void> = {};
  let removed = 0;
  const scripts: { src: string; remove: () => void }[] = [];
  Object.defineProperty(globalThis, "window", {
    value: callbacks,
    configurable: true,
  });
  Object.defineProperty(globalThis, "document", {
    value: {
      createElement: () => ({ src: "", remove: () => removed++ }),
      head: {
        appendChild: (script: { src: string; remove: () => void }) =>
          scripts.push(script),
      },
    },
    configurable: true,
  });
  const place = {
    id: "test",
    label: "Chicago",
    detail: "",
    coordinates: [-87.62, 41.87] as [number, number],
    kind: "address" as const,
    source: "Census" as const,
  };
  try {
    const pending = resolvePlaceArea(place, "v1.20");
    const url = new URL(scripts[0].src);
    assert.equal(url.searchParams.get("layers"), "Census Tracts,Counties");
    assert.equal(url.searchParams.get("vintage"), "ACS2024_Current");
    assert.equal(url.searchParams.get("format"), "jsonp");
    const callback = url.searchParams.get("callback")!;
    callbacks[callback](
      census({ "Census Tracts": [{ GEOID: "17031320400" }] }),
    );
    assert.equal(await pending, "17031320400");
    assert.equal(callbacks[callback], undefined);
    assert.equal(removed, 1);

    const controller = new AbortController();
    const aborted = resolvePlaceArea(
      place,
      "v1.19",
      "counties",
      controller.signal,
    );
    const abortCallback = new URL(scripts[1].src).searchParams.get("callback")!;
    const lateResponse = callbacks[abortCallback];
    controller.abort();
    await assert.rejects(aborted, { name: "AbortError" });
    assert.equal(callbacks[abortCallback], undefined);
    assert.equal(removed, 2);
    lateResponse(census({ Counties: [{ GEOID: "17031" }] }));
    assert.equal(Object.keys(callbacks).length, 0);
  } finally {
    if (previousWindow)
      Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (previousDocument)
      Object.defineProperty(globalThis, "document", previousDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("cancelled requests never start a network operation", async () => {
  const { searchPlaces, resolvePlaceArea } =
    await import("../src/clients/geocoding");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(searchPlaces("Chicago", controller.signal), {
    name: "AbortError",
  });
  await assert.rejects(
    resolvePlaceArea(
      {
        id: "test",
        label: "Chicago",
        detail: "",
        coordinates: [-87, 41],
        kind: "place",
        source: "Census",
      },
      "v1.20",
      "tracts",
      controller.signal,
    ),
    { name: "AbortError" },
  );
});

test("Census failures are errors, not cached empty results; requests time out cleanly", async (t) => {
  const callbacks: Record<string, (payload: unknown) => void> = {};
  const scripts: { src: string; onerror: () => void; remove: () => void }[] = [];
  let removed = 0;
  Object.defineProperty(globalThis, "window", { value: callbacks, configurable: true });
  Object.defineProperty(globalThis, "document", {
    value: {
      createElement: () => ({ src: "", remove: () => removed++ }),
      head: { appendChild: (script: (typeof scripts)[number]) => scripts.push(script) },
    },
    configurable: true,
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const pending = searchPlaces("4318 Eastwood Ave Gurnee Illinois");
  scripts[0].onerror();
  await assert.rejects(pending, /unavailable/);
  assert.equal(Object.keys(callbacks).length, 0);

  const retry = searchPlaces("4318 Eastwood Ave Gurnee Illinois");
  assert.equal(scripts.length, 2);
  const callback = new URL(scripts[1].src).searchParams.get("callback")!;
  callbacks[callback]({ result: { addressMatches: [{
    matchedAddress: "4318 EASTWOOD AVE, GURNEE, IL, 60031",
    coordinates: { x: -87.9111, y: 42.3474 },
  }] } });
  const matches = await retry;
  assert.equal(matches[0].label, "4318 EASTWOOD AVE");
  assert.deepEqual(await searchPlaces(" 4318 eastwood ave gurnee illinois "), matches);
  assert.equal(scripts.length, 2);

  t.mock.timers.enable({ apis: ["setTimeout"] });
  const timedOut = searchPlaces("999 Unknown St Chicago IL");
  const rejection = assert.rejects(timedOut, /timed out/);
  t.mock.timers.tick(10001);
  await rejection;
  assert.equal(Object.keys(callbacks).length, 0);
  assert.equal(removed, 3);
});

test("short address queries do not call any remote geocoder", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected request"); });
  assert.deepEqual(await searchPlaces(" W "), []);
  assert.deepEqual(await searchPlaces("43"), []);
  assert.equal(fetch.mock.callCount(), 0);
});

const geoapify = (properties: Record<string, unknown>) => ({ lat: 42.3473, lon: -87.9122, ...properties });

test("Geoapify address suggestions keep a typed house number and unit; Census still decides the point", () => {
  assert.deepEqual(splitAddress("4318 Eastwood ave gurnee"), { number: "4318", unit: "", street: "Eastwood ave gurnee" });
  assert.deepEqual(splitAddress("12B Main St Apt 4, Springfield"), { number: "12B", unit: "Apt 4", street: "Main St, Springfield" });
  assert.deepEqual(splitAddress("W156N8480 Pilgrim #2"), { number: "W156N8480", unit: "#2", street: "Pilgrim" });
  assert.deepEqual(splitAddress("1st Ave Ste Genevieve"), { number: "", unit: "", street: "1st Ave Ste Genevieve" });
  const building = geoapify({ result_type: "building", housenumber: "4318", street: "Eastwood Avenue", city: "Gurnee", state_code: "IL", postcode: "60031" });
  const { addresses: [completion] } = parseGeoapifySuggestions({ results: [building] }, "4318 Eastwood");
  assert.deepEqual(completion, {
    id: "geoapify:4318 eastwood avenue, gurnee, il 60031",
    label: "4318 Eastwood Avenue",
    detail: "Gurnee, IL 60031",
    text: "4318 Eastwood Avenue, Gurnee, IL 60031",
    source: "Geoapify",
  });
  assert.equal("coordinates" in completion, false);
  const street = geoapify({ result_type: "street", street: "Eastwood Avenue", city: "Gurnee", state_code: "IL", postcode: "60031;60048" });
  assert.deepEqual(
    parseGeoapifySuggestions({ results: [street, street, geoapify({ result_type: "amenity", name: "Eastwood Junior Academy" })] }, "4318 Eastwood Ave Unit 2B gur").addresses.map((a) => a.text),
    ["4318 Eastwood Avenue Unit 2B, Gurnee, IL"],
  );
  assert.deepEqual(parseGeoapifySuggestions(null, "4318 Eastwood"), { addresses: [], places: [] });
});

test("Geoapify cities and neighborhoods become places with their point and bounds; amenities are dropped", () => {
  const { places } = parseGeoapifySuggestions({ results: [
    geoapify({ result_type: "city", address_line1: "Napa, CA", name: "Napa", city: "Napa", state_code: "CA", lon: -122.2855, lat: 38.2971, bbox: { lon1: -122.35, lat1: 38.25, lon2: -122.24, lat2: 38.36 } }),
    geoapify({ result_type: "suburb", address_line1: "Brooklyn", name: "New York", city: "New York", state_code: "NY", lon: -73.95, lat: 40.65 }),
    geoapify({ result_type: "amenity", address_line1: "San Fernando Mission Catholic Cemetery", state_code: "CA" }),
    geoapify({ result_type: "city", address_line1: "Nowhere", state_code: "OH", lon: 200, lat: 40 }),
  ] }, "Napa");
  assert.deepEqual(places, [
    { id: "geoapify:-122.2855,38.2971", label: "Napa", detail: "CA", coordinates: [-122.2855, 38.2971], bounds: [-122.35, 38.25, -122.24, 38.36], kind: "place", source: "Geoapify" },
    { id: "geoapify:-73.95,40.65", label: "Brooklyn", detail: "New York, NY", coordinates: [-73.95, 40.65], kind: "place", source: "Geoapify" },
  ]);
});

test("the Geoapify key is built in, so no build setting can silently turn suggestions off", async (t) => {
  const { geoapifyKey, GEOAPIFY_BROWSER_KEY } = await import("../src/clients/geocoding");
  assert.match(GEOAPIFY_BROWSER_KEY, /^[0-9a-f]{32}$/);
  for (const value of [undefined, ""]) {
    if (value === undefined) delete process.env.VITE_GEOAPIFY_KEY; else process.env.VITE_GEOAPIFY_KEY = value;
    assert.equal(geoapifyKey(), GEOAPIFY_BROWSER_KEY);
  }
  process.env.VITE_GEOAPIFY_KEY = "override";
  assert.equal(geoapifyKey(), "override");
  process.env.VITE_GEOAPIFY_KEY = "off";
  assert.equal(geoapifyKey(), "");
  t.after(() => { delete process.env.VITE_GEOAPIFY_KEY; });
});

test("a state name does not offer same-named towns in other states", () => {
  const towns = ["MO", "PA"].map((state_code) => geoapify({ result_type: "city", address_line1: `California, ${state_code}`, name: "California", state_code }));
  assert.deepEqual(parseGeoapifySuggestions({ results: towns }, "California").places, []);
  assert.equal(parseGeoapifySuggestions({ results: towns }, "Californ").places.length, 2);
});

test("Geoapify is asked for US results with the full typed text; failures are errors, never cached", async (t) => {
  const urls: URL[] = [];
  let fail = true;
  process.env.VITE_GEOAPIFY_KEY = "test-key";
  t.after(() => { delete process.env.VITE_GEOAPIFY_KEY; });
  t.mock.method(globalThis, "fetch", async (input: URL) => {
    urls.push(new URL(input));
    if (fail) return new Response("busy", { status: 503 });
    return Response.json({ results: [geoapify({ result_type: "street", street: "Eastwood Avenue", city: "Gurnee", state_code: "IL", postcode: "60031" })] });
  });
  await assert.rejects(suggestLocations("4318 Eastwood Ave"), /unavailable/);
  fail = false;
  assert.equal((await suggestLocations("4318 Eastwood Ave")).addresses[0]?.text, "4318 Eastwood Avenue, Gurnee, IL 60031");
  assert.equal((await suggestLocations(" 4318 eastwood ave ")).addresses[0]?.text, "4318 Eastwood Avenue, Gurnee, IL 60031");
  assert.equal(urls.length, 2);
  assert.equal(urls[1].searchParams.get("text"), "4318 Eastwood Ave");
  assert.equal(urls[1].searchParams.get("filter"), "countrycode:us,pr,gu,as,mp,vi");
  assert.equal(urls[1].searchParams.get("apiKey"), "test-key");
  assert.deepEqual(await suggestLocations("43"), { addresses: [], places: [] });
  assert.equal(urls.length, 2);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(suggestLocations("4318 Eastwood Dr", controller.signal), { name: "AbortError" });
  process.env.VITE_GEOAPIFY_KEY = "off";
  assert.deepEqual(await suggestLocations("4318 Eastwood Blvd"), { addresses: [], places: [] });
  assert.equal(urls.length, 2);
});
