// Every shared component in its states, rendered from the production source.
// Open /tests/browser/gallery.html on a running dev server; add ?theme=dark,
// ?lang=th or ?only=buttons. gallery.test.ts checks size, overflow and axe.
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ArrowRight, Columns3, List, MoreHorizontal, Paperclip, Pencil, Plus, SearchX, Table2, Trash2, X } from "lucide-react";
import { AttachmentsExample, TicketsExample } from "./gallery-tickets";
import { TicketFilterPopover } from "../../src/components/ticket-filter-popover";
import { TicketStatusDot } from "../../src/components/ticket-status-mark";
import { statuses } from "../../src/components/ticket-status";
import type { TicketStatus } from "../../src/lib/types";
import { Button, IconButton } from "../../src/components/ui/button";
import { Choice } from "../../src/components/ui/choice";
import { useConfirm } from "../../src/components/ui/confirm";
import { Dialog, DialogFooter } from "../../src/components/ui/dialog";
import { Disclosure, DisclosureRow } from "../../src/components/ui/disclosure";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../../src/components/ui/dropdown-menu";
import { EmptyState } from "../../src/components/ui/empty-state";
import { Field } from "../../src/components/ui/field";
import { HintHost } from "../../src/components/ui/hint";
import { Input } from "../../src/components/ui/input";
import { Loading } from "../../src/components/ui/loading";
import { Notice } from "../../src/components/ui/notice";
import { Progress } from "../../src/components/ui/progress";
import { Segmented } from "../../src/components/ui/segmented";
import { Select } from "../../src/components/ui/select";
import { Surface } from "../../src/components/ui/surface";
import { Textarea } from "../../src/components/ui/textarea";
import { LanguageProvider, useI18n } from "../../src/lib/i18n";
import "../../src/index.css";

const params = new URLSearchParams(location.search);
const only = params.get("only");
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
if (params.get("lang")) localStorage.setItem("ease-pos-tracking-language", params.get("lang")!);

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  if (only && only !== id) return null;
  return <Surface as="section" level="panel" data-gallery={id} aria-labelledby={`${id}-title`} className="space-y-3">
    <h2 id={`${id}-title`} className="text-base font-semibold">{title}</h2>
    {children}
  </Surface>;
}
const Row = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2">{children}</div>;

function Buttons() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [clicks, setClicks] = useState(0);
  return <Section id="buttons" title="Button and IconButton">
    <Row>
      <Button>{t("save")}</Button>
      <Button variant="secondary">{t("save")}</Button>
      <Button variant="outline"><Pencil aria-hidden />{t("edit")}</Button>
      <Button variant="ghost">{t("cancel")}</Button>
      <Button variant="destructive"><Trash2 aria-hidden />{t("discardChanges")}</Button>
      <Button disabled>{t("save")}</Button>
    </Row>
    <Row>
      <Button size="sm">{t("save")}</Button>
      <Button size="sm" variant="outline">{t("edit")}<ArrowRight aria-hidden /></Button>
      <Button size="sm" variant="ghost" hint={t("newTicket")}><Plus aria-hidden />{t("newTicket")}</Button>
    </Row>
    <Row>
      <Button data-testid="busy" busy={busy} onClick={() => { setClicks(count => count + 1); setBusy(true); }}><Plus aria-hidden />{t("submitTicket")}</Button>
      <output data-testid="clicks" className="text-sm tabular-nums">{clicks}</output>
      <Button size="sm" variant="ghost" onClick={() => setBusy(false)}>Reset</Button>
    </Row>
    <Row>
      <IconButton label={t("edit")}><Pencil aria-hidden /></IconButton>
      <IconButton variant="outline" label={t("newTicket")}><Plus aria-hidden /></IconButton>
      <IconButton size="sm" label={t("clearSearch")}><X aria-hidden /></IconButton>
      <IconButton busy label={t("save")}><Plus aria-hidden /></IconButton>
    </Row>
    <div className="grid gap-2" style={{ maxWidth: 224 }}>
      <Button variant="outline" className="whitespace-normal">{t("myTicketsEmptyHint")}</Button>
    </div>
  </Section>;
}

