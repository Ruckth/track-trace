import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Check, Tickets, UserRound, UsersRound } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Disclosure } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Select } from "@/components/ui/select";
import { PictureSteps } from "@/components/ui/picture-steps";
import { Section } from "@/components/ui/section";
import { localizeError, useI18n } from "@/lib/i18n";
import { ROUTING_LIMITS } from "../../../shared/ticket-routing";
import { useRoutingActions, type RoutingSettings } from "./adapters/convex";
import { useRoutingSettingsCopy } from "./routing-settings-copy";
import { draftProblems, sameSettings } from "./routing-draft";

type Person = RoutingSettings["people"][number];
type Policy = RoutingSettings["policy"];
type Vocabulary = Policy["products"][number];
type Area = Policy["areas"][number];
/** What is wrong with a field, or nothing while that should not show yet. */
type Problem = (field: string) => string | undefined;

function localDate(value?: number) {
  if (!value || value <= Date.now()) return "";
  return localMinute(value);
}
function localMinute(value: number) {
  return new Date(value - new Date(value).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Moves to the first marked field after each failed try to save. */
function useFirstProblem(tries: number) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (tries) form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [tries]);
  return form;
}

/** The save button's row. "Saved" stays beside the button, where the person is looking. */
function SaveRow({ saved, children }: { saved: boolean; children: ReactNode }) {
  const copy = useRoutingSettingsCopy();
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
    {children}
    <p role="status" className="flex items-center gap-1 text-control">{saved && <><Check aria-hidden className="size-4 text-tone-emerald" />{copy.saved}</>}</p>
  </div>;
}

