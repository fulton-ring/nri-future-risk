import { isStateQuery } from "./counties";

/** Addresses stay out of app URLs and persistent storage. */
export type PlaceResult = {
  id: string;
  label: string;
  detail: string;
  coordinates: [number, number];
  bounds?: [number, number, number, number];
  kind: "address" | "place";
  source: "Census" | "Geoapify";
};

/** A street suggestion only completes the typed text; Census decides the address's point. */
export type AddressCompletion = {
  id: string;
  label: string;
  detail: string;
  text: string;
  source: "Geoapify";
};

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue =>
  value !== null && typeof value === "object" ? (value as RecordValue) : {};
const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";
const states = new Set(
  "01 02 04 05 06 08 09 10 11 12 13 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 44 45 46 47 48 49 50 51 53 54 55 56 60 66 69 72 78".split(
    " ",
  ),
);

function coordinates(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [x, y] = value;
  return typeof x === "number" &&
    typeof y === "number" &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Math.abs(x) <= 180 &&
    Math.abs(y) <= 90
    ? [x, y]
    : null;
}

export function parseCensusAddresses(payload: unknown): PlaceResult[] {
  const matches = record(record(payload).result).addressMatches;
  if (!Array.isArray(matches)) return [];
  return matches.flatMap((value): PlaceResult[] => {
    const match = record(value),
      c = record(match.coordinates);
    const point = coordinates([c.x, c.y]),
      address = text(match.matchedAddress);
    if (!point || !address) return [];
    const [label = "", ...rest] = address.split(",").map((part) => part.trim());
    return [
      {
        id: `census:${point.join(",")}`,
        label,
        detail: rest.join(", "),
        coordinates: point,
        kind: "address",
        source: "Census",
      },
    ];
  });
}

export function censusVintage(baseline: string): string {
  return /(?:^|\b)v?1\.20(?:\b|$)/i.test(baseline)
    ? "ACS2024_Current"
    : "Census2020_Current";
}

/** Refuse ambiguous boundaries; callers separately verify membership in their selected dataset. */
export function parseCensusArea(
  payload: unknown,
  geography: "counties" | "tracts" = "tracts",
): string | null {
  const geographies = record(record(record(payload).result).geographies);
  const layers: [string, number][] =
    geography === "counties"
      ? [
          ["Counties", 5],
          ["Census Tracts", 11],
          ["Census Block Groups", 12],
        ]
      : [
          ["Census Tracts", 11],
          ["Census Block Groups", 12],
        ];
  for (const [name, length] of layers) {
    const rows = geographies[name];
    if (!Array.isArray(rows) || !rows.length) continue;
    const ids: string[] = [];
    for (const value of rows) {
      const row = record(value),
        id = text(row.GEOID);
      if (
        !new RegExp(`^\\d{${length}}$`).test(id) ||
        !states.has(id.slice(0, 2)) ||
        id.slice(2, 5) === "000"
      )
        return null;
      if (
        ["STATE", "COUNTY", ...(length >= 11 ? ["TRACT"] : [])].some(
          (field) =>
            row[field] !== undefined &&
            text(row[field]) !==
              (field === "STATE"
                ? id.slice(0, 2)
                : field === "COUNTY"
                  ? id.slice(2, 5)
                  : id.slice(5, 11)),
        )
      )
        return null;
      ids.push(id.slice(0, geography === "counties" ? 5 : 11));
    }
    return new Set(ids).size === 1 ? ids[0] ?? null : null;
  }
  return null;
}

const censusBase = "https://geocoding.geo.census.gov/geocoder/";
let callbackSequence = 0;

function abortError() {
  return new DOMException("Location search cancelled", "AbortError");
}
function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

/** Census explicitly supports JSONP, while its JSON endpoint has no browser CORS. */
function censusRequest(
  path: string,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<unknown> {
  checkAbort(signal);
  return new Promise((resolve, reject) => {
    const callback = `__nriGeocoder${Date.now()}_${++callbackSequence}`;
    const callbacks = window as unknown as Record<string, unknown>;
    const script = document.createElement("script");
    const url = new URL(path, censusBase);
    url.search = new URLSearchParams({
      ...params,
      format: "jsonp",
      callback,
    }).toString();
    script.src = url.href;
    script.referrerPolicy = "no-referrer";
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      script.remove();
      delete callbacks[callback];
    };
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onAbort = () => fail(abortError());
    const timer = setTimeout(
      () => fail(new Error("Location service timed out. Please try again.")),
      10000,
    );
    callbacks[callback] = (payload: unknown) => {
      cleanup();
      resolve(payload);
    };
    script.onerror = () =>
      fail(new Error("Location service is unavailable. Please try again."));
    signal?.addEventListener("abort", onAbort, { once: true });
    document.head.appendChild(script);
  });
}

// Repeat queries (backspacing, retyping) are answered without the network.
const searchCache = new Map<string, PlaceResult[]>();

export async function searchPlaces(
  query: string,
  signal?: AbortSignal,
): Promise<PlaceResult[]> {
  checkAbort(signal);
  const trimmed = query.trim();
  if (trimmed.length < 3) return [];
  const key = trimmed.toLowerCase();
  const cached = searchCache.get(key);
  if (cached) return cached;
  const payload = await censusRequest(
    "locations/onelineaddress",
    { address: trimmed, benchmark: "Public_AR_Current" },
    signal,
  );
  checkAbort(signal);
  const results = parseCensusAddresses(payload);
  if (results.length) searchCache.set(key, results);
  return results;
}

const usCountries = "us,pr,gu,as,mp,vi";

