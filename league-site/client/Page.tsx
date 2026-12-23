/** The site's own plain page: header, title, footer. */
import type { ReactNode } from "react";
import { Footer, Header } from "./siteFrame";
import { SEO } from "./siteSeo";

export function Page({ title, noIndex, wide, children }: { title: string; noIndex?: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SEO title={title} noIndex={noIndex} />
      <Header />
      <main className={`container mx-auto w-full flex-1 px-4 ${wide ? "max-w-[1080px] py-7" : "max-w-3xl py-10"}`}>
        <h1 className="font-display text-4xl text-foreground">{title}</h1>
        {children}
      </main>
      <Footer />
    </div>
  );
}
