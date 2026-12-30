import { Camera, Images, Maximize2, MessageCircleQuestion, Minimize2, Paperclip, Plus, Send, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { toast } from "sonner";
import { customerReplied } from "@/components/ticket-customer-reply";
import { LostPhoto, useCameraButton, usePhoneCamera } from "@/components/phone-camera";
import { stretchedTarget } from "@/components/ticket-row";
import { Button, IconButton } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Notice } from "@/components/ui/notice";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { errorMessageKey, localizeError, useI18n } from "@/lib/i18n";
import { ASK_LIMITS } from "../../../shared/customer-asks";
import { pageName } from "../../../shared/ticket-pages";
import { DOUBLE_CLICK_MS, HOLD_MS } from "@/lib/held-action";
import { isActiveAnnotation, type PendingMedia, type Ticket } from "@/lib/types";
import { splitReply } from "@/lib/cut-text";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { notesPerFile } from "@/lib/pending-annotations";
import { COMPUTER, useMediaQuery } from "@/lib/use-media-query";
import { keepKeyboard } from "@/lib/visible-area";
import { addPlace, type DroppedFiles } from "@/lib/file-drop";
import { usePaste } from "@/lib/use-paste";
import { partitionMediaFiles, roomBeside } from "@/lib/media-ux-copy";
import { cn } from "@/lib/utils";
import { errorCode } from "../../../shared/errors";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { MAX_TICKET_REPLY_LINK_LENGTH, normalizeTicketReplyUrl } from "../../../shared/ticket-reply-link";
import { useDraftAdapter, useTicketCapabilities } from "./adapter";
import type { SendArgs } from "./adapters/conversation";
import { useChatCopy } from "./chat/chat-copy";
import { FilesNote, type FilesTaken } from "./chat/files-note";
import { QuotedFile } from "./chat/quoted-file";
import { ReplyCountLine, replyCount } from "./chat/reply-count";
import { replyNoReceiptErrors } from "./deliver-reply";
import { isDraftSubmitting, type DisposableTicketDraft, type DraftSnapshot } from "./draft";
import { SendingNote } from "./stalled-note";
import type { Delivery, QuotedTicketMessage, ReplyLink, TicketAnswer, TicketReplyDraft } from "./reply-draft";

/** Their code comes with the first photo. */
const PhotoTray = lazyWithPreload(() => import("@/components/photo-tray").then(module => module.PhotoTray));
const DraftPhotos = lazyWithPreload(() => import("./draft-photos").then(module => module.DraftPhotos));
/** When the finger goes down on the button for photos: the phone's picker stays open long enough for their code to arrive. */
const fetchPhotoCode = () => {
  void PhotoTray.preload();
  void DraftPhotos.preload();
  void import("@/lib/send-media").catch(() => undefined);
};

const sendAction = "mb-[calc((var(--control)-var(--button))/2)] max-sm:size-button max-sm:p-0";
/** Drawn as a picture on every screen. */
const sendPicture = "mb-[calc((var(--control)-var(--button))/2)] size-button p-0";
const iconAction = "size-control min-w-control p-0 text-muted-foreground";
/** From this many lines on, a customer can have more room to write. */
const MANY_LINES = 3;
const noCamera = { preload: async () => {}, isReady: () => false };

/** What is being chosen to go with a staff reply. Nothing is sent while one of these is open. */
export type ReplyPicker = { kind: "link"; value: string } | { kind: "page"; publishing?: boolean } | { kind: "evidence" };