function Group({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  const id = useId();
  return <Section role="group" aria-labelledby={id} className="min-w-0 space-y-3">
    <div>
      <h3 id={id} className="text-sm font-medium">{title}</h3>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
    {children}
  </Section>;
}

function StaffChoice({ label, labelHidden, hint, error, none, people, value, onChange, exclude }: {
  label: string; labelHidden?: boolean; hint?: string; error?: string;
  /** The first option, for no choice. */
  none?: string;
  people: Person[]; value: string; onChange: (id: string) => void; exclude?: string[];
}) {
  const copy = useRoutingSettingsCopy();
  return <Field label={label} labelHidden={labelHidden} hint={hint} error={error}>
    <Select value={value} onChange={event => onChange(event.target.value)}>
      <option value="">{none ?? copy.select}</option>
      {people.filter(person => (person.active && !exclude?.includes(person.staffId)) || person.staffId === value).map(person =>
        <option key={person.staffId} value={person.staffId} disabled={!person.active}>{person.name}</option>)}
      {value && !people.some(person => person.staffId === value) && <option value={value} disabled>{value}</option>}
    </Select>
  </Field>;
}

function Roster({ label, hint, error, ordered = false, people, value, onChange, exclude = [] }: {
  label: string; hint?: string; error?: string;
  /** The first person comes first, so the order can change. */
  ordered?: boolean;
  people: Person[]; value: string[]; onChange: (ids: string[]) => void; exclude?: string[];
}) {
  const copy = useRoutingSettingsCopy();
  return <fieldset className="min-w-0 space-y-1">
    <legend className="text-sm font-medium">{label}</legend>
    {value.length > 0 && <ol className="space-y-1">
      {value.map((id, index) => {
        const name = people.find(person => person.staffId === id)?.name ?? id;
        return <li key={id} className="flex flex-wrap items-center gap-1 text-sm">
          <span className="min-w-0 grow break-words">{name}</span>
          {ordered && <Button type="button" variant="ghost" disabled={index === 0} aria-label={`${copy.moveUp} ${name}`} onClick={() => {
            const next = [...value];
            [next[index - 1], next[index]] = [next[index], next[index - 1]];
            onChange(next);
          }}>{copy.moveUp}</Button>}
          <Button type="button" variant="ghost" aria-label={`${copy.remove} ${name}`}
            onClick={() => onChange(value.filter(item => item !== id))}>{copy.remove}</Button>
        </li>;
      })}
    </ol>}
    {/* For the first person the name of the list says enough. */}
    <StaffChoice label={copy.addStaff} labelHidden={!value.length} hint={hint} error={error} people={people} value="" onChange={id => { if (id) onChange([...value, id]); }}
      exclude={[...value, ...exclude]} />
  </fieldset>;
}

export function RoutingAvailability({ projectId, settings, onUnsaved, onDiscard }: {
  projectId: Id<"projects">; settings: RoutingSettings; onUnsaved: (unsaved: boolean) => void;
  /** Asks before another person takes the place of changes that are not saved. */
  onDiscard: () => Promise<boolean>;
}) {
  const { t } = useI18n();
  const copy = useRoutingSettingsCopy();
  const actions = useRoutingActions();
  const [staffId, setStaffId] = useState("");
  const [edit, setEdit] = useState<{ available: boolean; awayUntil: string } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState<{ awayUntil?: string; reason?: string }>({});
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);
  const form = useFirstProblem(tries);
  const [now] = useState(() => localMinute(Date.now()));
  const person = settings.people.find(item => item.staffId === staffId);
  const current = staffId ? { available: person?.acceptsAssignments ?? true, awayUntil: localDate(person?.awayUntil) }
    : { available: settings.availability.available, awayUntil: localDate(settings.availability.awayUntil) };
  const { available, awayUntil } = edit ?? current;
  const latest = useRef({ staffId, edit, reason });
  useLayoutEffect(() => { latest.current = { staffId, edit, reason }; });
  const unsaved = available !== current.available || awayUntil !== current.awayUntil || Boolean(reason);
  useEffect(() => onUnsaved(unsaved), [onUnsaved, unsaved]);

  /** An answer about the last try says nothing about what is in the form now. */
  function forget() {
    setSaved(false);
    setProblem({});
    setError("");
  }
  function change(next: Partial<typeof current>) {
    forget();
    setEdit({ available, awayUntil, ...next });
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    forget();
    const until = awayUntil ? new Date(awayUntil).getTime() : undefined;
    const wrong = { ...(until !== undefined && !(until > Date.now()) && { awayUntil: copy.awayPast }),
      ...(staffId && !reason.trim() && { reason: t("routingReasonRequired") }) };
    if (Object.keys(wrong).length) {
      setProblem(wrong);
      setTries(tries + 1);
      return;
    }
    setBusy(true);
    try {
      await actions.setAvailability({ projectId, staffId: staffId || undefined, available, awayUntil: until, reason: staffId ? reason : undefined });
      const now = latest.current;
      // What was typed meanwhile, or another person chosen, is not saved yet and stays.
      if (now.edit !== edit || now.reason !== reason || now.staffId !== staffId) return;
      setEdit(null);
      setReason("");
      setSaved(true);
    } catch (err) { setError(localizeError(err, t)); }
    finally { setBusy(false); }
  }
  const self = settings.people.find(item => item.staffId === settings.staffId);
  return <form ref={form} noValidate className="space-y-3" onSubmit={save}>
    <p className="text-sm text-muted-foreground">{copy.availabilityIntro}</p>
    {settings.owner && <StaffChoice label={copy.whose} none={self ? `${self.name} (${copy.you})` : copy.you} people={settings.people} value={staffId} exclude={[settings.staffId]}
      onChange={async id => {
        if (unsaved && !await onDiscard()) return;
        forget();
        setStaffId(id);
        setEdit(null);
        setReason("");
      }} />}
    <Choice checked={available} onChange={event => change({ available: event.target.checked })}>{copy.available}</Choice>
    <Field label={copy.awayUntil} hint={copy.awayHint} error={problem.awayUntil}><Input type="datetime-local" min={now}
      value={awayUntil} onChange={event => change({ awayUntil: event.target.value })} /></Field>
    {staffId && <Field label={copy.reason} error={problem.reason}><Input maxLength={240} required
      value={reason} onChange={event => { forget(); setReason(event.target.value); }} /></Field>}
    {error && <Notice>{error}</Notice>}
    <SaveRow saved={saved}><Button busy={busy}>{copy.setAvailability}</Button></SaveRow>
  </form>;
}

function CodeFields<T extends Pick<Vocabulary, "code" | "en" | "th">>({ value, onChange, problem, extra }: {
  value: T; onChange: (next: T) => void; problem: Problem; extra?: ReactNode;
}) {
  const copy = useRoutingSettingsCopy();
  const fields = [{ key: "en", label: copy.english, max: 80 }, { key: "th", label: copy.thai, max: 80 }] as const;
  return <div className="grid gap-2 sm:grid-cols-2">
    {fields.map(({ key, label, max }) => <Field label={label} error={problem(key)} key={key}>
      <Input maxLength={max} required value={value[key]} onChange={event => onChange({ ...value, [key]: event.target.value })} />
    </Field>)}
    <Field label={copy.code} hint={copy.codeHint} error={problem("code")}>
      <Input maxLength={32} required autoCapitalize="none" autoComplete="off" spellCheck={false} value={value.code}
        onChange={event => onChange({ ...value, code: event.target.value.toLowerCase() })} />
    </Field>
    {extra}
  </div>;
}

