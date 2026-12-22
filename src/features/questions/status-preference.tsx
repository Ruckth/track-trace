import { useState } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Choice } from "@/components/ui/choice";
import { localizeError, useI18n } from "@/lib/i18n";
import { useStatusPreference } from "./adapters/customer-asks";

/** Whether status changes reach the customer as unread alerts in this Project. */
export function StatusPreference({ projectId }: { projectId: Id<"projects"> }) {
  const { t } = useI18n();
  const { enabled, setPreference } = useStatusPreference(projectId);
  const [saving, setSaving] = useState(false);
  return <Choice checked={enabled === true} disabled={enabled === undefined || enabled === null || saving}
    onChange={async event => {
      setSaving(true);
      try { await setPreference({ projectId, enabled: event.target.checked }); }
      catch (error) { toast.error(localizeError(error, t)); }
      setSaving(false);
    }}>{t("statusInboxPreference")}</Choice>;
}