function Inputs() {
  const { t } = useI18n();
  return <Section id="inputs" title="Input and Textarea">
    <div className="grid gap-3 sm:grid-cols-2">
      <Input aria-label={t("topic")} placeholder={t("search")} />
      <Input aria-label={t("topic")} defaultValue="POS-0142" aria-invalid />
      <Input aria-label={t("topic")} disabled defaultValue="POS-0142" />
      <Textarea aria-label={t("description")} defaultValue={t("myTicketsEmptyHint")} />
    </div>
  </Section>;
}

function Fields() {
  const { t } = useI18n();
  const [status, setStatus] = useState("all");
  return <Section id="fields" title="Field, Select and Choice">
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t("topic")} error={t("requiredTitle")}><Input data-testid="invalid" /></Field>
      <Field label={t("password")} hint={t("passwordRules")}><Input data-testid="hinted" type="password" /></Field>
      <Field label={t("ticketStatus")}><Select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="all">{t("allTickets")}</option><option value="active">{t("activeTickets")}</option>
      </Select></Field>
      <Field label={t("ticketStatus")} hint={t("urgencyScoreHint")}><Select disabled><option>{t("allTickets")}</option></Select></Field>
    </div>
    <Row>
      <Choice defaultChecked>{t("inboxIntake")}</Choice>
      <Choice role="switch">{t("inboxAssignments")}</Choice>
      <Choice disabled>{t("inboxAssignments")}</Choice>
    </Row>
    <fieldset className="grid sm:grid-cols-2"><legend className="text-control font-medium">{t("ticketStatus")}</legend>
      {["all", "active"].map(value => <Choice key={value} type="radio" name="gallery-status" value={value} checked={status === value} onChange={() => setStatus(value)} detail="(12)">
        {t(value === "all" ? "allTickets" : "activeTickets")}
      </Choice>)}
    </fieldset>
  </Section>;
}

function Messages() {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  return <Section id="messages" title="Notice, Loading, Empty state and Progress">
    <div className="grid gap-2">
      <Notice>{t("genericError")}</Notice>
      <Notice tone="warning" action={<Button size="sm" variant="outline">{t("statusCheckAgain")}</Button>}>POS-0142 · {t("statusNeedsConnection")}</Notice>
      <Notice tone="success">{t("recoverSuccess")}</Notice>
      <Notice tone="info">{t("detailLeftResults")}</Notice>
      <Row><Button size="sm" variant="outline" onClick={() => setFailed(true)}>Fail</Button></Row>
      {failed && <Notice focus data-testid="focused">{t("genericError")}</Notice>}
    </div>
    <Loading />
    <Loading rows={2} label={t("syncingTickets")} />
    <EmptyState heading={3} title={t("myTicketsEmpty")} hint={t("myTicketsEmptyHint")} action={<Button variant="outline"><Plus aria-hidden />{t("newTicket")}</Button>} />
    <EmptyState icon={SearchX} title={t("customerQueueSearchEmpty")} />
    <EmptyState page heading={2} title={t("noProjectsTitle")} hint={t("noProjectsStaff")} action={<Button>{t("newProject")}</Button>} />
    <Progress value={42} label={t("submitting")} />
  </Section>;
}

function Disclosures() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [asked, setAsked] = useState(0);
  const [mounts, setMounts] = useState(0);
  return <Section id="disclosures" title="Disclosure">
    <Surface level="list" className="px-3">
      <Disclosure lazy title={t("detailHistory")}><Mounted onMount={() => setMounts(count => count + 1)} /></Disclosure>
      <Disclosure icon={<Paperclip aria-hidden />} title={t("detailMedia", { count: 2 })} open={open} onOpenChange={next => {
        if (next) setOpen(true);
        else setAsked(count => count + 1);
      }}><Button size="sm" variant="outline" onClick={() => setOpen(false)}>{t("closeNote")}</Button></Disclosure>
    </Surface>
    <Disclosure boxed defaultOpen title={t("inboxSettings")} detail={t("inboxIntake")}><Choice defaultChecked>{t("inboxIntake")}</Choice></Disclosure>
    <DisclosureRow parts={[
      { id: "pages", title: t("pagesTitle"), content: <Input aria-label={t("tagName")} /> },
      { id: "more", title: t("detailActions"), icon: <MoreHorizontal aria-hidden />, content: <p className="text-control">POS-0143</p> },
    ]} />
    <output data-testid="disclosure-log" className="text-sm tabular-nums">{mounts}/{asked}</output>
  </Section>;
}
function Mounted({ onMount }: { onMount: () => void }) {
  const mount = useEffectEvent(onMount);
  useEffect(() => { mount(); }, []);
  return <p className="text-control">POS-0142</p>;
}

