# Shared location search

The map and risk-report intake use this geocoder, React autocomplete and stylesheet.
Geoapify suggests, Census decides addresses. While typing, Census exact matches are listed
first, then Geoapify suggestions. Choosing an address suggestion rewrites the input
(keeping a typed house number and unit) and runs the Census lookup on it; a single
Census match is selected automatically, so an address's point always comes from Census.
With `places`, Geoapify's cities and neighborhoods are offered too and keep Geoapify's
point. The Geoapify browser key is built in (`GEOAPIFY_BROWSER_KEY`), restricted to the apps'
origins in Geoapify; `VITE_GEOAPIFY_KEY` overrides it. When Geoapify fails, search falls back to Census.
`counties.ts` matches counties from a loaded list (the map's dataset, or the report's
small county index) without a network request, and labels them "Napa County", "Orleans
Parish" or "Richmond city" so they are not mistaken for cities.
Only successful lookups are cached, in memory.

This directory is the source of truth. After committing changes here, sync risk-report:

```sh
node scripts/sync-location-search.mjs ../nri-future-risk <commit>
node scripts/sync-location-search.mjs ../nri-future-risk <commit> --check
```

Run those commands from risk-report. Its checked-in copy pins the upstream commit,
so builds need neither a package registry nor network access to obtain shared code.
Keep app-specific county selection and report fields outside this directory.
