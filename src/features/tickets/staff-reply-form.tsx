import { Check, FileCode2, Link2, MapPin, PenLine, X } from "lucide-react";
import { lazy, Suspense, useState, useSyncExternalStore, type ComponentProps } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { useStaffAskActions } from "@/features/questions/adapters/staff-asks";
import { useStaffQuestionCopy } from "@/features/questions/staff-question-copy";
import { useSecondsLeft } from "@/lib/held-action";
import { useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import { formatClock, isActiveAnnotation } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ASK_LIMITS } from "../../../shared/customer-asks";
import { pageName } from "../../../shared/ticket-pages";
import { MAX_TICKET_REPLY_LINK_LENGTH } from "../../../shared/ticket-reply-link";
import { useConversationPages } from "./adapters/pages";
import { replyNoReceiptErrors } from "./deliver-reply";
import { heldRow, TicketReplyForm, type StaffReplyTools } from "./ticket-reply-form";

const TicketPages = lazy(() => import("./ticket-pages").then(module => ({ default: module.TicketPages })));

const yesNoNoReceiptErrors = new Set([
  ...replyNoReceiptErrors, "ASK_INCOMPLETE", "ASK_INVALID", "ASK_LIMIT", "ASK_TOO_LARGE", "ASK_UNAVAILABLE",
]);

const replyAction = "max-sm:size-control max-sm:p-0";

/** The reply form as staff use it. The staff Ticket imports it, so it arrives with the Ticket and nothing moves. */
export function StaffReplyForm(props: Omit<ComponentProps<typeof TicketReplyForm>, "staff">) {
  const copy = useStaffQuestionCopy();
  const words = useStaffCopy();
  const { sendYesNo } = useStaffAskActions();
  return <TicketReplyForm {...props} staff={{ yesNoPlaceholder: copy.yesNoPlaceholder, sendNow: words.sendNow, sendYesNo, yesNoNoReceiptErrors, PageName, Picker, Row }} />;
}

function PageName({ ticketId, pageId, enabled }: ComponentProps<StaffReplyTools["PageName"]>) {
  const { t } = useI18n();
  const pages = useConversationPages(ticketId, enabled);
  return pages?.find(page => page._id === pageId)?.entryPath ?? t("threadHostedPage");
}

function Picker({ id, ticket, picker, onPicker, mediaEnabled, draft, textarea, onAddLink, onPicked }: ComponentProps<StaffReplyTools["Picker"]>) {
  const { t, language, formatDate } = useI18n();
  const [pageUploadBusy, setPageUploadBusy] = useState(false);
  const pages = useConversationPages(ticket._id, mediaEnabled && picker?.kind === "page");
  // A page only staff can open cannot go to the customer in a reply.
  const linkable = pages?.filter(page => page.url);
  const activeAnnotations = (ticket.annotations ?? []).filter(isActiveAnnotation);
  function picked() {
    onPicker(undefined);
    draft.owner.setError(null);
    onPicked();
  }
  const backToBox = () => textarea.current?.focus({ preventScroll: true });
  if (picker?.kind === "link") return <Field id={id + "-link"} label={t("threadLinkAddress")}>
    <div className="flex flex-wrap gap-1.5">
      <Input value={picker.value} type="url" maxLength={MAX_TICKET_REPLY_LINK_LENGTH} placeholder="https://" className="min-w-32 flex-1"
        onChange={event => onPicker({ kind: "link", value: event.target.value })} onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); onAddLink(picker.value); }
        }} />
      <Button type="button" variant="outline" onClick={() => onAddLink(picker.value)}>{t("threadAddLink")}</Button>
      <Button type="button" variant="ghost" onClick={() => { onPicker(undefined); draft.owner.setError(null); }}>{t("cancel")}</Button>
    </div>
  </Field>;
  if (picker?.kind === "evidence") return <div className="flex flex-wrap items-end gap-2">
    <Field className="flex-1" label={t("threadCiteEvidence")}>
      <Select autoFocus value=""
        onChange={event => {
          const value = event.target.value;
          if (!value) return;
          const sep = value.indexOf(":");
          const kind = value.slice(0, sep);
          const item = value.slice(sep + 1);
          if (kind === "media") draft.update({ evidence: { kind: "media", mediaKey: item } });
          else if (kind === "annotation") draft.update({ evidence: { kind: "annotation", annotationId: item } });
          picked();
          requestAnimationFrame(backToBox);
        }}>
        <option value="">{t("threadSelectEvidence")}</option>
        {activeAnnotations.length > 0 && <optgroup label={t("threadEvidenceNotesGroup")}>
          {activeAnnotations.map(note => {
            const file = ticket.media[note.mediaIndex];
            if (!file) return null;
            const prefix = note.kind === "time"
              ? t("threadAboutMoment", { file: file.name, time: formatClock(note.time ?? 0) })
              : t("threadAboutNote", { file: file.name, label: note.label });
            return <option key={note.id} value={`annotation:${note.id}`}>{`${prefix} — ${note.text}`}</option>;
          })}
        </optgroup>}
        {ticket.media.length > 0 && <optgroup label={t("threadEvidenceFilesGroup")}>
          {ticket.media.map(file => <option key={file.key} value={`media:${file.key}`}>{file.name}</option>)}
        </optgroup>}
      </Select>
    </Field>
    <Button type="button" variant="ghost" onClick={() => { onPicker(undefined); backToBox(); }}>{t("cancel")}</Button>
  </div>;
  if (picker?.kind !== "page") return null;
  return <>
    <div className="flex flex-wrap items-end gap-2">
      <Field className="flex-1" label={t("threadAttachPage")}>
        <Select value=""
          onChange={event => {
            const page = pages?.find(item => item._id === event.target.value);
            if (!page) return;
            draft.update({ link: { kind: "page", pageId: page._id } });
            picked();
          }}>
          <option value="">{t(!pages ? "syncing" : linkable?.length ? "threadSelectPage" : "threadPublishFirst")}</option>
          {linkable?.map(page => <option key={page._id} value={page._id}>{page.title === undefined ? page.entryPath : pageName(page.title, language)} · {formatDate(page.publishedAt)}</option>)}
        </Select>
      </Field>
      <Button type="button" variant="outline" onClick={() => onPicker({ kind: "page", publishing: true })}>{t("publishPage")}</Button>
      <Button type="button" variant="ghost" onClick={() => onPicker(undefined)}>{t("cancel")}</Button>
    </div>
    {picker.publishing && <Dialog open title={t("publishPage")} onOpenChange={open => {
      if (!open && !pageUploadBusy) onPicker({ kind: "page" });
    }}>
      <Suspense fallback={<Loading />}>
        <TicketPages ticket={ticket} staff onPublishingChange={setPageUploadBusy} onPublished={pageId => {
          draft.update({ link: { kind: "page", pageId } });
          onPicker(undefined);
          draft.owner.setError(null);
        }} />
      </Suspense>
    </Dialog>}
  </>;
}

