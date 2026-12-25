import { FormEvent, useEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import {
  useCustomerInvitation, useGoogleSignIn, useInvitationSignUp, useLocalFixtureSignIn, usePasswordSignIn, useRecovery,
  useStaffInvitation,
} from "@/app/adapter";
import { Eye, EyeOff } from "lucide-react";
import { stashInvitation, stashReturnTarget } from "@/app/auth-store";
import { PrivacyNoticeLink } from "@/components/privacy-notice-link";
import { ProductWordmark } from "@/components/product-wordmark";
import { Button, IconButton } from "@/components/ui/button";
import { Field, useFieldControl } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { Surface } from "@/components/ui/surface";
import { APP_PATHS } from "@/lib/app-routes";
import { errorMessageKey, localizeError, useI18n, type TranslationKey } from "@/lib/i18n";
import { checkNewPassword } from "../../shared/password-policy";
import { readFragmentSecret } from "@/lib/session";
import { cn } from "@/lib/utils";

const authLinkClass = "flex min-h-control items-center justify-center rounded-lg text-sm font-medium text-primary underline underline-offset-4 hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Errors returned as data (not thrown) use the same localized codes. */
function userErrorMessage(error: string, t: ReturnType<typeof useI18n>["t"]) {
  return localizeError({ data: { code: error } }, t);
}

export function LanguageSelector({
  language,
  onChange,
}: {
  language: "th" | "en";
  onChange: (language: "th" | "en") => void;
}) {
  const { t } = useI18n();
  return (
    <Segmented label={t("language")} value={language} onChange={onChange}
      options={[{ value: "th", label: "ไทย", lang: "th" }, { value: "en", label: "EN", lang: "en" }]} />
  );
}

function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const { language, setLanguage } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { document.title = title; }, [title]);
  useEffect(() => {
    // Forms and recovery notices can supply a more useful explicit focus target.
    if (!document.activeElement?.closest('[role="alert"], [role="status"], button[autofocus]')) heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <main className="aurora-canvas grid min-h-screen place-items-center px-3 py-4 sm:px-4 sm:py-12">
      <Surface level="panel" className="w-full max-w-md overflow-hidden p-0 sm:p-0">
        <div className="space-y-3 p-4 pb-2 sm:p-6 sm:pb-3">
          <div className="flex items-center justify-between gap-3">
            <ProductWordmark />
            <LanguageSelector language={language} onChange={setLanguage} />
          </div>
          <div>
            <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold leading-7 tracking-tight outline-none">{title}</h1>
            {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
          </div>
        </div>
        <div className="space-y-3 p-4 pt-2 sm:p-6 sm:pt-2">
          {children}
          <PrivacyNoticeLink />
        </div>
      </Surface>
    </main>
  );
}

/** The way on from a message that ends a page. */
function NoticeLink({ href, children }: { href: string; children: ReactNode }) {
  return <Button asChild variant="outline" size="sm"><a href={href}>{children}</a></Button>;
}

export function PasswordInput(props: ComponentProps<typeof Input>) {
  const { t } = useI18n();
  const { id } = useFieldControl({ id: props.id });
  const [shown, setShown] = useState(false);
  return <div className="relative">
    <Input {...props} className={cn("pr-12", props.className)} type={shown ? "text" : "password"} />
    <IconButton className="absolute inset-y-0 right-0 text-muted-foreground" label={t(shown ? "hidePassword" : "showPassword")} aria-pressed={shown} aria-controls={id}
      onMouseDown={event => { if (document.activeElement?.id === id) event.preventDefault(); }} onClick={() => setShown(!shown)}>
      {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
    </IconButton>
  </div>;
}

function SubmitButton({ busy, disabled, idle, working }: { busy: boolean; disabled?: boolean; idle: string; working: string }) {
  return <Button busy={busy} className="w-full" disabled={disabled}>
    {busy ? working : idle}
  </Button>;
}

function previewUsername(value: string) {
  return value.trim().toLowerCase();
}

// Optional chaining keeps the module importable by Node route tests.
const LOCAL_FIXTURE_SIGN_IN = import.meta.env?.VITE_LOCAL_FIXTURE_SIGN_IN === "true";

/** Staff sign in only with Google; the invitation decides who joins the team. */
function ClerkSignIn({ invitation, customerPath, label = "continueWithGoogle" }: { invitation?: string; customerPath?: string; label?: TranslationKey }) {
  const { t } = useI18n();
  const { signIn, flowError } = useGoogleSignIn();
  const fixture = useLocalFixtureSignIn();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  async function start() {
    setBusy(true);
    setError(null);
    try {
      if (invitation) sessionStorage.setItem(staffInviteStorageKey, invitation);
      // The Google redirect URL carries no query; keep a deep-link return target per tab.
      else stashReturnTarget(new URLSearchParams(window.location.search).get("redirect"), customerPath ? "customer" : "staff");
      if (customerPath) stashInvitation();
      const path = customerPath ?? (invitation ? APP_PATHS.staffInvite : APP_PATHS.staffLogin);
      const result = await signIn({ redirectTo: new URL(path, window.location.origin).href });
      if (result.status === "error") { setError("googleFlowFailed"); setBusy(false); }
    }
    catch (err) { setError(errorMessageKey(err)); setBusy(false); }
  }
  async function local(email: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await fixture(email);
      if (result.status === "error") setError(errorMessageKey({ data: { code: result.userError.error } }));
    } catch (err) { setError(errorMessageKey(err)); }
    finally { setBusy(false); }
  }
  return <div className="space-y-3">
    {flowError ? <Notice>{t("googleFlowFailed")}</Notice> : null}
    {error ? <Notice>{t(error)}</Notice> : null}
    <Button busy={busy} type="button" className="w-full" onClick={() => void start()}>
      {t(label)}
    </Button>
    {LOCAL_FIXTURE_SIGN_IN && !customerPath ? <div className="space-y-2 rounded-xl border border-dashed border-border/80 bg-card/55 p-3">
      <p className="text-sm font-medium">{t("localFixtureSignIn")}</p>
      <p className="text-xs text-muted-foreground">{t("localFixtureHint")}</p>
      {["owner@local.test", "staff@local.test"].map(email => <Button key={email} type="button" variant="outline" className="w-full" disabled={busy} onClick={() => void local(email)}>{email}</Button>)}
    </div> : null}
  </div>;
}

export function StaffSignInPage() {
  const { t } = useI18n();
  return <AuthLayout title={t("staffSignIn")} description={t("staffSignInDescription")}>
    <ClerkSignIn />
    <a className={authLinkClass} href={APP_PATHS.customerLogin}>{t("customerSignIn")}</a>
  </AuthLayout>;
}

function followAuthLink(event: MouseEvent<HTMLAnchorElement>, navigate: () => void) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate();
}

