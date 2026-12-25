import { useBlocker } from "@tanstack/react-router";
import { Section } from "@/components/ui/section";
import { useCallback, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { useConfirm } from "@/components/ui/confirm";
import { Segmented } from "@/components/ui/segmented";
import { useI18n } from "@/lib/i18n";
import type { RoutingSettings } from "./adapters/convex";
import { RoutingAvailability, RoutingSettingsForm } from "./routing-settings";
import { RoutingSuggestions } from "./routing-suggestions";
import { useRoutingSettingsCopy } from "./routing-settings-copy";

type Section = "suggestions" | "availability" | "settings";

export function RoutingWorkspace({ projectId, settings, openTicket, mayClose }: {
  projectId: Id<"projects">; settings: RoutingSettings; openTicket: (id: Id<"tickets">) => void;
  /** For the dialog around this: asks first when closing would lose changes. */
  mayClose?: Ref<() => Promise<boolean>>;
}) {
  const { t } = useI18n();
  const copy = useRoutingSettingsCopy();
  const { ask, prompt } = useConfirm();
  // The Owner starts where the work is until somebody takes new Tickets.
  const [section, setSection] = useState<Section>(settings.owner && !settings.policy.intake.length ? "settings" : "suggestions");
  const [opened, setOpened] = useState<Section[]>([section]);
  const unsaved = useRef(new Set<Section>());
  const setUnsaved = useCallback((part: Section, value: boolean) => {
    if (value) unsaved.current.add(part);
    else unsaved.current.delete(part);
  }, []);
  const settingsUnsaved = useCallback((value: boolean) => setUnsaved("settings", value), [setUnsaved]);
  const availabilityUnsaved = useCallback((value: boolean) => setUnsaved("availability", value), [setUnsaved]);
  const askToLeave = useCallback(async () => !unsaved.current.size
    || await ask({ title: copy.leaveTitle, description: copy.leaveBody, confirmLabel: t("discardChanges"), cancelLabel: t("keepEditing") }), [ask, copy, t]);
  // Back, Forward and a reload can take this away without its close button.
  useBlocker({
    enableBeforeUnload: () => unsaved.current.size > 0,
    shouldBlockFn: async ({ current, next }) => {
      const from = current.search as Record<string, unknown>;
      const to = next.search as Record<string, unknown>;
      return (current.pathname !== next.pathname || from.project !== to.project) && !await askToLeave();
    },
  });
  const askToSwitch = useCallback(() => ask({ title: t("discardChangesTitle"), description: copy.leaveBody, confirmLabel: t("discardChanges"), cancelLabel: t("keepEditing") }), [ask, copy, t]);
  useImperativeHandle(mayClose, () => askToLeave, [askToLeave]);

  const sections: Section[] = ["suggestions", "availability", ...(settings.owner ? ["settings" as const] : [])];
  const parts = {
    suggestions: () => <RoutingSuggestions projectId={projectId} settings={settings}
      openTicket={id => { void askToLeave().then(leave => { if (leave) openTicket(id); }); }} />,
    availability: () => <RoutingAvailability projectId={projectId} settings={settings} onUnsaved={availabilityUnsaved} onDiscard={askToSwitch} />,
    settings: () => settings.owner && <RoutingSettingsForm projectId={projectId} settings={settings} onUnsaved={settingsUnsaved} />,
  };
  return <div className="grid gap-3">
    <Segmented className="justify-self-start" label={copy.routing} value={section} onChange={next => {
      setSection(next);
      if (!opened.includes(next)) setOpened([...opened, next]);
    }} options={sections.map(value => ({ value, label: copy[value] }))} />
    {/* A part stays once opened, so a look at another one keeps what was typed. */}
    {sections.filter(part => opened.includes(part)).map(part => <div key={part} hidden={part !== section} className="min-w-0">{parts[part]()}</div>)}
    {prompt}
  </div>;
}
