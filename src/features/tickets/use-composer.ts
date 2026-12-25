import type { ProjectSummary } from "@/lib/types";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, type RouterHistory } from "@tanstack/react-router";
import { errorMessageKey, localizeError, useI18n } from "@/lib/i18n";
import { pendingAnnotationsForViewer, pendingMediaForViewer } from "@/lib/pending-annotations";
import { toast } from "sonner";
import { useDraftAdapter, useTicketCapabilities } from "./adapter";
import { useAccessToken } from "@/app/adapter";
import { useRoutingVocabulary } from "@/features/routing/adapters/convex";
import { DisposableTicketDraft, draftHasContent, isDraftSubmitting } from "./draft";
import { useDraftGuard } from "./use-draft-guard";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The place in the history that shows the new Ticket form. Later entries copy this state, so only an equal place counts. */
    workspaceComposer?: number;
  }
}

const subscribeIdle = () => () => {};
const getFalse = () => false;

const onForm = ({ location: { state } }: RouterHistory) => state.workspaceComposer !== undefined && state.workspaceComposer === state.__TSR_index;
let leaving: Promise<void> | undefined;

/** Closing the form steps back from its own history entry, so Back never has to pass it again. Says whether the form was open. */
async function leaveForm(history: RouterHistory) {
  if (!onForm(history)) return false;
  leaving ??= new Promise<void>(resolve => {
    const stop = history.subscribe(() => {
      if (onForm(history)) return;
      stop();
      leaving = undefined;
      resolve();
    });
    history.back({ ignoreBlocker: true });
  });
  await leaving;
  return true;
}

/** Project identity is captured when opening; hiding a composer preserves its draft.
 * The open form is one history entry: Back closes it, Forward shows the kept draft again. */
export function useComposer(project: ProjectSummary | null | undefined, logout: () => Promise<void>) {
  const [entry, setEntry] = useState<{ project: ProjectSummary; owner: DisposableTicketDraft } | null>(null);
  const { t } = useI18n();
  const router = useRouter();
  const { history } = router;
  const open = useSyncExternalStore(history.subscribe, () => onForm(history)) && entry !== null;
  // Both answers add rows to the form. Asking before it opens keeps the window from growing under the pointer.
  useTicketCapabilities();
  useRoutingVocabulary(project?._id);
  const lifetime = useRef({ generation: 0, entry });
  // The history outlives a reload and the draft does not, so an entry from before it no longer shows a form.
  useEffect(() => {
    if (!lifetime.current.entry && onForm(history)) history.replace(history.location.href, { ...history.location.state, workspaceComposer: undefined });
  }, [history]);
  useEffect(() => {
    const ownerLifetime = lifetime.current;
    const generation = ++ownerLifetime.generation;
    // StrictMode replays setup synchronously. Defer final disposal so that replay
    // cannot destroy a live draft; a genuine unmount still disposes exactly once.
    return () => {
      queueMicrotask(() => {
        if (generation === ownerLifetime.generation) ownerLifetime.entry?.owner.dispose();
      });
    };
  }, []);
  const subscribe = entry?.owner.subscribe ?? subscribeIdle;
  const hasDraft = useSyncExternalStore(subscribe, entry?.owner.hasContent ?? getFalse);
  const busy = useSyncExternalStore(subscribe, entry?.owner.isSubmitting ?? getFalse);
  const stalled = useSyncExternalStore(subscribe, entry?.owner.isStalled ?? getFalse);
  const guard = useDraftGuard(hasDraft, busy, stalled, async () => { await lifetime.current.entry?.owner.cancelAndSettle(); }, logout);
  const replace = useCallback((next: typeof lifetime.current.entry) => {
    lifetime.current.entry?.owner.dispose();
    lifetime.current.entry = next;
    setEntry(next);
  }, []);
  // Sending goes on after the form closes, so its end is told here.
  const sending = useRef(false);
  useEffect(() => {
    const ended = sending.current && !busy;
    sending.current = busy;
    if (busy || open || !entry) return;
    if (entry.owner.lastSubmittedId) replace(null);
    else if (ended && entry.owner.getSnapshot().error) toast.error(localizeError(entry.owner.getSnapshot().error, t));
  }, [busy, open, entry, replace, t]);
  function enterForm() {
    // A caller may move to another page in the same tick; that entry has to be in place first.
    window.setTimeout(async () => {
      await leaving;
      if (onForm(history)) return;
      const place = history.location.state.__TSR_index + 1;
      void router.navigate({ to: ".", search: true, hash: true, state: previous => ({ ...previous, workspaceComposer: place }),
        resetScroll: false, hashScrollIntoView: false, ignoreBlocker: true });
    });
  }
  function complete() { replace(null); void leaveForm(history); }
  return {
    owner: entry?.owner, project: entry?.project, open,
    busy, hasDraft,
    /** A form that waits for the connection may close: the draft is kept and still goes. */
    closable: !busy || stalled,
    signOut: guard.signOut,
    /** Asks before a draft is lost. Render it once in the workspace. */
    prompt: guard.prompt,
    foreignDraft: Boolean(hasDraft && entry && project && entry.project._id !== project._id),
    startCurrentProject() {
      if (!project || busy) return;
      replace({ project, owner: new DisposableTicketDraft(project._id) });
      enterForm();
    },
    show() {
      if (project && (!entry || (!hasDraft && !busy && entry.project._id !== project._id))) {
        replace({ project, owner: new DisposableTicketDraft(project._id) });
      }
      if (entry || project) enterForm();
    },
    setOpen(next: boolean) {
      if (!next && entry?.owner.lastSubmittedId) complete();
      else if (next) enterForm();
      else if (!busy || stalled) void leaveForm(history);
    },
    discard() { if (!busy) complete(); },
    complete,
  };
}

