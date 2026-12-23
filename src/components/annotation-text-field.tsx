import type { Ref } from "react";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { MEDIA_ANNOTATION_MAX_LENGTH, mediaUxCopy } from "@/lib/media-ux-copy";
import type { Annotation } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Counts a note's characters, and speaks up once little room is left. */
export function AnnotationCharacterCount({ length, className }: { length: number; className?: string }) {
  const { language } = useI18n();
  const nearLimit = length >= MEDIA_ANNOTATION_MAX_LENGTH - 200;
  return (
    <span
      role={nearLimit ? "status" : undefined}
      className={cn(
        className,
        "tabular-nums",
        nearLimit && "font-medium text-tone-amber",
        length >= MEDIA_ANNOTATION_MAX_LENGTH && "text-destructive",
      )}
    >
      {mediaUxCopy(language).characterCount(length, MEDIA_ANNOTATION_MAX_LENGTH)}
    </span>
  );
}

/** The labelled text box for changing a saved note, with its character count. */
export function AnnotationEditField({
  id,
  annotation,
  text,
  disabled,
  rows,
  className,
  inputRef,
  onChange,
}: {
  id: string;
  annotation: Annotation;
  text: string;
  disabled: boolean;
  rows: number;
  className?: string;
  inputRef: Ref<HTMLTextAreaElement>;
  onChange: (text: string) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <label htmlFor={id} className="font-medium text-foreground">
          {t("editComment", { label: annotation.label })}
        </label>
        <AnnotationCharacterCount length={text.length} />
      </div>
      <Textarea
        id={id}
        ref={inputRef}
        autoFocus
        rows={rows}
        className={className}
        maxLength={MEDIA_ANNOTATION_MAX_LENGTH}
        value={text}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </>
  );
}
