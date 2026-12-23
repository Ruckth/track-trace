import type { AnnotationUpdateInput } from "@/lib/types";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button, IconButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { localizeError, useI18n } from "@/lib/i18n";
import { mediaUxCopy, pinAnchorPercent } from "@/lib/media-ux-copy";
import { formatClock, type Annotation } from "@/lib/types";
import { cn } from "@/lib/utils";
import { MessageCircle, Move, Pencil, Trash2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { AnnotationEditField } from "./annotation-text-field";

/** Centres a pin on its point, and tucks it inward near an edge so it is never cut off. */
function pinStyle(x: number, y: number): CSSProperties {
  const anchorX = pinAnchorPercent(x);
  const anchorY = pinAnchorPercent(y);
  return {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    translate: `${-anchorX}% ${-anchorY}%`,
    transformOrigin: `${anchorX}% ${anchorY}%`,
  };
}

export function PinMarker({
  annotation,
  highlighted,
  passive = false,
  onClick,
}: {
  annotation: Annotation;
  highlighted: boolean;
  passive?: boolean;
  onClick: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      disabled={passive}
      aria-hidden={passive || undefined}
      data-pin-id={annotation.id}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      aria-label={`${t("comment", { label: annotation.label })}: ${annotation.text}`}
      className={cn(
        "absolute z-10 flex size-9 items-center justify-center rounded-full annotation-glass-marker border border-white/70 text-xs font-bold text-primary-foreground shadow-md transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/80",
        "[@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-[5px]",
        highlighted && "scale-125 ring-4 ring-media-mark/80",
        passive && "pointer-events-none opacity-70",
      )}
      style={pinStyle(annotation.x ?? 0, annotation.y ?? 0)}
    >
      {annotation.label}
    </button>
  );
}

export function DraftPin({ x, y }: { x: number; y: number }) {
  return (
    <span
      className="pointer-events-none absolute z-10 flex size-6 motion-safe:animate-pulse items-center justify-center rounded-full border-2 border-dashed border-white bg-primary/70 text-xs font-bold text-primary-foreground shadow-md"
      style={pinStyle(x, y)}
    >
      +
    </span>
  );
}

export function PinDetails({
  annotation,
  readOnly,
  allowDeleteRecovery = true,
  editText,
  setEditText,
  onCancelEdit,
  onClose,
  onUpdate,
  onMove,
  onDelete,
  onDeleted,
  onBusyChange,
  confirmDelete,
  onConfirmDeleteChange,
  onQuote,
}: {
  annotation: Annotation;
  readOnly: boolean;
  allowDeleteRecovery?: boolean;
  editText: string | null;
  setEditText: (text: string | null) => void;
  onCancelEdit: () => void;
  onClose: () => void;
  onUpdate: (input: AnnotationUpdateInput) => Promise<void>;
  onMove: (annotationId: string) => void;
  onDelete: (annotationId: string) => Promise<void>;
  onDeleted: () => void;
  onBusyChange: (busy: boolean) => void;
  confirmDelete: boolean;
  onConfirmDeleteChange: (open: boolean) => void;
  onQuote?: (annotation: Annotation) => void;
}) {
  const { t, language } = useI18n();
  const copy = mediaUxCopy(language);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const editButton = useRef<HTMLButtonElement>(null);
  const editInputRef = useRef<HTMLTextAreaElement>(null);
  const editFieldId = useId();
  const editing = editText !== null;
  const wasEditing = useRef(editing);

  useEffect(() => {
    if (!wasEditing.current && editing) {
      editInputRef.current?.focus({ preventScroll: true });
    } else if (wasEditing.current && !editing) {
      editButton.current?.focus({ preventScroll: true });
    }
    wasEditing.current = editing;
  }, [editing]);

  async function run(action: () => Promise<void>) {
    setPending(true);
    onBusyChange(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(localizeError(reason, t));
    } finally {
      setPending(false);
      onBusyChange(false);
    }
  }

  return (
    <div data-note-details="" tabIndex={-1} className="min-w-0 border-t pt-1 outline-none">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
          {t("noteLabel", { number: annotation.label })}
          {annotation.time !== undefined && ` · ${t("pinAtTime", { time: formatClock(annotation.time) })}`}
        </h3>
        <div className="flex flex-wrap items-center">
          {!readOnly && editText === null && (
            <>
              <IconButton
                ref={editButton}
                label={t("editComment", { label: annotation.label })}
                disabled={pending}
                onClick={() => {
                  setError("");
                  setEditText(annotation.text);
                }}
              >
                <Pencil aria-hidden="true" />
              </IconButton>
              <IconButton
                label={t("repositionPin")}
                disabled={pending}
                onClick={() => onMove(annotation.id)}
              >
                <Move aria-hidden="true" />
              </IconButton>
              <IconButton
                label={t("deleteComment", { label: annotation.label })}
                disabled={pending}
                onClick={() => onConfirmDeleteChange(true)}
              >
                <Trash2 aria-hidden="true" />
              </IconButton>
            </>
          )}
          <IconButton
            label={t("closeNote")}
            disabled={pending}
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {editText !== null && !readOnly ? (
        <div className="space-y-2 pt-1">
          <AnnotationEditField
            id={editFieldId}
            annotation={annotation}
            text={editText}
            disabled={pending}
            rows={2}
            className="min-h-16"
            inputRef={editInputRef}
            onChange={setEditText}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={pending} onClick={onCancelEdit}>
              {t("cancel")}
            </Button>
            <Button
              busy={pending}
              type="button"
              disabled={!editText.trim()}
              onClick={() =>
                void run(async () => {
                  await onUpdate({ annotationId: annotation.id, text: editText.trim() });
                  setEditText(null);
                })
              }
            >
              {t("save")}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="whitespace-pre-wrap break-words pb-2 text-sm leading-5">{annotation.text}</p>
          {onQuote && (
            <div className="pb-2">
              <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => onQuote(annotation)}>
                <MessageCircle aria-hidden="true" />
                {annotation.kind === "time"
                  ? t("threadQuoteMoment", { time: formatClock(annotation.time ?? 0) })
                  : t("threadQuoteNote")}
              </Button>
            </div>
          )}
        </>
      )}
      {error && (
        <Notice>{error}</Notice>
      )}
      <AlertDialog
        open={confirmDelete}
        onOpenChange={onConfirmDeleteChange}
        title={t("deleteComment", { label: annotation.label })}
        description={
          allowDeleteRecovery
            ? t("deleteCommentConfirm", { label: annotation.label })
            : copy.draftDeleteConfirm(annotation.label)
        }
        confirmLabel={t("deleteComment", { label: annotation.label })}
        onConfirm={() =>
          void run(async () => {
            await onDelete(annotation.id);
            onDeleted();
          })
        }
      />
    </div>
  );
}
