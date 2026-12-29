import { Segmented } from "@/components/ui/segmented";
import { useCopy } from "@/lib/i18n";
import type { Id } from "@convex/_generated/dataModel";
import { useOfferedVersions } from "./adapters/convex";

const en = { label: "Fixed in version", none: "None" };
const th: typeof en = { label: "แก้ไขในเวอร์ชัน", none: "ไม่ระบุ" };
const words = { en, th };

/** The latest versions of the Ticket's Project, to say which one fixed it. None is picked until staff do. */
export function VersionPick({ ticketId, picked, onPick }: { ticketId: Id<"tickets">; picked?: string; onPick: (name?: string) => void }) {
  const copy = useCopy(words);
  const versions = useOfferedVersions(ticketId);
  if (!versions?.length) return null;
  return <div className="space-y-1">
    <p aria-hidden className="text-control font-medium">{copy.label}</p>
    <Segmented label={copy.label} value={picked ?? ""} onChange={name => onPick(name || undefined)} className="flex-wrap"
      options={[{ value: "", label: copy.none }, ...versions.map(name => ({ value: name, label: name }))]} />
  </div>;
}