function VocabularyEditor({ title, hint, add, value, problem, onChange }: {
  title: string; hint: string; add: string; value: Vocabulary[]; problem: Problem; onChange: (next: Vocabulary[]) => void;
}) {
  const copy = useRoutingSettingsCopy();
  return <Group title={title} hint={hint}>
    {value.map((item, index) => {
      const change = (next: Vocabulary) => onChange(value.map((current, i) => i === index ? next : current));
      return <div className="space-y-2 border-b pb-3" key={index}>
        <CodeFields value={item} onChange={change} problem={field => problem(`${index}.${field}`)}
          extra={<Field label={copy.meaning} hint={copy.meaningHint} error={problem(`${index}.meaning`)}>
            <Input required maxLength={140} value={item.meaning}
              onChange={event => change({ ...item, meaning: event.target.value })} />
          </Field>} />
        <Button type="button" variant="ghost" onClick={() => onChange(value.filter((_, i) => i !== index))}>{copy.remove}</Button>
      </div>;
    })}
    <Button type="button" variant="outline" disabled={value.length >= ROUTING_LIMITS.vocabulary}
      onClick={() => onChange([...value, { code: "", en: "", th: "", meaning: "" }])}>{add}</Button>
  </Group>;
}

function AreaEditor({ value, people, problem, onChange }: { value: Area[]; people: Person[]; problem: Problem; onChange: (next: Area[]) => void }) {
  const copy = useRoutingSettingsCopy();
  return <Group title={copy.areas} hint={copy.areasHint}>
    {value.map((item, index) => {
      const change = (next: Area) => onChange(value.map((current, i) => i === index ? next : current));
      return <div className="space-y-2 border-b pb-3" key={index}>
        <CodeFields value={item} onChange={change} problem={field => problem(`${index}.${field}`)}
          extra={<Field label={copy.meaningOptional} hint={copy.meaningHint}>
            <Input maxLength={140} value={item.meaning ?? ""}
              onChange={event => change({ ...item, meaning: event.target.value || undefined })} />
          </Field>} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Roster label={copy.primary} ordered people={people} value={item.primary} exclude={item.fallback} onChange={primary => change({ ...item, primary })} />
          <Roster label={copy.fallback} ordered people={people} value={item.fallback} exclude={item.primary} onChange={fallback => change({ ...item, fallback })} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Choice checked={item.active} onChange={event => change({ ...item, active: event.target.checked })}>{copy.active}</Choice>
          <Button type="button" variant="ghost" onClick={() => onChange(value.filter((_, i) => i !== index))}>{copy.remove}</Button>
        </div>
      </div>;
    })}
    <Button type="button" variant="outline" disabled={value.length >= ROUTING_LIMITS.areas}
      onClick={() => onChange([...value, { code: "", en: "", th: "", active: true, primary: [], fallback: [] }])}>{copy.addArea}</Button>
  </Group>;
}

function RulesEditor({ policy, problem, onChange }: { policy: Policy; problem: Problem; onChange: (rules: Policy["rules"]) => void }) {
  const copy = useRoutingSettingsCopy();
  const { language } = useI18n();
  const ready = policy.areas.length > 0 && policy.products.length > 0 && policy.symptoms.length > 0;
  return <Group title={copy.rules} hint={ready ? copy.rulesHint : copy.rulesFirst}>
    {policy.rules.map((item, index) => <div className="space-y-1 border-b pb-3" key={index}>
      <div className="grid gap-2 sm:grid-cols-3">
        {([
          { field: "product", choices: policy.products }, { field: "symptom", choices: policy.symptoms },
          { field: "area", choices: policy.areas },
        ] as const).map(({ field, choices }) => <Field label={copy[field]} error={problem(`${index}.${field}`)} key={field}>
          <Select value={item[field]} required onChange={event => {
            onChange(policy.rules.map((rule, i) => i === index ? { ...rule, [field]: event.target.value } : rule));
          }}>
            <option value="">{copy.select}</option>
            {choices.filter(choice => choice.code).map((choice, i) => <option key={i} value={choice.code}>{choice[language] || choice.code}</option>)}
            {item[field] && !choices.some(choice => choice.code === item[field]) && <option value={item[field]} disabled>{item[field]}</option>}
          </Select>
        </Field>)}
      </div>
      <Button type="button" variant="ghost" onClick={() => onChange(policy.rules.filter((_, i) => i !== index))}>{copy.remove}</Button>
    </div>)}
    {ready && <Button type="button" variant="outline" disabled={policy.rules.length >= ROUTING_LIMITS.rules}
      onClick={() => onChange([...policy.rules, { product: "", symptom: "", area: "" }])}>{copy.addRule}</Button>}
  </Group>;
}

