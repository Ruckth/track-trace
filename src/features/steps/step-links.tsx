import { useId, useState } from "react";
import { CodeXml } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Loading } from "@/components/ui/loading";
import { Segmented } from "@/components/ui/segmented";
import { useStepCopy } from "@/lib/step-copy";
import { useStepLinks, type StepLink } from "./adapters/steps";
import type { CellId } from "./step-map";

const fileName = (path: string) => path.split("/").at(-1)!;

/** What the agent wants staff to look at: one thing at a time, a tap between them. */
export function StepLinks({ ticketId, cell }: { ticketId: Id<"tickets">; cell: CellId }) {
  const { s } = useStepCopy();
  const links = useStepLinks(ticketId, cell);
  const [chosen, setChosen] = useState("");
  const id = useId();
  if (!links) return <Loading />;
  const link = links.find(item => item._id === chosen) ?? links[0];
  if (!link) return null;
  return <div className="grid min-w-0 gap-1.5">
    {links.length > 1 && <Segmented followFocus label={s.lookAt} controls={id} className="max-w-full justify-self-start overflow-x-auto" value={link._id} onChange={setChosen}
      options={links.map(item => ({ value: item._id, label: fileName(item.path), icon: <CodeXml aria-hidden /> }))} />}
    <div id={id} className="min-w-0"><CodeView key={link._id} link={link} /></div>
  </div>;
}

/** The lines that matter stand out; a few lines around them give the place. */
function CodeView({ link }: { link: StepLink }) {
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
