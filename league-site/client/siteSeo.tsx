/**
 * The league site's page titles and headings, in place of client/src/lib/siteSeo.ts and siteHeading.ts.
 */
import type { ReactNode } from "react";
import { Helmet } from "react-helmet-async";
import { SITE_NAME } from "@/lib/siteName";

/** The rest of what a page sends (keywords, share images, structured data, canonical addresses) is FanRanked's. */
export function SEO({ title, description, noIndex, robots }: { title?: string; description?: string; noIndex?: boolean; robots?: string; canonicalUrl?: string; ogImage?: string; jsonLd?: unknown; keywords?: string; ogType?: string }) {
  const name = title ?? SITE_NAME;
  const crawl = robots ?? (noIndex ? "noindex,nofollow" : null);
  return (
    <Helmet>
      <title>{name.includes(SITE_NAME) ? name : `${name} | ${SITE_NAME}`}</title>
      {description && <meta name="description" content={description} />}
      {crawl && <meta name="robots" content={crawl} />}
    </Helmet>
  );
}

export const PageH1Text = ({ children }: { children: ReactNode }) => <>{children}</>;