export function CustomerSignInPage({ onForgotPassword, onReturnToJoin, initialUsername = "" }: {
  onForgotPassword: () => void; onReturnToJoin?: (username: string) => void; initialUsername?: string;
}) {
  const { t } = useI18n();
  if (LOCAL_FIXTURE_SIGN_IN) return <FixtureCustomerSignIn initialUsername={initialUsername} onForgotPassword={onForgotPassword} onReturnToJoin={onReturnToJoin} />;
  return <AuthLayout title={t("customerSignIn")}>
    <ClerkSignIn customerPath={APP_PATHS.customerLogin} />
    {onReturnToJoin && <a className={authLinkClass} href={APP_PATHS.customerJoin} onClick={event => followAuthLink(event, () => onReturnToJoin(""))}>{t("backToInvitation")}</a>}
    <a className={authLinkClass} href={APP_PATHS.staffLogin}>{t("staffSignIn")}</a>
  </AuthLayout>;
}

function FixtureCustomerSignIn({ onForgotPassword, onReturnToJoin, initialUsername }: {
  onForgotPassword: () => void; onReturnToJoin?: (username: string) => void; initialUsername?: string;
}) {
  const { t } = useI18n();
  const signIn = usePasswordSignIn();
  const [username, setUsername] = useState(initialUsername ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<TranslationKey | null>(null);
  const [busy, setBusy] = useState(false);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await signIn(username, password);
      if (result.status === "error") setError(errorMessageKey({ data: { code: result.userError.error } }));
    } catch (err) { setError(errorMessageKey(err)); }
    finally { setBusy(false); }
  }
  return <AuthLayout title={t("customerSignIn")} description={t("customerSignInDescription")}>
    <form className="space-y-4" onSubmit={onSubmit}>
      <Field id="customer-username" label={t("username")}>
        <Input id="customer-username" autoComplete="username" autoCapitalize="none" spellCheck={false}
          value={username} onChange={event => setUsername(event.target.value)} />
      </Field>
      <Field id="customer-password" label={t("password")}>
        <PasswordInput id="customer-password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />
      </Field>
      {error ? <Notice focus>{t(error)}</Notice> : null}
      <SubmitButton busy={busy} disabled={!username || !password} idle={t("signIn")} working={t("signingIn")} />
    </form>
    {onReturnToJoin ? <a className={authLinkClass} href={APP_PATHS.customerJoin} onClick={event => followAuthLink(event, () => onReturnToJoin(username))}>{t("backToInvitation")}</a> : null}
    <a className={authLinkClass}
      href={APP_PATHS.customerRecover} onClick={event => followAuthLink(event, onForgotPassword)}>{t("forgotPassword")}</a>
    <p className="text-center text-sm text-muted-foreground">{t("customerSignUpDescription")}</p>
    <a className={authLinkClass} href={APP_PATHS.staffLogin}>{t("staffSignIn")}</a>
  </AuthLayout>;
}