/** A consumer can remount without taking ownership of the draft's lifetime. */
export function useTicketDraft(owner: DisposableTicketDraft) {
  const { t } = useI18n();
  const { history } = useRouter();
  const adapter = useDraftAdapter();
  const mediaEnabled = useTicketCapabilities()?.mediaEnabled;
  // The upload server forwards this access token on a per-request Convex client.
  const accessToken = useAccessToken();
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const { items, annotations } = state;
  const viewerMedia = useMemo(() => pendingMediaForViewer(items), [items]);
  const viewerAnnotations = useMemo(() => pendingAnnotationsForViewer(items, annotations), [items, annotations]);
  const annotationCounts = useMemo(() => annotations.reduce<Record<string, number>>((counts, annotation) => {
    counts[annotation.mediaId] = (counts[annotation.mediaId] ?? 0) + 1;
    return counts;
  }, {}), [annotations]);
  return { ...state, owner, busy: isDraftSubmitting(state), hasContent: draftHasContent(state), mediaEnabled, viewerMedia, viewerAnnotations, annotationCounts,
    error: state.error ? localizeError(state.error, t) : "", errorKey: state.error ? errorMessageKey(state.error) : undefined,
    setTitle: owner.setTitle, setDescription: owner.setDescription, setItems: owner.reorder,
    // The viewer confirms a saved note inline; a locked draft keeps the note text open with an error.
    createPendingAnnotation: async (input: Parameters<typeof owner.addAnnotation>[0]) => {
      if (!(await owner.addAnnotation(input))) throw new Error("DRAFT_LOCKED");
    },
    updatePendingAnnotation: owner.updateAnnotation, deletePendingAnnotation: owner.deleteAnnotation,
    /** Once sent, the form's history entry goes first, so that what opens next takes its place. */
    submit: async () => {
      const sent = await owner.submit({ ...adapter, token: accessToken ?? "", mediaEnabled: mediaEnabled === true, onCleanupError: error => toast.error(localizeError(error, t)) });
      return sent && { shown: await leaveForm(history) };
    },
  };
}
