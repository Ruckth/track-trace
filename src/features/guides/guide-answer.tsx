import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { Failed } from "@/components/ui/boundary";
import { Loading } from "@/components/ui/loading";
import { PageFrame } from "@/features/pages/page-frame";
import { useI18n } from "@/lib/i18n";
import { wordingIn } from "../../../shared/line-answers";
import { useGuide, useGuideActions } from "./adapters/guides";
import { useGuideCopy } from "./guide-copy";

/** The page of an answer, in its locked frame. */
function GuidePage({ id, pageId, title }: { id: string; pageId: Id<"ticketPages">; title: string }) {
  const { openPage } = useGuideActions();
  const copy = useGuideCopy();
  const [url, setUrl] = useState<string | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void openPage({ id }).then(page => { if (live) setUrl(page?.url ?? null); }, () => { if (live) setUrl(null); });
    return () => { live = false; };
  }, [openPage, id, attempt]);
  if (url === null) return <Failed words={copy.pageFailed} again={copy.again} retry={() => { setUrl(undefined); setAttempt(attempt + 1); }} />;
  return <div className="flex h-[60dvh] flex-col border-y">
    {url ? <PageFrame pageId={pageId} url={url} title={title} onRenew={() => openPage({ id })} /> : <Loading rows={3} />}
  </div>;
}

/** One answer, its steps and its page, as they are now. Each opening is counted once. */
export function GuideAnswer({ id, action }: { id: string; /** Stands before the page. */ action?: ReactNode }) {
  const copy = useGuideCopy();
  const { language } = useI18n();
  const guide = useGuide(id);
  const { count } = useGuideActions();
  const counted = useRef(false);
  useEffect(() => {
    if (!guide || counted.current) return;
    counted.current = true;
    void count({ id, what: "opened" }).catch(() => {});
  }, [guide, count, id]);
  if (guide === undefined) return <Loading rows={2} />;
  if (guide === null) return <p role="status" className="text-sm text-muted-foreground">{copy.gone}</p>;
  const words = wordingIn(guide, language);
  return <div className="grid gap-2 text-sm [overflow-wrap:anywhere]">
    <p className="whitespace-pre-wrap">{words.answer}</p>
    {!!words.steps.length && <ol className="list-decimal ps-5">{words.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>}
    {action}
    {guide.page && <GuidePage key={`${guide.page.id} ${guide.page.version}`} id={id} pageId={guide.page.id} title={words.question} />}
  </div>;
}
