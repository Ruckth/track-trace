import { useState, type FormEvent } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Check, Copy, KeyRound, Sparkles, Tickets } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { PictureSteps } from "@/components/ui/picture-steps";
import { Select } from "@/components/ui/select";
import { Rows, Section } from "@/components/ui/section";
import { useCopy, useI18n } from "@/lib/i18n";
import { T3_DAY_MS, T3_MAX_KEY_DAYS, t3HostPattern, t3ProofIntent, t3ProviderNames } from "../../../shared/t3-doctor";
import { useT3Connection, type ConnectionChange, type RequestT3Proof } from "./adapters/connection";
import { connectionCopy } from "./connection-copy";
import { TicketKeyForm } from "./ticket-key-form";

function errorCode(error: unknown) {
  if (typeof error !== "object" || error === null || !("data" in error)) return "";
  const data = error.data;
  return typeof data === "object" && data !== null && "code" in data ? data.code : "";
}

/** A value to put somewhere else, with one tap to copy it. */
function CopyLine({ value, label, onProblem }: { value: string; label: string; onProblem: () => void }) {
  const [copied, setCopied] = useState(false);
  return <div className="flex items-center gap-3">
    <output className="min-w-0 flex-1 break-all font-mono text-sm">{value}</output>
    <Button size="sm" variant="outline" type="button" onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true), onProblem)}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{label}
    </Button>
  </div>;
}

type Pending = { change: ConnectionChange; challengeId: string };

