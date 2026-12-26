import { Component, lazy, Suspense, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Link2, ListChecks, Lock, Share2, UserRound, X } from "lucide-react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { currentNotices, UNDO_MS } from "@/features/tickets/operation-notices";
import { HeldAction, useSecondsLeft } from "@/lib/held-action";
import { localizeError, useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import { usePageQuestions } from "@/features/questions/adapters/staff-asks";
import { useSharePage } from "./adapters/pages";
import { usePageCopy } from "./page-copy";
import { ShareApps } from "./share-apps";
import { outsideLine } from "../../../shared/ticket-pages";

const GroupPreview = lazy(() => import("./group-preview").then(module => ({ default: module.GroupPreview })));

/** A backend one release behind has nothing to show, and sharing still works. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

type Audience = "customer" | "link" | "staff";
export type SharedPage = { _id: Id<"ticketPages">; template?: string; audience?: "staff" | "customer"; priced?: true; url?: string; customerUrl?: string };
/** A page without an audience of its own opens for anyone with the link. */
const audienceOf = (page: SharedPage): Audience => page.audience ?? "link";
/** What is sent or copied: an address for everyone, or the place where the customer finds the page after signing in. */
export const linkOf = (page: SharedPage) => page.url ? outsideLine(page.url) : page.customerUrl;

/** By page, so a share that waits can still be stopped after a look at another screen. */
const shares = new Map<string, HeldAction>();
function shareOf(pageId: string) {
  const held = shares.get(pageId) ?? new HeldAction();
  shares.set(pageId, held);
  return held;
}

/**
 * Who may open a template page. A customer reads the message at once, so sharing
 * waits five seconds. Taking a page back can be undone, so that happens at once.
 */
export function SharePage({ ticketId, page, name, hasCustomer }: { ticketId: Id<"tickets">; page: SharedPage; name: string; hasCustomer: boolean }) {
  const { t } = useI18n();
  const copy = usePageCopy();
  const share = useSharePage();
  const now = audienceOf(page), url = now === "link" && page.url ? outsideLine(page.url) : undefined, choices: Audience[] = hasCustomer ? ["customer", "link", "staff"] : ["link", "staff"];
  const [open, setOpen] = useState(false);
  const [audience, setAudience] = useState<Audience>(now);
  const [message, setMessage] = useState("");
  const [pictures, setPictures] = useState(true);
  const [held] = useState(() => shareOf(page._id));
  const until = useSyncExternalStore(held.subscribe, held.getUntil);
  const running = useSyncExternalStore(held.subscribe, held.isActive);
  const button = useRef<HTMLButtonElement>(null);
  const tells = now === "staff" && audience !== "staff" && hasCustomer;
  const questions = usePageQuestions(ticketId, page._id, open && tells);
  const look = {
    customer: { Icon: UserRound, label: copy.customer, hint: copy.customerHint },
    link: { Icon: Link2, label: copy.link, hint: copy.linkHint },
    staff: { Icon: Lock, label: copy.staff, hint: now === "staff" ? "" : copy.staffHint },
  };

  function begin() {
    setAudience(now === "staff" ? choices[0] : now);
    setMessage("");
    setPictures(true);
    setOpen(true);
  }

  /** True when it worked. A failure says so wherever the person is by then. */
  const change = (to: Audience, options: { message?: string; silent?: boolean; withdrawnAt?: number; pictures?: false }, done: (withdrawnAt?: number) => void) => {
    const live = currentNotices();
    return share({ id: ticketId, pageId: page._id, audience: to, requestId: crypto.randomUUID(), ...options })
      .then(result => { if (live()) done(result.withdrawnAt); return true; }, (error: unknown) => { if (live()) toast.error(localizeError(error, t)); return false; });
  };
  /** The link is there only now, so the next step is offered here. Not after the person went to another screen. */
  const said = (to: Audience) => () => {
    toast.success(copy.shared, to === "link" && button.current ? { action: { label: copy.sendTo, onClick: () => button.current?.click() } } : undefined);
  };
  const takenBack = (withdrawnAt?: number) => {
    toast.success(copy.takenBack, { duration: UNDO_MS, action: { label: t("undo"), onClick: () => { void change(now, { silent: true, ...(withdrawnAt === undefined ? {} : { withdrawnAt }) }, said(now)); } } });
  };

  function confirm() {
    setOpen(false);
    if (audience === now) return;
    const words = message.trim();
    if (tells) held.start(() => change(audience, { ...(words ? { message: words } : {}), ...(pictures ? {} : { pictures: false as const }) }, said(audience)));
    else void change(audience, {}, audience === "staff" ? takenBack : said(audience));
  }

  return <>
    {until !== undefined ? <HeldShare until={until} onStop={() => { held.stop(); requestAnimationFrame(() => button.current?.focus()); }} /> : <Button ref={button} type="button" variant="outline" size="sm" busy={running} aria-label={copy.shareNamed(name)} onClick={begin}><Share2 aria-hidden />{copy.share}</Button>}
    <Dialog open={open} onOpenChange={setOpen} title={copy.shareTitle} description={name}>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); confirm(); }}>
        <div role="radiogroup" aria-label={copy.shareTitle} className="space-y-1">
          {choices.map(choice => {
            const { Icon, label, hint } = look[choice];
            return <Choice key={choice} type="radio" name="page-audience" value={choice} checked={audience === choice} onChange={() => setAudience(choice)}
              className="min-h-14 rounded-lg border px-3 py-1.5 has-[:checked]:border-primary">
              <span className="flex items-center gap-2.5"><Icon aria-hidden className="size-5 shrink-0 text-primary" />
                <span><span className="block text-sm font-medium">{label}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span></span>
            </Choice>;
          })}
        </div>
        {page.priced && audience === "link" && <Notice tone="warning">{copy.priceOpen}</Notice>}
        {!hasCustomer && <p className="text-xs text-muted-foreground">{copy.noCustomer}</p>}
        {questions > 0 && <p className="flex items-center gap-2 text-sm font-medium"><ListChecks aria-hidden className="size-5 text-primary" />{copy.asksToo(questions)}</p>}
        {tells && <Field label={copy.message}>
          <Textarea rows={2} maxLength={2000} value={message} onChange={event => setMessage(event.target.value)} />
        </Field>}
        {tells && <Quiet><Suspense fallback={null}><GroupPreview ticketId={ticketId} pageId={page._id} name={name} pictures={pictures} onPictures={setPictures} /></Suspense></Quiet>}
        {audience === now && url && <ShareApps url={url} name={name} />}
        <DialogFooter onCancel={() => setOpen(false)}>
          <Button type="submit" disabled={audience === now}>{audience === "staff" ? copy.takeBack : copy.share}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  </>;
}

/** The last moment to stop it before the customer reads it. */
function HeldShare({ until, onStop }: { until: number; onStop: () => void }) {
  const copy = usePageCopy(), staffCopy = useStaffCopy();
  const seconds = useSecondsLeft(until);
  return <span className="inline-flex items-center gap-1.5">
    <span role="status" className="sr-only">{copy.held}</span>
    <span aria-hidden className="text-control tabular-nums text-muted-foreground">{staffCopy.sendingIn(seconds)}</span>
    <Button type="button" size="sm" variant="outline" autoFocus onClick={onStop}><X aria-hidden />{staffCopy.dontSend}</Button>
  </span>;
}
