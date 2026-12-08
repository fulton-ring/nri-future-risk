import type { PlaceResult } from "./geocoding";

/** A county (5-digit FIPS) or census tract (11-digit) row; tract names are "Tract … · County". */
export type CountyEntry = { id: string; name: string; state: string; bounds: [number, number, number, number] };
export type LocalPlace = PlaceResult & { areaId?: string };

const stateList =
  "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming|PR Puerto Rico|VI Virgin Islands|GU Guam|MP Northern Mariana Islands|AS American Samoa";
export const stateNames: Record<string, string> = Object.fromEntries(stateList.split("|").map((s) => [s.slice(0, 2), s.slice(3)]));

const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/\b(county|parish|borough|planning region)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const stateQueries = new Set(Object.values(stateNames).map((name) => name.toLowerCase()));
/** True when the query is just a state's name, e.g. "California". */
export function isStateQuery(query: string): boolean {
  return stateQueries.has(query.trim().toLowerCase().replace(/\s+/g, " "));
}

/** "Napa County", "Orleans Parish", "Richmond city": the data stores bare names, so the FIPS code decides the suffix. */
export function countyLabel(fips: string, name: string, state: string): string {
  if (/\b(county|parish|borough|census area|municipality|planning region|city and borough)\b/i.test(name)) return name;
  if (["VA", "MD", "MO", "NV"].includes(state) && Number(fips.slice(2, 5)) >= 500) return /\bcity\b/i.test(name) ? name : `${name} city`;
  if (state === "DC") return name;
  if (state === "LA") return `${name} Parish`;
  if (state === "AK") return `${name} Borough`;
  if (state === "CT" && Number(fips.slice(2, 5)) >= 110) return `${name} Planning Region`;
  if (state === "PR") return `${name} Municipio`;
  return `${name} County`;
}

/** County matches from a loaded county or tract list, without a network request. */
export function matchCounties(counties: CountyEntry[], query: string): LocalPlace[] {
  const q = normalize(query);
  if (!q) return [];
  const explicit = query.match(/^\s*(?:fips\s*)?(\d{11})\s*$|^\s*fips\s*(\d{5})\s*$/i);
  if (explicit) return counties.filter((c) => c.id === (explicit[1] || explicit[2])).map((c) => asPlace(c, c.id));
  if (/^\d/.test(q)) return [];
  const tokens = q.split(" ");
  const groups = new Map<string, LocalPlace>();
  for (const c of counties) {
    const name = c.id.length === 11 ? c.name.split(" · ").slice(1).join(" · ") : c.name;
    if (!name || !tokens.every((t) => normalize(`${name} ${c.state} ${stateNames[c.state] ?? ""}`).split(" ").some((w) => w.startsWith(t))))
      continue;
    const key = c.id.slice(0, 5);
    const existing = groups.get(key);
    if (existing && c.id.length === 11) {
      const b = existing.bounds!;
      existing.bounds = [Math.min(b[0], c.bounds[0]), Math.min(b[1], c.bounds[1]), Math.max(b[2], c.bounds[2]), Math.max(b[3], c.bounds[3])];
    } else
      groups.set(key, { ...asPlace(c, c.id.length === 5 ? c.id : undefined), id: `county:${key}`, label: countyLabel(key, name, c.state) });
  }
  return [...groups.values()].slice(0, 6);
}

function asPlace(c: CountyEntry, areaId?: string): LocalPlace {
  return {
    id: c.id,
    label: c.name.replace(/\s*·\s*/g, ", "),
    detail: c.state,
    coordinates: [(c.bounds[0] + c.bounds[2]) / 2, (c.bounds[1] + c.bounds[3]) / 2],
    bounds: c.bounds,
    kind: "place",
    source: "Census",
    areaId,
  };
}
