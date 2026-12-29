import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Rows, Section } from "@/components/ui/section";
import { localizeError, useI18n } from "@/lib/i18n";
import { usePushDevices } from "./adapters/push";
import { usePushCopy } from "./push-copy";
import { canNotify, currentSubscription, deviceName, needsHomeScreen, prepareWorker, subscribe } from "./push-device";

/** One switch for the device in the person's hand, and their other devices to remove. Nothing shows where no keys are set. */
export function PushSettings() {
  const copy = usePushCopy();
  const { t, language } = useI18n();
  const [endpoint, setEndpoint] = useState<string | null>();
  const [saving, setSaving] = useState(false);
  const [permission, setPermission] = useState(() => canNotify() ? Notification.permission : "default");
  const { state, register, remove, removeThis } = usePushDevices(endpoint);
  useEffect(() => { void currentSubscription().then(found => setEndpoint(found?.endpoint ?? null), () => setEndpoint(null)); }, []);
  const known = state !== undefined && state !== null;
  useEffect(() => { if (known && canNotify()) void prepareWorker().catch(() => undefined); }, [known]);
  if (!state) return null;
  const here = state.devices.find(device => device.current);
  const on = Boolean(here?.live) && permission === "granted";
  const problem = needsHomeScreen() ? copy.homeScreen : !canNotify() ? copy.unsupported : permission === "denied" ? copy.blocked : null;

  const turnOff = async () => {
    const subscription = await currentSubscription();
    if (subscription) await removeThis({ endpoint: subscription.endpoint });
    await subscription?.unsubscribe();
    setEndpoint(null);
  };

  const change = async (checked: boolean) => {
    setSaving(true);
    try {
      if (checked) {
        // The browser's question comes from this press and from nowhere else.
        const answer = await Notification.requestPermission();
        setPermission(answer);
        if (answer === "granted") {
          const made = await subscribe(state!.publicKey);
          await register({ ...made, label: deviceName(), language });
          setEndpoint(made.endpoint);
        }
      } else await turnOff();
    } catch (error) {
      toast.error(checked ? copy.failed : localizeError(error, t));
    }
    setSaving(false);
  };

  return <Section className="grid gap-1">
    <div>
      <Choice role="switch" checked={on} disabled={saving || (!on && problem !== null)} onChange={event => void change(event.target.checked)}>{copy.title}</Choice>
      <p className="ps-6 text-xs text-muted-foreground" aria-live="polite">{on ? copy.on : problem ?? copy.off}</p>
    </div>
    {state.devices.length > 0 && <div>
      <h3 className="py-1 text-control font-medium">{copy.devices}</h3>
      <Rows>{state.devices.map(device => <li key={device.id} className="flex items-center gap-2 py-1">
        <span className="min-w-0 flex-1 text-control [overflow-wrap:anywhere]">{device.label}
          <span className="block text-xs text-muted-foreground">{[device.current && copy.thisDevice, !device.live && copy.signedOut,
            new Date(device.addedAt).toLocaleDateString(language, { day: "numeric", month: "short" })].filter(Boolean).join(" · ")}</span>
        </span>
        <Button size="sm" variant="ghost" disabled={saving} aria-label={copy.removeName(device.label)} onClick={async () => {
          setSaving(true);
          try { if (device.current) await turnOff(); else await remove({ id: device.id }); }
          catch (error) { toast.error(localizeError(error, t)); }
          setSaving(false);
        }}>{copy.remove}</Button>
      </li>)}</Rows>
    </div>}
  </Section>;
}