/** The tools of the staff. Customers never load them: staff-reply-form.tsx brings them with its words. */
export type StaffReplyTools = {
  yesNoPlaceholder: string;
  /** On the button that sends a held reply. */
  sendNow: string;
  sendYesNo: (args: { ticketId: Ticket["_id"]; prompt: string; requestId: string }) => Promise<{ moved: Delivery }>;
  /** The errors that say the question was certainly not asked. */
  yesNoNoReceiptErrors: ReadonlySet<string>;
  PageName: ComponentType<{ ticketId: Ticket["_id"]; pageId: Extract<ReplyLink, { kind: "page" }>["pageId"]; enabled: boolean }>;
  /** The open picker, above the box. */
  Picker: ComponentType<{
    id: string; ticket: Ticket; picker: ReplyPicker | undefined; onPicker: (picker: ReplyPicker | undefined) => void; mediaEnabled: boolean;
    draft: TicketReplyDraft; textarea: RefObject<HTMLTextAreaElement | null>; onAddLink: (value: string) => void; onPicked: () => void;
  }>;
  /** The box, the buttons under it and Send. */
  Row: ComponentType<{
    id: string; ticket: Ticket; draft: TicketReplyDraft; state: DraftSnapshot; textarea: RefObject<HTMLTextAreaElement | null>;
    canEdit: boolean; choosing: boolean; extras: boolean; yesNo: boolean; tooLong: boolean; mediaEnabled: boolean; sendAt: number | undefined;
    onPicker: (picker: ReplyPicker) => void; message: ReactNode; attach: ReactNode; submit: ReactNode;
  }>;
};

/** A phone puts "Send now" on the row of the countdown, which is one lower under the yes or no choice. */
export const heldRow = (requestReply: boolean | undefined) => `max-sm:col-[1/-1] ${requestReply ? "max-sm:row-start-3" : "max-sm:row-start-2"}`;

