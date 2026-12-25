import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Surface } from "@/components/ui/surface";
import { Textarea } from "@/components/ui/textarea";
import { localizeError, useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { errorCode } from "../../../shared/errors";
import { useTicketEditGuard } from "./use-ticket-edit-guard";
import type { useTicketOperations } from "./use-ticket-operations";

/** The title and description form. Urgency has its own. */
export function DetailEdit({ item, staff, operations, onClose }: {
  item: Ticket;
  staff: boolean;
  operations: ReturnType<typeof useTicketOperations>;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const titleId = staff ? "edit-ticket-title" : "customer-edit-title";
  const [base, setBase] = useState({ title: item.title, description: item.description });
  const [choices, setChoices] = useState<{ version: number; title?: "saved" | "draft"; description?: "saved" | "draft" }>();
  const working = useRef(false);
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description);
  const [version, setVersion] = useState(item.version);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = title !== base.title || description !== base.description;
  // Only another title or description is a conflict. A new status or note moves the version too, and takes nothing from this draft.
  const moved = item.title !== base.title || item.description !== base.description;
  const blocked = conflict && (moved || item.version === version);
  // Staff and customers share the dirty-edit guard on Close, Escape, backdrop, Cancel and navigation.
  const { canLeave, prompt } = useTicketEditGuard(dirty, working);

  async function cancel() {
    if (await canLeave()) onClose();
  }

  async function save() {
    if (working.current || blocked) return;
    setError("");
    working.current = true;
    setBusy(true);
    let saved = false;
    const seen = moved ? version : item.version;
    setVersion(seen);
    try {
      const target = { _id: item._id, ticketNumber: item.ticketNumber, projectKey: item.projectKey, version: seen };
      await operations.edit(target, title, description);
      saved = true;
    } catch (err) {
      setError(localizeError(err, t));
      setConflict(errorCode(err) === "VERSION_CONFLICT");
      setChoices(undefined);
    }
    working.current = false;
    setBusy(false);
    if (saved) onClose();
  }

  function review(useLatest: boolean) {
    if (useLatest) {
      setTitle(item.title);
      setDescription(item.description);
    }
    setBase({ title: item.title, description: item.description });
    setVersion(item.version);
    setConflict(false);
    setError("");
  }

  const fields = ([
    { name: "title", label: t("topic"), draft: title, saved: item.title },
    { name: "description", label: t("reviewDescription"), draft: description, saved: item.description },
  ] as const).filter(field => field.saved !== base[field.name] || field.draft !== base[field.name]);
  const selection = choices?.version === item.version ? choices : undefined;
  const copy = (en: string, th: string) => language === "th" ? th : en;
  const compareFields = !staff;

  function applyMerge() {
    if (item.version === version || !fields.every(field => selection?.[field.name])) return;
    if (selection?.title === "saved") setTitle(item.title);
    if (selection?.description === "saved") setDescription(item.description);
    setBase({ title: item.title, description: item.description });
    setVersion(item.version);
    setChoices(undefined);
    setConflict(false);
    setError("");
  }

  return <><Surface as="form" onKeyDown={event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      void cancel();
    }
  }} className="space-y-3" onSubmit={event => { event.preventDefault(); void save(); }}>
    <Field id={titleId} label={t("topic")}>
      <Input autoFocus required readOnly={busy || compareFields && blocked} maxLength={100} value={title} onChange={event => setTitle(event.target.value)}
        aria-invalid={Boolean(error) || undefined} aria-describedby={error ? `${id}-error` : undefined} />
    </Field>
    <Field id={id} label={t("description")}>
      <Textarea rows={4} readOnly={busy || compareFields && blocked} maxLength={10000} value={description} onChange={event => setDescription(event.target.value)}
        aria-describedby={error ? `${id}-error` : undefined} />
    </Field>
    {error && <Notice id={`${id}-error`}>{error}</Notice>}
    {blocked && compareFields && <Surface className="space-y-3 text-sm">
      <p>{copy("Compare the original, latest saved, and draft values. Choose what to keep for each field.", "เปรียบเทียบค่าเดิม ค่าที่บันทึกล่าสุด และฉบับร่าง แล้วเลือกค่าที่ต้องการเก็บในแต่ละช่อง")}</p>
      {item.version === version ? <Loading /> : fields.map(field => <fieldset key={field.name} className="space-y-2">
        <legend className="font-semibold">{field.label}</legend>
        <p className="whitespace-pre-wrap break-words text-muted-foreground">{copy("Original value", "ค่าเดิม")} · {base[field.name] || "—"}</p>
        <div className="grid grid-cols-2 gap-2">
          {([{ value: "saved", text: field.saved, label: copy("Latest saved", "ค่าที่บันทึกล่าสุด") },
            { value: "draft", text: field.draft, label: copy("My draft", "ฉบับร่างของฉัน") }] as const).map(option =>
            <Choice key={option.value} type="radio" className="items-start border p-2" name={`${id}-${field.name}`} checked={selection?.[field.name] === option.value}
              onChange={() => setChoices({ ...selection, version: item.version, [field.name]: option.value })}>
              <span className="block font-medium">{option.label}</span>
              <span className="mt-1 block whitespace-pre-wrap break-words">{option.text || "—"}</span>
            </Choice>)}
        </div>
      </fieldset>)}
      <Button type="button" variant="outline" disabled={item.version === version || !fields.every(field => selection?.[field.name])} onClick={applyMerge}>
        {copy("Apply choices", "ใช้ค่าที่เลือก")}
      </Button>
    </Surface>}
    {blocked && !compareFields && <Surface className="space-y-2 text-sm">
      <p>{t("detailRetryHint")}</p><h4 className="font-semibold">{t("detailCurrent")}</h4>
      <p className="break-words font-medium">{item.title}</p><p className="whitespace-pre-wrap break-words">{item.description || t("noDescription")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={version === item.version} onClick={() => review(true)}>{t("detailUseLatest")}</Button>
        <Button type="button" variant="outline" disabled={version === item.version} onClick={() => review(false)}>{t("detailKeepDraft")}</Button>
      </div>
    </Surface>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>{t("cancel")}</Button>
      <Button disabled={busy || blocked || !title.trim()}>{t("save")}</Button>
    </div>
  </Surface>{prompt}</>;
}
