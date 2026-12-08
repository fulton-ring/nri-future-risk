# Shared location search

The map and risk-report intake use this geocoder, React autocomplete and stylesheet.
Photon assists, Census decides. While typing, Census exact matches are listed
first and Photon street suggestions follow as completions. Choosing a completion
rewrites the input (keeping the typed house number and unit) and runs the Census
lookup on it; a single Census match is selected automatically. Only Census results
carry a point to `onSelect`, and a Photon failure only hides the completions.
The map also matches counties from its loaded dataset, without a network request.
Only successful lookups are cached, in memory.

This directory is the source of truth. After committing changes here, sync risk-report:

```sh
node scripts/sync-location-search.mjs ../nri-future-risk <commit>
node scripts/sync-location-search.mjs ../nri-future-risk <commit> --check
```

Run those commands from risk-report. Its checked-in copy pins the upstream commit,
so builds need neither a package registry nor network access to obtain shared code.
Keep app-specific county selection and report fields outside this directory.
