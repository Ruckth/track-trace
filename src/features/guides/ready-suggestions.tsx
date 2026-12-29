import { Component, useEffect, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { withOpen } from "../../../shared/answer-match";
import { wordingIn } from "../../../shared/line-answers";
import { useFittingGuides, useGuide, useGuideActions, type Guide } from "./adapters/guides";
import { GuideAnswer } from "./guide-answer";
import { useGuideCopy } from "./guide-copy";

/** A pause in typing this long asks what fits. */
const PAUSE_MS = 700;
const SHORTEST = 4;

type Props = { projectId: Id<"projects">; text: string; /** Closes the form and keeps nothing. */ onHelped?: () => void };

/** Help that fails must leave the form as it is. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

function Suggestions({ projectId, text, onHelped }: Props) {
  const copy = useGuideCopy();
  const typed = text.trim();
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(typed), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const enough = typed.length >= SHORTEST;
  const found = useFittingGuides(projectId, enough && settled.length >= SHORTEST ? settled : undefined);
  // What was found stays on screen while the next answer is on its way.
  const [last, setLast] = useState<Guide[]>([]);
  if (found && found !== last) setLast(found);
  const [openId, setOpenId] = useState<Guide["id"]>();
  const { count } = useGuideActions();
  const { ask, prompt } = useConfirm();
  const fitting = enough ? found ?? last : [];
  // The one somebody is reading stays, also when the words no longer lead to it.
  const reading = useGuide(openId);
  const shown = withOpen<{ id: Guide["id"]; th?: Guide["th"]; en?: Guide["en"] }>(fitting,
    openId && (reading ?? last.find(item => item.id === openId) ?? { id: openId }) || undefined);
  async function helped(id: string) {
    if (!await ask({ title: copy.closeTitle, description: copy.closeText, confirmLabel: copy.close, cancelLabel: copy.keep })) return;
    void count({ id, what: "helped" }).catch(() => {});
    onHelped?.();
  }
  if (!shown.length) return null;
  return <section aria-label={copy.maybe} className="max-sm:order-1">
    <h3 className="text-xs font-semibold text-muted-foreground">{copy.maybe}</h3>
    <ul className="divide-y border-b">{shown.map(item => <Suggestion key={item.id} item={item} open={item.id === openId}
      toggle={() => setOpenId(item.id === openId ? undefined : item.id)} helped={onHelped ? () => void helped(item.id) : undefined} />)}</ul>
    {prompt}
  </section>;
}

function Suggestion({ item, open, toggle, helped }: { item: { id: Guide["id"]; th?: Guide["th"]; en?: Guide["en"] }; open: boolean; toggle: () => void; helped?: () => void }) {
  const copy = useGuideCopy();
  const { language } = useI18n();
  const guide = useGuide(open ? item.id : undefined);
  const question = item.th || item.en ? wordingIn(item, language).question : copy.gone;
  return <li>
    <button type="button" aria-expanded={open} onClick={toggle} className="flex min-h-control w-full items-center gap-2 py-1.5 text-left text-sm font-medium">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{question}</span>
      <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground", open && "rotate-180")} />
    </button>
    {open && <div className="pb-2">
      {/* Above the page: the page takes the scroll, and on a phone it would hide what stands under it. */}
      <GuideAnswer id={item.id} action={helped && guide && <Button type="button" size="sm" variant="outline" className="justify-self-start" onClick={helped}>{copy.helped}</Button>} />
    </div>}
  </li>;
}

/** Up to two ready answers under a new issue. Send does not wait for them. */
export function ReadySuggestions(props: Props) {
  return <Quiet><Suggestions {...props} /></Quiet>;
}
