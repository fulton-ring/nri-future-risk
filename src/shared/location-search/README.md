# Shared location search

The map and risk-report intake use this geocoder, React autocomplete and stylesheet.
Census is the only remote geocoder. The map also matches counties from its loaded
dataset, without a network request. Enter a full street address, city and state;
Census does not offer partial street or general place autocomplete.
Only successful address lookups are cached, in memory.

This directory is the source of truth. After committing changes here, sync risk-report:

```sh
node scripts/sync-location-search.mjs ../nri-future-risk <commit>
node scripts/sync-location-search.mjs ../nri-future-risk <commit> --check
```

Run those commands from risk-report. Its checked-in copy pins the upstream commit,
so builds need neither a package registry nor network access to obtain shared code.
Keep app-specific county selection and report fields outside this directory.
