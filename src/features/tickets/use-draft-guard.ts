import { useBlocker } from "@tanstack/react-router";
import { useRef } from "react";
import { useConfirm } from "@/components/ui/confirm";
import { useI18n } from "@/lib/i18n";
import { APP_PATHS, normalizePathname } from "@/lib/app-routes";

function workspacePath(path: string) {
  const normalized = normalizePathname(path);
  return normalized === APP_PATHS.staffT3Settings || normalized === APP_PATHS.staffLineSettings || normalized === APP_PATHS.staffShop
    ? APP_PATHS.staffHome : normalized;
}

/** The composer survives search and Project changes. Only leaving the workspace
 * discards its contents. An active upload must settle before changing Projects,
 * unless it waits for a connection: that one goes on by itself. */
export function useDraftGuard(
  hasDraft: boolean,
  busy: boolean,
  stalled: boolean,
  cancelAndSettle: () => Promise<void>,
  logout: () => Promise<void>,
) {
  const { t } = useI18n();
  const signingOut = useRef(false);
  const { ask, prompt } = useConfirm();
  const askToLeave = () => ask({ title: t("discardDraft"), description: t("leaveTicketDraft"), confirmLabel: t("discardDraft") });
  useBlocker({
    disabled: !hasDraft && !busy,
    enableBeforeUnload: () => !signingOut.current,
    shouldBlockFn: async ({ current, next }) => {
      if (signingOut.current) return false;
      const leaving = workspacePath(current.pathname) !== workspacePath(next.pathname);
      const project = "project" in current.search ? current.search.project : undefined;
      const nextProject = "project" in next.search ? next.search.project : undefined;
      if (!leaving && (!busy || stalled || project === nextProject)) return false;
      const agreed = leaving ? await askToLeave()
        : await ask({ title: t("switchProjects"), description: t("switchDuringUpload"), confirmLabel: t("switchProjects") });
      if (!agreed) return true;
      await cancelAndSettle();
      return false;
    },
  });

  const signOut = async () => {
    if (signingOut.current || ((hasDraft || busy) && !await askToLeave())) return;
    signingOut.current = true;
    try {
      await cancelAndSettle();
      await logout();
    } catch (error) {
      signingOut.current = false;
      throw error;
    }
    // A successful sign-out reloads the document. Keep beforeunload disarmed
    // until it leaves, including the interval after the request resolves.
  };
  return { signOut, prompt };
}
