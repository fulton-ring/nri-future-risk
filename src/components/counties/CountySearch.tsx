import { release } from "../../data/releases";
import type { County } from "../../lib/risk";
import { localPlaces } from "../../lib/location-search";
import { resolvePlaceArea, type PlaceResult } from "../../clients/geocoding";
import { LocationAutocomplete, type SearchResult } from "../../shared/location-search/LocationAutocomplete";

export default function CountySearch({
  counties,
  onLocate,
}: {
  counties: County[];
  onLocate: (place: PlaceResult, areaId?: string) => void;
}) {
  const select = async (place: SearchResult, signal: AbortSignal) => {
    let areaId = place.areaId;
    if (place.kind === "address") {
      try {
        const found = await resolvePlaceArea(
          place,
          release.baseline,
          release.geography ?? "counties",
          signal,
        );
        areaId = found && counties.some((c) => c.id === found) ? found : undefined;
      } catch {
        if (signal.aborted) return;
      }
    }
    if (!signal.aborted) onLocate(place, areaId);
  };
  return <div className="county-search"><LocationAutocomplete localResults={(query) => localPlaces(counties, query)} onSelect={select} /></div>;
}
