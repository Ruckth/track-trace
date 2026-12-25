import { ArrowLeft, ArrowRight, Ban, Code, FileText, ListChecks, CircleDot, PenLine, Plus, Star, TextQuote, Trash2, X } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ASK_LIMITS, type AskAnswerType, type AskExample, type AskProblem, type AskQuestion } from "../../../shared/customer-asks";
import { asKind, nextId, type CaseKind, type EditorAction } from "./question-editor-model";
import { useStaffQuestionCopy } from "./staff-question-copy";

export const answerIcons: Record<AskAnswerType, typeof CircleDot> = { one: CircleDot, many: ListChecks, text: PenLine };

/** One question's fields. `focusField` moves to another field by its `data-field` name. */
export function QuestionForm({ question, index, count, problem, dispatch, onSelect, focusField }: {
  question: AskQuestion; index: number; count: number;
  /** The first thing still stopping a send, once a send was tried. */
  problem?: AskProblem;
  dispatch: (action: EditorAction) => void;
  onSelect: (index: number) => void;
  focusField: (field: string) => void;
}) {
  const copy = useStaffQuestionCopy();
  const field = (name: string) => `${question.id}.${name}`;
  const invalid = (part: AskProblem["field"], option?: number) =>
    problem?.question === index && problem.field === part && problem.option === option ? true : undefined;
  const move = (by: -1 | 1) => { dispatch({ type: "move", index, by }); onSelect(index + by); };
  const caseKind: CaseKind = question.case?.kind ?? "none";
  const choice = question.answer !== "text";

  /** Enter goes to the next option, adding one when there is none left. */
  function nextOption(option: number) {
    const next = question.options[option + 1];
    if (next) { focusField(field(`label.${next.id}`)); return; }
    if (question.options.length >= ASK_LIMITS.maxOptions) return;
    dispatch({ type: "addOption", index });
    focusField(field(`label.${nextId("o", question.options)}`));
  }

  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <Segmented label={copy.caseLabel} value={caseKind}
        onChange={kind => {
          dispatch({ type: "case", index, value: asKind(question.case, kind) });
          if (kind !== "none") focusField(field("case"));
        }}
        // A phone keeps the words and drops the icons, so the buttons beside them still fit.
        options={[
          { value: "none", label: copy.caseNone, icon: <Ban aria-hidden className="max-sm:hidden" /> },
          { value: "text", label: copy.caseText, icon: <TextQuote aria-hidden className="max-sm:hidden" /> },
          { value: "code", label: copy.caseCode, icon: <Code aria-hidden className="max-sm:hidden" /> },
        ]} />
      {count > 1 && <div className="flex">
        <IconButton label={copy.moveEarlier} disabled={index === 0} onClick={() => move(-1)}><ArrowLeft aria-hidden /></IconButton>
        <IconButton label={copy.moveLater} disabled={index === count - 1} onClick={() => move(1)}><ArrowRight aria-hidden /></IconButton>
        <IconButton label={copy.deleteQuestion} onClick={() => { dispatch({ type: "delete", index }); onSelect(Math.max(0, index - 1)); }}><Trash2 aria-hidden /></IconButton>
      </div>}
    </div>
    {question.case?.kind === "text" && <Textarea data-field={field("case")} aria-label={copy.caseLabel} placeholder={copy.casePlaceholder} rows={2}
      className="min-h-14" maxLength={ASK_LIMITS.text} value={question.case.text}
      onChange={event => dispatch({ type: "case", index, value: { kind: "text", text: event.target.value } })} />}
    {question.case?.kind === "code" && <Textarea data-field={field("case")} aria-label={copy.caseCode} placeholder={copy.codePlaceholder} rows={4}
      className="min-h-24 font-mono text-xs" spellCheck={false} maxLength={ASK_LIMITS.code} aria-invalid={invalid("code")} value={question.case.body}
      onChange={event => dispatch({ type: "case", index, value: { ...question.case as Extract<AskExample, { kind: "code" }>, body: event.target.value } })} />}
    <Textarea data-field={field("prompt")} aria-label={copy.questionN(index + 1)} placeholder={copy.promptPlaceholder} rows={2}
      className="min-h-14 font-medium" maxLength={ASK_LIMITS.prompt} aria-invalid={invalid("prompt")} value={question.prompt}
      enterKeyHint={choice ? "next" : undefined}
      onKeyDown={event => {
        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || !choice) return;
        event.preventDefault();
        focusField(field(`label.${question.options[0].id}`));
      }}
      onChange={event => dispatch({ type: "prompt", index, prompt: event.target.value })} />
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <Segmented label={copy.answerType} value={question.answer} onChange={answer => dispatch({ type: "answer", index, answer })}
        options={(["one", "many", "text"] as const).map(value => {
          const Icon = answerIcons[value];
          return { value, icon: <Icon aria-hidden />,
            label: value === "one" ? copy.pickOne : value === "many" ? copy.pickMany : copy.write,
            ...(value === "text" ? {} : { short: value === "one" ? copy.pickOneShort : copy.pickManyShort }) };
        })} />
      <Choice checked={question.required} onChange={event => dispatch({ type: "required", index, required: event.target.checked })}>{copy.required}</Choice>
    </div>
    {choice && <>
      {/* The two marks stand on every option, so their meaning is said once above them. Each button has its own name. */}
      <p aria-hidden className="flex justify-end gap-3 text-xs text-muted-foreground [&_svg]:size-3.5">
        <span className="inline-flex items-center gap-1"><Star />{copy.recommended}</span>
        <span className="inline-flex items-center gap-1"><FileText />{copy.caseLabel}</span>
      </p>
      <ul className="space-y-2">
        {question.options.map((option, at) => <li key={option.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <Input data-field={field(`label.${option.id}`)} aria-label={copy.optionN(at + 1)} placeholder={copy.optionN(at + 1)} maxLength={ASK_LIMITS.label}
            aria-invalid={invalid("label", at)} value={option.label} enterKeyHint="next"
            onKeyDown={event => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              nextOption(at);
            }}
            onChange={event => dispatch({ type: "label", index, option: at, label: event.target.value })} />
          <div className="flex sm:col-start-3 sm:row-start-1">
            <IconButton label={copy.recommendN(at + 1)} aria-pressed={option.recommended === true}
              className={cn(option.recommended && "text-tone-amber")} onClick={() => dispatch({ type: "recommend", index, option: at })}>
              <Star aria-hidden className={cn(option.recommended && "fill-current")} />
            </IconButton>
            <IconButton label={copy.exampleN(at + 1)} aria-pressed={!!option.example} className={cn(option.example && "text-primary")}
              onClick={() => {
                if (!option.example) dispatch({ type: "example", index, option: at, value: { kind: "text", text: "" } });
                focusField(field(`example.${option.id}`));
              }}><FileText aria-hidden /></IconButton>
            <IconButton label={copy.removeOptionN(at + 1)} disabled={question.options.length <= ASK_LIMITS.minOptions}
              onClick={() => dispatch({ type: "removeOption", index, option: at })}><X aria-hidden /></IconButton>
          </div>
          <Input data-field={field(`hint.${option.id}`)} aria-label={copy.detailN(at + 1)} placeholder={copy.detail} maxLength={ASK_LIMITS.hint}
            // A phone shows the empty detail only beside an open example, so each option stays one row.
            className={cn("col-span-2 sm:col-span-1 sm:col-start-2 sm:row-start-1", !option.hint && !option.example && "max-sm:[&:not(:focus)]:hidden")} value={option.hint ?? ""}
            onChange={event => dispatch({ type: "hint", index, option: at, hint: event.target.value })} />
          {option.example && <div className="col-span-full space-y-1 border-s ps-3">
            <div className="flex items-center justify-between gap-1">
              <Segmented label={copy.exampleKind} value={option.example.kind}
                onChange={kind => dispatch({ type: "example", index, option: at, value: asKind(option.example, kind) })}
                options={[
                  { value: "text", label: copy.caseText, icon: <TextQuote aria-hidden /> },
                  { value: "code", label: copy.caseCode, icon: <Code aria-hidden /> },
                ]} />
              <IconButton label={copy.removeExampleN(at + 1)} onClick={() => {
                dispatch({ type: "example", index, option: at });
                focusField(field(`label.${option.id}`));
              }}><Trash2 aria-hidden /></IconButton>
            </div>
            <Textarea data-field={field(`example.${option.id}`)} aria-label={copy.exampleN(at + 1)} rows={option.example.kind === "code" ? 3 : 2}
              className={cn("min-h-14", option.example.kind === "code" && "font-mono text-xs")} spellCheck={option.example.kind !== "code"}
              placeholder={option.example.kind === "code" ? copy.codePlaceholder : copy.casePlaceholder}
              maxLength={option.example.kind === "code" ? ASK_LIMITS.code : ASK_LIMITS.text}
              aria-invalid={invalid("code", at)} value={option.example.kind === "code" ? option.example.body : option.example.text}
              onChange={event => dispatch({ type: "example", index, option: at, value: option.example!.kind === "code"
                ? { ...option.example as Extract<AskExample, { kind: "code" }>, body: event.target.value } : { kind: "text", text: event.target.value } })} />
          </div>}
        </li>)}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <Button type="button" variant="outline" data-field={field("options")} aria-label={copy.optionN(question.options.length + 1)}
          disabled={question.options.length >= ASK_LIMITS.maxOptions} className="border-dashed"
          onClick={() => nextOption(question.options.length - 1)}><Plus aria-hidden />{copy.addOption}</Button>
        <p className="text-xs text-muted-foreground">{copy.addedForYou}</p>
      </div>
    </>}
  </div>;
}
