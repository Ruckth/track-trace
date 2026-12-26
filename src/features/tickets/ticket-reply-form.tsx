import { Camera, Check, FileCode2, Images, Link2, MapPin, Maximize2, MessageCircleQuestion, Minimize2, PenLine, Paperclip, PlayCircle, Plus, Send, X } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { toast } from "sonner";
import { customerReplied } from "@/components/ticket-customer-reply";
import { LostPhoto, useCameraButton, usePhoneCamera } from "@/components/phone-camera";
import { stretchedTarget } from "@/components/ticket-row";
import { Button, IconButton } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Progress } from "@/components/ui/progress";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessageKey, localizeError, useI18n } from "@/lib/i18n";
import { useStaffAskActions } from "@/features/questions/adapters/staff-asks";
import { useStaffQuestionCopy } from "@/features/questions/staff-question-copy";
import { ASK_LIMITS } from "../../../shared/customer-asks";
import { pageName } from "../../../shared/ticket-pages";
import { DOUBLE_CLICK_MS, HOLD_MS, useSecondsLeft } from "@/lib/held-action";
import { useStaffCopy } from "@/lib/staff-copy";
import { formatClock, isActiveAnnotation, type Ticket } from "@/lib/types";
import { splitReply } from "@/lib/cut-text";
import { COMPUTER, useMediaQuery } from "@/lib/use-media-query";
import { addPlace, type DroppedFiles } from "@/lib/file-drop";
import { computeMediaCapacity, partitionMediaFiles } from "@/lib/media-ux-copy";
import { cn } from "@/lib/utils";
import { errorCode } from "../../../shared/errors";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { MAX_TICKET_REPLY_LINK_LENGTH, normalizeTicketReplyUrl } from "../../../shared/ticket-reply-link";
import { useDraftAdapter, useTicketCapabilities } from "./adapter";
import type { SendArgs, TicketMessage as Message } from "./adapters/conversation";
import { useConversationPages } from "./adapters/pages";
import { useChatCopy } from "./chat/chat-copy";
import { FilesNote, type FilesTaken } from "./chat/files-note";
import { ReplyCountLine, replyCount } from "./chat/reply-count";
import { isDraftSubmitting, type DraftSnapshot } from "./draft";
import { SendingNote } from "./stalled-note";
import type { Delivery, QuotedTicketMessage, ReplyLink, TicketAnswer, TicketReplyDraft } from "./reply-draft";

const TicketPages = lazy(() => import("./ticket-pages").then(module => ({ default: module.TicketPages })));

const replyNoReceiptErrors = new Set([
  "COMMENT_NOT_FOUND", "INVALID_INPUT", "MEDIA_UNAVAILABLE", "PAGE_UNAVAILABLE", "TICKET_RESOLVED", "VERSION_CONFLICT",
]);

const yesNoNoReceiptErrors = new Set([
  ...replyNoReceiptErrors, "ASK_INCOMPLETE", "ASK_INVALID", "ASK_LIMIT", "ASK_TOO_LARGE", "ASK_UNAVAILABLE",
]);

const replyAction = "max-sm:size-control max-sm:p-0";
const sendAction = "mb-[calc((var(--control)-var(--button))/2)] max-sm:size-button max-sm:p-0";
/** Drawn as a picture on every screen. */
const sendPicture = "mb-[calc((var(--control)-var(--button))/2)] size-button p-0";
const iconAction = "size-control min-w-control p-0 text-muted-foreground";
/** From this many lines on, a customer can have more room to write. */
const MANY_LINES = 3;
const noCamera = { preload: async () => {}, isReady: () => false };
/** A press on a button beside the words leaves the focus in them, so the keyboard of a phone stays open. */
const keepKeyboard = { onMouseDown: (event: MouseEvent) => event.preventDefault() };

