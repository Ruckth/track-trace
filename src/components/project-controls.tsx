import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { useProjects } from "@/app/adapter";
import { toast } from "sonner";
import { dismissNotices } from "@/features/tickets/operation-notices";
import { ChevronDown, FolderKanban, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger, useMenuAction,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { useI18n } from "@/lib/i18n";
import { pickProject } from "@/lib/projects";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/use-media-query";
import type { ListView } from "@/app/workspace-search";

import type { ProjectSummary } from "@/lib/types";

let arrival: { key: string; show: () => void } | null = null;
/** Shows a notice once this Project opens. Shown before, the switch would clear it with the old Project's notices. */
export function onProjectOpened(key: string, show: () => void) { arrival = { key, show }; }

/**
 * The Projects this account can use and the one currently open. The open
 * Project lives in the URL, so a refresh or a shared link keeps it.
 */
export function useCurrentProject(
  requestedKey: string | undefined,
  navigateProject: (key: string, replace: boolean, view?: ListView) => void,
) {
  const projects = useProjects();
  const { t } = useI18n();
  const lastNotice = useRef<string | null>(null);
  const current = projects ? pickProject(projects, requestedKey ?? null) : undefined;
  // An Undo closure belongs to the Project and session that produced it.
  useEffect(() => {
    if (arrival && arrival.key === current?.key) {
      arrival.show();
      arrival = null;
    }
    return () => dismissNotices(toast);
  }, [current?.key]);

  useEffect(() => {
    if (!projects) return;
    const requested = requestedKey?.trim().toUpperCase();
    if (requested && requested !== current?.key) {
      if (lastNotice.current !== requested) {
        lastNotice.current = requested;
        toast.info(current ? t("fallbackProject", { project: current.name }) : t("fallbackProjectEmpty"));
      }
    } else {
      lastNotice.current = null;
    }
    if (current && requestedKey !== current.key) navigateProject(current.key, true);
  }, [current, projects, requestedKey, navigateProject, t]);

  const select = useCallback((key: string, view?: ListView) => {
    if (key !== current?.key) navigateProject(key, false, view);
  }, [current, navigateProject]);

  return { projects, current, select };
}

const projectLabel = (project: ProjectSummary) => `${project.name} (${project.key})`;

/**
 * The open Project. With several Projects it is a single-choice menu; with one
 * it is a plain label. Create Project, when offered, is a separate action.
 */
export function ProjectSwitcher({
  projects,
  current,
  onSelect,
  onCreate,
  compact = false,
  tools,
  toolsLabel,
}: {
  projects: ProjectSummary[];
  current: ProjectSummary;
  onSelect: (key: string) => void;
  onCreate?: () => void;
  compact?: boolean;
  /** Project-scoped actions grouped under this menu; `run` defers each action until the menu closes and returns focus. */
  tools?: (run: (action: () => void) => void) => ReactNode;
  /** Names the menu when there is one Project, so it holds only `tools`. */
  toolsLabel?: string;
}) {
  const { t } = useI18n();
  const { root: menuRoot, setTrigger, run: runMenu } = useMenuAction();
  const wideHeader = useMediaQuery("(min-width: 480px)");
  const visibleName = compact && !wideHeader ? current.key : projectLabel(current);
  const visibleLabel = <span className="truncate">{visibleName}</span>;
  const single = projects.length === 1;
  if (single && !tools) {
    return (
      <span className={cn("inline-flex min-h-control min-w-0 max-w-full items-center gap-2 rounded-lg border border-border/60 px-3 text-sm font-medium", compact && "max-[479px]:px-2")} title={projectLabel(current)}>
        <FolderKanban className={cn("size-4 shrink-0 text-muted-foreground", compact && "max-[479px]:hidden")} aria-hidden="true" />
        {visibleLabel}
      </span>
    );
  }
  return (
    <DropdownMenu {...menuRoot}>
      <DropdownMenuTrigger ref={setTrigger} render={<Button type="button" variant="outline" className={cn("min-w-0 max-w-full justify-start gap-2 px-3 text-left", compact && "max-[479px]:gap-1 max-[479px]:px-2")} hint={projectLabel(current)} />}
        aria-label={`${single ? toolsLabel : t("chooseProject")}: ${visibleName}`}>
        <FolderKanban className={cn("text-muted-foreground", compact && "max-[479px]:hidden")} aria-hidden="true" />
        {visibleLabel}
        <ChevronDown className="ml-auto text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56 min-w-0 max-w-[var(--available-width)]">
        {single ? null : <DropdownMenuRadioGroup value={current.key} onValueChange={value => onSelect(String(value))}>
          {projects.map(project => (
            <DropdownMenuRadioItem key={project._id} value={project.key} closeOnClick className="whitespace-normal break-words">
              {projectLabel(project)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>}
        {tools ? <>
          {single ? null : <DropdownMenuSeparator />}
          {tools(runMenu)}
        </> : null}
        {onCreate ? <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => runMenu(onCreate)}><Plus aria-hidden="true" />{t("newProject")}…</DropdownMenuItem>
        </> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NoProjects({ action, account, headingId }: { action?: ReactNode; account?: ReactNode; headingId?: string }) {
  const { t } = useI18n();
  return (
    <EmptyState page icon={FolderKanban} heading={2} headingId={headingId} title={t("noProjectsTitle")}
      hint={action ? t("noProjectsStaff") : t("noProjectsCustomer")} action={action ?? account} />
  );
}
