import { Component, useState, type FormEvent, type ReactNode } from "react";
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
import { nextVersionName, VERSION_NAME, VERSION_NOTE } from "../../../shared/versions";
import { useAddVersion, useChangeVersion, useVersionFixes, useVersions, type Version, type VersionFix } from "./adapters/convex";
import { useVersionCopy, versionCopy } from "./version-copy";

/** The words that news about a version starts with: what was changed, one line each, to be edited. */
function newsFrom(version: Version, fixes: VersionFix[]): NewsDraft {
  const lines = [version.note, ...fixes.flatMap(fix => fix.changed ? [`• ${fix.changed}`] : [])].filter(Boolean).join("\n").slice(0, 1_000);
  return {
    title: { th: versionCopy.th.newsTitle(version.name), en: versionCopy.en.newsTitle(version.name) },
    text: { th: lines, en: lines }, day: version.day,
  };
}

/** A read that fails is said where its rows would be, and can be tried again. */
class OrRetry extends Component<{ words: string; again: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      <p>{this.props.words}</p>
      <Button type="button" size="sm" variant="outline" onClick={() => this.setState({ failed: false })}>{this.props.again}</Button>
    </div>;
  }
}

/** Adds a version, or with `version` changes that one's day and line. Adding never changes one that is there. */
function VersionForm({ project, version, next, taken, done }: {
  project: ProjectSummary; version?: Version; next: string; taken: string[]; done: () => void;
}) {
  const copy = useVersionCopy();
  const add = useAddVersion(), change = useChangeVersion();
  const [name, setName] = useState(version?.name ?? next);
  const [day, setDay] = useState(() => isoDay(version?.day ?? Date.now()));
  const [note, setNote] = useState(version?.note ?? "");
  const [busy, setBusy] = useState(false);
  function submit(event: FormEvent) {
    event.preventDefault();
    const when = readIsoDay(day);
    if (busy || when === undefined || !name.trim()) return;
    setBusy(true);
    void (version ? change : add)({ projectId: project._id, name, day: when, note }).then(done, error => {
      const code = error instanceof ConvexError ? (error.data as { code?: string }).code : undefined;
      toast.error((code && copy.errors[code]) || copy.failed);
      // Somebody took it a moment ago. What was typed stays.
      if (code === "VERSION_EXISTS") setName(nextVersionName([...taken, name.trim()], Date.now()));
      setBusy(false);
    });
  }
  return <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
    {!version && <Field label={copy.name} className="w-32"><Input value={name} maxLength={VERSION_NAME} autoComplete="off" onChange={event => setName(event.target.value)} /></Field>}
    <Field label={copy.day} className="w-40"><Input type="date" required value={day} onChange={event => setDay(event.target.value)} /></Field>
    <Field label={copy.note} className="min-w-40 flex-1"><Input value={note} maxLength={VERSION_NOTE} autoComplete="off" onChange={event => setNote(event.target.value)} /></Field>
    <Button type="submit" size="sm" busy={busy} disabled={!name.trim()}>{copy.save}</Button>
    <Button type="button" size="sm" variant="outline" onClick={done}>{copy.cancel}</Button>
  </form>;
}

/** What one version fixed, read when it is opened and a page at a time. */
function Fixes({ version, write }: { version: Version; write: (draft: NewsDraft) => void }) {
  const copy = useVersionCopy();
  const { results, status, loadMore } = useVersionFixes(version.versionId);
  if (status === "LoadingFirstPage") return <Loading />;
  return <div className="space-y-2">
    <ul className="space-y-1 text-sm">{results.map(fix => <li key={fix.ticketId} className="[overflow-wrap:anywhere]">
      <span className="tabular-nums text-muted-foreground">{fix.ref}</span> {fix.changed ?? fix.title}
    </li>)}</ul>
    <div className="flex flex-wrap gap-2">
      {status !== "Exhausted" && <Button type="button" size="sm" variant="outline" busy={status === "LoadingMore"} onClick={() => loadMore(50)}>{copy.more}</Button>}
      <Button type="button" size="sm" variant="outline" onClick={() => write(newsFrom(version, results))}>{copy.writeNews}</Button>
    </div>
  </div>;
}

function List({ project, write }: { project: ProjectSummary; write: (draft: NewsDraft) => void }) {
  const copy = useVersionCopy();
  const { language } = useI18n();
  const data = useVersions(project._id);
  /** `true`: a new one. Otherwise the version that is being changed. */
  const [form, setForm] = useState<true | string>();
  if (!data) return <Loading />;
  const taken = data.versions.map(version => version.name), done = () => setForm(undefined);
  return <Section as="section" className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{copy.title}</h3>
      {form !== true && <Button type="button" size="sm" variant="outline" onClick={() => setForm(true)}>{copy.add}</Button>}
    </div>
    {form === true && <VersionForm project={project} next={data.next} taken={taken} done={done} />}
    {!data.versions.length ? <p className="text-sm text-muted-foreground">{copy.none}</p>
      : <Rows className="border-b-0">{data.versions.map(version => <li key={version.versionId} data-version={version.name} className="py-1">
        <Disclosure lazy title={<span className="text-sm"><span className="font-medium">{version.name}</span>
          <span className="text-muted-foreground"> · {shortDay(version.day, language)} · {copy.fixed(version.fixes)}</span></span>}>
          <div className="space-y-2">
            {form === version.versionId ? <VersionForm project={project} version={version} next={data.next} taken={taken} done={done} />
              : <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{version.note}</p>
                <Button type="button" size="sm" variant="text" aria-label={`${copy.change} ${version.name}`} onClick={() => setForm(version.versionId)}>{copy.change}</Button>
              </div>}
            <OrRetry words={copy.fixesNotLoaded} again={copy.again}><Fixes version={version} write={write} /></OrRetry>
          </div>
        </Disclosure>
      </li>)}</Rows>}
  </Section>;
}

/** The Project's versions, and a start for news about one. */
export function Versions(props: { project: ProjectSummary; write: (draft: NewsDraft) => void }) {
  const copy = useVersionCopy();
  return <OrRetry words={copy.notLoaded} again={copy.again}><List {...props} /></OrRetry>;
}
