import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router';
import appCss from '../index.css?url';
import posthogSnippet from '../analytics/posthog-snippet.js?raw';

const title = 'Climate Risk Index';
const description = "FEMA's Future Risk Index, rebuilt from public data: see how climate change could change disaster losses in every US county and census tract.";
const canonical = 'https://fulton-ring.github.io/nri-future-risk/';
// Share card (1200x630), built from a screenshot of the map. Crawlers need an absolute URL.
const image = `${canonical}og-image.jpg`;
const imageAlt = 'Climate Risk Index map of the contiguous United States showing mid-century wildfire losses by census tract, highest across the West.';

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1.0, viewport-fit=cover' },
      { title },
      { name: 'description', content: description },
      { name: 'author', content: 'Public Environmental Data Partners and Fulton Ring' },
      { property: 'og:title', content: title },
      { property: 'og:description', content: description },
      { property: 'og:url', content: canonical },
      { property: 'og:type', content: 'website' },
      { property: 'og:site_name', content: title },
      { property: 'og:locale', content: 'en_US' },
      { property: 'og:image', content: image },
      { property: 'og:image:type', content: 'image/jpeg' },
      { property: 'og:image:width', content: '1200' },
      { property: 'og:image:height', content: '630' },
      { property: 'og:image:alt', content: imageAlt },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: title },
      { name: 'twitter:description', content: description },
      { name: 'twitter:image', content: image },
      { name: 'twitter:image:alt', content: imageAlt },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'canonical', href: canonical },
      // PEDP's logo from publicenvirodata.org/icon.png. Their favicon.ico is the Next.js default, so ours is built from icon.png.
      { rel: 'icon', href: `${import.meta.env.BASE_URL}favicon.ico`, sizes: '32x32' },
      { rel: 'icon', href: `${import.meta.env.BASE_URL}icon.png`, type: 'image/png', sizes: '216x216' },
      { rel: 'apple-touch-icon', href: `${import.meta.env.BASE_URL}apple-touch-icon.png` },
    ],
  }),
  component: RootDocument,
});

function RootDocument() {
  return (
    <html lang="en">
      <head>
        <HeadContent />
        {/* PEDP's PostHog project; restored from the pre-TanStack index.html. */}
        <script dangerouslySetInnerHTML={{ __html: posthogSnippet }} />
      </head>
      <body>
        <Outlet />
        <script defer src="https://cloud.umami.is/script.js" data-website-id="0202318a-3c45-4eb5-bc1b-c8d0ca99240b" />
        <Scripts />
      </body>
    </html>
  );
}
