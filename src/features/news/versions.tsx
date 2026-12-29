import { useState, type FormEvent } from "react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Rows, Section } from "@/components/ui/section";
import { useI18n } from "@/lib/i18n";
import type { ProjectSummary } from "@/lib/types";
import type { NewsDraft } from "@/features/line/line-notices";
import { isoDay, readIsoDay, shortDay } from "../../../shared/planned-day";
import { VERSION_NAME, VERSION_NOTE } from "../../../shared/versions";
import { useSaveVersion, useVersions, type Version } from "./adapters/convex";
import { useVersionCopy, versionCopy } from "./version-copy";

/** The words that news about a version starts with: what was changed, one line each, to be edited. */
function newsFrom(version: Version): NewsDraft {
  const lines = [version.note, ...version.fixes.flatMap(fix => fix.changed ? [`• ${fix.changed}`] : [])].filter(Boolean).join("\n").slice(0, 1_000);
  return {
    title: { th: versionCopy.th.newsTitle(version.name), en: versionCopy.en.newsTitle(version.name) },
    text: { th: lines, en: lines }, day: version.day,
  };
}

function AddVersion({ project, next, done }: { project: ProjectSummary; next: string; done: () => void }) {
  const copy = useVersionCopy();
  const save = useSaveVersion();
  const [name, setName] = useState(next);
  const [day, setDay] = useState(() => isoDay(Date.now()));
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    const when = readIsoDay(day);
    if (busy || when === undefined || !name.trim()) return;
    setBusy(true);
    void save({ projectId: project._id, name, day: when, note }).then(done, error => {
      const code = error instanceof ConvexError ? (error.data as { code?: string }).code : undefined;
      toast.error((code && copy.errors[code]) || copy.failed);
      setBusy(false);
    });
  }
  return <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
    <Field label={copy.name} className="w-32"><Input value={name} maxLength={VERSION_NAME} autoComplete="off" onChange={event => setName(event.target.value)} /></Field>
    <Field label={copy.day} className="w-40"><Input type="date" required value={day} onChange={event => setDay(event.target.value)} /></Field>
    <Field label={copy.note} className="min-w-40 flex-1"><Input value={note} maxLength={VERSION_NOTE} autoComplete="off" onChange={event => setNote(event.target.value)} /></Field>
    <Button type="submit" size="sm" busy={busy} disabled={!name.trim()}>{copy.save}</Button>
    <Button type="button" size="sm" variant="outline" onClick={done}>{copy.cancel}</Button>
  </form>;
}

/** What each version fixed, and a start for news about it. */
export function Versions({ project, write }: { project: ProjectSummary; write: (draft: NewsDraft) => void }) {
  const copy = useVersionCopy();
  const { language } = useI18n();
  const data = useVersions(project._id);
  const [adding, setAdding] = useState(false);
  if (!data) return <Loading />;
  return <Section as="section" className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{copy.title}</h3>
      {!adding && <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>{copy.add}</Button>}
    </div>
    {adding && <AddVersion project={project} next={data.next} done={() => setAdding(false)} />}
    {!data.versions.length ? <p className="text-sm text-muted-foreground">{copy.none}</p>
      : <Rows className="border-b-0">{data.versions.map(version => <li key={version.name} data-version={version.name} className="py-1">
        <Disclosure title={<span className="text-sm"><span className="font-medium">{version.name}</span>
          <span className="text-muted-foreground"> · {shortDay(version.day, language)} · {copy.fixed(version.fixes.length)}</span></span>}>
          {version.note && <p className="text-sm [overflow-wrap:anywhere]">{version.note}</p>}
          <ul className="space-y-1 text-sm">{version.fixes.map(fix => <li key={fix.ticketId} className="[overflow-wrap:anywhere]">
            <span className="tabular-nums text-muted-foreground">{fix.ref}</span> {fix.changed ?? fix.title}
          </li>)}</ul>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => write(newsFrom(version))}>{copy.writeNews}</Button>
        </Disclosure>
      </li>)}</Rows>}
  </Section>;
}
