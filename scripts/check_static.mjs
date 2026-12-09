import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { resolve } from 'node:path';

const directory = process.argv[2] || 'dist';
const base = process.env.VITE_BASE_PATH || '/nri-future-risk/';
const html = await readFile(resolve(directory, 'index.html'), 'utf8');
assert.match(html, /<h1[^>]*>Climate Risk Index<\/h1>/, 'The initial HTML must contain the project introduction');
assert.ok(html.includes('What is it?'), 'The guide must be readable without running JavaScript');
const scriptedHtml = html.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/g, '');
assert.ok(!scriptedHtml.includes('What is it?'), 'The welcome primer must not flash as the visible hydration fallback');
assert.match(scriptedHtml, /Loading (?:the interactive )?map/, 'The visible startup screen must remain a compact map-loading state');
assert.match(html, /name="description"/);
assert.match(html, /rel="canonical"/);
for (const tag of ['og:title', 'og:description', 'og:url', 'og:image', 'twitter:card', 'twitter:image']) assert.ok(html.includes(`"${tag}"`), `Missing ${tag} share tag`);
await access(resolve(directory, 'og-image.jpg'));
assert.match(html, /type="module"/);
for (const [, value] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  if (/^(https?:|data:|#)/.test(value)) continue;
  assert.ok(value.startsWith(base), `Local asset or link must use ${base}: ${value}`);
  if (value === base || value.includes('?')) continue;
  await access(resolve(directory, decodeURIComponent(value.slice(base.length))));
}
const { archive: release } = await (await import('./releases.mjs')).readReleases();
for (const page of ['methodology', 'data']) {
  assert.ok(html.includes(`${base}versions/${release.id}/${page}.html`), 'Version documents must be discoverable without JavaScript');
  const document = await readFile(resolve(directory, `versions/${release.id}/${page}.html`), 'utf8');
  assert.ok(document.includes(`<code>${release.id}</code>`));
  assert.match(document, /name="description"[\s\S]*property="og:image"/, 'Version documents need a description and share tags');
}
console.log(`Verified prerendered HTML, metadata, local assets and version pages at ${base}`);
