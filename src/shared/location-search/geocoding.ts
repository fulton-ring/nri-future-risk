/** Addresses stay out of app URLs and persistent storage. */
export type PlaceResult = {
  id: string;
  label: string;
  detail: string;
  coordinates: [number, number];
  bounds?: [number, number, number, number];
  kind: "address" | "place";
  source: "Census";
};

/** Photon only completes the typed text; it never carries a point, so Census decides the location. */
export type AddressCompletion = {
  id: string;
  label: string;
  detail: string;
  text: string;
  source: "Photon";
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

const stateCodes = new Map(
  "Alabama AL|Alaska AK|Arizona AZ|Arkansas AR|California CA|Colorado CO|Connecticut CT|Delaware DE|District of Columbia DC|Florida FL|Georgia GA|Hawaii HI|Idaho ID|Illinois IL|Indiana IN|Iowa IA|Kansas KS|Kentucky KY|Louisiana LA|Maine ME|Maryland MD|Massachusetts MA|Michigan MI|Minnesota MN|Mississippi MS|Missouri MO|Montana MT|Nebraska NE|Nevada NV|New Hampshire NH|New Jersey NJ|New Mexico NM|New York NY|North Carolina NC|North Dakota ND|Ohio OH|Oklahoma OK|Oregon OR|Pennsylvania PA|Rhode Island RI|South Carolina SC|South Dakota SD|Tennessee TN|Texas TX|Utah UT|Vermont VT|Virginia VA|Washington WA|West Virginia WV|Wisconsin WI|Wyoming WY|Puerto Rico PR|Guam GU|American Samoa AS|Northern Mariana Islands MP|United States Virgin Islands VI"
    .split("|")
    .map((entry): [string, string] => [entry.slice(0, -3).toLowerCase(), entry.slice(-2)]),
);
const usCountries = new Set(["US", "PR", "GU", "AS", "MP", "VI"]);

/** Separate the typed house number and unit, which Photon cannot match, from the street text. */
export function splitAddress(query: string): { number: string; unit: string; street: string } {
  let street = query.trim().replace(/\s+/g, " ");
  const unit =
    street.match(/(?:^|[\s,])((?:apt|apartment|unit|suite|ste|#)\.?\s*#?\s*(?:[a-z]?\d[a-z\d-]*|[a-z]))(?=[\s,]|$)/i)?.[1] ?? "";
  if (unit) street = street.replace(unit, " ").replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();
  const number = street.match(/^(\d+[a-z]?(?:-\d+)?|[nsew]\d+[nsew]\d+)\s+\S/i)?.[1] ?? "";
  if (number) street = street.slice(number.length).trim();
  return { number, unit, street: street.replace(/^,\s*/, "") };
}

export function parsePhotonCompletions(payload: unknown, query: string): AddressCompletion[] {
  const features = record(payload).features;
  if (!Array.isArray(features)) return [];
  const { number, unit } = splitAddress(query);
  const seen = new Set<string>();
  return features.flatMap((value): AddressCompletion[] => {
    const p = record(record(value).properties);
    const street = text(p.street) || (text(p.type) === "street" ? text(p.name) : "");
    if (!street || !usCountries.has(text(p.countrycode).toUpperCase())) return [];
    const line = [number || text(p.housenumber), street, unit].filter(Boolean).join(" ");
    const city = text(p.city), state = text(p.state);
    const postcode = /^\d{5}(?:-\d{4})?$/.test(text(p.postcode)) ? text(p.postcode) : "";
    const full = [line, city, [stateCodes.get(state.toLowerCase()) ?? state, postcode].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", ");
    if (seen.has(full.toLowerCase())) return [];
    seen.add(full.toLowerCase());
    return [
      {
        id: `photon:${full.toLowerCase()}`,
        label: line,
        detail: [city, [state, postcode].filter(Boolean).join(" ")].filter(Boolean).join(", "),
        text: full,
        source: "Photon",
      },
    ];
  });
}

const completionCache = new Map<string, AddressCompletion[]>();

/** Street suggestions while typing. Callers treat failures as "no suggestions" so Census is never blocked. */
export async function suggestAddresses(
  query: string,
  signal?: AbortSignal,
): Promise<AddressCompletion[]> {
  checkAbort(signal);
  const { street } = splitAddress(query);
  if (street.length < 3) return [];
  const key = query.trim().toLowerCase();
  const cached = completionCache.get(key);
  if (cached) return cached;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = new URL("https://photon.komoot.io/api/");
    url.search = new URLSearchParams([
      ["q", street],
      ["limit", "8"],
      ["lang", "en"],
      ["bbox", "-180,-15,-64,72"],
      ["layer", "house"],
      ["layer", "street"],
    ]).toString();
    const response = await fetch(url, { signal: controller.signal, referrerPolicy: "no-referrer" });
    if (!response.ok) throw new Error("Street suggestions are unavailable.");
    const results = parsePhotonCompletions(await response.json(), query);
    checkAbort(signal);
    if (results.length) completionCache.set(key, results);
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
