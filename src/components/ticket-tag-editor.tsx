import { useId, useRef, useState } from "react";
import { Check, Plus } from "lucide-react";
import { useTagAdapter, useTicketTags } from "@/features/tickets/adapter";
import { TAG_COLORS, MAX_TAG_NAME_LENGTH } from "../../shared/tag-rules";
import type { Ticket, TicketTag } from "@/lib/types";
import { localizeError, useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Section } from "@/components/ui/section";
import { toneText } from "@/components/ui/chip";

const colorKeys = { slate: "tagSlate", red: "tagRed", orange: "tagOrange", green: "tagGreen", blue: "tagBlue", violet: "tagViolet" } as const;

/** Staff-only editor; assignments always use the latest observed Ticket version. */
export function TicketTagEditor({ item }: { item: Ticket }) {
  const { t } = useI18n();
  const tags = useTicketTags();
  const { create, assign } = useTagAdapter();
  const [name, setName] = useState("");
  const [color, setColor] = useState<TicketTag["color"]>("blue");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const id = useId();
  const selected = item.tagIds ?? [];

  async function run(action: () => Promise<unknown>, message: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { await action(); setNotice(message); }
    catch (err) { setError(localizeError(err, t)); }
    inFlight.current = false;
    setBusy(false);
  }

  return (
    <Section as="section" aria-labelledby={`${id}-title`} className="space-y-3">
      <h3 id={`${id}-title`} className="text-sm font-semibold">{t("ticketTags")}</h3>
      {tags === undefined ? <p className="text-sm text-muted-foreground">{t("syncing")}</p> : tags.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("noTicketTags")}</p>
      ) : <div className="flex flex-wrap gap-2">{tags.map((tag) => (
        <Button key={tag._id} type="button" variant="outline" size="sm" disabled={busy || item.archivedAt !== undefined}
          aria-pressed={selected.includes(tag._id)}
          className={cn("max-w-full whitespace-normal break-words [overflow-wrap:anywhere]", toneText[tag.color], selected.includes(tag._id) && "border-current ring-1 ring-current")}
          onClick={() => void run(() => assign({ id: item._id, expectedVersion: item.version ?? 0,
            tagIds: selected.includes(tag._id) ? selected.filter((tagId) => tagId !== tag._id) : [...selected, tag._id],
          }), t("tagsUpdated"))}>
          {selected.includes(tag._id) ? <Check aria-hidden /> : <Plus aria-hidden />}{tag.name}
        </Button>
      ))}</div>}
      <form className="space-y-2 border-t pt-3" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => { await create({ name, color }); setName(""); }, t("tagCreated"));
      }}>
        <Field label={t("tagName")}><Input value={name} maxLength={MAX_TAG_NAME_LENGTH} disabled={busy} onChange={(event) => setName(event.target.value)} /></Field>
        <fieldset disabled={busy} className="space-y-2">
          <legend className="text-sm font-medium">{t("tagColor")}</legend>
          <div className="flex flex-wrap gap-2">{TAG_COLORS.map((value) => (
            <Choice key={value} type="radio" className={cn("rounded-md px-2", toneText[value])} name={`${id}-color`} value={value} checked={color === value} onChange={() => setColor(value)}>
              {t(colorKeys[value])}
            </Choice>
          ))}</div>
        </fieldset>
        <Button type="submit" size="sm" disabled={busy || !name.trim()}>{t("createTag")}</Button>
      </form>
      {error ? <Notice>{error}</Notice> : null}
      <p role="status" className="text-sm text-muted-foreground">{notice}</p>
    </Section>
  );
}
