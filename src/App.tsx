import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { useDefaultLayout, usePanelRef } from "react-resizable-panels";
import {
  BookOpen,
  CircleHelp,
  Database,
  Github,
  Heart,
  Check,
  ChevronDown,
  Map as MapIcon,
  Maximize2,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  FileText,
  Share2,
  SlidersHorizontal,
  Table2,
  X,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog";
import type { PlaceResult } from "./clients/geocoding";
import WelcomePrimer from "./components/WelcomePrimer";
import Controls from "./components/filters/Controls";
import VersionSelect from "./components/filters/VersionSelect";
import CountySearch from "./components/counties/CountySearch";
import CountyPanel from "./components/counties/CountyPanel";
import Legend from "./components/map/Legend";
import ResultsTable from "./components/ResultsTable";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "./components/ui/resizable";
import { useMediaQuery } from "./hooks/use-media-query";
import { track } from "./analytics/track";
import { assetUrl, useCounties } from "./clients/api";
import { release, areaLabel } from "./data/releases";
import {
  areaName,
  describeValue,
  hazards,
  metrics,
  metricValue,
  periodLabel,
  pathwayLabel,
  readState,
  RELEASE,
  writeState,
  type ViewState,
  ALL_CLASSES,
} from "./lib/risk";
const RiskMap = lazy(() => import("./components/map/Map"));
const GITHUB_URL = "https://github.com/fulton-ring/nri-future-risk";
const DONATE_URL = "https://donorbox.org/open-environmental-data-project-donations-2";
const RISK_REPORT_URL = import.meta.env.VITE_RISK_REPORT_URL || "https://fulton-ring-risk-report.jeremy-herzog.workers.dev/";

// Layout sizes are a per-viewer convenience; never let blocked storage break the page.
const layoutStorage = {
  getItem: (key: string) => { try { return localStorage.getItem(key); } catch { return null; } },
  setItem: (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* not saved */ } },
};

