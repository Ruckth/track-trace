import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import type { TicketKeyPermission } from "../../../shared/t3-doctor";
import type { ConnectionChange, KeyProject } from "./adapters/connection";
import type { ConnectionCopy } from "./connection-copy";

const DAYS = ["7", "30", "90"] as const;

/** A key for an agent outside this Mac. It starts with the least it can do. */
export function TicketKeyForm({ copy, projects, open, busy, onIssue }: {
  copy: ConnectionCopy; projects: KeyProject[];
  /** The Project on screen, chosen to start with. */
  open?: KeyProject; busy: boolean; onIssue: (change: ConnectionChange) => void;
}) {
  const [chosen, setChosen] = useState<string>();
  const [name, setName] = useState<string>(copy.agentName);
  const [permission, setPermission] = useState<TicketKeyPermission>("read");
  const [days, setDays] = useState<typeof DAYS[number]>("30");
  const project = chosen === undefined ? open ?? (projects.length === 1 ? projects[0] : undefined) : projects.find(item => item._id === chosen);
  return <Surface as="form" className="grid gap-4" onSubmit={event => {
    event.preventDefault();
    if (busy || !project || !name.trim()) return;
    onIssue({ kind: "issue-ticket", projectId: project._id, machineLabel: name, days: Number(days), permission });
  }}>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={copy.project}>
        <Select required value={project?._id ?? ""} onChange={event => setChosen(event.target.value)}>
          <option value="">{copy.selectProject}</option>
          {projects.map(item => <option key={item._id} value={item._id}>{item.name} · {item.key}</option>)}
        </Select>
      </Field>
      <Field label={copy.keyName}>
        <Input value={name} required maxLength={64} autoComplete="off" onChange={event => setName(event.target.value)} />
      </Field>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <Segmented label={copy.permission} value={permission} onChange={setPermission} aria-describedby="ticket-key-permission"
        options={[{ value: "read", label: copy.read }, { value: "change", label: copy.change }]} />
      <Segmented label={copy.days} value={days} onChange={setDays} options={DAYS.map(value => ({ value, label: copy.dayCount(value) }))} />
      <Button type="submit" className="sm:ms-auto" disabled={busy}>{copy.createKey}</Button>
    </div>
    <p id="ticket-key-permission" className="text-sm text-muted-foreground">{permission === "read" ? copy.readHint : copy.changeHint}</p>
  </Surface>;
}