/** Separate the typed house number and unit from the street text. */
export function splitAddress(query: string): { number: string; unit: string; street: string } {
  let street = query.trim().replace(/\s+/g, " ");
  const unit =
    street.match(/(?:^|[\s,])((?:apt|apartment|unit|suite|ste|#)\.?\s*#?\s*(?:[a-z]?\d[a-z\d-]*|[a-z]))(?=[\s,]|$)/i)?.[1] ?? "";
  if (unit) street = street.replace(unit, " ").replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();
  const number = street.match(/^(\d+[a-z]?(?:-\d+)?|[nsew]\d+[nsew]\d+)\s+\S/i)?.[1] ?? "";
  if (number) street = street.slice(number.length).trim();
  return { number, unit, street: street.replace(/^,\s*/, "") };
}

export type Suggestions = { addresses: AddressCompletion[]; places: PlaceResult[] };

/** Geoapify result types offered as places; amenities (cemeteries, parks) and postcodes are left out. */
const placeTypes = new Set(["city", "suburb", "district", "county"]);

export function parseGeoapifySuggestions(payload: unknown, query: string): Suggestions {
  const results = record(payload).results;
  if (!Array.isArray(results)) return { addresses: [], places: [] };
  const { number, unit } = splitAddress(query);
  // "California" should not offer the towns of California, MO and California, PA.
  const stateName = isStateQuery(query) ? query.trim().toLowerCase().replace(/\s+/g, " ") : "";
  const addresses: AddressCompletion[] = [], places: PlaceResult[] = [];
  const seen = new Set<string>();
  for (const value of results) {
    const r = record(value), type = text(r.result_type);
    const city = text(r.city), state = text(r.state_code).toUpperCase();
    const postcode = /^\d{5}(?:-\d{4})?$/.test(text(r.postcode)) ? text(r.postcode) : "";
    if (type === "building" || type === "street") {
      const street = text(r.street);
      if (!street) continue;
      const line = [type === "building" ? text(r.housenumber) || number : number, street, unit].filter(Boolean).join(" ");
      const full = [line, city, [state, postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
      if (seen.has(full.toLowerCase())) continue;
      seen.add(full.toLowerCase());
      addresses.push({
        id: `geoapify:${full.toLowerCase()}`,
        label: line,
        detail: [city, [state, postcode].filter(Boolean).join(" ")].filter(Boolean).join(", "),
        text: full,
        source: "Geoapify",
      });
    } else if (placeTypes.has(type)) {
      const point = coordinates([r.lon, r.lat]);
      const label = text(r.address_line1).replace(new RegExp(`, ${state}$`), "") || text(r.name);
      if (!point || !label || label.toLowerCase() === stateName) continue;
      const detail = [city !== label ? city : "", state].filter(Boolean).join(", ");
      const key = `${label}|${detail}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const b = record(r.bbox);
      const bounds = [b.lon1, b.lat1, b.lon2, b.lat2].every((v) => typeof v === "number" && Number.isFinite(v))
        ? ([b.lon1, b.lat1, b.lon2, b.lat2] as [number, number, number, number])
        : undefined;
      places.push({ id: `geoapify:${point.join(",")}`, label, detail, coordinates: point, ...(bounds && { bounds }), kind: "place", source: "Geoapify" });
    }
  }
  return { addresses, places };
}

/**
 * Geoapify browser key, shared by the map and the report. It ships in the page either way and is
 * restricted in Geoapify to the apps' origins (live sites, previews, localhost), so it lives here
 * rather than in each app's build settings, where one missing setting silently disabled suggestions.
 * VITE_GEOAPIFY_KEY overrides it; "off" disables suggestions (tests). Empty means the default.
 */
export const GEOAPIFY_BROWSER_KEY = "40c6da64e34a48c297b116a9efb9705f";
export const geoapifyKey = (): string => {
  const override =
    (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_GEOAPIFY_KEY ||
    (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITE_GEOAPIFY_KEY ||
    "";
  return override === "off" ? "" : override || GEOAPIFY_BROWSER_KEY;
};

const suggestionCache = new Map<string, Suggestions>();

/** Suggestions while typing. Callers treat failures as "no suggestions" so Census is never blocked. */
export async function suggestLocations(query: string, signal?: AbortSignal): Promise<Suggestions> {
  checkAbort(signal);
  const key = geoapifyKey(), trimmed = query.trim();
  if (!key || trimmed.length < 3) return { addresses: [], places: [] };
  const cacheKey = trimmed.toLowerCase();
  const cached = suggestionCache.get(cacheKey);
  if (cached) return cached;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  // Geoapify takes 4–5 s for house-numbered addresses; names return in under 2 s.
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const url = new URL("https://api.geoapify.com/v1/geocode/autocomplete");
    url.search = new URLSearchParams({ text: trimmed, filter: `countrycode:${usCountries}`, limit: "8", lang: "en", format: "json", apiKey: key }).toString();
    const response = await fetch(url, { signal: controller.signal, referrerPolicy: "strict-origin" });
    if (!response.ok) throw new Error("Location suggestions are unavailable.");
    const results = parseGeoapifySuggestions(await response.json(), query);
    checkAbort(signal);
    if (results.addresses.length || results.places.length) suggestionCache.set(cacheKey, results);
    return results;
  } catch (error) {
    checkAbort(signal);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function resolvePlaceArea(
  place: PlaceResult,
  baseline: string,
  geography: "counties" | "tracts" = "tracts",
  signal?: AbortSignal,
): Promise<string | null> {
  checkAbort(signal);
  const point = coordinates(place.coordinates);
  if (!point) return null;
  const payload = await censusRequest(
    "geographies/coordinates",
    {
      x: String(point[0]),
      y: String(point[1]),
      benchmark: "Public_AR_Current",
      vintage: censusVintage(baseline),
      layers: "Census Tracts,Counties",
    },
    signal,
  );
  checkAbort(signal);
  return parseCensusArea(payload, geography);
}
