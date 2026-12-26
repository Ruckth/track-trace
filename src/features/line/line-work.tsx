import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Disclosure } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Section } from "@/components/ui/section";
import { lineTexts, namesMoney } from "../../../shared/line-messages";
import { typedQuestion, validQuestion } from "../../../shared/work-question";
import { useWorkQuestion, useSaveWorkQuestion } from "./adapters/convex";
import { useLineCopy } from "./line-copy";
import { useTask } from "./line-task";

type Words = { th: string; en: string };

/** "Can you still work?" after a new issue: on or off, and in the Project's own words. */
export function LineWorkQuestion({ projectId }: { projectId: Id<"projects"> }) {
  const saved = useWorkQuestion(projectId), save = useSaveWorkQuestion();
  const copy = useLineCopy();
  const { busy, run } = useTask();
  // Set once somebody types; until then the fields follow what is saved.
  const [typed, setTyped] = useState<Words>();
  if (!saved) return null;
  const words = typed ?? { th: saved.th ?? "", en: saved.en ?? "" };
  const price = namesMoney(words.th) || namesMoney(words.en);
  const field = (language: keyof Words, label: string) => <Field label={label}>
    <Input value={words[language]} lang={language} placeholder={lineTexts[language].canWork}
      onChange={event => setTyped({ ...words, [language]: typedQuestion(event.target.value) })} />
  </Field>;
  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await save({ projectId, off: saved!.off, ...words });
      setTyped(undefined);
      toast.success(copy.workSaved);
    });
  }
  return <Section as="section" className="grid gap-2">
    <h3 className="font-semibold">{copy.workTitle}</h3>
    <Choice role="switch" disabled={busy} checked={!saved.off}
      onChange={event => { const off = !event.target.checked; void run(async () => { await save({ projectId, off, th: saved.th, en: saved.en }); }); }}>{copy.workAsk}</Choice>
    {!saved.off && <>
      <p className="text-sm text-muted-foreground">{copy.workNoMeans}</p>
      <Disclosure title={copy.workWords}>
        <form className="grid gap-3" onSubmit={submit}>
          {field("th", copy.workThai)}
          {field("en", copy.workEnglish)}
          {price && <Notice tone="warning">{copy.workPrice}</Notice>}
          <Button type="submit" size="sm" className="justify-self-start" busy={busy} disabled={!typed || price || !validQuestion(words.th) || !validQuestion(words.en)}>{copy.save}</Button>
        </form>
      </Disclosure>
    </>}
  </Section>;
}
