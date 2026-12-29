import { useBlocker } from "@tanstack/react-router";
import type { RefObject } from "react";
import { toast } from "sonner";
import { useConfirm } from "@/components/ui/confirm";
import { useI18n } from "@/lib/i18n";

/** Asks before unsaved work on the open Ticket is lost: on Cancel, Escape and Close, and on the way to another Ticket or page. */
export function useTicketEditGuard(dirty: boolean, working: RefObject<boolean>) {
  const { t, language } = useI18n();
  const { ask, prompt } = useConfirm();

  async function canLeave() {
    if (working.current) {
      toast.info(language === "th" ? "กำลังบันทึก โปรดรอสักครู่" : "Still saving. Wait a moment.", { id: "ticket-edit-saving" });
      return false;
    }
    return !dirty || await ask({ title: t("discardChangesTitle"), description: t("discardTicketEdits"), confirmLabel: t("discardChanges"), cancelLabel: t("keepEditing") });
  }

  useBlocker({
    enableBeforeUnload: () => working.current || dirty,
    shouldBlockFn: async ({ current, next }) => {
      const from = current.search as Record<string, unknown>;
      const to = next.search as Record<string, unknown>;
      return (current.pathname !== next.pathname || from.ticket !== to.ticket || from.project !== to.project || from.section !== to.section) && !await canLeave();
    },
  });

  return { canLeave, prompt };
}
