import type { RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { MEDIA_ANNOTATION_MAX_LENGTH, mediaUxCopy } from "@/lib/media-ux-copy";
import { formatClock } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AnnotationCharacterCount } from "./annotation-text-field";
import type { DraftTarget } from "./media-viewer";

/** Writes a new note for the spot just chosen on a photo or video. */
export function AnnotationDraftForm({
  target,
  text,
  error,
  saving,
  workspace,
  inputRef,
  onTextChange,
  onReposition,
  onCancel,
  onSave,
}: {
  target: DraftTarget;
  text: string;
  error: string;
  saving: boolean;
  workspace: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onTextChange: (text: string) => void;
  onReposition: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const { t, language } = useI18n();
  const copy = mediaUxCopy(language);
  return (
    <div
      className={cn(
        "shrink-0 space-y-2 border-t pt-2",
        workspace && "max-sm:max-h-[calc(100%-4rem)] max-sm:overflow-y-auto",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p className="text-sm text-muted-foreground">
          {target.time !== undefined
            ? copy.videoTargetCaption(target.mediaIndex + 1, formatClock(target.time))
            : copy.photoTargetCaption(target.mediaIndex + 1)}
        </p>
        <AnnotationCharacterCount length={text.length} className="ml-auto" />
      </div>
      <Textarea
        ref={inputRef}
        autoFocus
        aria-label={t("describeIssue")}
        disabled={saving}
        className="min-h-16"
        maxLength={MEDIA_ANNOTATION_MAX_LENGTH}
        rows={2}
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        placeholder={t("describeIssue")}
      />
      {error ? <Notice>{error}</Notice> : null}
      <div className="flex flex-wrap justify-between gap-1">
        <Button
          type="button"
          variant="ghost"
          disabled={saving}
          onClick={() => {
            inputRef.current?.blur();
            onReposition();
          }}
        >
          {t("repositionPin")}
        </Button>
        <div className="ml-auto flex gap-1">
          <Button type="button" variant="ghost" disabled={saving} onClick={onCancel}>
            {t("cancel")}
          </Button>
          <Button busy={saving} type="button" disabled={!text.trim()} onClick={onSave}>
            {t("savePin")}
          </Button>
        </div>
      </div>
    </div>
  );
}
