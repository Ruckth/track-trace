// Every shared component in its states, rendered from the production source.
// Open /tests/browser/gallery.html on a running dev server; add ?theme=dark,
// ?lang=th or ?only=buttons. gallery.test.ts checks size, overflow and axe.
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ArrowRight, Paperclip, Pencil, Plus, SearchX, Trash2, X } from "lucide-react";
import { Button, IconButton } from "../../src/components/ui/button";
import { Choice } from "../../src/components/ui/choice";
import { Disclosure } from "../../src/components/ui/disclosure";
import { EmptyState } from "../../src/components/ui/empty-state";
import { Field } from "../../src/components/ui/field";
import { HintHost } from "../../src/components/ui/hint";
import { Input } from "../../src/components/ui/input";
import { Loading } from "../../src/components/ui/loading";
import { Notice } from "../../src/components/ui/notice";
import { Progress } from "../../src/components/ui/progress";
import { Select } from "../../src/components/ui/select";
import { Textarea } from "../../src/components/ui/textarea";
import { LanguageProvider, useI18n } from "../../src/lib/i18n";
import "../../src/index.css";

const params = new URLSearchParams(location.search);
const only = params.get("only");
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
if (params.get("lang")) localStorage.setItem("ease-pos-tracking-language", params.get("lang")!);

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  if (only && only !== id) return null;
  return <section data-gallery={id} aria-labelledby={`${id}-title`} className="aurora-panel space-y-3 p-3 sm:p-4">
    <h2 id={`${id}-title`} className="text-base font-semibold">{title}</h2>
    {children}
  </section>;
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
    <div className="aurora-inset divide-y divide-border/60 rounded-xl px-3">
      <Disclosure lazy title={t("detailHistory")}><Mounted onMount={() => setMounts(count => count + 1)} /></Disclosure>
      <Disclosure icon={<Paperclip aria-hidden />} title={t("detailMedia", { count: 2 })} open={open} onOpenChange={next => {
        if (next) setOpen(true);
        else setAsked(count => count + 1);
      }}><Button size="sm" variant="outline" onClick={() => setOpen(false)}>{t("closeNote")}</Button></Disclosure>
    </div>
    <Disclosure boxed defaultOpen title={t("inboxSettings")} detail={t("inboxIntake")}><Choice defaultChecked>{t("inboxIntake")}</Choice></Disclosure>
    <output data-testid="disclosure-log" className="text-sm tabular-nums">{mounts}/{asked}</output>
  </Section>;
}
function Mounted({ onMount }: { onMount: () => void }) {
  const mount = useEffectEvent(onMount);
  useEffect(() => { mount(); }, []);
  return <p className="text-control">POS-0142</p>;
}

createRoot(document.getElementById("root")!).render(<LanguageProvider>
  <main className="mx-auto grid max-w-4xl gap-3 p-3">
    <h1 className="text-lg font-semibold">Component gallery</h1>
    <Buttons />
    <Inputs />
    <Fields />
    <Messages />
    <Disclosures />
  </main>
  <HintHost />
</LanguageProvider>);
