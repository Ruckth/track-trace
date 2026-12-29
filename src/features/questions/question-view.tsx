import { ChevronDown, ChevronRight, CircleHelp, Maximize2, PenLine, Star } from "lucide-react";
import { Fragment, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Choice } from "@/components/ui/choice";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  ASK_LIMITS, ASK_OTHER, ASK_UNSURE, optionLabel,
  type AskAnswer, type AskExample, type AskOption, type AskQuestion,
} from "../../../shared/customer-asks";
import { fill, useQuestionCopy, type QuestionCopy } from "./question-copy";

const steps = (text: string) => text.split("→").map(step => step.trim()).filter(Boolean);

/** "A → B → C" as small steps, the last one marked as where it ends. */
function Steps({ parts }: { parts: string[] }) {
  return <ol className="flex flex-wrap items-stretch gap-y-1">
    {parts.map((part, index) => <li key={index} className="flex min-w-0 items-center">
      {index > 0 && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
      <span className={cn("min-w-0 rounded-lg border px-2 py-1 text-control font-medium [overflow-wrap:anywhere]",
        index === parts.length - 1 ? "border-tone-amber font-semibold text-tone-amber" : "")}>{part}</span>
    </li>)}
  </ol>;
}

/** The whole example: steps or words, and code in a box that scrolls. */
export function Example({ example }: { example: AskExample }) {
  if (example.kind === "text") {
    const parts = steps(example.text);
    return parts.length > 1 ? <Steps parts={parts} />
      : <p className="whitespace-pre-wrap border-l-2 border-primary/40 px-3 py-1 text-sm [overflow-wrap:anywhere]">{example.text}</p>;
  }
  return <div className="min-w-0 space-y-1">
    <pre tabIndex={0} className="max-h-48 overflow-auto rounded-lg border p-2 font-mono text-xs leading-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><code>{example.body}</code></pre>
    {example.text && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{example.text}</p>}
  </div>;
}

const stepBox = "max-w-full rounded-md border px-1.5 text-center text-xs font-semibold leading-4";

/**
 * The top of an example, as a picture. Steps are drawn as a short flow that keeps
 * the end, which is what differs; a thumbnail has room for the end only.
 */
export function ExamplePreview({ kind, text, thumbnail = false, className }: {
  kind: AskExample["kind"]; text: string; thumbnail?: boolean; className?: string;
}) {
  const parts = kind === "text" ? steps(text) : [];
  const shown = parts.length > 3 ? ["…", ...parts.slice(-2)] : parts;
  return <span aria-hidden className={cn("block overflow-hidden p-2", className)}>
    {kind === "code" ? <span className="block whitespace-pre font-mono text-xs leading-4">{text}</span>
      : parts.length > 1 ? <span className="flex h-full flex-col items-center justify-center">
        {thumbnail ? <span className="line-clamp-3 text-center text-xs font-semibold leading-4 [overflow-wrap:anywhere]">{parts.at(-1)}</span>
          : shown.map((part, index) => <Fragment key={index}>
            {index > 0 && <ChevronDown className="size-2.5 shrink-0 text-muted-foreground" />}
            <span className={cn(stepBox, "truncate", index === shown.length - 1 ? "border-primary text-primary" : "font-medium")}>{part}</span>
          </Fragment>)}
      </span>
      : <span className={cn("block font-medium [overflow-wrap:anywhere]", thumbnail ? "line-clamp-3 text-xs leading-4" : "line-clamp-3 pe-7 text-sm leading-5")}>{text}</span>}
  </span>;
}

export const previewText = (example: AskExample) => example.kind === "code" ? example.body : example.text;

/** Choosing is one touch anywhere on the option: the label's hit area covers it. */
const cover = "after:absolute after:inset-0 after:content-[''] [&>input]:relative [&>input]:z-[1]";
const tile = "relative min-w-0 rounded-xl border has-[:checked]:border-primary has-[:checked]:font-semibold has-[:checked]:ring-1 has-[:checked]:ring-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";
/** An option in words is a line in a list; the chosen one has a line at its left and heavier words. */
const line = "relative flex min-w-0 items-center px-2 has-[:checked]:font-semibold has-[:checked]:shadow-[inset_3px_0_0_hsl(var(--primary))] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring";

/**
 * One question: its case, the prompt, the options with their examples, Not sure,
 * Other, a written answer and a note. It holds no answer of its own.
 */
export function QuestionView({ question, answer, onChange, onPick, error, noteOpen = false, headingRef }: {
  question: AskQuestion; answer: AskAnswer | undefined;
  onChange: (answer: AskAnswer) => void;
  /** A choice was just made on a "one" question. */
  onPick?: (choice: string, byPointer: boolean) => void;
  error?: string; noteOpen?: boolean; headingRef?: RefObject<HTMLElement | null>;
}): ReactNode {
  const copy = useQuestionCopy();
  const id = useId();
  const [zoom, setZoom] = useState<AskOption | null>(null);
  // Whether the latest input was a finger or mouse; a keyboard choice must not move the page.
  const pointer = useRef(false);
  const other = useRef<HTMLInputElement>(null);
  const current: AskAnswer = answer ?? { questionId: question.id };
  const choices = current.choices ?? [];
  const many = question.answer === "many";
  const pictured = question.options.some(option => option.example);
  // A few plain words need less room than code or a flow. Tiles side by side share one height.
  const flat = question.options.every(({ example }) => !example || (example.kind === "text" && steps(example.text).length < 2 && example.text.length < 60));

  function choose(choice: string, checked: boolean) {
    const next = !many ? [choice]
      : !checked ? choices.filter(item => item !== choice)
      : choice === ASK_UNSURE ? [ASK_UNSURE]
      : [...choices.filter(item => item !== ASK_UNSURE && item !== choice), choice];
    onChange({ ...current, choices: next });
    if (choice === ASK_OTHER && checked) requestAnimationFrame(() => other.current?.focus());
    if (!many) onPick?.(choice, pointer.current);
  }

  const input = (value: string) => ({
    type: many ? "checkbox" as const : "radio" as const,
    name: `${id}-${question.id}`, value, checked: choices.includes(value),
    onChange: (event: { target: { checked: boolean } }) => choose(value, event.target.checked),
  });

  const plain = (value: string, label: ReactNode) => <div key={value} className={line}>
    <Choice {...input(value)} className={cn("min-h-control w-full gap-3 py-1.5 text-sm font-medium has-[:focus-visible]:ring-0", cover)}>{label}</Choice>
  </div>;
  const extras = [
    plain(ASK_UNSURE, <span className="inline-flex items-center gap-1.5"><CircleHelp aria-hidden className="size-4 shrink-0" />{copy.unsure}</span>),
    plain(ASK_OTHER, <span className="inline-flex items-center gap-1.5"><PenLine aria-hidden className="size-4 shrink-0" />{copy.other}</span>),
  ];

  return <div className="min-w-0 space-y-2.5"
    onPointerDownCapture={() => { pointer.current = true; }} onKeyDownCapture={() => { pointer.current = false; }}>
    {question.case && <Example example={question.case} />}
    <div className="flex flex-wrap items-baseline gap-x-2">
      <h3 id={`${id}-prompt`} tabIndex={-1} ref={headingRef as RefObject<HTMLHeadingElement | null> | undefined}
        className="min-w-0 scroll-mt-4 text-base font-semibold leading-snug outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring">{question.prompt}</h3>
      {many && <span className="text-xs text-muted-foreground">{copy.pickAny}</span>}
      {!question.required && <span className="text-xs text-muted-foreground">{copy.optional}</span>}
    </div>
    {error && <p id={`${id}-error`} role="alert" className="text-sm font-medium text-destructive">{error}</p>}
    {question.answer === "text"
      ? <Textarea aria-labelledby={`${id}-prompt`} aria-describedby={error ? `${id}-error` : undefined} aria-invalid={error ? true : undefined}
          className="min-h-28" maxLength={ASK_LIMITS.answer} placeholder={copy.yourAnswer} value={current.text ?? ""}
          onChange={event => onChange({ ...current, text: event.target.value })} />
      : <div role={many ? "group" : "radiogroup"} aria-labelledby={`${id}-prompt`} aria-describedby={error ? `${id}-error` : undefined}
          className={pictured ? "grid grid-cols-2 gap-2" : "divide-y border-y "}>
          {question.options.map(option => {
            const label = optionLabel(option, copy);
            const text = <span className="min-w-0">
              <span className="block font-semibold leading-snug">{label}</span>
              {option.hint && <span className="block text-xs font-normal leading-4 text-muted-foreground">{option.hint}</span>}
              {option.recommended && <span className="sr-only">, {copy.recommended}</span>}
            </span>;
            const badge = option.recommended && <Chip aria-hidden tone="emerald" icon={Star}>{copy.recommended}</Chip>;
            if (!pictured) return plain(option.id, <span className="flex flex-wrap items-center gap-x-2">{text}{badge}</span>);
            return <div key={option.id} data-option className={cn(tile, "flex flex-col overflow-hidden")}>
              {option.example && <ExamplePreview kind={option.example.kind} text={previewText(option.example)} className={flat ? "h-16" : "h-24"} />}
              {/* The touch target is a full control; what is drawn stays small, so the picture shows. */}
              {option.example && <IconButton label={fill(copy.seeExample, { x: label })} className="absolute right-0 top-0 z-10 hover:bg-transparent"
                onClick={() => setZoom(option)}><span className="grid size-6 place-items-center rounded-md border bg-background"><Maximize2 aria-hidden className="size-3.5" /></span></IconButton>}
              <Choice {...input(option.id)} className={cn("min-h-control flex-1 gap-2 px-2.5 py-2 text-sm has-[:focus-visible]:ring-0",
                option.example && "items-start [&>input]:mt-0.5", cover)}>
                <span className="flex min-w-0 flex-col items-start gap-1">{text}{badge}</span></Choice>
            </div>;
          })}
          <div className={cn("grid", (!pictured || question.options.length % 2 === 0) && "grid-cols-2", pictured && question.options.length % 2 === 0 && "col-span-2")}>{extras}</div>
        </div>}
    {choices.includes(ASK_OTHER) && <Field label={copy.otherAnswer} labelHidden>
      <Input ref={other} maxLength={ASK_LIMITS.other} placeholder={copy.otherAnswer} value={current.other ?? ""}
        onChange={event => onChange({ ...current, other: event.target.value })} />
    </Field>}
    {(noteOpen || current.note !== undefined) && <Field label={copy.note}>
      <Textarea data-answer-note className="min-h-16" maxLength={ASK_LIMITS.note} value={current.note ?? ""}
        onChange={event => onChange({ ...current, note: event.target.value })} />
    </Field>}
    {zoom?.example && <Dialog open onOpenChange={open => { if (!open) setZoom(null); }} title={optionLabel(zoom, copy)}>
      <div className="space-y-3">
        <Example example={zoom.example} />
        {zoom.hint && <p className="text-sm text-muted-foreground">{zoom.hint}</p>}
        <DialogFooter><Button type="button" onClick={() => {
          const option = zoom.id;
          setZoom(null);
          if (!choices.includes(option)) choose(option, true);
        }}>{copy.chooseThis}</Button></DialogFooter>
      </div>
    </Dialog>}
  </div>;
}
