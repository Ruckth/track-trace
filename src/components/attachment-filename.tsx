import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { attachmentName, attachmentStem, editedAttachmentName, splitAttachmentName, suggestedAttachmentName } from "@/lib/attachment-names";
import { useI18n } from "@/lib/i18n";
import type { PendingMedia } from "@/lib/types";
import { Pencil } from "lucide-react";
import { useRef, useState } from "react";

export function AttachmentFilename({ item, ticketTitle, position, onRename, disabled }: {
  item: PendingMedia;
  ticketTitle: string;
  position: number;
  onRename: (id: string, name?: string) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const name = attachmentName(item);
  const originalName = item.file.name;
  const { extension } = splitAttachmentName(originalName);
  const renameLabel = t("renameAttachment", { name });
  const label = t(item.isVideo ? "attachmentVideoNumber" : "attachmentPhotoNumber", { number: position });
  const suggestion = suggestedAttachmentName(ticketTitle, label, originalName);

  function setOpen(open: boolean) {
    setDraft(open ? attachmentStem(name, originalName) : null);
    setInvalid(false);
  }

  function save() {
    if (draft === null || disabled) return;
    if (draft !== attachmentStem(name, originalName)) {
      if (editedAttachmentName(draft, originalName) === null) {
        setInvalid(true);
        inputRef.current?.focus();
        return;
      }
      onRename(item.id, draft);
    }
    setOpen(false);
  }

  return (
    <Popover open={draft !== null && !disabled} onOpenChange={setOpen}>
      {/* The name is the rename button, so a long name keeps the width a separate icon would take. */}
      <PopoverTrigger
        render={<Button type="button" variant="ghost" size="sm" aria-label={renameLabel} hint={renameLabel}
          className="h-auto max-w-full justify-start gap-1.5 whitespace-normal px-1.5 py-1 text-start font-medium" />}
        disabled={disabled}
      >
        <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{name}</span>
        <Pencil aria-hidden="true" className="!size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={renameLabel} initialFocus={inputRef} className="w-80 gap-2">
        <Field label={t("attachmentName")} error={invalid && <span role="alert">{t("invalidAttachmentName")}</span>}>
          <div className="flex items-center gap-2">
            <Input
              ref={inputRef}
              value={draft ?? ""}
              autoComplete="off"
              className="min-w-0 bg-background text-base"
              onFocus={event => event.currentTarget.select()}
              onChange={event => { setDraft(event.target.value); setInvalid(false); }}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                save();
              }}
            />
            {extension ? <span className="text-sm text-muted-foreground">{extension}</span> : null}
          </div>
        </Field>
        {name !== originalName ? (
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{t("originalAttachmentName", { name: originalName })}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-1">
          {suggestion && suggestion !== name && suggestion !== originalName ? (
            <Button type="button" variant="ghost" size="sm" className="px-2 text-primary" onClick={() => {
              setDraft(attachmentStem(suggestion, originalName));
              setInvalid(false);
              inputRef.current?.focus();
            }}>{t("useAttachmentName")}</Button>
          ) : null}
          {name !== originalName ? (
            <Button type="button" variant="ghost" size="sm" className="px-2 text-primary" onClick={() => {
              onRename(item.id);
              setOpen(false);
            }}>{t("restoreAttachmentName")}</Button>
          ) : null}
          <Button type="button" size="sm" className="ml-auto" onClick={save}>{t("save")}</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