function NewPasswordFields({ password, confirmation, onPassword, onConfirmation, label }: {
  password: string; confirmation: string; onPassword: (value: string) => void; onConfirmation: (value: string) => void; label: string;
}) {
  const { t } = useI18n();
  const policy = checkNewPassword(password);
  const [checked, setChecked] = useState(false);
  const mismatch = checked && Boolean(confirmation) && password !== confirmation;
  return <>
    <Field id="new-password" label={label} hint={t("passwordRules")}>
      <PasswordInput id="new-password" autoComplete="new-password" aria-invalid={Boolean(password) && "problem" in policy || undefined} aria-describedby="new-password-status" value={password} onChange={event => onPassword(event.target.value)} />
      <p id="new-password-status" aria-live="polite" className="text-sm text-muted-foreground">{password && ("problem" in policy ? userErrorMessage(policy.problem, t) : t("validPasswordLength"))}</p>
    </Field>
    <Field id="new-password-confirm" label={t("confirmPassword")} error={mismatch && t("passwordMismatch")}>
      <PasswordInput id="new-password-confirm" autoComplete="new-password" required
        value={confirmation} onBlur={() => setChecked(true)} onInvalid={() => setChecked(true)} onKeyDown={event => { if (event.key === "Enter") setChecked(true); }} onChange={event => onConfirmation(event.target.value)} />
    </Field>
  </>;
}

/** The rules come before the first try, and the name is shown as it will be saved. */
function NewUsernameField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const { t } = useI18n();
  const shown = previewUsername(value);
  return <>
    <Field id={id} label={t("username")} hint={t("usernameRules")}>
      <Input id={id} required autoComplete="username" autoCapitalize="none" spellCheck={false} aria-describedby={shown ? id + "-preview" : undefined}
        value={value} onChange={event => onChange(event.target.value)} />
    </Field>
    {shown ? <p id={id + "-preview"} className="text-sm" aria-live="polite">{t("usernamePreview", { username: shown })}</p> : null}
  </>;
}

