import { Loader2Icon } from "lucide-react";
import { SPINNER_CLASS } from "@/components/ui/spinner-class";

/** The page while the session or a workspace is on its way. The first script shows it too, so it needs only its words. */
export function PendingScreen({ label, role }: { label: string; role?: "status" }) {
  return <main className="aurora-canvas flex min-h-screen flex-col items-center justify-center gap-3" role={role}>
    <Loader2Icon aria-hidden className={`size-7 text-muted-foreground ${SPINNER_CLASS}`} /><span>{label}</span>
  </main>;
}
