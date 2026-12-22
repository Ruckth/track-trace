import { useId, useState } from "react";
import { AppWindow, CodeXml, ExternalLink } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { useStepCopy } from "@/lib/step-copy";
import { useStepLinks, useStepPage, type StepLink } from "./adapters/steps";
import type { CellId } from "./step-map";

type CodeLink = Extract<StepLink, { kind: "code" }>;
type PageLink = Extract<StepLink, { kind: "page" }>;
/** One tab: a piece of code, or a page with every place in it to look at. */
type View = { id: string; name: string } & ({ kind: "code"; link: CodeLink } | { kind: "page"; link: PageLink; spots: string[] });

const fileName = (path: string) => path.split("/").at(-1)!;
/** `split-total` is an address; staff read "Split total". */
const spotName = (spot: string) => { const words = spot.replace(/[-_.:]+/g, " ").trim(); return words.charAt(0).toUpperCase() + words.slice(1); };

function viewsOf(links: readonly StepLink[]) {
  const views: View[] = [];
  for (const link of links) {
    if (link.kind === "code") { views.push({ id: link._id, name: fileName(link.path), kind: "code", link }); continue; }
    const same = views.find(view => view.kind === "page" && view.link.pageId === link.pageId && view.link.path === link.path);
    if (same?.kind === "page") { if (link.spot) same.spots.push(link.spot); continue; }
    views.push({ id: link._id, name: fileName(link.path).replace(/\.html?$/i, ""), kind: "page", link, spots: link.spot ? [link.spot] : [] });
  }
  return views;
}

/** What the agent wants staff to look at: one thing at a time, a tap between them. */
export function StepLinks({ ticketId, cell }: { ticketId: Id<"tickets">; cell: CellId }) {
  const { s } = useStepCopy();
  const links = useStepLinks(ticketId, cell);
  const [chosen, setChosen] = useState("");
  const id = useId();
  if (!links) return <Loading />;
  const views = viewsOf(links);
  const view = views.find(item => item.id === chosen) ?? views[0];
  if (!view) return null;
  return <div className="grid min-w-0 gap-1.5">
    {views.length > 1 && <Segmented followFocus label={s.lookAt} controls={id} className="max-w-full justify-self-start overflow-x-auto" value={view.id} onChange={setChosen}
      options={views.map(item => ({ value: item.id, label: item.name, icon: item.kind === "code" ? <CodeXml aria-hidden /> : <AppWindow aria-hidden /> }))} />}
    <div id={id} className="min-w-0">
      {view.kind === "code" ? <CodeView key={view.id} link={view.link} /> : <PageView key={view.id} ticketId={ticketId} name={view.name} link={view.link} spots={view.spots} />}
    </div>
  </div>;
}

/** The page itself, already at the place that matters. A tap on another place moves it there. */
function PageView({ ticketId, name, link, spots }: { ticketId: Id<"tickets">; name: string; link: PageLink; spots: string[] }) {
  const { s } = useStepCopy();
  const address = useStepPage(ticketId, link.pageId, link.path);
  const [spot, setSpot] = useState(spots[0] ?? "");
  if (address === undefined) return <Loading rows={3} />;
  if (address === null) return <Notice>{s.pageGone}</Notice>;
  const hash = spot ? `#${encodeURIComponent(spot)}` : "";
  return <div className="grid min-w-0 gap-1.5">
    <div className="flex min-w-0 items-center gap-2">
      {spots.length > 1
        ? <Segmented label={s.spots} className="max-w-full overflow-x-auto" value={spot} onChange={setSpot} options={spots.map(item => ({ value: item, label: spotName(item) }))} />
        : <span className="min-w-0 truncate text-control text-muted-foreground">{spot ? spotName(spot) : name}</span>}
      <Button asChild variant="ghost" size="icon" className="ms-auto"><a href={address.fresh + hash} target="_blank" rel="noreferrer" aria-label={s.openPage(name)}><ExternalLink aria-hidden /></a></Button>
    </div>
    {/* The page runs on another origin without any rights here; the server repeats the sandbox. */}
    <iframe title={name} src={address.frame + hash} sandbox="allow-scripts" referrerPolicy="no-referrer" className="step-page" />
  </div>;
}

/** The lines that matter stand out; a few lines around them give the place. */
function CodeView({ link }: { link: CodeLink }) {
  const { s } = useStepCopy();
  const where = link.from === link.to ? s.line(link.from) : s.lines(link.from, link.to);
  const name = `${link.repo}, ${link.path}, ${where}`;
  return <figure className="min-w-0 overflow-hidden rounded-xl border border-border/60">
    <figcaption className="flex flex-wrap items-baseline gap-x-1.5 border-b border-border/60 px-2.5 py-1.5 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
      <span>{link.repo}</span><span aria-hidden>›</span><span>{link.path}</span><span aria-hidden>›</span><span className="font-semibold text-foreground">{where}</span>
    </figcaption>
    <pre tabIndex={0} aria-label={name} className="max-h-72 overflow-auto overscroll-contain py-1.5 font-mono text-xs leading-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      <code className="grid min-w-full max-sm:w-full sm:w-max">{link.text.split("\n").map((text, index) => {
        const number = link.start + index;
        const on = number >= link.from && number <= link.to;
        return <span key={number} data-line={number} data-on={on || undefined} className={on ? "flex border-s-2 border-primary bg-primary/20" : "flex border-s-2 border-transparent text-muted-foreground"}>
          <span aria-hidden className="w-10 shrink-0 select-none pe-3 text-end tabular-nums text-muted-foreground">{number}</span>
          <span className="min-w-0 whitespace-pre pe-3 max-sm:whitespace-pre-wrap max-sm:[overflow-wrap:anywhere]">{text || " "}</span>
        </span>;
      })}</code>
    </pre>
  </figure>;
}