/** Invitation-bound signup, or adding the Project to the signed-in customer. */
export function CustomerJoinPage({ invitation, signedInAs, onSignOut, onExistingAccount, onDone, initialUsername }: {
  invitation: string; signedInAs: "staff" | "pending" | "customer" | null;
  onSignOut: () => Promise<void>; onExistingAccount: (username: string) => void; initialUsername?: string; onDone: (projectKey: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const { preview, join, enroll } = useCustomerInvitation(invitation);
  const signUp = useInvitationSignUp();
  const [username, setUsername] = useState(initialUsername ?? "");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<TranslationKey | null>(null);
  const [busy, setBusy] = useState(false);

  // Without a usable invitation there is still somewhere to go.
  const onward = signedInAs === "customer" ? <NoticeLink href={APP_PATHS.customerHome}>{t("yourTickets")}</NoticeLink>
    : !signedInAs && <NoticeLink href={APP_PATHS.customerLogin}>{t("signIn")}</NoticeLink>;
  if (!invitation) return <AuthLayout title={t("customerSignUp")}><Notice tone="info" action={onward}>{t("joinNeedsInvite")}</Notice></AuthLayout>;
  // Redeeming the link invalidates the live preview before the workspace opens.
  if (busy && preview?.status !== "ready") return <AuthLayout title={t("customerSignUp")}>
    <Loading label={t("joiningProject")} />
  </AuthLayout>;
  if (preview === undefined) return <AuthLayout title={t("customerSignUp")}><Loading label={t("loadingWorkspace")} /></AuthLayout>;
  if (preview.status !== "ready") return <AuthLayout title={t("customerSignUp")}><Notice focus action={onward}>{userErrorMessage(preview.status, t)}</Notice></AuthLayout>;
  const project = preview.projectName;
  // Open the Project just joined, not whichever one the workspace last showed.
  const done = () => onDone(preview.projectKey);

  if (signedInAs === "pending") {
    return <AuthLayout title={t("joinTitle", { project })}>
      <form className="space-y-4" onSubmit={async event => {
        event.preventDefault();
        setBusy(true);
        try { await enroll({ invitation, username, displayName }); await done(); }
        catch (err) { setError(errorMessageKey(err)); }
        finally { setBusy(false); }
      }}>
        <NewUsernameField id="clerk-username" value={username} onChange={setUsername} />
        <Field id="clerk-display" label={t("displayName")}><Input id="clerk-display" value={displayName} onChange={e => setDisplayName(e.target.value)} required /></Field>
        {error && <Notice focus>{t(error)}</Notice>}
        <SubmitButton busy={busy} disabled={!username || !displayName} idle={t("joinAction")} working={t("signingIn")} />
      </form>
    </AuthLayout>;
  }
  if (!signedInAs && !LOCAL_FIXTURE_SIGN_IN) return <AuthLayout title={t("joinTitle", { project })}>
    <ClerkSignIn customerPath={APP_PATHS.customerJoin} label="joinContinue" />
    <a className={authLinkClass} href={APP_PATHS.customerLogin} onClick={event => followAuthLink(event, () => onExistingAccount(""))}>{t("haveAccountQuestion")}</a>
  </AuthLayout>;
  if (signedInAs === "staff") {
    return <AuthLayout title={t("joinTitle", { project })}>
      <Notice tone="info">{t("joinSwitchAccount")}</Notice>
      {error ? <Notice focus>{t(error)}</Notice> : null}
      <Button className="w-full" variant="outline" onClick={() => void switchAccount()}>{t("signOut")}</Button>
    </AuthLayout>;
  }
  async function switchAccount() {
    setError(null);
    try { await onSignOut(); }
    catch (err) { setError(errorMessageKey(err)); }
  }
  if (signedInAs === "customer") {
    if (preview.viewer?.kind !== "customer") return <AuthLayout title={t("joinTitle", { project })}>
      <Loading label={t("loadingWorkspace")} />
    </AuthLayout>;
    const viewer = preview.viewer;
    async function onJoin() {
      setBusy(true);
      setError(null);
      try { await join({ invitation }); await done(); }
      catch (err) { setError(errorMessageKey(err)); }
      finally { setBusy(false); }
    }
    return <AuthLayout title={t("joinTitle", { project })}>
      {viewer.alreadyMember ? <Notice tone="info">{t("joinAlreadyMember", { project })}</Notice> : <p className="text-sm">{t("joinAsCustomer", { project, username: viewer.username })}</p>}
      {error ? <Notice focus>{t(error)}</Notice> : null}
      {viewer.alreadyMember
        ? <Button className="w-full" autoFocus onClick={done}>{t("openWorkspace")}</Button>
        : <Button busy={busy} className="w-full" autoFocus onClick={() => void onJoin()}>{t("joinAction")}</Button>}
      <Button className="w-full" variant="ghost" onClick={() => void switchAccount()}>{t("signOut")}</Button>
    </AuthLayout>;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if ("problem" in checkNewPassword(password)) {
      document.getElementById("new-password")?.focus();
      return;
    }
    if (password !== confirmation) { document.getElementById("new-password-confirm")?.focus(); return; }
    setBusy(true);
    try {
      const result = await signUp({ invitation, username, displayName, password });
      if (result.status === "error") setError(errorMessageKey({ data: { code: result.userError.error } }));
      else await done();
    } catch (err) { setError(errorMessageKey(err)); }
    finally { setBusy(false); }
  }
  return <AuthLayout title={t("joinTitle", { project })} description={t("joinDescription")}>
    <form className="space-y-4" onSubmit={onSubmit}>
      <NewUsernameField id="join-username" value={username} onChange={setUsername} />
      <Field id="join-display-name" label={t("displayName")}>
        <Input id="join-display-name" autoComplete="name" value={displayName} onChange={event => setDisplayName(event.target.value)} />
      </Field>
      <NewPasswordFields label={t("newPassword")} password={password} confirmation={confirmation} onPassword={setPassword} onConfirmation={setConfirmation} />
      <p className="text-sm text-muted-foreground">{t("recoverLostBoth")}</p>
      {error ? <Notice focus>{t(error)}</Notice> : null}
      <SubmitButton busy={busy} disabled={!username || !displayName || !password} idle={t("createAccount")} working={t("creatingAccount")} />
    </form>
    <a className={authLinkClass} href={APP_PATHS.customerLogin} onClick={event => followAuthLink(event, () => onExistingAccount(username))}>{t("haveAccountQuestion")}</a>
  </AuthLayout>;
}

export function CustomerRecoverPage({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useI18n();
  if (LOCAL_FIXTURE_SIGN_IN) return <FixtureRecovery onSignIn={onSignIn} />;
  return <AuthLayout title={t("customerSignIn")} description={t("clerkAccountRecovery")}>
    <ClerkSignIn customerPath={APP_PATHS.customerLogin} />
    <a className={authLinkClass} href={APP_PATHS.staffLogin}>{t("staffSignIn")}</a>
  </AuthLayout>;
}

function FixtureRecovery({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useI18n();
  const recover = useRecovery();
  const [username, setUsername] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<TranslationKey | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if ("problem" in checkNewPassword(password)) {
      document.getElementById("new-password")?.focus();
      return;
    }
    if (password !== confirmation) { document.getElementById("new-password-confirm")?.focus(); return; }
    setBusy(true);
    try {
      const result = await recover({ username, recoveryCode: code, newPassword: password });
      if (result.success) { setDone(true); setCode(""); setPassword(""); setConfirmation(""); }
      else setError(errorMessageKey({ data: { code: result.error } }));
    } catch (err) { setError(errorMessageKey(err)); }
    finally { setBusy(false); }
  }
  return <AuthLayout title={t("recoverTitle")} description={t("recoverDescription")}>
    {done ? <>
      <Notice tone="info" focus>{t("recoverSuccess")}</Notice>
      <a className="flex min-h-control items-center justify-center rounded-xl bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        href={APP_PATHS.customerLogin} onClick={event => followAuthLink(event, onSignIn)}>{t("signIn")}</a>
    </> : <form className="space-y-4" onSubmit={onSubmit}>
      <Field id="recover-username" label={t("username")}>
        <Input id="recover-username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={event => setUsername(event.target.value)} />
      </Field>
      <Field id="recover-code" label={t("recoveryCode")}>
        <Input id="recover-code" className="font-mono uppercase" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} value={code} onChange={event => setCode(event.target.value)} />
      </Field>
      <NewPasswordFields label={t("newPassword")} password={password} confirmation={confirmation} onPassword={setPassword} onConfirmation={setConfirmation} />
      {error ? <Notice focus>{t(error)}</Notice> : null}
      <SubmitButton busy={busy} disabled={!username || !code || !password} idle={t("recoverAction")} working={t("signingIn")} />
    </form>}
    <p className="text-sm text-muted-foreground">{t("recoverLostBoth")}</p>
    {done ? null : <a className={authLinkClass}
      href={APP_PATHS.customerLogin} onClick={event => followAuthLink(event, onSignIn)}>{t("customerSignIn")}</a>}
  </AuthLayout>;
}

const staffInviteStorageKey = "track-ease.staff-invite-return";
const staffInviteAcceptedKey = "track-ease.staff-invite-accepted";

function InvitationAccepted({ onSignOut }: { onSignOut: () => Promise<void> }) {
  const { t } = useI18n();
  return <AuthLayout title={t("staffInviteTitle")}>
    <Notice tone="info">{t("inviteAccepted")}</Notice>
    <Button className="w-full" onClick={() => {
      sessionStorage.removeItem(staffInviteAcceptedKey);
      void onSignOut();
    }}>{t("continueWithGoogle")}</Button>
  </AuthLayout>;
}

/** Sign in with Google, confirm the invited mailbox with a code, then sign in again. */
export function StaffInvitePage({ pending, onSignOut }: { pending: boolean; onSignOut: () => Promise<void> }) {
  const { t } = useI18n();
  const [invitation] = useState(() => readFragmentSecret() || sessionStorage.getItem(staffInviteStorageKey) || "");
  // Acceptance changes the viewer, which remounts this page. The address may still carry the spent invitation.
  const [accepted] = useState(() => {
    const spent = sessionStorage.getItem(staffInviteAcceptedKey);
    return Boolean(spent) && (!invitation || invitation === spent);
  });
  useEffect(() => { if (pending) sessionStorage.removeItem(staffInviteStorageKey); }, [pending]);
  if (accepted) return <InvitationAccepted onSignOut={onSignOut} />;
  if (!invitation) return <AuthLayout title={t("staffInviteTitle")}><Notice action={!pending && <NoticeLink href={APP_PATHS.staffLogin}>{t("signIn")}</NoticeLink>}>{t("inviteNotFound")}</Notice></AuthLayout>;
  if (!pending) {
    return <AuthLayout title={t("staffInviteTitle")} description={t("staffInviteDescription")}>
      <ClerkSignIn invitation={invitation} />
    </AuthLayout>;
  }
  return <PendingInvitation invitation={invitation} onSignOut={onSignOut} />;
}

function PendingInvitation({ invitation, onSignOut }: { invitation: string; onSignOut: () => Promise<void> }) {
  const { t } = useI18n();
  const { preview, sendCode, accept } = useStaffInvitation(invitation);
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [busy, setBusy] = useState(false);
  if (preview === undefined) return <AuthLayout title={t("staffInviteTitle")}><Loading label={t("loadingWorkspace")} /></AuthLayout>;
  if (accepted) return <InvitationAccepted onSignOut={onSignOut} />;
  if (preview.status === "WRONG_GOOGLE_ACCOUNT") {
    return <AuthLayout title={t("staffInviteTitle")}>
      <Notice>{t("staffInviteWrongAccount", { invited: preview.invitedEmail, email: preview.signedInEmail ?? "" })}</Notice>
      <Button className="w-full" variant="outline" onClick={() => void onSignOut()}>{t("signOut")}</Button>
    </AuthLayout>;
  }
  if (preview.status !== "ready") return <AuthLayout title={t("staffInviteTitle")}><Notice>{userErrorMessage(preview.status, t)}</Notice></AuthLayout>;
  const ready = preview;
  async function onSend() {
    setBusy(true);
    setError(null);
    try { await sendCode({ purpose: "staff-invite", invitation }); setSent(true); }
    catch (err) { setError(errorMessageKey(err)); }
    finally { setBusy(false); }
  }
  async function onAccept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await accept({ invitation, code });
      if (result.ok) {
        sessionStorage.setItem(staffInviteAcceptedKey, invitation);
        setAccepted(true);
      }
      else setError(errorMessageKey({ data: { code: result.error } }));
    } catch (err) { setError(errorMessageKey(err)); }
    finally { setBusy(false); }
  }
  return <AuthLayout title={t("staffInviteTitle")} description={t("staffInviteRole", { role: t(ready.role === "owner" ? "roleOwner" : "roleStaff") })}>
    {error ? <Notice>{t(error)}</Notice> : null}
    {sent ? <form className="space-y-4" onSubmit={onAccept}>
      <Notice tone="info">{t("codeSent", { email: ready.invitedEmail })}</Notice>
      <Field id="invite-code" label={t("verificationCode")}>
        <Input id="invite-code" className="font-mono" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={event => setCode(event.target.value)} autoFocus />
      </Field>
      <SubmitButton busy={busy} disabled={code.trim().length < 8} idle={t("acceptInvite")} working={t("signingIn")} />
    </form> : <Button busy={busy} className="w-full" onClick={() => void onSend()}>{t("sendCode")}</Button>}
    <Button className="w-full" variant="ghost" onClick={() => void onSignOut()}>{t("signOut")}</Button>
  </AuthLayout>;
}