export function ConnectT3Code({ requestProof }: { requestProof: RequestT3Proof }) {
  const { language } = useI18n();
  const copy = useCopy(connectionCopy);
  const [team, setTeam] = useState(false);
  const openKey = useRouterState({ select: state => new URLSearchParams(state.location.searchStr).get("project") });
  const [chosenProject, setChosenProject] = useState<string>();
  const [combinationId, setCombinationId] = useState("");
  const [machineLabel, setMachineLabel] = useState("");
  const [hostId, setHostId] = useState("");
  const [days, setDays] = useState("30");
  const [intent, setIntent] = useState<ConnectionChange | null>(null);
  const [rotationDays, setRotationDays] = useState("");
  const [rotationMax, setRotationMax] = useState(1);
  const [pending, setPending] = useState<Pending | null>(null);
  const [code, setCode] = useState("");
  const [bearer, setBearer] = useState("");
  /** Whether the key in play opens Tickets, rather than connecting T3 Code. */
  const [ticketKey, setTicketKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const { settings, keys, change } = useT3Connection(team);
  const release = settings?.release;
  const combination = release?.combinations.find(entry => entry.id === combinationId);
  const openProject = settings?.projects.find(entry => entry.key === openKey);
  const project = chosenProject === undefined ? openProject : settings?.projects.find(entry => entry._id === chosenProject);
  const labels = { available: copy.active, expired: copy.expired, revoked: copy.revoked, unavailable: copy.unknown };

  function resetProof() {
    setIntent(null);
    setPending(null);
    setCode("");
    setProblem("");
  }

  async function challenge(next: ConnectionChange) {
    setBusy(true);
    setProblem("");
    setStatus("");
    try {
      const { challengeId } = await requestProof(t3ProofIntent(next));
      setPending({ change: next, challengeId });
    } catch (error) {
      setProblem(errorCode(error) === "RATE_LIMITED" ? copy.tooManyCodes : copy.failed);
    } finally {
      setBusy(false);
    }
  }

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending || busy) return;
    setBusy(true);
    setProblem("");
    try {
      const result = await change({ change: pending.change, proof: { code: code.replace(/\s/g, ""), challengeId: pending.challengeId } });
      setCode("");
      if (!result.ok) {
        setProblem(copy.invalidProof);
        return;
      }
      resetProof();
      if ("bearer" in result) setBearer(result.bearer);
      else setStatus(copy.revokedNotice);
    } catch (error) {
      resetProof();
      const code = errorCode(error);
      setProblem(code === "DOCTOR_KEY_LIMIT" ? copy.limit : code === "DOCTOR_HOST_ALREADY_ENROLLED" ? copy.duplicate : copy.failed);
    } finally {
      setBusy(false);
    }
  }

  async function copySetup() {
    if (!release || !combination || !project) return;
    setProblem("");
    try {
      await navigator.clipboard.writeText([
        `Connect this T3 project to Track Trace Project ${project.key} on ${release.deployment}.`,
        `Use release ${release.id}, setup ${combination.id}, for ${t3ProviderNames[combination.provider]}, T3 ${combination.t3}, macOS ${combination.macOS} ${combination.architecture}.`,
        `Verify the publisher and bootstrap SHA-256 against the independently trusted release record at ${release.publicationUrl}. The expected bootstrap SHA-256 is ${combination.bootstrapSha256}.`,
        `Use the approved kit at ${combination.downloadUrl}. Show the execution host, skill destination and files before installing.`,
        "Request my personal key through secure entry on that host. Run the read-only doctor and show the deployment, account, allowed Project, expiry and installed versions. Stop if any check fails.",
      ].join(" "));
      setStatus(copy.copied);
    } catch {
      setProblem(copy.failed);
    }
  }

  return <section className="grid w-full gap-6" aria-label={copy.title}>
    {settings && (settings.ticketKeys ? <PictureSteps note={copy.intro(settings.account)} steps={[KeyRound, Sparkles, Tickets].map((icon, index) => ({ icon, label: copy.steps[index] }))} />
      : <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{settings.account}</p>)}
    {!settings && <Loading label={copy.loading} />}
    {settings?.ticketKeys && <TicketKeyForm copy={copy} projects={settings.projects} open={openProject} busy={busy}
      onIssue={next => { setTicketKey(true); setIntent(next); void challenge(next); }} />}
    {settings && !settings.ticketKeys && !settings.issuing && <p>{copy.unavailable}</p>}
    {settings?.issuing && release && <section className="grid gap-3" aria-label={copy.t3Title}>
      {settings.ticketKeys && <h2 className="text-base font-semibold">{copy.t3Title}</h2>}
      <Section as="form" className="grid gap-4" onSubmit={event => {
        event.preventDefault();
        if (busy || !project || !combination || !t3HostPattern.test(hostId) || !machineLabel.trim()) return;
        setTicketKey(false);
        setIntent({ kind: "issue", projectId: project._id, hostId, machineLabel, days: Number(days), releaseId: release.id, combinationId: combination.id });
      }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={copy.project}>
            <Select required value={project?._id ?? ""} onChange={event => setChosenProject(event.target.value)}>
              <option value="">{copy.selectProject}</option>
              {settings.projects.map(item => <option key={item._id} value={item._id}>{item.name} · {item.key}</option>)}
            </Select>
          </Field>
          <Field label={copy.host}>
            <Select required value={combinationId} onChange={event => setCombinationId(event.target.value)}>
              <option value="">{copy.selectHost}</option>
              {release.combinations.map(item => <option key={item.id} value={item.id}>
                {t3ProviderNames[item.provider]} · T3 {item.t3} · macOS {item.macOS} · {item.architecture}
              </option>)}
            </Select>
          </Field>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <a className="underline" href={release.publicationUrl} target="_blank" rel="noreferrer">{copy.instructions}</a>
          {combination && <a className="underline" href={combination.downloadUrl} target="_blank" rel="noreferrer">{copy.download}</a>}
        </div>
        {combination && <p className="break-all text-sm text-muted-foreground">SHA-256 <code>{combination.bootstrapSha256}</code></p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={copy.hostId}>
            <Input value={hostId} required pattern="[a-f0-9]{64}" maxLength={64} spellCheck={false} autoComplete="off"
              aria-describedby="t3-host-hint" onChange={event => setHostId(event.target.value.trim())} />
          </Field>
          <Field label={copy.label}>
            <Input value={machineLabel} required maxLength={64} onChange={event => setMachineLabel(event.target.value)} />
          </Field>
        </div>
        <p className="text-sm text-muted-foreground" id="t3-host-hint">{copy.hostHint}</p>
        <Field className="max-w-44" label={copy.days}>
          <Input type="number" required min={1} max={T3_MAX_KEY_DAYS} value={days} onChange={event => setDays(event.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>{copy.issue}</Button>
          <Button type="button" variant="outline" disabled={!project || !combination} onClick={() => void copySetup()}>{copy.copyPrompt}</Button>
        </div>
      </Section>
    </section>}
    {status && <Notice tone="success">{status}</Notice>}
    {!intent && problem && <Notice>{problem}</Notice>}
    {settings && <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{team ? copy.team : copy.own}</h2>
        {settings.owner && <Button variant="outline" type="button" aria-pressed={team} onClick={() => setTeam(!team)}>
          {team ? copy.own : copy.team}
        </Button>}
      </div>
      {keys.status === "LoadingFirstPage" ? <Loading label={copy.loading} /> : !keys.results.length && <EmptyState title={copy.empty} />}
      <Rows>
        {keys.results.map(key => {
          return <li key={key.keyId} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 break-words text-sm">
              <p className="font-medium">{key.machineLabel} · {key.project ?? copy.unknown}</p>
              {team && <p className="break-all">{key.account ?? key.staffId}</p>}
              <p className="text-muted-foreground">
                {key.permission ? copy[key.permission] : "T3 Code"} · {labels[key.state]} · {copy.expires} <time dateTime={new Date(key.expiresAt).toISOString()}>
                  {new Date(key.expiresAt).toLocaleDateString(language)}
                </time>
              </p>
            </div>
            <div className="flex gap-2">
              {(key.permission ? settings.ticketKeys : settings.issuing) && key.own && key.state === "available" && <Button size="sm" variant="outline" type="button"
                onClick={() => { setTicketKey(Boolean(key.permission)); setRotationMax(Math.floor((key.expiresAt - Date.now()) / T3_DAY_MS)); setRotationDays(""); setIntent({ kind: "rotate", keyId: key.keyId }); }}>
                {copy.rotate}
              </Button>}
              {key.state !== "revoked" && <Button size="sm" variant="outline" type="button"
                onClick={() => setIntent({ kind: "revoke", keyId: key.keyId })}>{copy.revoke}</Button>}
            </div>
          </li>;
        })}
      </Rows>
      {(keys.status === "CanLoadMore" || keys.status === "LoadingMore") && <Button variant="outline" type="button"
        busy={keys.status === "LoadingMore"} onClick={() => keys.loadMore(10)}>{copy.showMore}</Button>}
    </div>}

    <Dialog open={Boolean(intent)} onOpenChange={open => { if (!open && !busy) resetProof(); }}
      title={intent?.kind === "revoke" ? copy.revoke : intent?.kind === "rotate" ? copy.rotate : ticketKey ? copy.createKey : copy.issue}>
      {pending ? <form className="grid gap-3" onSubmit={apply}>
        <p>{copy.proof}</p>
        <Field label={copy.code}>
          <Input className="font-mono" inputMode="numeric" autoComplete="one-time-code" value={code} required autoFocus onChange={event => setCode(event.target.value)} />
        </Field>
        {problem && <Notice>{problem}</Notice>}
        <DialogFooter busy={busy} onCancel={resetProof}>
          <Button type="submit" busy={busy}>{intent?.kind === "revoke" ? copy.revoke : intent?.kind === "rotate" ? copy.rotate : ticketKey ? copy.createKey : copy.issue}</Button>
        </DialogFooter>
      </form> : intent && <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        if (!busy) void challenge(intent.kind === "rotate" && rotationDays ? { ...intent, days: Number(rotationDays) } : intent);
      }}>
        <p>{intent.kind === "revoke" ? copy.confirmRevoke : intent.kind === "rotate" ? (ticketKey ? copy.confirmReplaceTicket : copy.confirmRotate) : copy.proofInstructions}</p>
        {intent.kind === "rotate" && rotationMax >= 1 && <Field className="max-w-44" label={copy.days}>
          <Input type="number" min={1} max={rotationMax} placeholder={copy.sameExpiry} value={rotationDays} onChange={event => setRotationDays(event.target.value)} />
        </Field>}
        {problem && <Notice>{problem}</Notice>}
        <DialogFooter busy={busy} onCancel={resetProof}>
          <Button type="submit" busy={busy}>{copy.request}</Button>
        </DialogFooter>
      </form>}
    </Dialog>
    <Dialog open={Boolean(bearer)} onOpenChange={() => {}} dismissible={false} title={copy.secret} description={ticketKey ? copy.ticketSecretHint : copy.secretHint}>
      {ticketKey ? <div className="mb-4 grid gap-3 text-sm">
        <CopyLine value={bearer} label={copy.copy} onProblem={() => setProblem(copy.copyFailed)} />
        <p>{copy.forCode} <code>TICKET_KEY</code></p>
        {settings?.ticketKeys && <>
          <p>{copy.forApps}</p>
          <CopyLine value={settings.ticketKeys.mcpUrl} label={copy.copy} onProblem={() => setProblem(copy.copyFailed)} />
        </>}
        {problem && <Notice>{problem}</Notice>}
      </div> : <output className="mb-4 block break-all font-mono text-sm" onCopy={event => event.preventDefault()}>{bearer}</output>}
      <Button type="button" onClick={() => { setBearer(""); setProblem(""); }}>{ticketKey ? copy.finished : copy.done}</Button>
    </Dialog>
  </section>;
}
