import { useEffect, useRef, useState } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { Boundary, Failed } from "@/components/ui/boundary";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { useI18n } from "@/lib/i18n";
import { searchAnswers } from "../../../shared/answer-match";
import { wordingIn } from "../../../shared/line-answers";
import { useGuideActions, useGuides } from "./adapters/guides";
import { GuideAnswer } from "./guide-answer";
import { useGuideCopy } from "./guide-copy";
import { GuideRow } from "./guide-row";

/** A search that stays this long without a result was not still being typed. */
const MISS_MS = 2000;

/** Every answer the Project shows in the app, with a search field. */
export function GuidesDialog({ projectId, close }: { projectId: Id<"projects">; close: () => void }) {
  const copy = useGuideCopy();
  return <Dialog open onOpenChange={close} title={copy.title} mobileFullScreen>
    {/* Guides that cannot be read say so in their window. The screen behind it stays. */}
    <Boundary fallback={retry => <Failed words={copy.failed} again={copy.again} retry={retry} />}>
      <Guides projectId={projectId} />
    </Boundary>
  </Dialog>;
}

function Guides({ projectId }: { projectId: Id<"projects"> }) {
  const copy = useGuideCopy();
  const { language } = useI18n();
  const guides = useGuides(projectId);
  const { missed } = useGuideActions();
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string>();
  const found = guides && searchAnswers(query, guides);
  const text = query.trim(), nothing = found?.length === 0 && text.length > 1;
  const sent = useRef(new Set<string>());
  useEffect(() => {
    if (!nothing) return;
    const timer = setTimeout(() => {
      if (sent.current.has(text)) return;
      sent.current.add(text);
      void missed({ projectId, text }).catch(() => {});
    }, MISS_MS);
    return () => clearTimeout(timer);
  }, [nothing, text, missed, projectId]);
  return <div className="grid gap-2">
    <Input type="search" aria-label={copy.search} placeholder={copy.search} value={query} onChange={event => setQuery(event.target.value)} />
    {!found ? <Loading rows={3} /> : !found.length ? <p role="status" className="text-sm text-muted-foreground">{guides.length ? copy.noMatch : copy.none}</p>
      : <ul className="divide-y">{found.map(guide => {
        const open = guide.id === openId;
        return <GuideRow key={guide.id} question={wordingIn(guide, language).question} open={open} onToggle={() => setOpenId(open ? undefined : guide.id)}>
          <div className="pb-3"><GuideAnswer id={guide.id} /></div>
        </GuideRow>;
      })}</ul>}
    {/* One that was switched off while it was read says so, instead of going without a word. */}
    {openId && found && !found.some(guide => guide.id === openId) && !guides?.some(guide => guide.id === openId) && <GuideAnswer id={openId} />}
  </div>;
}