/** Signed in, but not joined yet. A customer reads what to do next, without the wording for the team. */
export function PendingIdentityPage({ customer, email, googleSubject, onSignOut }: {
  customer: boolean; email: string | null; googleSubject: string | null; onSignOut: () => Promise<void>;
}) {
  const { t } = useI18n();
  if (customer) return <AuthLayout title={t("pendingCustomerTitle")}>
    <p className="text-sm">{t("pendingCustomerDescription", { email: email ?? "" })}</p>
    <Button className="w-full" variant="outline" onClick={() => void onSignOut()}>{t("signOut")}</Button>
  </AuthLayout>;
  return <AuthLayout title={t("pendingTitle")}>
    <p className="text-sm">{t("pendingDescription", { email: email ?? "" })}</p>
    {googleSubject ? <div className="space-y-2">
      <p className="text-sm">{t("pendingGoogleAccount")}</p>
      <dl className="aurora-ticket grid gap-1 p-3 text-sm">
        <dt className="font-medium">{t("googleVerifiedEmail")}</dt><dd className="break-all">{email}</dd>
        <dt className="font-medium">{t("googleSubject")}</dt><dd className="break-all font-mono">{googleSubject}</dd>
      </dl>
    </div> : null}
    <Button className="w-full" variant="outline" onClick={() => void onSignOut()}>{t("signOut")}</Button>
  </AuthLayout>;
}
