import { useEffect, useId, useRef, useState } from "react";
import { searchPlaces, type PlaceResult } from "./geocoding";
import "./autocomplete.css";

export type SearchResult = PlaceResult & { areaId?: string };

export function LocationAutocomplete({
  onSelect,
  localResults,
  label = "Street address or county",
  placeholder = label,
  autoFocus,
}: {
  onSelect: (place: SearchResult, signal: AbortSignal) => void | Promise<void>;
  localResults?: (query: string) => SearchResult[];
  label?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const results = [...(localResults?.(query) ?? []), ...remote];
  useEffect(() => () => {
    clearTimeout(timer.current);
    request.current?.abort();
  }, []);

  const cancel = () => {
    clearTimeout(timer.current);
    request.current?.abort();
  };
  const search = async (value: string) => {
    cancel();
    if (value.trim().length < 3) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setOpen(true);
    setMessage("");
    try {
      const matches = await searchPlaces(value, controller.signal);
      if (controller.signal.aborted) return;
      setRemote(matches);
      setActive(-1);
      if (!matches.length && !localResults?.(value).length)
        setMessage("Enter a full street address, city and state.");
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
        aria-activedescendant={expanded && results[active] ? `${id}-${active}` : undefined}
        value={query}
        onFocus={() => {
          if (query.trim().length >= 3 && !remote.length) void search(query);
          else setOpen(true);
        }}
        onChange={(e) => {
          const value = e.target.value;
          cancel();
          setQuery(value);
          setRemote([]);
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
            setActive((n) => Math.max(-1, Math.min(results.length - 1, n + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const place = expanded ? results[active] : undefined;
            if (place) void select(place);
            else void search(query);
          }
        }}
      />
      {expanded && (
        <div className="location-options">
          <ul id={`${id}-results`} role="listbox" aria-label="Matching locations" aria-busy={busy}>
            {results.map((place, i) => (
              <li key={place.id} id={`${id}-${i}`} role="option" aria-selected={i === active}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => void select(place)}>
                  <strong>{place.label}</strong>
                  <small>{place.detail}</small>
                </button>
              </li>
            ))}
          </ul>
          <p role="status">{busy ? "Finding location…" : message}</p>
          {!!remote.length && <small className="location-attribution">Addresses: US Census Bureau</small>}
        </div>
      )}
      {!expanded && message && <p role="status">{message}</p>}
    </div>
  );
}
