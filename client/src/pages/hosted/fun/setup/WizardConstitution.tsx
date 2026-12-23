/**
 * The setup wizard's Review: the league's constitution.
 * On by default: the league starts with version 1, written from these settings and the three answers here. The server
 * builds the preview from the create body exactly as the create would store it (server/hosted/constitutionWizard.ts),
 * so what the commissioner reads here is what the Rules tab shows after create.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { ArticleBody } from "../ConstitutionEditor";
import "../constitutionStyles";
import type { WizardConstitutionChoice } from "./wizardState";

export const CONSTITUTION_PREVIEW_URL = "/api/hosted/setup/constitution-preview";


type Preview = {
  questions: { key: string; label: string; value: string | number; options: { value: string | number; label: string }[] }[];
  articles: { n: number | null; title: string; chapter: string; src: string; from: string; body: string }[];
};

export function WizardConstitution({ body, choice, onChange, leagueName }: { body: Record<string, unknown>; choice: WizardConstitutionChoice; onChange: (c: WizardConstitutionChoice) => void; leagueName: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const sent = { ...body, constitution: { answers: choice.answers } };
  const q = useQuery<{ preview: Preview | null }>({
    queryKey: [CONSTITUTION_PREVIEW_URL, JSON.stringify(sent)],
    enabled: choice.on,
    staleTime: 5 * 60_000,
    retry: false,
    placeholderData: (prev) => prev,
    queryFn: async () => (await apiRequest("POST", CONSTITUTION_PREVIEW_URL, sent)).json(),
  });
  const preview = choice.on ? q.data?.preview ?? null : null;
  const articles = preview?.articles ?? [];
  const fromSettings = articles.filter((a) => a.src === "settings");
  const fromAnswers = articles.filter((a) => a.src !== "settings");
  const groups = [
    { name: `From Your Settings (${fromSettings.length})`, rows: fromSettings },
    { name: `How the League Runs (${fromAnswers.length})`, rows: fromAnswers },
  ].filter((g) => g.rows.length > 0);
  const switchLine = !choice.on
    ? "Off. The league starts with no constitution; you can build one later on the Rules tab."
    : preview
      ? `${articles.length} articles: ${fromSettings.length} from your settings and ${fromAnswers.length} on how the league runs. Read any of them below.`
      : q.isError || (q.isFetched && !q.isFetching) ? "Written from your settings when you create the league." : "Writing it from your settings.";
  const pick = (key: string, value: string | number) => onChange({ ...choice, answers: { ...choice.answers, [key]: value } });
  return (
    <div className="cn" data-testid="wizard-constitution">
      <div className="panel">
        <div className="panel-h"><div className="panel-t">Constitution</div><div className="panel-s">The league's written rules, built from the settings above</div></div>
        <div className="panel-b" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
            <button type="button" className={`sw${choice.on ? " on" : ""}`} onClick={() => onChange({ ...choice, on: !choice.on })} aria-label="Write the constitution from these settings" aria-pressed={choice.on}><div className="sw-k" /></button>
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>Write the League's Constitution From These Settings</div>
              <div className="muted" style={{ marginTop: 2 }}>{switchLine}</div>
            </div>
          </div>
          {choice.on && preview && (
            <>
              {preview.questions.length > 0 && (
                <div className="qs" style={{ marginBottom: 0 }}>
                  <div className="qs-h">How the League Runs: Standard Answers</div>
                  {preview.questions.map((x) => (
                    <div key={x.key} className="q">
                      <div className="q-l">{x.label}</div>
                      <div className="seg">{x.options.map((o) => <button key={String(o.value)} type="button" className={x.value === o.value ? "on" : ""} aria-pressed={x.value === o.value} onClick={() => pick(x.key, o.value)}>{o.label}</button>)}</div>
                    </div>
                  ))}
                </div>
              )}
              <div className="alist">
                {groups.map((g, gi) => (
                  <div key={g.name} style={{ display: "contents" }}>
                    <div className={`alist-h${gi === 0 ? " first" : ""}`}>{g.name}</div>
                    {g.rows.map((a) => {
                      const id = `${a.n}-${a.title}`;
                      const isOpen = open === id;
                      return (
                        <div key={id} style={{ display: "contents" }}>
                          <button type="button" className="alist-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : id)}>
                            <div className="toc-n">{a.n}</div>
                            <div style={{ fontWeight: 600 }}>{a.title}</div>
                            <div className="rv-a">{isOpen ? "Close" : "Read"}</div>
                          </button>
                          {isOpen && <ArticleBody body={a.body} labels={a.src === "settings"} skip={leagueName || "Your League"} className="alist-body" />}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="note"><div className="note-t">After You Create the League</div>Version 1 is saved on the Rules tab. Each manager is asked to sign it when they join; you can turn signing off there. You can change any article later, and when you change a setting, the articles it touches are rewritten for you to approve.</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