export function TicketReplyForm({ draft, state, ticket, role, writable, divided, textarea, send, post, needsAnswer, currentAnswer, question, bigger = false, onBigger, typing = false, camera, onCamera, notFixed = false, onAnswer }: {
  /** A line above, when something stands over the form. */
  divided: boolean;
  /** Customers only: the box takes the place of the messages. */
  bigger?: boolean; onBigger?: (bigger: boolean) => void;
  /** The keyboard of a phone is open, so the words need the room. */
  typing?: boolean;
  /** Customers on a phone: opens the camera over the chat. */
  camera?: { preload: () => Promise<void>; isReady: () => boolean }; onCamera?: () => void;
  /** They just said it is not fixed yet, so the next words are about how it is now. */
  notFixed?: boolean;
  needsAnswer: boolean; currentAnswer?: TicketAnswer; question?: QuotedTicketMessage | null; onAnswer: () => void; draft: TicketReplyDraft; state: DraftSnapshot; ticket: Ticket; role: Message["role"]; writable: boolean;
  textarea: RefObject<HTMLTextAreaElement | null>; send: (args: SendArgs) => Promise<void>;
  /** Customers only: words without files go into the chat at once, and the box is free for the next ones. Resolves with whether they arrived. */
  post?: (args: SendArgs) => Promise<boolean>;
}) {
  const { t, language, formatDate } = useI18n();
  const { createUploadIntent, cancelUploadIntent } = useDraftAdapter();
  const mediaEnabled = useTicketCapabilities()?.mediaEnabled === true;
  const messageId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const { ask, prompt } = useConfirm();
  const { owner } = draft;
  const staffCopy = useStaffQuestionCopy();
  const words = useStaffCopy();
  const copy = useChatCopy();
  const { sendYesNo } = useStaffAskActions();
  const { replyTo, evidence, link, requestReply, yesNo: wantsYesNo, answer, submittedAnswer, lostFiles } = useSyncExternalStore(draft.subscribe, draft.getSelection);
  const setEvidence = (next?: MessageEvidenceInput) => draft.update({ evidence: next });
  const setLink = (next?: ReplyLink) => draft.update({ link: next });
  const [linkField, setLinkField] = useState<string>();
  const [pickingPage, setPickingPage] = useState(false);
  const [pickingEvidence, setPickingEvidence] = useState(false);
  const [publishingPage, setPublishingPage] = useState(false);
  const [pageUploadBusy, setPageUploadBusy] = useState(false);
  const [sent, setSent] = useState<"replySent" | "questionSent">();
  const [taken, setTaken] = useState<FilesTaken & { nonce: number }>();
  const form = useRef<HTMLFormElement>(null);
  const pages = useConversationPages(ticket._id, role === "staff" && mediaEnabled && (pickingPage || link?.kind === "page"));
  // A page only staff can open cannot go to the customer in a reply.
  const linkable = pages?.filter(page => page.url);
  const activeAnnotations = (ticket.annotations ?? []).filter(isActiveAnnotation);
  const progress = state.progress;
  const busy = isDraftSubmitting(state);
  const sendAt = useSyncExternalStore(draft.subscribe, draft.getSendAt);
  const locked = busy || state.retryLocked || sendAt !== undefined;
  // A held reply goes with the Ticket as it is then, and may go after this form has closed.
  const latest = useRef(ticket);
  const open = useRef(false);
  useEffect(() => { latest.current = ticket; }, [ticket]);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  const canEdit = writable && !locked && (!needsAnswer || Boolean(answer ?? currentAnswer));
  const canSubmit = state.retryLocked || (writable && (!needsAnswer || (answer !== null && Boolean(answer ?? currentAnswer))));
  const canTakeFiles = canEdit && mediaEnabled && !(role === "staff" && requestReply && wantsYesNo === true);
  const hasReply = Boolean(state.description.trim() || link || state.items.length);
  // Two buttons carry one short question and nothing else.
  const extras = Boolean(state.items.length || link || replyTo || evidence);
  const yesNo = role === "staff" && requestReply && wantsYesNo === true && !extras;
  const count = yesNo ? undefined : replyCount(state.description);
  const tooLong = yesNo ? state.description.trim().length > ASK_LIMITS.prompt : count?.kind === "over";
  const quoteLabel = replyTo && (replyTo.link?.kind === "page" ? pageName(replyTo.link.title, language) : replyTo.body || replyTo.link?.url || t("threadReply"));

  function addFiles({ files, folders }: DroppedFiles) {
    if (!canTakeFiles || !(files.length || folders.length)) return;
    // The limit is for the whole Ticket. The draft makes every photo smaller and checks again then.
    const { accepted, rejected } = partitionMediaFiles(files, [...ticket.media.map(file => ({ isVideo: file.type.startsWith("video/") })), ...state.items]);
    setTaken(before => ({ added: accepted.length, rejected, folders, nonce: (before?.nonce ?? 0) + 1 }));
    if (!accepted.length) return;
    owner.addFiles(accepted);
    owner.setError(null);
    draft.update({ lostFiles: undefined });
    setSent(undefined);
  }

  const phone = usePhoneCamera(ticket._id, files => addFiles({ files, folders: [] }));
  const cameraButton = useCameraButton(camera ?? noCamera, () => {
    // Full before it opens: the reason stands where the photos would be.
    if (computeMediaCapacity([...ticket.media.map(file => ({ isVideo: file.type.startsWith("video/") })), ...state.items]).imageRemaining > 0) onCamera?.();
    else setTaken(before => ({ added: 0, rejected: [], folders: [], full: true, nonce: (before?.nonce ?? 0) + 1 }));
  }, phone.open);

  // The whole conversation takes dropped files, not only this box.
  const take = useRef(addFiles);
  useEffect(() => { take.current = addFiles; });
  useEffect(() => {
    const chat = form.current?.closest("[data-chat]");
    if (chat && canTakeFiles) return addPlace(chat, { take: dropped => take.current(dropped) });
  }, [canTakeFiles]);

  function addLink(value: string) {
    try {
      setLink({ kind: "external", url: normalizeTicketReplyUrl(value) });
      setLinkField(undefined);
      setPickingPage(false);
      owner.setError(null);
      setSent(undefined);
      return true;
    } catch { owner.setError(new Error("INVALID_LINK")); return false; }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (sendAt !== undefined) {
      // Send turned into Send now under the pointer: a double click still means Send.
      if (sendAt - Date.now() < HOLD_MS - DOUBLE_CLICK_MS) void draft.sendNow();
      return;
    }
    if (!canSubmit || busy || !hasReply || tooLong || linkField !== undefined || pickingPage || pickingEvidence) return;
    setSent(undefined);
    const selectedAnswer = answer === undefined ? currentAnswer : answer ?? undefined;
    if (post && !state.items.length && !state.retryLocked) {
      const words = post(argsFor(state.description, owner.getSnapshot().idempotencyKey, selectedAnswer));
      owner.discard();
      draft.clear();
      setTaken(undefined);
      void words.then(arrived => { if (arrived && open.current) setSent("replySent"); });
      return;
    }
    const boundAnswer = state.retryLocked ? submittedAnswer : selectedAnswer;
    if (!state.retryLocked) draft.update({ submittedAnswer: boundAnswer });
    // A customer reads a staff reply at once, so it waits a moment first. A retry has waited already.
    draft.send(() => deliver(boundAnswer), role === "staff" && !state.retryLocked);
  }

  function argsFor(text: string, requestId: string, boundAnswer?: TicketAnswer): SendArgs {
    const [first, ...rest] = splitReply(text);
    return {
      id: ticket._id, expectedVersion: boundAnswer?.version ?? latest.current.version, body: first?.body ?? "", more: rest.length ? rest.map(part => part.body) : undefined, requestId,
      inReplyTo: replyTo?._id, requestReply: role === "staff" ? requestReply : undefined, link,
      answeringRequest: role === "customer" ? Boolean(boundAnswer) : undefined,
      answerRequest: boundAnswer?.request,
      ...(evidence ? { evidence } : {}),
    };
  }

  async function deliver(boundAnswer?: TicketAnswer): Promise<Delivery> {
    // A retry may find that the first attempt went, which says nothing about the version.
    const retry = state.retryLocked;
    let moved: Delivery;
    const ok = await owner.submit({
      mediaEnabled: mediaEnabled && state.items.length > 0,
      createUploadIntent, cancelUploadIntent,
      noReceiptErrors: yesNo ? yesNoNoReceiptErrors : replyNoReceiptErrors,
      createTicket: async ({ requestId, description, media, uploadIntentId, uploadIntentSecret }) => {
        // A retry keeps the draft's requestId, so the question is asked once.
        if (yesNo) { moved = (await sendYesNo({ ticketId: ticket._id, prompt: description, requestId })).moved; return; }
        const { version, status } = latest.current;
        await send({ ...argsFor(description, requestId, boundAnswer), ...(media.length ? { media, uploadIntentId, uploadIntentSecret } : {}) });
        // Only a question or files check the version, and each moves it on by one.
        if (!retry && (requestReply || media.length)) moved = { from: version, to: version + Number(requestReply && status !== "waiting") + Number(media.length > 0) };
      },
      onCleanupError: error => toast.error(localizeError(error, t)),
    });
    if (ok) {
      draft.clear();
      setTaken(undefined);
      setSent(requestReply ? "questionSent" : "replySent");
    } else if (errorCode(owner.getSnapshot().error) === "VERSION_CONFLICT") {
      draft.update({ answer: null });
    }
    if (!ok && !open.current) toast.error(`${formatTicketNumber(ticket.ticketNumber, ticket.projectKey)} · ${localizeError(owner.getSnapshot().error, t)}`);
    return ok && moved;
  }

  // A customer writes in one row: files, link, words, send. Staff have more tools, on a row of their own.
  const customer = role === "customer";
  const computer = useMediaQuery(COMPUTER);
  const [manyLines, setManyLines] = useState(false);
  useLayoutEffect(() => {
    const box = textarea.current;
    if (!onBigger || !box) return;
    const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(box);
    setManyLines((box.scrollHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)) / parseFloat(lineHeight) > MANY_LINES - .5);
  }, [onBigger, textarea, state.description]);
  const choosing = !yesNo && linkField === undefined && !pickingPage && !pickingEvidence;
  const toolStyle = customer ? iconAction : replyAction;
  // While somebody writes on a phone, one button stands for both ways to add a photo.
  const [showAdd, setShowAdd] = useState(false);
  if (showAdd && !typing) setShowAdd(false);
  const folded = customer && typing && !showAdd && !bigger;
  const attach = mediaEnabled && !yesNo && <><input ref={fileInput} data-slot="ticket-reply-files" type="file" accept="image/*,video/*" hidden multiple
    onChange={event => { addFiles({ files: Array.from(event.target.files ?? []), folders: [] }); event.target.value = ""; }} />
    {onCamera && phone.input}
    {folded ? <IconButton className="text-muted-foreground" label={copy.addPhoto} disabled={!canEdit} onClick={() => setShowAdd(true)} {...keepKeyboard}><Plus aria-hidden /></IconButton> : <>
      {onCamera && <IconButton className="text-muted-foreground" data-camera-button label={t("camera")} disabled={!canEdit} {...cameraButton}><Camera aria-hidden /></IconButton>}
      <Button type="button" size="sm" variant="ghost" className={toolStyle} disabled={!canEdit} hint={t("threadAddMedia")} onClick={() => fileInput.current?.click()} {...customer && keepKeyboard}>
        {customer ? <Images aria-hidden /> : <Paperclip aria-hidden />}<span className={customer ? "sr-only" : "max-sm:sr-only"}>{t("threadAddMedia")}</span>
      </Button>
    </>}</>;
  // A customer quotes a file from the file itself, and an address in the words is enough.
  const cite = !customer && choosing && mediaEnabled && ticket.media.length > 0 && <Button type="button" size="sm" variant="ghost" className={replyAction}
    disabled={!canEdit} hint={t("threadCiteEvidence")} onClick={() => setPickingEvidence(true)}>
    <MapPin aria-hidden /><span className="max-sm:sr-only">{t("threadCiteEvidence")}</span>
  </Button>;
  const addAddress = !customer && choosing && <Button type="button" size="sm" variant="ghost" className={replyAction} disabled={!canEdit} hint={t("threadLink")} onClick={() => setLinkField(link?.kind === "external" ? link.url : "")}>
    <Link2 aria-hidden /><span className="max-sm:sr-only">{t("threadLink")}</span>
  </Button>;
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Some keyboards choose a word with Enter. Browsers say so in two ways.
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const always = event.metaKey || event.ctrlKey;
    if (!always && (!computer || event.shiftKey || event.altKey)) return;
    event.preventDefault();
    // While a staff reply waits, only its buttons decide.
    if (!event.repeat && sendAt === undefined) event.currentTarget.form?.requestSubmit();
  }
  const placeholder = yesNo ? staffCopy.yesNoPlaceholder : notFixed ? copy.howIsItNow : needsAnswer && question ? copy.writeAnswer : t(needsAnswer ? "threadWriteUpdate" : "threadWriteReply");
  const message = <Textarea grow={!bigger} id={messageId} ref={textarea} className={cn("min-w-0", !customer && "sm:col-span-2", customer && "rounded-[1.375rem] px-3.5", manyLines && onBigger && "pe-11", bigger && "h-full resize-none rounded-xl")} placeholder={placeholder} readOnly={!canEdit} onKeyDown={onKeyDown}
    value={state.description} onChange={event => {
      owner.setDescription(event.target.value);
      // An emptied box is a new start.
      if (!event.target.value && lostFiles) draft.update({ lostFiles: undefined });
      setSent(undefined);
    }}
    onPaste={event => {
      if (!canEdit) return;
      const files = event.clipboardData.files;
      if (yesNo) return;
      if (files.length && mediaEnabled) { event.preventDefault(); addFiles({ files: Array.from(files), folders: [] }); return; }
      const text = event.clipboardData.getData("text").trim();
      if (!state.description && !link && /^https:\/\/\S+$/i.test(text) && addLink(text)) event.preventDefault();
    }} />;
  const heldRow = `max-sm:col-[1/-1] ${requestReply ? "max-sm:row-start-3" : "max-sm:row-start-2"}`;
  // On a phone Send stands beside the words for everyone, where the keyboard cannot cover it.
  // "Send now" is wider, so there it joins the countdown below and the words keep their lines.
  const submitButton = <Button type="submit" busy={busy} {...customer && keepKeyboard} size={customer ? "default" : "sm"} hint={customer ? t("sendReply") : undefined} className={cn(sendAt === undefined && (customer ? sendPicture : sendAction), !customer && (sendAt === undefined ? "max-sm:col-start-2 max-sm:row-start-1" : cn("max-sm:justify-self-end", heldRow)))}
    disabled={sendAt === undefined && !busy && (!canSubmit || !hasReply || tooLong || linkField !== undefined || pickingPage || pickingEvidence)}>
    <Send aria-hidden className={sendAt === undefined ? undefined : "max-sm:hidden"} /><span className={customer ? "sr-only" : sendAt === undefined ? "max-sm:sr-only" : undefined}>{sendAt === undefined ? t("sendReply") : words.sendNow}</span>
  </Button>;
  const failed = state.error == null ? undefined : errorMessageKey(state.error);
  // One sentence says that the outcome is unknown, in the box when there is one.
  const unsure = state.retryLocked && !busy;

  // The customer's own page already says "Fixed" at the top.
  if (!writable && !hasReply && !state.retryLocked) return role === "staff" ? <p className="py-2 text-sm text-muted-foreground">{t("threadResolved")}</p> : null;
  return <><form ref={form} onSubmit={submit} onFocusCapture={() => {
    if (role === "customer" && !locked && draft.getSelection().answer === undefined && (!needsAnswer || currentAnswer)) {
      draft.update({ answer: currentAnswer ?? null });
    }
  }} onKeyDown={event => {
    if (event.key !== "Escape" || publishingPage || (linkField === undefined && !pickingPage && !pickingEvidence)) return;
    event.preventDefault();
    event.stopPropagation();
    setLinkField(undefined);
    setPickingPage(false);
    setPickingEvidence(false);
    owner.setError(null);
    textarea.current?.focus();
  }} className={cn("min-w-0 space-y-1.5 pt-2", divided && "border-t", bigger && "flex min-h-0 flex-1 flex-col",
    // Staff read the Ticket around it, so it only stays in view.
    !customer && "sticky bottom-0 z-10 bg-background pb-1.5")}>
    <label htmlFor={messageId} className="sr-only">{t("replyLabel")}</label>
    {/* Writing already answers the question right above. This line is for a reply that was begun before it. */}
    {needsAnswer && answer === null && <div className="relative flex min-h-control min-w-0 items-center gap-2 border-l-2 border-primary px-2.5 text-control">
      <MessageCircleQuestion aria-hidden className="size-4 shrink-0 text-primary" />
      <button type="button" className={cn("shrink-0 font-semibold text-primary disabled:opacity-60", stretchedTarget)} disabled={locked || !currentAnswer}
        onClick={() => { onAnswer(); textarea.current?.focus(); }}>{t(question ? "threadAnswerQuestion" : "threadWriteUpdate")}</button>
      {question?.body && <span className="min-w-0 truncate text-muted-foreground">{question.body}</span>}
    </div>}
    {quoteLabel && <div className="flex min-w-0 items-center gap-2 border-l-2 border-primary/50 px-2.5">
      <p className="line-clamp-2 flex-1 text-xs">{t("threadQuoting", { quote: quoteLabel })}</p>
      <IconButton disabled={!canEdit} onClick={() => draft.update({ replyTo: undefined })} label={t("threadRemoveQuote")}><X aria-hidden /></IconButton>
    </div>}
    {evidence && <ComposerEvidenceQuote ticket={ticket} evidence={evidence} canEdit={canEdit} onRemove={() => setEvidence(undefined)} />}
    {(link || state.items.length > 0) && <ul className="flex flex-wrap gap-2">
      {link && <li className="flex max-w-full min-w-0 items-center gap-1 rounded-md border pl-2 text-xs">
        <span className="min-w-0 [overflow-wrap:anywhere]">{link.kind === "external" ? link.url : pages?.find(page => page._id === link.pageId)?.entryPath ?? t("threadHostedPage")}</span>
        <IconButton disabled={!canEdit} onClick={() => setLink(undefined)} label={t("threadRemoveLink")}><X aria-hidden /></IconButton>
      </li>}
      {state.items.map(file => <li key={file.id} className="flex max-w-full min-w-0 items-center gap-1 rounded-md border pl-2 text-xs">
        {!file.isVideo && <img src={file.previewUrl} width={28} height={28} alt="" className="size-7 rounded object-cover" />}
        <span className="min-w-0 [overflow-wrap:anywhere]">{file.file.name}</span>
        <IconButton disabled={!canEdit} label={t("removeFile", { name: file.file.name })}
          onClick={() => owner.remove(file)}><X aria-hidden /></IconButton>
      </li>)}
    </ul>}
    {linkField !== undefined && <Field id={messageId + "-link"} label={t("threadLinkAddress")}>
      <div className="flex flex-wrap gap-1.5">
        <Input value={linkField} type="url" maxLength={MAX_TICKET_REPLY_LINK_LENGTH} placeholder="https://" className="min-w-32 flex-1"
          onChange={event => setLinkField(event.target.value)} onKeyDown={event => {
            if (event.key === "Enter") { event.preventDefault(); addLink(linkField); }
          }} />
        <Button type="button" variant="outline" onClick={() => addLink(linkField)}>{t("threadAddLink")}</Button>
        <Button type="button" variant="ghost" onClick={() => { setLinkField(undefined); owner.setError(null); }}>{t("cancel")}</Button>
      </div>
    </Field>}
    {pickingPage && <div className="flex flex-wrap items-end gap-2">
      <Field className="flex-1" label={t("threadAttachPage")}>
        <Select value=""
          onChange={event => {
            const page = pages?.find(item => item._id === event.target.value);
            if (!page) return;
            setLink({ kind: "page", pageId: page._id });
            setPickingPage(false);
            owner.setError(null);
            setSent(undefined);
          }}>
          <option value="">{t(!pages ? "syncing" : linkable?.length ? "threadSelectPage" : "threadPublishFirst")}</option>
          {linkable?.map(page => <option key={page._id} value={page._id}>{page.title === undefined ? page.entryPath : pageName(page.title, language)} · {formatDate(page.publishedAt)}</option>)}
        </Select>
      </Field>
      <Button type="button" variant="outline" onClick={() => setPublishingPage(true)}>{t("publishPage")}</Button>
      <Button type="button" variant="ghost" onClick={() => setPickingPage(false)}>{t("cancel")}</Button>
    </div>}
    {pickingEvidence && <div className="flex flex-wrap items-end gap-2">
      <Field className="flex-1" label={t("threadCiteEvidence")}>
        <Select autoFocus value=""
          onChange={event => {
            const value = event.target.value;
            if (!value) return;
            const sep = value.indexOf(":");
            const kind = value.slice(0, sep);
            const id = value.slice(sep + 1);
            if (kind === "media") setEvidence({ kind: "media", mediaKey: id });
            else if (kind === "annotation") setEvidence({ kind: "annotation", annotationId: id });
            setPickingEvidence(false);
            owner.setError(null);
            setSent(undefined);
            requestAnimationFrame(() => textarea.current?.focus());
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
      <Button type="button" variant="ghost" onClick={() => { setPickingEvidence(false); textarea.current?.focus(); }}>{t("cancel")}</Button>
    </div>}
    {role === "staff" && publishingPage && <Dialog open title={t("publishPage")} onOpenChange={open => {
      if (!open && !pageUploadBusy) setPublishingPage(false);
    }}>
      <Suspense fallback={<Loading />}>
        <TicketPages ticket={ticket} staff onPublishingChange={setPageUploadBusy} onPublished={pageId => {
          setLink({ kind: "page", pageId });
          setPublishingPage(false);
          setPickingPage(false);
          owner.setError(null);
        }} />
      </Suspense>
    </Dialog>}
    {taken && <FilesNote key={taken.nonce} taken={taken} />}
    {onCamera && <LostPhoto place={ticket._id} />}
    {lostFiles && !state.items.length && <p className="px-1 text-xs text-muted-foreground">{copy.photosLost(lostFiles)}</p>}
    <ReplyCountLine count={count} />
    {/* Without a question to read, say what the team wants. */}
    {customer && needsAnswer && !question && (question === null || !ticket.latestReply?.awaitingCustomer) && <p className="px-1 text-sm">{t("threadTeamWaits")}</p>}
    {/* In the bigger box the words have the whole width, and the buttons stand below them. */}
    {customer ? <div className={cn("min-w-0 gap-1", bigger ? "grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)_auto]" : "flex items-end")}>
      <div className="flex shrink-0">{attach}</div>
      <div className={cn("relative flex min-w-0", bigger ? "col-span-3 row-start-1 min-h-0" : "flex-1")}>
        {message}
        {onBigger && (bigger || manyLines) && <IconButton size="sm" className="absolute end-1 top-1 bg-background text-muted-foreground" label={bigger ? copy.smaller : copy.bigger}
          {...keepKeyboard} onClick={() => onBigger(!bigger)}>{bigger ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}</IconButton>}
      </div>
      <div className={cn("flex", bigger && "col-start-3")}>{submitButton}</div>
    </div>
    : <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-1 gap-y-1.5 max-sm:grid-cols-[minmax(0,1fr)_var(--control)]">
    {message}
    {requestReply && <div className="col-span-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <Segmented label={staffCopy.replyKind} value={yesNo ? "yesno" : "written"} aria-describedby={extras || yesNo ? messageId + "-kind" : undefined}
        onChange={value => {
          if (!canEdit || (value === "yesno" && extras)) return;
          draft.update({ yesNo: value === "yesno" });
          textarea.current?.focus();
        }}
        options={[
          { value: "written", label: staffCopy.writtenReply, icon: <PenLine aria-hidden /> },
          { value: "yesno", label: staffCopy.yesNoButtons, icon: <Check aria-hidden /> },
        ]} />
      {(extras || yesNo) && <p id={messageId + "-kind"} className={cn("text-xs", tooLong ? "text-destructive" : "text-muted-foreground")}>
        {extras ? staffCopy.yesNoNoExtras : staffCopy.yesNoLimit(state.description.trim().length, ASK_LIMITS.prompt)}
      </p>}
    </div>}
    <div className={cn("flex flex-wrap items-center gap-1", sendAt === undefined ? "max-sm:col-span-2" : cn("max-sm:pe-28", heldRow))}>
      {sendAt !== undefined ? <HeldReply until={sendAt} onStop={() => { draft.dontSend(); textarea.current?.focus(); }} /> : <>
      {attach}{cite}{addAddress}
      {choosing && mediaEnabled && <Button type="button" size="sm" variant="ghost" className={replyAction} disabled={!canEdit} hint={t("threadAttachPage")} onClick={() => setPickingPage(true)}>
        <FileCode2 aria-hidden /><span className="max-sm:sr-only">{t("threadAttachPage")}</span>
      </Button>}
      <Choice className="px-1.5 text-muted-foreground" checked={requestReply} disabled={!canEdit}
        onChange={event => draft.update({ requestReply: event.target.checked })}><span title={t("threadRequestReplyHint")}>{t("threadRequestReply")}</span></Choice>
      </>}
    </div>
    {submitButton}
    </div>}
    {state.retryLocked && !busy && <Button type="button" variant="outline" size="sm" onClick={async () => {
      if (!await ask({ title: t("discardDraft"), description: t("threadDiscardReplyConfirm"), confirmLabel: t("discardDraft") })) return;
      owner.discard();
      draft.clear();
    }}>{t("discardDraft")}</Button>}
    {failed && <Notice>{t(unsure && failed === "submissionUnknown" ? "threadRetry" : failed)}</Notice>}
    {state.stage === "upload" && <div className="flex items-center gap-2">
      {progress !== null && <Progress className="flex-1" value={progress} label={t("submitting")} />}
      <Button type="button" variant="ghost" size="sm" className="ms-auto" onClick={owner.cancel}>{t("cancelUpload")}</Button>
    </div>}
    {/* A sent reply already stands in the customer's chat with its check mark. */}
    <p role="status" className={cn("text-sm text-muted-foreground", customer && !busy && !unsure && writable && "sr-only")}>
      {busy ? <SendingNote stage={state.stage} stalled={state.stalled}>{t("threadSending")}</SendingNote>
        : unsure ? failed !== "submissionUnknown" && t("threadRetry") : !writable ? t("threadClosed") : sent && !(sent === "questionSent" && customerReplied(ticket)) ? t(sent) : null}
    </p>
  </form>{prompt}</>;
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

function ComposerEvidenceQuote({ ticket, evidence, canEdit, onRemove }: {
  ticket: Ticket; evidence: MessageEvidenceInput; canEdit: boolean; onRemove: () => void;
}) {
  const { t } = useI18n();
  let content;
  if (evidence.kind === "media") {
    const file = ticket.media.find(item => item.key === evidence.mediaKey);
    content = file ? (
      <div className="min-w-0 flex-1 py-1">
        <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
          {file.type.startsWith("video/")
            ? <PlayCircle className="size-3.5 shrink-0 text-primary" aria-hidden />
            : <Paperclip className="size-3.5 shrink-0 text-primary" aria-hidden />}
          <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{file.name}</span>
        </p>
      </div>
    ) : <p className="flex-1 py-1 text-xs text-destructive">{t("mediaUnavailable")}</p>;
  } else {
    const note = (ticket.annotations ?? []).find(item => item.id === evidence.annotationId && isActiveAnnotation(item));
    const file = note ? ticket.media[note.mediaIndex] : undefined;
    content = note && file ? (
      <div className="min-w-0 flex-1 space-y-0.5 py-1">
        <p className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
          {note.kind === "time"
            ? <span className="inline-flex shrink-0 items-center rounded bg-primary px-1.5 font-mono text-xs font-semibold text-primary-foreground">{formatClock(note.time ?? 0)}</span>
            : <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{note.label}</span>}
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {note.kind === "time"
              ? t("threadAboutMoment", { file: file.name, time: formatClock(note.time ?? 0) })
              : t("threadAboutNote", { file: file.name, label: note.label })}
          </span>
        </p>
        <p className="line-clamp-2 text-xs text-muted-foreground">{note.text}</p>
      </div>
    ) : <p className="flex-1 py-1 text-xs text-destructive">{t("commentMissing")}</p>;
  }
  return <div className="flex min-w-0 items-center gap-2 border-l-2 border-primary px-2.5 py-1">
    {content}
    <IconButton disabled={!canEdit} onClick={onRemove} label={t("threadRemoveEvidence")}><X aria-hidden /></IconButton>
  </div>;
}
