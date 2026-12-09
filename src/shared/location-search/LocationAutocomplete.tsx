import { useEffect, useId, useRef, useState } from "react";
import { searchPlaces, suggestLocations, type AddressCompletion, type PlaceResult } from "./geocoding";
import "./autocomplete.css";

export type SearchResult = PlaceResult & { areaId?: string };
type Option = { place: SearchResult } | { completion: AddressCompletion };
const fullAddress = "Enter a full street address, city and state.";
const placeOrAddress = "Enter a street address, neighborhood or city.";

export function LocationAutocomplete({
  onSelect,
  localResults,
  places = false,
  label = "Street address or county",
  placeholder = label,
  autoFocus,
}: {
  onSelect: (place: SearchResult, signal: AbortSignal) => void | Promise<void>;
  localResults?: (query: string) => SearchResult[];
  /** Also offer cities and neighborhoods, located at the suggestion's own point. */
  places?: boolean;
  label?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<SearchResult[]>([]);
  const [completions, setCompletions] = useState<AddressCompletion[]>([]);
  const [placeMatches, setPlaceMatches] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const local = localResults?.(query) ?? [];
  // A county from the local list beats Geoapify's copy of the same county.
  const localKeys = new Set(local.map((p) => `${p.label}|${p.detail}`.toLowerCase()));
  const options: Option[] = [
    ...[...local, ...remote, ...placeMatches.filter((p) => !localKeys.has(`${p.label}|${p.detail}`.toLowerCase()))].map((place) => ({ place })),
    ...completions.map((completion) => ({ completion })),
  ];
  useEffect(() => () => {
    clearTimeout(timer.current);
    request.current?.abort();
  }, []);

  const cancel = () => {
    clearTimeout(timer.current);
    request.current?.abort();
  };
  const search = async (value: string, completing = false) => {
    cancel();
    if (value.trim().length < 3) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setOpen(true);
    setMessage("");
    const suggested = completing
      ? Promise.resolve({ addresses: [], places: [] })
      : suggestLocations(value, controller.signal).catch(() => ({ addresses: [], places: [] }));
    void suggested.then((found) => {
      if (controller.signal.aborted || completing) return;
      setCompletions(found.addresses);
      setPlaceMatches(places ? found.places : []);
      setActive(-1);
    });
    try {
      const matches = await searchPlaces(value, controller.signal);
      if (controller.signal.aborted) return;
      if (completing && matches.length === 1 && matches[0]) return void select(matches[0]);
      setRemote(matches);
      setActive(-1);
      // Place names only matter for name queries; an address query shows Census results now and
      // Geoapify's address suggestions whenever they arrive.
      const nearby = places && !/^\s*\d/.test(value) ? (await suggested).places : [];
      if (controller.signal.aborted) return;
      if (!matches.length && !nearby.length && !localResults?.(value).length)
        setMessage(completing ? "No exact address found. Enter a full street address with house number, city and state." : places ? placeOrAddress : fullAddress);
    } catch {
      if (!controller.signal.aborted)
        setMessage("Location search is unavailable. Please try again.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const select = async (place: SearchResult) => {
    cancel();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setOpen(false);
    setQuery(place.label);
    setMessage("");
    try {
      await onSelect(place, controller.signal);
    } catch {
      if (!controller.signal.aborted)
        setMessage("Could not select this location. Please try again.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const complete = (completion: AddressCompletion) => {
    setQuery(completion.text);
    setRemote([]);
    setPlaceMatches([]);
    setCompletions([]);
    setActive(-1);
    void search(completion.text, true);
  };
  const choose = (option: Option) =>
    "place" in option ? void select(option.place) : complete(option.completion);
  const status = busy ? "Finding location…" : (message === fullAddress || message === placeOrAddress) && completions.length ? "Choose an address below." : message;
  const expanded = open && query.trim().length >= 3;
  return (
    <div className="location-autocomplete" onBlur={(e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) {
        clearTimeout(timer.current);
        setBusy(false);
        setOpen(false);
      }
    }}>
      <input
        aria-label={label}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={`${id}-results`}
        aria-activedescendant={expanded && options[active] ? `${id}-${active}` : undefined}
        value={query}
        onFocus={() => {
          if (query.trim().length >= 3 && !remote.length && !placeMatches.length && !completions.length) void search(query);
          else setOpen(true);
        }}
        onChange={(e) => {
          const value = e.target.value;
          cancel();
          setQuery(value);
          setRemote([]);
          setPlaceMatches([]);
          setCompletions([]);
          setActive(-1);
          setMessage("");
          setOpen(true);
          setBusy(value.trim().length >= 3);
          if (value.trim().length >= 3)
            timer.current = setTimeout(() => void search(value), 350);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            cancel();
            setBusy(false);
            setOpen(false);
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            setActive((n) => Math.max(-1, Math.min(options.length - 1, n + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const option = expanded ? options[active] : undefined;
            if (option) choose(option);
            else void search(query);
          }
        }}
      />
      {expanded && (
        <div className="location-options">
          <ul id={`${id}-results`} role="listbox" aria-label="Matching locations" aria-busy={busy}>
            {options.map((option, i) => {
              const item = "place" in option ? option.place : option.completion;
              return (
                <li key={item.id} id={`${id}-${i}`} role="option" aria-selected={i === active} className={"completion" in option ? "location-completion" : undefined}>
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => choose(option)}>
                    <strong>{item.label}</strong>
                    <small>{item.detail}</small>
                  </button>
                </li>
              );
            })}
          </ul>
          <p role="status">{status}</p>
          {!!(remote.length || placeMatches.length || completions.length) && (
            <small className="location-attribution">
              {!!remote.length && "Addresses: US Census Bureau. "}
              {!!(placeMatches.length || completions.length) && <>Suggestions: <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">Powered by Geoapify</a>, <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a> contributors</>}
            </small>
          )}
        </div>
      )}
      {!expanded && message && <p role="status">{message}</p>}
    </div>
  );
}