export function TicketReplyForm({ draft, state, ticket, staff, writable, divided, textarea, send, post, onTheWay = [], needsAnswer, currentAnswer, question, bigger = false, onBigger, typing = false, camera, onCamera, notFixed = false, onAnswer }: {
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
  needsAnswer: boolean; currentAnswer?: TicketAnswer; question?: QuotedTicketMessage | null; onAnswer: () => void; draft: TicketReplyDraft; state: DraftSnapshot; ticket: Ticket; writable: boolean;
  /** Set for staff. Without it the form is the customer's. */
  staff?: StaffReplyTools;
  textarea: RefObject<HTMLTextAreaElement | null>; send: (args: SendArgs) => Promise<void>;
  /** Customers only: the message goes into the chat at once, and the box is free for the next one. Resolves with whether it arrived. */
  post?: (args: SendArgs, upload?: DisposableTicketDraft) => Promise<boolean>;
  /** Files sent before that are not on the Ticket yet. */
  onTheWay?: PendingMedia[];
}) {
  const { t, language, formatDate } = useI18n();
  const { createUploadIntent, cancelUploadIntent } = useDraftAdapter();
  const mediaEnabled = useTicketCapabilities()?.mediaEnabled === true;
  const messageId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const { ask, prompt } = useConfirm();
  const { owner } = draft;
  const copy = useChatCopy();
  const { replyTo, evidence, link, requestReply, yesNo: wantsYesNo, answer, submittedAnswer, lostFiles } = useSyncExternalStore(draft.subscribe, draft.getSelection);
  const setEvidence = (next?: MessageEvidenceInput) => draft.update({ evidence: next });
  const setLink = (next?: ReplyLink) => draft.update({ link: next });
  const [picker, setPicker] = useState<ReplyPicker>();
  const [sent, setSent] = useState<"replySent" | "questionSent">();
  const [taken, setTaken] = useState<FilesTaken & { nonce: number }>();
  /** The photo that is open, large. */
  const [openPhoto, setOpenPhoto] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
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
  // Also while a new question is still loading: nobody's typing may stop because the team asks something. Sending waits for it.
  const canEdit = writable && !locked;
  const canSubmit = state.retryLocked || (writable && (!needsAnswer || (answer !== null && Boolean(answer ?? currentAnswer))));
  const canTakeFiles = canEdit && mediaEnabled && !(staff && requestReply && wantsYesNo === true);
  const hasReply = Boolean(state.description.trim() || link || state.items.length);
  // Two buttons carry one short question and nothing else.
  const extras = Boolean(state.items.length || link || replyTo || evidence);
  const yesNo = staff !== undefined && requestReply && wantsYesNo === true && !extras;
  const count = yesNo ? undefined : replyCount(state.description);
  const tooLong = yesNo ? state.description.trim().length > ASK_LIMITS.prompt : count?.kind === "over";
  const quoteLabel = replyTo && (replyTo.link?.kind === "page" ? pageName(replyTo.link.title, language) : replyTo.body || replyTo.link?.url || t("threadReply"));

  /** The limit is for the whole Ticket. */
  const allMedia = [...ticket.media.map(file => ({ isVideo: file.type.startsWith("video/") })), ...onTheWay, ...state.items];
  /** What begins now is for the question that is open now. One that comes later does not take these words as its answer. */
  function begin() {
    if (!staff && !hasReply) draft.update({ answer: currentAnswer ?? (needsAnswer ? undefined : null) });
  }
  function addFiles({ files, folders }: DroppedFiles) {
    if (!canTakeFiles || !(files.length || folders.length)) return;
    // The draft makes every photo smaller and checks again then.
    const { accepted, rejected } = partitionMediaFiles(files, allMedia);
    setTaken(before => ({ added: accepted.length, rejected, folders, nonce: (before?.nonce ?? 0) + 1 }));
    if (!accepted.length) return;
    begin();
    owner.addFiles(accepted);
    owner.setError(null);
    draft.update({ lostFiles: undefined });
    setSent(undefined);
  }

  const phone = usePhoneCamera(ticket._id, files => addFiles({ files, folders: [] }));
  const cameraButton = useCameraButton(camera ?? noCamera, () => {
    // Full before it opens: the reason stands where the photos would be.
    if (roomBeside(allMedia).photos > 0) onCamera?.();
    else setTaken(before => ({ added: 0, rejected: [], folders: [], full: true, nonce: (before?.nonce ?? 0) + 1 }));
  }, phone.open);

  // The whole conversation takes dropped files, not only this box.
  const newest = useRef({ addFiles, allMedia });
  useEffect(() => { newest.current = { addFiles, allMedia }; });
  const dropLabel = t("dropIntoTicket");
  useEffect(() => {
    const chat = form.current?.closest("[data-chat]");
    if (chat && canTakeFiles) return addPlace(chat, { name: ticket._id, label: dropLabel, room: () => roomBeside(newest.current.allMedia), take: dropped => newest.current.addFiles(dropped) });
  }, [canTakeFiles, dropLabel, ticket._id]);
  usePaste({
    form: () => form.current, enabled: canEdit, onFiles: canTakeFiles ? files => addFiles({ files, folders: [] }) : undefined,
    onWords: words => !yesNo && !state.description && !link && /^https:\/\/\S+$/i.test(words.trim()) && addLink(words.trim()),
  });

  function addLink(value: string) {
    try {
      setLink({ kind: "external", url: normalizeTicketReplyUrl(value) });
      setPicker(current => current?.kind === "evidence" ? current : undefined);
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
    if (!canSubmit || busy || !hasReply || tooLong || picker) return;
    setSent(undefined);
    const selectedAnswer = answer === undefined ? currentAnswer : answer ?? undefined;
    if (post && !state.retryLocked) {
      const args = argsFor(state.description, state.idempotencyKey, selectedAnswer);
      const upload = state.items.length ? owner.split() : undefined;
      if (state.items.length && !upload) return;
      if (!upload) owner.discard();
      draft.clear();
      setTaken(undefined);
      void post(args, upload).then(arrived => { if (arrived && open.current) setSent("replySent"); });
      return;
    }
    const boundAnswer = state.retryLocked ? submittedAnswer : selectedAnswer;
    if (!state.retryLocked) draft.update({ submittedAnswer: boundAnswer });
    // A customer reads a staff reply at once, so it waits a moment first. A retry has waited already.
    draft.send(() => deliver(boundAnswer), staff !== undefined && !state.retryLocked);
  }

  function argsFor(text: string, requestId: string, boundAnswer?: TicketAnswer): SendArgs {
    const [first, ...rest] = splitReply(text);
    return {
      id: ticket._id, expectedVersion: boundAnswer?.version ?? latest.current.version, body: first?.body ?? "", more: rest.length ? rest.map(part => part.body) : undefined, requestId,
      inReplyTo: replyTo?._id, requestReply: staff ? requestReply : undefined, link,
      answeringRequest: staff ? undefined : Boolean(boundAnswer),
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
      noReceiptErrors: yesNo ? staff.yesNoNoReceiptErrors : replyNoReceiptErrors,
      createTicket: async ({ requestId, description, media, annotations, uploadIntentId, uploadIntentSecret }) => {
        // A retry keeps the draft's requestId, so the question is asked once.
        if (yesNo) { moved = (await staff.sendYesNo({ ticketId: ticket._id, prompt: description, requestId })).moved; return; }
        const { version, status } = latest.current;
        await send({ ...argsFor(description, requestId, boundAnswer), ...(media.length ? { media, annotations, uploadIntentId, uploadIntentSecret } : {}) });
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
  const customer = !staff;
  const computer = useMediaQuery(COMPUTER);
  const [manyLines, setManyLines] = useState(false);
  useLayoutEffect(() => {
    const box = textarea.current;
    if (!onBigger || !box) return;
    const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(box);
    setManyLines((box.scrollHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)) / parseFloat(lineHeight) > MANY_LINES - .5);
  }, [onBigger, textarea, state.description]);
  const choosing = !yesNo && !picker;
  const toolStyle = customer ? iconAction : "max-sm:size-control max-sm:p-0";
  // While somebody writes on a phone, one button stands for both ways to add a photo.
  const [showAdd, setShowAdd] = useState(false);
  if (showAdd && !typing) setShowAdd(false);
  const folded = customer && typing && !showAdd && !bigger;
  const attach = mediaEnabled && !yesNo && <><input ref={fileInput} data-slot="ticket-reply-files" type="file" accept="image/*,video/*" hidden multiple
    onChange={event => { addFiles({ files: Array.from(event.target.files ?? []), folders: [] }); event.target.value = ""; }} />
    {onCamera && phone.input}
    {folded ? <IconButton className="text-muted-foreground" label={copy.addPhoto} disabled={!canEdit} onClick={() => setShowAdd(true)} {...keepKeyboard}><Plus aria-hidden /></IconButton> : <>
      {onCamera && <IconButton className="text-muted-foreground" data-camera-button label={t("camera")} disabled={!canEdit} {...cameraButton}><Camera aria-hidden /></IconButton>}
      <Button type="button" size="sm" variant="ghost" className={toolStyle} disabled={!canEdit} hint={t("threadAddMedia")} onPointerDown={fetchPhotoCode} onClick={() => { fetchPhotoCode(); fileInput.current?.click(); }} {...customer && keepKeyboard}>
        {customer ? <Images aria-hidden /> : <Paperclip aria-hidden />}<span className={customer ? "sr-only" : "max-sm:sr-only"}>{t("threadAddMedia")}</span>
      </Button>
    </>}</>;
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Some keyboards choose a word with Enter. Browsers say so in two ways.
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const always = event.metaKey || event.ctrlKey;
    if (!always && (!computer || event.shiftKey || event.altKey)) return;
    event.preventDefault();
    // While a staff reply waits, only its buttons decide.
    if (!event.repeat && sendAt === undefined) event.currentTarget.form?.requestSubmit();
  }
  const placeholder = yesNo ? staff.yesNoPlaceholder : notFixed ? copy.howIsItNow : needsAnswer && question ? copy.writeAnswer : t(needsAnswer ? "threadWriteUpdate" : "threadWriteReply");
  const message = <Textarea grow={!bigger} id={messageId} ref={textarea} className={cn("min-w-0", !customer && "sm:col-span-2", customer && "rounded-[1.375rem] px-3.5", manyLines && onBigger && "pe-11", bigger && "h-full resize-none rounded-xl")} placeholder={placeholder} readOnly={!canEdit} onKeyDown={onKeyDown}
    value={state.description} onChange={event => {
      begin();
      owner.setDescription(event.target.value);
      // An emptied box is a new start.
      if (!event.target.value) draft.update({ lostFiles: undefined, ...(customer && !state.items.length ? { answer: undefined } : {}) });
      setSent(undefined);
    }} />;
  // On a phone Send stands beside the words for everyone, where the keyboard cannot cover it.
  // "Send now" is wider, so there it joins the countdown below and the words keep their lines.
  const submitButton = <Button type="submit" busy={busy} {...customer && keepKeyboard} size={customer ? "default" : "sm"} hint={customer ? t("sendReply") : undefined} className={cn(sendAt === undefined && (customer ? sendPicture : sendAction), !customer && (sendAt === undefined ? "max-sm:col-start-2 max-sm:row-start-1" : cn("max-sm:justify-self-end", heldRow(requestReply))))}
    disabled={sendAt === undefined && !busy && (!canSubmit || !hasReply || tooLong || picker !== undefined)}>
    <Send aria-hidden className={sendAt === undefined ? undefined : "max-sm:hidden"} /><span className={customer ? "sr-only" : sendAt === undefined ? "max-sm:sr-only" : undefined}>{sendAt === undefined ? t("sendReply") : staff?.sendNow}</span>
  </Button>;
  const failed = state.error == null ? undefined : errorMessageKey(state.error);
  // One sentence says that the outcome is unknown, in the box when there is one.
  const unsure = state.retryLocked && !busy;

  // The customer's own page already says "Fixed" at the top.
  if (!writable && !hasReply && !state.retryLocked) return staff ? <p className="py-2 text-sm text-muted-foreground">{t("threadResolved")}</p> : null;
  return <><form ref={form} onSubmit={submit} onKeyDown={event => {
    if (event.key !== "Escape" || !picker || (picker.kind === "page" && picker.publishing)) return;
    event.preventDefault();
    event.stopPropagation();
    setPicker(undefined);
    owner.setError(null);
    textarea.current?.focus({ preventScroll: true });
  }} className={cn("min-w-0 space-y-1.5 pt-2", divided && "border-t", bigger && "flex min-h-0 flex-1 flex-col",
    // Staff read the Ticket around it, so it only stays in view.
    !customer && "sticky bottom-0 z-10 bg-background pb-1.5")}>
    <label htmlFor={messageId} className="sr-only">{t("replyLabel")}</label>
    {/* Writing already answers the question right above. This line is for a reply that was begun before it. */}
    {needsAnswer && answer === null && <div className="relative flex min-h-control min-w-0 items-center gap-2 border-l-2 border-primary px-2.5 text-control">
      <MessageCircleQuestion aria-hidden className="size-4 shrink-0 text-primary" />
      <button type="button" className={cn("shrink-0 font-semibold text-primary disabled:opacity-60", stretchedTarget)} disabled={locked || !currentAnswer}
        onClick={() => { onAnswer(); textarea.current?.focus({ preventScroll: true }); }}>{t(question ? "threadAnswerQuestion" : "threadWriteUpdate")}</button>
      {question?.body && <span className="min-w-0 truncate text-muted-foreground">{question.body}</span>}
    </div>}
    {quoteLabel && <div className="flex min-w-0 items-center gap-2 border-l-2 border-primary/50 px-2.5">
      <p className="line-clamp-2 flex-1 text-xs">{t("threadQuoting", { quote: quoteLabel })}</p>
      <IconButton disabled={!canEdit} onClick={() => draft.update({ replyTo: undefined })} label={t("threadRemoveQuote")}><X aria-hidden /></IconButton>
    </div>}
    {evidence && <ComposerEvidenceQuote ticket={ticket} evidence={evidence} canEdit={canEdit} onRemove={() => setEvidence(undefined)} />}
    {link && <div className="flex w-fit max-w-full min-w-0 items-center gap-1 rounded-md border pl-2 text-xs">
      <span className="min-w-0 [overflow-wrap:anywhere]">{link.kind === "external" ? link.url : staff && <staff.PageName ticketId={ticket._id} pageId={link.pageId} enabled={mediaEnabled} />}</span>
      <IconButton disabled={!canEdit} onClick={() => setLink(undefined)} label={t("threadRemoveLink")}><X aria-hidden /></IconButton>
    </div>}
    {state.items.length > 0 && <PhotoTray fallback={<div className="h-[5.5rem]" />} items={state.items} notes={notesPerFile(state.annotations)} disabled={!canEdit}
      onOpen={item => setOpenPhoto(item.id)} onRemove={owner.remove} onReorder={owner.reorder} />}
    {staff && <staff.Picker id={messageId} ticket={ticket} picker={picker} onPicker={setPicker} mediaEnabled={mediaEnabled} draft={draft} textarea={textarea} onAddLink={addLink} onPicked={() => setSent(undefined)} />}
    {taken && <FilesNote key={taken.nonce} taken={taken} />}
    {onCamera && <LostPhoto place={ticket._id} />}
    {lostFiles && !state.items.length && <p className="px-1 text-xs text-muted-foreground">{copy.photosLost(lostFiles)}</p>}
    <ReplyCountLine count={count} />
    {/* Without a question to read, say what the team wants. */}
    {customer && needsAnswer && !question && (question === null || !ticket.latestReply?.awaitingCustomer) && <p className="px-1 text-sm">{t("threadTeamWaits")}</p>}
    {/* In the bigger box the words have the whole width, and the buttons stand below them. */}
    {!staff ? <div className={cn("min-w-0 gap-1", bigger ? "grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)_auto]" : "flex items-end")}>
      <div className="flex shrink-0">{attach}</div>
      <div className={cn("relative flex min-w-0", bigger ? "col-span-3 row-start-1 min-h-0" : "flex-1")}>
        {message}
        {onBigger && (bigger || manyLines) && <IconButton size="sm" className="absolute end-1 top-1 bg-background text-muted-foreground" label={bigger ? copy.smaller : copy.bigger}
          {...keepKeyboard} onClick={() => onBigger(!bigger)}>{bigger ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}</IconButton>}
      </div>
      <div className={cn("flex", bigger && "col-start-3")}>{submitButton}</div>
    </div>
    : <staff.Row id={messageId} ticket={ticket} draft={draft} state={state} textarea={textarea} canEdit={canEdit} choosing={choosing} extras={extras} yesNo={yesNo} tooLong={tooLong}
      mediaEnabled={mediaEnabled} sendAt={sendAt} onPicker={setPicker} message={message} attach={attach} submit={submitButton} />}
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
  </form>
  {state.items.length > 0 && <DraftPhotos owner={owner} openId={openPhoto} onClose={() => setOpenPhoto(null)} disabled={!canEdit} full={customer} fallback={null} />}
  {prompt}</>;
}

function ComposerEvidenceQuote({ ticket, evidence, canEdit, onRemove }: {
  ticket: Ticket; evidence: MessageEvidenceInput; canEdit: boolean; onRemove: () => void;
}) {
  const { t } = useI18n();
  const note = evidence.kind === "annotation" ? (ticket.annotations ?? []).find(item => item.id === evidence.annotationId && isActiveAnnotation(item)) : undefined;
  const file = evidence.kind === "media" ? ticket.media.find(item => item.key === evidence.mediaKey) : note && ticket.media[note.mediaIndex];
  return <div className="flex min-w-0 items-center gap-2 border-l-2 border-primary px-2.5 py-1">
    <div className="min-w-0 flex-1">
      {file ? <QuotedFile file={file} note={note && { label: note.label, text: note.text, time: note.kind === "time" ? note.time ?? 0 : undefined }} />
        : <p className="py-1 text-xs text-destructive">{t(evidence.kind === "media" ? "mediaUnavailable" : "commentMissing")}</p>}
    </div>
    <IconButton disabled={!canEdit} onClick={onRemove} label={t("threadRemoveEvidence")}><X aria-hidden /></IconButton>
  </div>;
}
