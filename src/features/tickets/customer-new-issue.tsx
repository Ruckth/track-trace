import { Dialog } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { useMediaQuery } from "@/lib/use-media-query";
import type { ProjectSummary } from "@/lib/types";
import type { Id } from "@convex/_generated/dataModel";
import { preloadComposer, preloadComposerFiles, TicketComposer } from "./ticket-composer-lazy";
import type { useComposer } from "./use-composer";

const ChatLayer = lazyWithPreload(() => import("./chat/chat-layer").then(module => module.ChatLayer));

/** From here list and chat stand side by side, so New issue takes the place of the chat only. */
const BESIDE = "(min-width: 1024px)";
export const useFormBeside = () => useMediaQuery(BESIDE);
export async function preloadNewIssue(open: boolean) {
  await (open ? preloadComposerFiles() : preloadComposer());
  if (window.matchMedia(BESIDE).matches) await ChatLayer.preload();
}

const newIssueButton = () => document.getElementById("customer-new-ticket");

/** Something new to tell the team: a screen of its own on a phone, and over the chat on a computer. */
export function CustomerNewIssue({ composer, beside, severalProjects, onSubmitted }: {
  composer: ReturnType<typeof useComposer>; beside: boolean;
  /** Then the form says which one it is for. */
  severalProjects: boolean;
  onSubmitted: (id: Id<"tickets"> | undefined, project: ProjectSummary) => void;
}) {
  const { t } = useI18n();
  const { project, owner, open } = composer;
  const form = project && owner && <TicketComposer key={project._id} role="customer" beside={beside} draftOwner={owner} active={open}
    onDiscard={composer.discard} onSubmitted={id => onSubmitted(id, project)} />;
  if (beside) return open && <ChatLayer onClose={() => void composer.leave()} returnFocus={newIssueButton}
    title={t("newTicket")} detail={severalProjects && project ? `${project.name} (${project.key})` : undefined} closeLabel={t("closeDialog")}
    fallback={<div className="absolute inset-0 z-20 bg-background" />}>
    <div className="max-w-[40rem]">{form}</div>
  </ChatLayer>;
  return <Dialog open={open} mobileWorkspace dismissible={composer.closable} onOpenChange={composer.setOpen} returnFocus={newIssueButton}
    initialFocus={() => document.querySelector<HTMLElement>("[data-composer-step-heading]") ?? document.getElementById("customer-ticket-description")}
    title={t("newTicket")} actions={severalProjects && project && <span className="max-w-[45vw] truncate text-xs text-muted-foreground sm:hidden" aria-hidden>{project.name}</span>}
    description={project ? `${project.name} (${project.key})` : t("customerPortalSubtitle")}>
    {form}
  </Dialog>;
}
