import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { LineNotices, type NewsDraft } from "@/features/line/line-notices";
import { useStaffCopy } from "@/lib/staff-copy";
import type { ProjectSummary } from "@/lib/types";
import { Versions } from "./versions";

/** News for customers and the Project's versions, in one place. It needs no LINE. */
export function NewsPage({ project, close }: { project: ProjectSummary; close: () => void }) {
  const staff = useStaffCopy();
  const [draft, setDraft] = useState<NewsDraft>();
  return <Dialog open onOpenChange={close} title={staff.newsAndVersions} mobileFullScreen>
    <div className="space-y-3">
      <LineNotices project={project} page draft={draft} onDraftUsed={() => setDraft(undefined)} />
      <Versions project={project} write={setDraft} />
    </div>
  </Dialog>;
}