function Row({ id, ticket, draft, state, textarea, canEdit, choosing, extras, yesNo, tooLong, mediaEnabled, sendAt, onPicker, message, attach, submit }: ComponentProps<StaffReplyTools["Row"]>) {
  const { t } = useI18n();
  const copy = useStaffQuestionCopy();
  const { link, requestReply, yesNo: wantsYesNo } = useSyncExternalStore(draft.subscribe, draft.getSelection);
  return <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-1 gap-y-1.5 max-sm:grid-cols-[minmax(0,1fr)_var(--control)]">
    {message}
    {requestReply && <div className="col-span-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <Segmented label={copy.replyKind} value={yesNo ? "yesno" : "written"} aria-describedby={extras || yesNo ? id + "-kind" : undefined}
        onChange={value => {
          if (!canEdit || (value === "yesno" && extras)) return;
          draft.update({ yesNo: value === "yesno" });
          textarea.current?.focus({ preventScroll: true });
        }}
        options={[
          { value: "written", label: copy.writtenReply, icon: <PenLine aria-hidden /> },
          { value: "yesno", label: copy.yesNoButtons, icon: <Check aria-hidden /> },
        ]} />
      {(extras || yesNo) && <p id={id + "-kind"} className={cn("text-xs", tooLong ? "text-destructive" : "text-muted-foreground")}>
        {extras ? copy.yesNoNoExtras : copy.yesNoLimit(state.description.trim().length, ASK_LIMITS.prompt)}
      </p>}
    </div>}
    <div className={cn("flex flex-wrap items-center gap-1", sendAt === undefined ? "max-sm:col-span-2" : cn("max-sm:pe-28", heldRow(requestReply)))}>
      {sendAt !== undefined ? <HeldReply until={sendAt} onStop={() => { draft.dontSend(); textarea.current?.focus({ preventScroll: true }); }} /> : <>
      {attach}
      {choosing && mediaEnabled && ticket.media.length > 0 && <Button type="button" size="sm" variant="ghost" className={replyAction}
        disabled={!canEdit} hint={t("threadCiteEvidence")} onClick={() => onPicker({ kind: "evidence" })}>
        <MapPin aria-hidden /><span className="max-sm:sr-only">{t("threadCiteEvidence")}</span>
      </Button>}
      {choosing && <Button type="button" size="sm" variant="ghost" className={replyAction} disabled={!canEdit} hint={t("threadLink")}
        onClick={() => onPicker({ kind: "link", value: link?.kind === "external" ? link.url : "" })}>
        <Link2 aria-hidden /><span className="max-sm:sr-only">{t("threadLink")}</span>
      </Button>}
      {choosing && mediaEnabled && <Button type="button" size="sm" variant="ghost" className={replyAction} disabled={!canEdit} hint={t("threadAttachPage")} onClick={() => onPicker({ kind: "page" })}>
        <FileCode2 aria-hidden /><span className="max-sm:sr-only">{t("threadAttachPage")}</span>
      </Button>}
      <Choice className="px-1.5 text-muted-foreground" checked={requestReply} disabled={!canEdit}
        onChange={event => draft.update({ requestReply: event.target.checked })}><span title={t("threadRequestReplyHint")}>{t("threadRequestReply")}</span></Choice>
      </>}
    </div>
    {submit}
  </div>;
}

/** The last moment to stop a reply before the customer reads it. */
function HeldReply({ until, onStop }: { until: number; onStop: () => void }) {
  const copy = useStaffCopy();
  const seconds = useSecondsLeft(until);
  return <>
    <span role="status" className="sr-only">{copy.replyHeld}</span>
    <span aria-hidden className="px-1.5 text-control tabular-nums text-muted-foreground">{copy.sendingIn(seconds)}</span>
    <Button type="button" size="sm" variant="outline" onClick={onStop}><X aria-hidden />{copy.dontSend}</Button>
  </>;
}