function Surfaces() {
  const { t } = useI18n();
  const [view, setView] = useState("queue");
  const [filter, setFilter] = useState("all");
  const [lane, setLane] = useState<TicketStatus>("new");
  return <Section id="surfaces" title="Surface and Segmented">
    <Row><Segmented label="View" value={view} onChange={setView} iconsOnPhone options={[
      { value: "queue", label: t("queueLabel"), icon: <List aria-hidden /> }, { value: "board", label: "Board", icon: <Columns3 aria-hidden /> }, { value: "table", label: "Table", icon: <Table2 aria-hidden /> },
    ]} /></Row>
    <Segmented fill label={t("filterTickets")} value={filter} onChange={setFilter} options={[
      { value: "all", label: t("allTickets"), count: 12 }, { value: "active", label: t("activeTickets"), count: 7 }, { value: "archive", label: t("archive"), count: "–" },
    ]} />
    <Segmented fill stacked followFocus label={t("boardStatusTabs")} value={lane} onChange={setLane}
      options={statuses.map(({ value, labelKey }, index) => ({ value, icon: <TicketStatusDot status={value} />, label: t(labelKey), count: index * 7 }))} />
    <Surface className="text-control">{t("myTicketsEmptyHint")}</Surface>
    <Surface as="ul" level="list">{statuses.slice(0, 3).map(status => <li key={status.value} className="px-3 py-2 text-control">{t(status.labelKey)}</li>)}</Surface>
  </Section>;
}

function Overlays() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState("");
  const { ask, prompt } = useConfirm();
  const leave = async () => {
    const yes = await ask({ title: t("discardChanges"), description: t("leaveTicketDraft"), confirmLabel: t("discardChanges") });
    setLog(current => `${current}${yes ? "yes" : "no"} `);
    if (yes) setOpen(false);
  };
  return <Section id="overlays" title="Dialog, Confirm, Menu and Popover">
    <Row>
      <Button variant="outline" onClick={() => setOpen(true)}>Dialog</Button>
      <Button variant="outline" onClick={() => { void leave(); }}>Confirm</Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<IconButton variant="outline" label={t("customerQueueMore")} />}><MoreHorizontal aria-hidden /></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuGroup><DropdownMenuLabel>POS-0142</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => setLog(current => `${current}edit `)}><Pencil aria-hidden />{t("edit")}</DropdownMenuItem>
          <DropdownMenuItem>{t("newTicket")}</DropdownMenuItem></DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem><Trash2 aria-hidden />{t("discardDraft")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <TicketFilterPopover activeCount={2} onClear={() => undefined}>
        <div className="grid gap-2.5 sm:grid-cols-2">
          <Field label={t("ticketStatus")}><Select><option>{t("allTickets")}</option></Select></Field>
          <Field label={t("topic")}><Input /></Field>
        </div>
      </TicketFilterPopover>
      <output data-testid="overlay-log" className="text-sm">{log.trim()}</output>
    </Row>
    <Dialog open={open} onOpenChange={next => { if (!next) void leave(); }} title={t("newTicket")} description="Point of sale (POS)">
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); setOpen(false); }}>
        <Field label={t("topic")}><Input autoFocus defaultValue="POS-0142" /></Field>
        <Field label={t("description")}><Textarea /></Field>
        <DialogFooter onCancel={() => { void leave(); }}><Button type="submit">{t("save")}</Button></DialogFooter>
      </form>
    </Dialog>
    {prompt}
  </Section>;
}

createRoot(document.getElementById("root")!).render(<LanguageProvider>
  <main className="mx-auto grid max-w-4xl gap-3 p-3">
    <h1 className="text-lg font-semibold">Component gallery</h1>
    <Buttons />
    <Inputs />
    <Fields />
    <Messages />
    <Disclosures />
    <Surfaces />
    <Overlays />
    <Section id="tickets" title="Ticket status, chips, rows and card"><TicketsExample /></Section>
    <Section id="attachments" title="Draft attachments"><AttachmentsExample /></Section>
  </main>
  <HintHost />
</LanguageProvider>);
