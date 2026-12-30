import { attachmentName } from "@/lib/attachment-names";
import { useBlocker } from "@tanstack/react-router";
import { useRoutingVocabulary } from "@/features/routing/adapters/convex";
import { useRoutingFieldCopy } from "@/features/routing/routing-field-copy";
import { TicketRoutingFields } from "@/features/routing/ticket-routing-fields";
import { Button } from "@/components/ui/button";
import { DisclosureRow } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { mediaUxCopy } from "@/lib/media-ux-copy";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { addPlace, keepFor, type DroppedFiles } from "@/lib/file-drop";
import { roomBeside } from "@/lib/media-ux-copy";
import { cn } from "@/lib/utils";
import { SlidersHorizontal } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import type { ComposerStep, DisposableTicketDraft } from "./draft";
import { DiscardTicketDraft } from "./discard-ticket-draft";
import { SendingNote } from "./stalled-note";
import { useTicketDraft } from "./use-composer";
import { useDraftAdapter } from "./adapter";
import { aboutOf, changeAbout, withAbout } from "@/features/customers/ticket-about";
import { KindChoice, useDraftKind } from "@/features/quotes/kind-choice";
import { kindCopy } from "@/features/quotes/kind-copy";
import type { Id } from "@convex/_generated/dataModel";
import { DESCRIPTION_MAX_LENGTH, ticketDraftIssue, TITLE_MAX_LENGTH, topicOf } from "./composer-validation";

const DraftPhotos = lazyWithPreload(() => import("./draft-photos").then(module => module.DraftPhotos));
const MediaUploadField = lazyWithPreload(() => import("@/components/media-upload").then(module => module.MediaUploadField));
const ReadySuggestions = lazy(() => import("@/features/guides/ready-suggestions").then(module => ({ default: module.ReadySuggestions as (props: Parameters<typeof module.ReadySuggestions>[0]) => ReactNode }))
  // Without it the form is whole.
  .catch(() => ({ default: () => null })));
export const preloadDraftFiles = MediaUploadField.preload;

/** Customers write what is wrong in one box, and its first line becomes the topic. Staff write both.
 * Presentation never owns files: closing, previewing, and remounting keep the
 * Project-bound draft and its retry identity in the existing draft controller. */
