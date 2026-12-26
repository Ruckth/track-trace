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
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { SlidersHorizontal } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { ComposerStep, DisposableTicketDraft } from "./draft";
import { DiscardTicketDraft } from "./discard-ticket-draft";
import { SendingNote } from "./stalled-note";
import { useTicketDraft } from "./use-composer";
import type { Id } from "@convex/_generated/dataModel";
import { DESCRIPTION_MAX_LENGTH, ticketDraftIssue, TITLE_MAX_LENGTH } from "./composer-validation";

const DraftPhotos = lazyWithPreload(() => import("./draft-photos").then(module => module.DraftPhotos));
const MediaUploadField = lazyWithPreload(() => import("@/components/media-upload").then(module => module.MediaUploadField));
export const preloadDraftFiles = MediaUploadField.preload;

/** Presentation never owns files: closing, previewing, and remounting keep the
 * Project-bound draft and its retry identity in the existing draft controller. */
export function TicketComposer({ draftOwner, active, role, late = false, onSubmitted, onDiscard }: {
  draftOwner: DisposableTicketDraft;
  active: boolean;
  role: "staff" | "customer";
  /** It arrives after its window opened, so it takes the focus itself. */
  late?: boolean;
  /** Not called when the form closed while it was sending: whoever closed it stays where they are. */
  onSubmitted: (id?: Id<"tickets">) => void;
  /** Offers to throw the draft away, above Send. */
  onDiscard?: () => void;
}) {
  const { t, language } = useI18n();
  const routing = useRoutingFieldCopy();
  const local = (en: string, th: string) => language === "th" ? th : en;
  const { owner, busy, hasContent, mediaEnabled, title, description, items, annotations, error, errorKey, progress, stage, stalled, canceled, step, retryLocked, setTitle, setDescription,
    setItems, routingClassification, annotationCounts, submit: submitDraft } = useTicketDraft(draftOwner);
  /** The photo that is open, large. */
  const [openId, setOpenId] = useState<string | null>(null);
  const [issue, setIssue] = useState<ReturnType<typeof ticketDraftIssue>>(null);
  const errorSummary = useRef<HTMLDivElement>(null);
  const guided = role === "customer" && step !== null;
  const failed = !busy && (Boolean(error) || canceled);
  const titleInvalid = issue === "REQUIRED_TITLE" || issue === "TITLE_TOO_LONG";
  const descriptionInvalid = issue === "DESCRIPTION_TOO_LONG";
  const editsDisabled = busy || Boolean(retryLocked);
  const titleId = role === "customer" ? "customer-ticket-title" : "title";
  const descriptionId = role === "customer" ? "customer-ticket-description" : "description";

  const stepHeadingId = `${titleId}-step`;
  const [focusRequest, setFocusRequest] = useState(late ? guided ? stepHeadingId : titleId : null);
  const mediaId = `${titleId}-media`;
  const detailRequired = ticketDraftIssue({ title, description }) !== null;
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
  function goTo(next: ComposerStep | null, focus = next ? stepHeadingId : titleId) {
    owner.setStep(next);
    setFocusRequest(focus);
  }

  function validateDraft() {
    const nextIssue = ticketDraftIssue({ title, description });
    setIssue(nextIssue);
    if (!nextIssue) return true;
    setFocusRequest(nextIssue === "DESCRIPTION_TOO_LONG" ? descriptionId : titleId);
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
    const sent = await submitDraft();
    if (!sent) return;
    toast.success(t("ticketSubmitted"));
    if (sent.shown) onSubmitted(owner.lastSubmittedId);
  }

  function advanceGuide() {
    if (currentStep === 1 && validateDraft()) goTo(mediaEnabled ? 2 : 3);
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
    <TicketRoutingFields projectId={owner.projectId} value={routingClassification} onChange={owner.setRoutingClassification} disabled={editsDisabled} customer={role === "customer"} />
  </div> };
  // A customer sees only what their Project lists.
  const vocabulary = useRoutingVocabulary(owner.projectId);
  const hasOptions = role === "staff" || chosen > 0 || Boolean(vocabulary?.products.length || vocabulary?.symptoms.length);
  const review = <section aria-label={t("reviewTicket")} className="space-y-3">
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-semibold">{t("reviewTopic")}</h4>
        <Button type="button" variant="ghost" size="sm" disabled={editsDisabled}
          onClick={() => goTo(1, titleId)}>{local("Edit Topic", "แก้ไขหัวข้อ")}</Button>
      </div>
      <p className="break-words">{title.trim() || t("composerUntitled")}</p>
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

  const discard = onDiscard && hasContent && <DiscardTicketDraft quiet busy={busy} owner={owner} onDiscard={onDiscard} />;

  // Holds the empty picker's height while the upload setting and the picker load, so the dialog and its close button stay still.
  const pickerLoading = <Loading className="min-h-[calc(var(--button)+1.75rem)]" />;
  return <>
    <form className="space-y-3 sm:space-y-4" onSubmit={submit} noValidate>
      {guided && <h3 id={stepHeadingId} tabIndex={-1} data-composer-step-heading className="text-lg font-semibold">
        {local(`Step ${stepNumber} of ${stepTotal}`, `ขั้นที่ ${stepNumber} จาก ${stepTotal}`)} · {t(currentStep === 1 ? "stepDetails" : currentStep === 2 ? "stepMedia" : "stepReview")}
      </h3>}
      {(!guided || currentStep === 1) && <div className="space-y-3 sm:space-y-4">
        <Field id={titleId} label={t("topic")} error={titleError}
          action={role === "customer" && !guided && !busy && <Button type="button" size="sm" variant="text" onClick={() => goTo(1)}>
            {local("Step by step", "ทีละขั้น")}
          </Button>}>
          <Input disabled={editsDisabled} value={title} required aria-invalid={titleInvalid || undefined}
            aria-describedby={titleCounter ? `${titleId}-length` : undefined} maxLength={TITLE_MAX_LENGTH}
            placeholder={t("topicPlaceholder")} onChange={event => {
              setTitle(event.target.value);
              if (titleInvalid) setIssue(null);
            }} />
          {titleCounter && <p id={`${titleId}-length`} className="text-xs text-muted-foreground">{local(`${title.length} of ${TITLE_MAX_LENGTH} characters`, `${title.length} จาก ${TITLE_MAX_LENGTH} ตัวอักษร`)}</p>}
        </Field>
        <Field id={descriptionId} label={t("description")} error={descriptionInvalid && t("descriptionTooLong")}>
          <Textarea placeholder={t("descriptionPlaceholder")} disabled={editsDisabled} rows={3} maxLength={DESCRIPTION_MAX_LENGTH} value={description}
            aria-describedby={descriptionCounter ? `${descriptionId}-length` : undefined}
            onChange={event => { setDescription(event.target.value); if (descriptionInvalid) setIssue(null); }} />
          {descriptionCounter && <p id={`${descriptionId}-length`} className="text-xs text-muted-foreground">{local(`${description.length} of ${DESCRIPTION_MAX_LENGTH} characters`, `${description.length} จาก ${DESCRIPTION_MAX_LENGTH} ตัวอักษร`)}</p>}
        </Field>
      </div>}
      {mediaEnabled !== false && (!guided || currentStep === 2) && <div id={mediaId} role="group" aria-label={t("stepMedia")} tabIndex={-1} className="space-y-2">
        {mediaEnabled ? <MediaUploadField fallback={pickerLoading} items={items} onItemsChange={setItems} onFilesAdded={owner.addFiles}
          onPreviewItem={item => setOpenId(item.id)} onRemove={owner.remove} onCameraChange={cameraChanged}
          annotationCounts={annotationCounts} dropLabel={t("dropIntoNewTicket")} disabled={!active || editsDisabled} /> : pickerLoading}
        {/* Each file says how many notes it has, so the hint goes once somebody knows how. */}
        {items.length > 0 && !annotations.length && <p className="text-control text-muted-foreground">{t("pinHint")}</p>}
      </div>}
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
      <div className="composer-footer bg-background sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t px-4 py-1.5 sm:static sm:mx-0 sm:mb-0 sm:border-t-0 sm:px-0 sm:pb-0">
        {busy && <p role="status" className="basis-full text-sm font-medium">
          <SendingNote stage={stage} stalled={stalled}>{stage === "upload" ? local("Uploading attachments…", "กำลังอัปโหลดไฟล์แนบ…") : t("savingTicket")}</SendingNote>
        </p>}
        {stage === "upload" && progress !== null && <Progress className="basis-full" value={progress} label={local("Uploading attachments", "กำลังอัปโหลดไฟล์แนบ")} />}
        {guided && !busy && <Button type="button" variant="outline"
          onClick={() => goTo(currentStep === 1 ? null : currentStep === 2 || !mediaEnabled ? 1 : 2)}>
          {t("back")}
        </Button>}
        <Button busy={busy} className="ms-auto" disabled={mediaEnabled === undefined}>
          {busy ? t("submitting") : guided && currentStep !== 3 ? t("next") : failed ? t("sendAgain") : t("submitTicket")}
        </Button>
        {stage === "upload" && <Button type="button" variant="outline" onClick={owner.cancel}>{t("cancelUpload")}</Button>}
      </div>
    </form>
    {mediaEnabled && <DraftPhotos owner={owner} openId={active ? openId : null} onClose={() => setOpenId(null)} disabled={editsDisabled} ticketTitle={title} fallback={null} />}
  </>;
}
