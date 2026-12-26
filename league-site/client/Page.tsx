/** The site's own plain page: header, title, footer. */
import type { ReactNode } from "react";
import { PAGE_WASH } from "@/pages/hosted/fun/leagueFrame";
import { Footer, Header } from "./siteFrame";
import { SEO } from "./siteSeo";

export function Page({ title, noIndex, wide, league, children }: { title: string; noIndex?: boolean; wide?: boolean; /** The league pages' ground and title, for a page made of league cards. */ league?: boolean; children: ReactNode }) {
  return (
    <div className={`flex min-h-screen flex-col ${league ? "bg-card" : "bg-background"}`} style={league ? PAGE_WASH : undefined}>
      <SEO title={title} noIndex={noIndex} />
      <Header />
      <main className={`container mx-auto w-full flex-1 px-4 ${wide ? "max-w-[1080px] py-7" : "max-w-3xl py-10"}`}>
        <h1 className={`font-display text-4xl ${league ? "text-secondary dark:text-foreground" : "text-foreground"}`}>{title}</h1>
        {children}
      </main>
      <Footer />
    </div>
  );
}