export function TicketComposer({ draftOwner, active, role, about, late = false, beside = false, onSubmitted, onDiscard }: {
  draftOwner: DisposableTicketDraft;
  active: boolean;
  role: "staff" | "customer";
  /** Who it is for. Only staff say that, so only their screens bring these fields. */
  about?: (form: { draft: DisposableTicketDraft; projectId: Id<"projects">; disabled: boolean; restricted: boolean }) => ReactNode;
  /** It arrives after its window opened, so it takes the focus itself. */
  late?: boolean;
  /** It stands beside the list, not in a window of its own. */
  beside?: boolean;
  /** Not called when the form closed while it was sending: whoever closed it stays where they are. */
  onSubmitted: (id?: Id<"tickets">) => void;
  /** Offers to throw the draft away, above Send. */
  onDiscard?: () => void;
}) {
  const { t, language } = useI18n();
  const routing = useRoutingFieldCopy();
  const adapter = useDraftAdapter();
  const local = (en: string, th: string) => language === "th" ? th : en;
  const { owner, busy, hasContent, mediaEnabled, title, description, items, annotations, error, errorKey, progress, stage, stalled, canceled, step, retryLocked, setTitle, setDescription,
    setItems, routingClassification, annotationCounts, submit: submitDraft } = useTicketDraft(draftOwner);
  /** The photo that is open, large. */
  const [openId, setOpenId] = useState<string | null>(null);
  const [issue, setIssue] = useState<ReturnType<typeof ticketDraftIssue>>(null);
  const customer = role === "customer";
  const kind = useDraftKind(draftOwner), words = kindCopy[language];
  const asking = customer && kind === "request";
  /** The customer writes the topic themselves. */
  const [ownTopic, setOwnTopic] = useState(false);
  const topicShown = !customer || ownTopic || title !== "";
  const topic = customer ? topicOf({ title, description, items }, language) : title.trim();
  const errorSummary = useRef<HTMLDivElement>(null);
  const guided = customer && step !== null;
  const failed = !busy && (Boolean(error) || canceled);
  const titleInvalid = issue === "TITLE_TOO_LONG" || (!customer && issue === "REQUIRED_TITLE");
  const descriptionInvalid = issue === "DESCRIPTION_TOO_LONG";
  const editsDisabled = busy || Boolean(retryLocked);
  const titleId = customer ? "customer-ticket-title" : "title";
  const descriptionId = customer ? "customer-ticket-description" : "description";
  const firstId = customer ? descriptionId : titleId;

  const stepHeadingId = `${titleId}-step`;
  const [focusRequest, setFocusRequest] = useState(late ? guided ? stepHeadingId : firstId : null);
  const mediaId = `${titleId}-media`;
  const problem = ticketDraftIssue({ title: topic, description });
  // Photos are on the next step, so an empty box is no reason to stay here.
  const detailRequired = problem !== null && !(customer && mediaEnabled !== false && problem === "REQUIRED_TITLE");
  const currentStep = guided && step !== 1 && detailRequired ? 1 : step === 2 && mediaEnabled === false ? 3 : step;
  const stepTotal = mediaEnabled === false ? 2 : 3;
  const stepNumber = currentStep === 3 && stepTotal === 2 ? 2 : currentStep;

  useLayoutEffect(() => {
    if (!active || !focusRequest) return;
    const target = document.getElementById(focusRequest);
    (target?.querySelector<HTMLElement>('[data-slot="choose-draft-files"]') ?? target)?.focus();
    setFocusRequest(null);
  }, [active, currentStep, focusRequest]);
  useLayoutEffect(() => {
    if (active && failed) errorSummary.current?.focus();
  }, [active, failed]);
  /** Starts from the topic it would get. */
  function changeTopic() {
    if (!customer) return;
    if (!title) setTitle(topic);
    setOwnTopic(true);
  }
  function goTo(next: ComposerStep | null, focus = next ? stepHeadingId : firstId) {
    if (focus === titleId) changeTopic();
    owner.setStep(next);
    setFocusRequest(focus);
  }

  // Only the step with the photos has a place for files. Dropped on another step, they open that one.
  const form = useRef<HTMLFormElement>(null);
  const elsewhere = active && guided && currentStep !== 2 && mediaEnabled === true && !editsDisabled, dropLabel = t("dropIntoNewTicket");
  const showFiles = useEffectEvent((dropped: DroppedFiles) => {
    keepFor("new", dropped);
    goTo(2, mediaId);
  });
  useEffect(() => {
    if (elsewhere) return addPlace(form.current!, { name: "new", label: dropLabel, room: () => roomBeside(owner.getSnapshot().items), take: dropped => showFiles(dropped) });
  }, [elsewhere, dropLabel, owner]);

  function validateDraft() {
    setIssue(problem);
    if (!problem) return true;
    setFocusRequest(problem === "TITLE_TOO_LONG" ? titleId : problem === "DESCRIPTION_TOO_LONG" ? descriptionId : firstId);
    if (guided) owner.setStep(1);
    return false;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (guided && currentStep !== 3) {
      advanceGuide();
      return;
    }
    if (!validateDraft() || mediaEnabled === undefined) return;
    // A retry sends the same choice, so it stays on the draft until the issue is in.
    if (customer) changeAbout(owner, { kind: aboutOf(owner).kind ?? "problem" });
    const sent = await submitDraft(topic, withAbout(adapter, owner));
    if (!sent) return;
    if (customer) changeAbout(owner, { kind: undefined });
    // A customer's new issue opens and says so itself, right under the words that were sent.
    if (!customer || !sent.shown) toast.success(t("ticketSubmitted"));
    if (sent.shown) onSubmitted(owner.lastSubmittedId);
  }

  function advanceGuide() {
    if (currentStep === 1 && (!detailRequired || validateDraft())) goTo(mediaEnabled ? 2 : 3);
    else if (currentStep === 2) goTo(3);
  }

  const [closeCamera, setCloseCamera] = useState<(() => void) | null>(null);
  const cameraChanged = useCallback((close: (() => void) | null) => setCloseCamera(() => close), []);
  // Back closes the camera that covers the form before it closes the form itself.
  useBlocker({
    disabled: !active || closeCamera === null,
    enableBeforeUnload: false,
    shouldBlockFn: ({ action }) => {
      if (action === "PUSH" || action === "REPLACE") return false;
      closeCamera?.();
      return true;
    },
  });

  const titleCounter = title.length >= TITLE_MAX_LENGTH * 0.8;
  const descriptionCounter = description.length >= DESCRIPTION_MAX_LENGTH * 0.8;
  const titleError = titleInvalid ? t(issue === "TITLE_TOO_LONG" ? "titleTooLong" : "requiredTitle") : null;

  const chosen = [routingClassification?.product, routingClassification?.symptom, routingClassification?.restricted].filter(Boolean).length;
  const options = { id: "options", title: routing.options + (chosen ? ` (${chosen})` : ""), icon: <SlidersHorizontal aria-hidden />, content: <div className="px-2">
    <TicketRoutingFields projectId={owner.projectId} value={routingClassification} onChange={owner.setRoutingClassification} disabled={editsDisabled} customer={customer} />
  </div> };
  // A customer sees only what their Project lists.
  const vocabulary = useRoutingVocabulary(owner.projectId);
  const hasOptions = !customer || chosen > 0 || Boolean(vocabulary?.products.length || vocabulary?.symptoms.length);
  const review = <section aria-label={t("reviewTicket")} className="space-y-3">
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-semibold">{t("reviewTopic")}</h4>
        <Button type="button" variant="ghost" size="sm" disabled={editsDisabled}
          onClick={() => goTo(1, titleId)}>{local("Edit Topic", "แก้ไขหัวข้อ")}</Button>
      </div>
      <p className="break-words">{topic || t("composerUntitled")}</p>
    </div>
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-semibold">{t("reviewDescription")}</h4>
        <Button type="button" variant="ghost" size="sm" disabled={editsDisabled}
          onClick={() => goTo(1, descriptionId)}>{local("Edit description", "แก้ไขรายละเอียด")}</Button>
      </div>
      <p className="whitespace-pre-wrap break-words text-sm">{description.trim() || t("noDescription")}</p>
    </div>
    {mediaEnabled && <>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-semibold">{t("reviewMedia", { count: items.length })}</h4>
        <Button type="button" variant="ghost" size="sm" disabled={editsDisabled}
          onClick={() => goTo(2, mediaId)}>{local("Edit photos & videos", "แก้ไขรูปและวิดีโอ")}</Button>
      </div>
      {items.length > 0 && <ul className="space-y-2">
        {items.map((item, index) => <li key={item.id}>
          <button type="button" disabled={busy} className="flex min-h-control w-full items-center gap-3 text-left text-sm"
            onClick={() => setOpenId(item.id)}>
            {item.isVideo
              ? <video aria-hidden="true" src={item.previewUrl} className="size-12 shrink-0 rounded object-cover" preload="metadata" muted />
              : <img alt="" src={item.previewUrl} className="size-12 shrink-0 rounded object-cover" />}
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="block font-medium">{attachmentName(item)}</span>
              <span className="text-muted-foreground">
                {t(item.isVideo ? "attachmentVideoNumber" : "attachmentPhotoNumber", { number: index + 1 })}
                {(annotationCounts[item.id] ?? 0) > 0 && ` · ${local(`${annotationCounts[item.id]} notes`, `${annotationCounts[item.id]} หมายเหตุ`)}`}
              </span>
            </span>
          </button>
        </li>)}
      </ul>}
    </>}
  </section>;

  const stepByStep = !guided && !busy && <Button type="button" size="sm" variant="text" onClick={() => goTo(1)}>
    {local("Step by step", "ทีละขั้น")}
  </Button>;
  const topicField = <Field id={titleId} label={t("topic")} error={titleError}>
    <Input disabled={editsDisabled} value={title} required={!customer} aria-invalid={titleInvalid || undefined}
      aria-describedby={titleCounter ? `${titleId}-length` : undefined} maxLength={TITLE_MAX_LENGTH}
      placeholder={customer ? topic : t("topicPlaceholder")} onChange={event => {
        setTitle(event.target.value);
        if (titleInvalid) setIssue(null);
      }} />
    {titleCounter && <p id={`${titleId}-length`} className="text-xs text-muted-foreground">{local(`${title.length} of ${TITLE_MAX_LENGTH} characters`, `${title.length} จาก ${TITLE_MAX_LENGTH} ตัวอักษร`)}</p>}
  </Field>;
  /** A customer sees the topic their words make, and may write another one. */
  const madeTopic = customer && (topicShown ? topicField : topic && <p data-made-topic className="flex items-baseline gap-x-1.5 border-t pt-2 text-sm">
    <span className="shrink-0 text-muted-foreground">{t("topic")}:</span>
    <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{topic}</span>
    <Button type="button" size="sm" variant="text" className="shrink-0" disabled={editsDisabled} onClick={() => { changeTopic(); setFocusRequest(titleId); }}>{local("Change", "แก้ไข")}</Button>
  </p>);

  const discard = onDiscard && hasContent && <DiscardTicketDraft quiet busy={busy} owner={owner} onDiscard={onDiscard} />;

  // Holds the empty picker's height while the upload setting and the picker load, so the dialog and its close button stay still.
  const pickerLoading = <Loading className="min-h-[calc(var(--button)+1.75rem)]" />;
  return <>
    {/* A customer's form is a screen of its own on a phone, with Send at the bottom. */}
    <form ref={form} data-new-issue={customer || undefined} className={cn("space-y-3 sm:space-y-4", customer && "max-sm:flex max-sm:flex-1 max-sm:flex-col")} onSubmit={submit} noValidate>
      {guided && <h3 id={stepHeadingId} tabIndex={-1} data-composer-step-heading className="text-lg font-semibold">
        {local(`Step ${stepNumber} of ${stepTotal}`, `ขั้นที่ ${stepNumber} จาก ${stepTotal}`)} · {t(currentStep === 1 ? "stepDetails" : currentStep === 2 ? "stepMedia" : "stepReview")}
      </h3>}
      {(!guided || currentStep === 1) && <div className="space-y-3 sm:space-y-4">
        {!customer && topicField}
        {customer && <KindChoice draft={owner} disabled={editsDisabled} />}
        <Field id={descriptionId} label={customer ? asking ? words.asks : local("What's wrong?", "ติดปัญหาอะไร") : t("description")} action={customer && stepByStep}
          error={descriptionInvalid ? t("descriptionTooLong") : customer && issue === "REQUIRED_TITLE" && !topic && local("Write a few words or add a photo.", "เขียนสั้นๆ หรือเพิ่มรูปก่อน")}>
          <Textarea placeholder={customer ? asking ? words.example : local("Example: the receipt printer stops after lunch", "เช่น เครื่องพิมพ์ใบเสร็จหยุดหลังเที่ยง") : t("descriptionPlaceholder")} disabled={editsDisabled} rows={3} maxLength={DESCRIPTION_MAX_LENGTH} value={description}
            aria-describedby={descriptionCounter ? `${descriptionId}-length` : undefined}
            onChange={event => { setDescription(event.target.value); if (descriptionInvalid) setIssue(null); }} />
          {descriptionCounter && <p id={`${descriptionId}-length`} className="text-xs text-muted-foreground">{local(`${description.length} of ${DESCRIPTION_MAX_LENGTH} characters`, `${description.length} จาก ${DESCRIPTION_MAX_LENGTH} ตัวอักษร`)}</p>}
        </Field>
        {guided && madeTopic}
        {about?.({ draft: owner, projectId: owner.projectId, disabled: editsDisabled, restricted: routingClassification?.restricted === true })}
      </div>}
      {mediaEnabled !== false && (!guided || currentStep === 2) && <div id={mediaId} role="group" aria-label={t("stepMedia")} tabIndex={-1} className="space-y-2">
        {mediaEnabled ? <MediaUploadField fallback={pickerLoading} items={items} onItemsChange={setItems} onFilesAdded={owner.addFiles}
          onPreviewItem={item => setOpenId(item.id)} onRemove={owner.remove} onCameraChange={cameraChanged}
          annotationCounts={annotationCounts} dropLabel={dropLabel} disabled={!active || editsDisabled} /> : pickerLoading}
        {/* Each file says how many notes it has, so the hint goes once somebody knows how. */}
        {items.length > 0 && (!annotations.length || items.length > 1) && <p className="text-control text-muted-foreground">
          {!annotations.length && t("pinHint")} {items.length > 1 && mediaUxCopy(language).orderHint}
        </p>}
      </div>}
      {!guided && madeTopic}
      {guided && currentStep === 3 && review}
      {hasOptions && (!guided || currentStep === 1) ? <DisclosureRow className="-mx-2" parts={[options]}>{discard}</DisclosureRow> : discard && <div className="flex">{discard}</div>}
      {/* Focus scrolls it into view, clear of the buttons that stay at the bottom on phones. */}
      {failed && <Notice ref={errorSummary} className="max-sm:scroll-mb-24" tabIndex={-1} role="group" aria-labelledby={`${titleId}-submit-result`}>
        <div id={`${titleId}-submit-result`}>
          {/* One sentence when it says all: what is unknown, or what to do with the file. */}
          {error && !canceled && !(retryLocked && errorKey === "submissionUnknown") && <p className="font-medium">{error}</p>}
          {!(errorKey === "photoUploadFailed" || errorKey === "mediaUploadFailed") && <p>{retryLocked ? t("retryFrozenTicket") : canceled
            ? local("Upload canceled. Your draft is ready to retry.", "ยกเลิกอัปโหลดแล้ว ฉบับร่างพร้อมให้ลองอีกครั้ง")
            : local("Your draft is still here. You can try again.", "ฉบับร่างยังอยู่ คุณลองอีกครั้งได้")}</p>}
        </div>
      </Notice>}
      <div className={cn("composer-footer bg-background sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t px-4 py-1.5 sm:static sm:mx-0 sm:mb-0 sm:border-t-0 sm:px-0 sm:pb-0", customer && "max-sm:order-2 max-sm:!mt-auto")}>
        {busy && <p role="status" className="basis-full text-sm font-medium">
          <SendingNote stage={stage} stalled={stalled}>{stage === "upload" ? local("Uploading attachments…", "กำลังอัปโหลดไฟล์แนบ…") : t("savingTicket")}</SendingNote>
        </p>}
        {stage === "upload" && progress !== null && <Progress className="basis-full" value={progress} label={local("Uploading attachments", "กำลังอัปโหลดไฟล์แนบ")} />}
        {guided && !busy && <Button type="button" variant="outline"
          onClick={() => goTo(currentStep === 1 ? null : currentStep === 2 || !mediaEnabled ? 1 : 2)}>
          {t("back")}
        </Button>}
        <Button busy={busy} className={beside ? undefined : "ms-auto"} disabled={mediaEnabled === undefined}>
          {busy ? t("submitting") : guided && currentStep !== 3 ? t("next") : failed ? t("sendAgain") : t("submitTicket")}
        </Button>
        {stage === "upload" && <Button type="button" variant="outline" onClick={owner.cancel}>{t("cancelUpload")}</Button>}
      </div>
      {/* After Send, so that what appears never moves it. A phone, where Send stays at the bottom, shows it above. */}
      {customer && (!guided || currentStep === 1) && <Suspense fallback={null}>
        <ReadySuggestions projectId={owner.projectId} text={`${title}\n${description}`} onHelped={busy ? undefined : onDiscard} />
      </Suspense>}
    </form>
    {mediaEnabled && <DraftPhotos owner={owner} openId={active ? openId : null} onClose={() => setOpenId(null)} disabled={editsDisabled} ticketTitle={topic} fallback={null} />}
  </>;
}