export function RoutingSettingsForm({ projectId, settings, onUnsaved }: {
  projectId: Id<"projects">; settings: RoutingSettings; onUnsaved: (unsaved: boolean) => void;
}) {
  const { t } = useI18n();
  const copy = useRoutingSettingsCopy();
  const actions = useRoutingActions();
  // Until something is edited the form shows the saved settings, whoever changes them.
  const [edit, setEdit] = useState<{ from: Policy | null; value: Policy } | null>(null);
  const latest = useRef(edit);
  useLayoutEffect(() => { latest.current = edit; });
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [optional, setOptional] = useState(false);
  const [tries, setTries] = useState(0);
  const form = useFirstProblem(tries);
  const live = settings.policy;
  const draft = edit?.value ?? live;
  // Edits made while a save ran go on from what it saved.
  if (edit && !edit.from && !busy) setEdit({ ...edit, from: live });
  const unsaved = !sameSettings(draft, live);
  // Only a change to these settings gets in the way. Somebody's availability also counts as a new version of the policy.
  const overtaken = unsaved && Boolean(edit?.from) && !sameSettings(edit!.from!, live);
  useEffect(() => onUnsaved(unsaved), [onUnsaved, unsaved]);

  const problems = draftProblems(draft);
  const problem: Problem = field => {
    const kind = problems[field];
    // A wrong code shows while it is typed. An empty field waits for a try to save.
    return kind && (tries > 0 || kind === "code" || kind === "taken") ? copy.problem[kind] : undefined;
  };
  const within = (list: string): Problem => field => problem(`${list}.${field}`);
  function update(next: Partial<Policy>) {
    setSaved(false);
    setError("");
    setEdit({ from: edit?.from ?? live, value: { ...draft, ...next } });
  }
  function discard() {
    setEdit(null);
    setError("");
    setTries(0);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (overtaken) return;
    setSaved(false);
    setError("");
    const wrong = Object.keys(problems);
    if (wrong.length) {
      if (wrong.some(field => field.includes("."))) setOptional(true);
      setTries(tries + 1);
      return;
    }
    const { products, symptoms, rules, intake, backup } = draft;
    const areas = draft.areas.map(area => ({ ...area, meaning: area.meaning?.trim() || undefined }));
    setBusy(true);
    try {
      await actions.saveConfiguration({ projectId, expectedGeneration: live.policyGeneration, expectedEpoch: live.epoch,
        areas, products, symptoms, rules, intake, backup: backup ?? "" });
      const newer = latest.current !== edit ? latest.current : null;
      setEdit(newer && { from: null, value: newer.value });
      setTries(0);
      setSaved(!newer);
    } catch (err) { setError(localizeError(err, t)); }
    finally { setBusy(false); }
  }

  const counts = [[copy.areas, draft.areas], [copy.products, draft.products], [copy.symptoms, draft.symptoms], [copy.rules, draft.rules]] as const;
  const nobodyLeft = !draft.backup && settings.people.every(person => !person.active || draft.intake.includes(person.staffId));
  return <form ref={form} noValidate className="space-y-3" onSubmit={save}>
    <PictureSteps steps={[Tickets, UserRound, UsersRound].map((icon, index) => ({ icon, label: copy.settingsSteps[index] }))} />
    <Section className="grid gap-4 sm:grid-cols-2">
      <Roster label={copy.intake} error={problem("intake")} people={settings.people} value={draft.intake}
        exclude={draft.backup ? [draft.backup] : []} onChange={intake => update({ intake })} />
      <StaffChoice label={copy.backup} hint={nobodyLeft ? copy.nobodyLeft(t("queueMore"), t("teamTitle")) : undefined} error={problem("backup")}
        people={settings.people} value={draft.backup ?? ""} exclude={draft.intake} onChange={backup => update({ backup: backup || undefined })} />
    </Section>
    {settings.directoryOverflow && <p className="text-sm text-muted-foreground">{copy.directoryOverflow}</p>}
    <Disclosure className="border-y" title={copy.optional} open={optional} onOpenChange={setOptional} bodyClassName="space-y-3"
      detail={counts.some(([, list]) => list.length) ? counts.map(([name, list]) => `${name} ${list.length}`).join(" · ") : copy.optionalDetail}>
      <p className="text-sm text-muted-foreground">{copy.optionalIntro}</p>
      <AreaEditor value={draft.areas} people={settings.people} problem={within("areas")} onChange={areas => update({ areas })} />
      <VocabularyEditor title={copy.products} hint={copy.productsHint} add={copy.addProduct} value={draft.products} problem={within("products")} onChange={products => update({ products })} />
      <VocabularyEditor title={copy.symptoms} hint={copy.symptomsHint} add={copy.addSymptom} value={draft.symptoms} problem={within("symptoms")} onChange={symptoms => update({ symptoms })} />
      <RulesEditor policy={draft} problem={within("rules")} onChange={rules => update({ rules })} />
    </Disclosure>
    {error && <Notice>{error}</Notice>}
    {overtaken && <Notice tone="warning" action={<Button type="button" size="sm" variant="outline" onClick={discard}>{t("discardChanges")}</Button>}>{copy.changedElsewhere}</Notice>}
    <SaveRow saved={saved && !unsaved}><Button busy={busy} disabled={overtaken}>{copy.saveSettings}</Button></SaveRow>
  </form>;
}