function PanelToggle({ side, open, onToggle }: { side: "left" | "right"; open: boolean; onToggle: () => void }) {
  const label = `${open ? "Hide" : "Show"} ${side === "left" ? "map settings" : "area profile"}`;
  const Icon = side === "left" ? (open ? PanelLeftClose : PanelLeftOpen) : (open ? PanelRightClose : PanelRightOpen);
  return (
    <button type="button" className="icon-button panel-toggle" aria-label={label} title={label} aria-expanded={open} onClick={onToggle}>
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}

export default function App() {
  const [view, setView] = useState(() => readState(window.location.search));
  const [section, setSection] = useState<"map" | "table">("map");
  // Show the welcome guide on a viewer's first visit; the help button reopens it any time.
  const [dialog, setDialog] = useState<"primer" | "settings" | null>(() => {
    try { return localStorage.getItem("fri-welcome-seen") ? null : "primer"; }
    catch { return "primer"; }
  });
  useEffect(() => {
    // Only the initial state counts as a first visit; the help button tracks itself.
    if (dialog === "primer") track("welcome_guide_opened", { trigger: "first_visit" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (dialog === "primer") {
      try { localStorage.setItem("fri-welcome-seen", "1"); }
      catch { /* Without storage the guide shows on each visit. */ }
    }
  }, [dialog]);
  const [copied, setCopied] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchFocus, setSearchFocus] = useState<PlaceResult | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const desktop = useMediaQuery("(min-width: 901px)");
  const leftPanel = usePanelRef();
  const rightPanel = usePanelRef();
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const layout = useDefaultLayout({ id: "atlas-panels", storage: layoutStorage, onlySaveAfterUserInteractions: true });
  const togglePanel = (panel: typeof leftPanel) => {
    const opening = !!panel.current?.isCollapsed();
    track("panel_toggled", { panel: panel === leftPanel ? "map_settings" : "area_profile", open: opening });
    if (opening) panel.current?.expand();
    else panel.current?.collapse();
  };
  const revealProfile = () => {
    setExpanded(true);
    if (rightPanel.current?.isCollapsed()) rightPanel.current.expand();
  };
  const [requestedRelease] = useState(() =>
    new URLSearchParams(window.location.search).get("release"),
  );
  const { data: counties, selectedCounty: county, error, isLoading, mutate, detailsLoading, detailsError, retryDetails } = useCounties(view);
  const update = (change: Partial<ViewState>) =>
    setView((previous) => {
      const next = { ...previous, ...change };
      // Class ranges mean different things per measure, so a new measure starts unfiltered.
      if (change.metric && change.metric !== previous.metric && !change.classes) next.classes = ALL_CLASSES;
      if (next.metric === "multiplier" && next.period === "base")
        next.period = "mid";
      return next;
    });
  useEffect(() => {
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${writeState(view)}${window.location.hash}`,
    );
  }, [view]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(""), 4000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const changeSettings = (change: Partial<ViewState>) => {
    for (const [setting, value] of Object.entries(change)) track("map_setting_changed", { setting, value });
    update(change);
  };
  const changeLayers = (change: Partial<ViewState>) => {
    // The opacity slider fires continuously; only discrete layer choices are worth an event.
    if ("terrain" in change) track("map_layer_changed", { setting: "terrain", value: change.terrain });
    update(change);
  };
  const switchSection = (next: "map" | "table") => {
    if (next !== section) track("result_view_changed", { view: next });
    setSection(next);
  };
  const locate = (place: PlaceResult, areaId?: string) => {
    track("location_searched", { result_kind: place.kind, result_source: place.source, matched_area: !!areaId });
    if (areaId) track("area_selected", { area_id: areaId, source: "search" });
    update({ county: areaId ?? "" });
    setSearchFocus(place);
    setSection("map");
    if (areaId) revealProfile();
    else setExpanded(false);
  };
  const selectCounty = (id: string, source: "map" | "table") => {
    track("area_selected", { area_id: id, source });
    setSearchFocus(null);
    update({ county: id });
    revealProfile();
  };
  const openGuide = () => {
    track("welcome_guide_opened", { trigger: "help_button" });
    setDialog("primer");
  };
  const methodologyUrl = assetUrl(`versions/${release.id}/methodology.html`);
  const dataUrl = assetUrl(`versions/${release.id}/data.html`);
  const trackReportClick = () => track("risk_report_link_clicked", {}, { beforeNavigation: true });
  const trackDonateClick = () => track("donate_link_clicked");
  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      track("share_link_copied", { success: true });
      setCopied("Link copied");
    } catch {
      track("share_link_copied", { success: false });
      setCopied("Copy the address in your browser to share this view.");
    }
  };
  const explorePanel: ReactNode = (
    <aside
      className="explore-panel"
      id="explore"
      tabIndex={-1}
      aria-label="Exploration controls"
    >
      <CountySearch counties={counties ?? []} onLocate={locate} />
      <Controls view={view} onChange={changeSettings} />
    </aside>
  );
  const mapPanel: ReactNode = (
    <section className="map-panel" aria-label="Risk exploration">
      <div className="mobile-search">
        <CountySearch counties={counties ?? []} onLocate={locate} />
        <button
          className="icon-button"
          aria-label="Change map settings"
          onClick={() => setDialog("settings")}
        >
          <SlidersHorizontal size={20} />
        </button>
      </div>
      <div className="map-toolbar">
        {desktop && <PanelToggle side="left" open={leftOpen} onToggle={() => togglePanel(leftPanel)} />}
        <div className="map-title">
          <h2>{hazards[view.hazard]} {metrics[view.metric].toLowerCase()}</h2>
          <p>
            {periodLabel(view.period)}
            {view.period !== "base" &&
              ` (${pathwayLabel(view.hazard, view.emissions)})`}
            {view.hazard === "EXHT" &&
              `, ${view.model.startsWith("L") ? "LOCA" : "NEX"} ${view.model.slice(1)}th percentile`}
          </p>
        </div>
        <div className="view-switch" aria-label="Result format">
          <button
            aria-label="Map view"
            aria-pressed={section === "map"}
            onClick={() => switchSection("map")}
          >
            <MapIcon size={17} />
          </button>
          <button
            aria-label="Table view"
            aria-pressed={section === "table"}
            onClick={() => switchSection("table")}
          >
            <Table2 size={17} />
          </button>
        </div>
        {desktop && <PanelToggle side="right" open={rightOpen} onToggle={() => togglePanel(rightPanel)} />}
      </div>
      {isLoading && (
        <div className="data-status" role="status">
          <span className="loading-dot" />
          Loading {areaLabel} data…
        </div>
      )}
      {error && (
        <div className="data-status" role="alert">
          <strong>{areaLabel === "county" ? "County" : "Census tract"} data could not be loaded.</strong>
          <p>Check your connection and try again.</p>
          <button onClick={() => mutate()}>Retry data</button>
        </div>
      )}
      {counties && view.county && !county && (
        <div className="data-status" role="alert">
          This {areaLabel} is not included in this dataset.
          <button onClick={() => update({ county: "" })}>
            Clear selection
          </button>
        </div>
      )}
      {section === "map" ? (
        <div className="map-stage">
          <Suspense
            fallback={
              <div className="map-status" role="status">
                Preparing map…
              </div>
            }
          >
            <RiskMap
              searchFocus={searchFocus}
              counties={counties ?? []}
              view={view}
              onSelect={(id) => selectCounty(id, "map")}
              onSearchArea={(id) => {
                track("area_selected", { area_id: id, source: "search_map" });
                update({ county: id });
                revealProfile();
              }}
              onMove={(camera) =>
                setView((previous) => ({ ...previous, camera }))
              }
              resetKey={resetKey}
              onLayerChange={changeLayers}
            />
          </Suspense>
          <button
            className="extent-button"
            onClick={() => {
              track("map_reset");
              setSearchFocus(null);
              update({ county: "" });
              setResetKey((n) => n + 1);
            }}
          >
            <Maximize2 size={15} />
            US extent
          </button>
          <Legend view={view} county={county} counties={counties} onClassesChange={(classes) => update({ classes })} />
        </div>
      ) : (
        <ResultsTable
          counties={counties}
          view={view}
          isLoading={isLoading}
          onSelect={(id) => selectCounty(id, "table")}
        />
      )}
    </section>
  );
  const countyPanel: ReactNode = (
    <aside
      className={`county-panel ${county ? "has-county" : ""} ${expanded ? "expanded" : ""}`}
      aria-label={`${areaLabel} profile`}
    >
      <button
        className="sheet-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span>
          {county ? areaName(county) : `Select a ${areaLabel}`}
          {county && <small>{describeValue(metricValue(county.values, view), view.metric)}</small>}
        </span>
        <ChevronDown size={18} />
      </button>
      <div className="county-content">
        {detailsLoading ? <div className="data-status" role="status">Loading {areaLabel} profile…</div>
          : detailsError ? <div className="data-status" role="alert">
            Profile details could not be loaded.
            <button onClick={() => retryDetails()}>Retry profile</button>
            <button onClick={() => update({county:""})}>Clear selection</button>
          </div> : <CountyPanel
          county={county}
          view={view}
          onClear={() => {
            update({ county: "" });
            setExpanded(false);
          }}
        />}
      </div>
    </aside>
  );
  return (
    <div className="atlas-app">
      <a className="skip-link" href="#explore">
        Skip to exploration controls
      </a>
      <header className="site-header">
        <a className="brand" href={import.meta.env.BASE_URL}>
          <span>
            <h1>Climate Risk Index</h1>
          </span>
        </a>
        <nav aria-label="Main navigation">
          {desktop ? (
            <>
              <button className="icon-button" onClick={openGuide} aria-label="How to use the map" title="How to use the map"><CircleHelp size={18} /></button>
              <a className="github-link" href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label="View source on GitHub" title="View source on GitHub"><Github size={18} aria-hidden="true" /></a>
              <button className="icon-button" onClick={share} aria-label="Share view" title="Share view">
                {copied === "Link copied" ? <Check size={18} /> : <Share2 size={18} />}
              </button>
              <a className="donate-link" href={DONATE_URL} target="_blank" rel="noopener noreferrer" onClick={trackDonateClick}>
                <Heart size={16} aria-hidden="true" />
                <span>Donate</span>
              </a>
              <a className="report-link" href={RISK_REPORT_URL} onClick={trackReportClick}>
                <FileText size={16} aria-hidden="true" />
                <span>Get my risk report</span>
              </a>
            </>
          ) : (
            <Popover open={menuOpen} onOpenChange={setMenuOpen}>
              <PopoverTrigger asChild>
                <button className="icon-button" aria-label="Menu" title="Menu">
                  {menuOpen ? <X size={20} /> : <Menu size={20} />}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="header-menu">
                <button onClick={() => { setMenuOpen(false); openGuide(); }}><CircleHelp size={17} aria-hidden="true" /> How to use the map</button>
                <a href={methodologyUrl}><BookOpen size={17} aria-hidden="true" /> Methodology</a>
                <a href={dataUrl}><Database size={17} aria-hidden="true" /> Data</a>
                <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer"><Github size={17} aria-hidden="true" /> View source on GitHub</a>
                <button onClick={share}>
                  {copied === "Link copied" ? <Check size={17} aria-hidden="true" /> : <Share2 size={17} aria-hidden="true" />}
                  {copied === "Link copied" ? "Link copied" : "Share this view"}
                </button>
                <a href={DONATE_URL} target="_blank" rel="noopener noreferrer" onClick={() => { setMenuOpen(false); trackDonateClick(); }}><Heart size={17} aria-hidden="true" /> Donate</a>
                <a className="header-menu-report" href={RISK_REPORT_URL} onClick={trackReportClick}>
                  <FileText size={17} aria-hidden="true" /> Get my risk report
                </a>
              </PopoverContent>
            </Popover>
          )}
        </nav>
      </header>
      {requestedRelease && requestedRelease !== RELEASE && (
        <div role="alert" className="release-warning">
          The requested release “{requestedRelease}” is unavailable. Showing the
          {release.title}.
        </div>
      )}
      {desktop && (
        <section className="release-banner" aria-label="Data version">
          <VersionSelect />
          <nav className="version-links" aria-label="Selected version information">
            <a href={methodologyUrl}>Methodology</a>
            <a href={dataUrl}>Data</a>
          </nav>
        </section>
      )}
      <main className="atlas-layout">
        {desktop ? (
          <ResizablePanelGroup id="atlas-panels" orientation="horizontal" defaultLayout={layout.defaultLayout} onLayoutChanged={layout.onLayoutChanged}>
            <ResizablePanel id="settings-panel" panelRef={leftPanel} collapsible collapsedSize={0} defaultSize={280} minSize={220} maxSize={440}
              onResize={(size) => setLeftOpen(size.inPixels > 0)}>
              {explorePanel}
            </ResizablePanel>
            <ResizableHandle withHandle aria-label="Resize map settings" />
            <ResizablePanel id="map-panel" minSize={360}>{mapPanel}</ResizablePanel>
            <ResizableHandle withHandle aria-label="Resize area profile" />
            <ResizablePanel id="profile-panel" panelRef={rightPanel} collapsible collapsedSize={0} defaultSize={340} minSize={280} maxSize={560}
              onResize={(size) => setRightOpen(size.inPixels > 0)}>
              {countyPanel}
            </ResizablePanel>
          </ResizablePanelGroup>
        ) : (
          <>
            {explorePanel}
            {mapPanel}
            {countyPanel}
          </>
        )}
      </main>
      <footer className="site-footer">
        <div className="project-credit">
          <span>Maintained by</span>
          <a href="https://www.publicenvirodata.org/">
            Public Environmental Data Partners
          </a>
          <span>&</span>
          <a href="https://www.fultonring.com/">Fulton Ring</a>
        </div>
      </footer>
      <div className="share-status" role="status">
        {copied}
      </div>
      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
      >
        <DialogContent
          className={`atlas-dialog ${dialog === "settings" ? "settings-dialog" : ""}`}
        >
          <DialogHeader>
            <DialogTitle>
              {dialog === "settings" ? "Map settings" : "Welcome to the Climate Risk Index"}
            </DialogTitle>
            <DialogDescription>
              {dialog === "settings" ? "Choose a data version, hazard, measure and future." : "What the tool represents and how to interpret it."}
            </DialogDescription>
          </DialogHeader>
          {dialog === "settings" ? (
            <>
              <VersionSelect />
              <Controls view={view} onChange={changeSettings} />
              <button
                className="primary-button"
                onClick={() => setDialog(null)}
              >
                Show results
              </button>
            </>
          ) : (
            <WelcomePrimer />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
