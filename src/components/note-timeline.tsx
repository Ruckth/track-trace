import { useI18n } from "@/lib/i18n";
import { groupTimeMarks, mediaUxCopy } from "@/lib/media-ux-copy";
import { formatClock, type Annotation } from "@/lib/types";
import { cn } from "@/lib/utils";
import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { NoteOpenOrigin } from "./media-viewer";

/** A video's notes along its length. Notes too close to tell apart share one button that lists them. */
export function NoteTimeline({
  marks,
  duration,
  currentTime,
  passive,
  onJump,
}: {
  marks: Annotation[];
  duration: number;
  currentTime: number;
  passive: boolean;
  onJump: (annotation: Annotation, origin?: NoteOpenOrigin) => void;
}) {
  const { t, language } = useI18n();
  const copy = mediaUxCopy(language);
  const [openClusterId, setOpenClusterId] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const total = duration > 0 ? duration : Math.max(...marks.map((mark) => mark.time ?? 0), 1);
  const clusters = useMemo(() => groupTimeMarks(marks, total), [marks, total]);
  const openCluster = !passive ? clusters.find((cluster) => cluster.id === openClusterId && cluster.marks.length > 1) : null;

  useEffect(() => {
    if (passive) setOpenClusterId(null);
  }, [passive]);

  function closeCluster(clusterId: string) {
    setOpenClusterId(null);
    requestAnimationFrame(() => {
      barRef.current
        ?.querySelector<HTMLButtonElement>(`[data-pin-group="${CSS.escape(clusterId)}"]`)
        ?.focus({ preventScroll: true });
    });
  }

  return (
    <div
      ref={barRef}
      className="w-full max-w-md space-y-1.5 px-6"
      onKeyDown={(event) => {
        if (event.key === "Escape" && openCluster) {
          event.preventDefault();
          event.stopPropagation();
          closeCluster(openCluster.id);
        }
      }}
    >
      <div className="relative h-control min-h-9">
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/25" />
        <div
          className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/60"
          style={{ width: `${Math.min(100, (currentTime / total) * 100)}%` }}
        />
        {clusters.map((cluster) => {
          if (cluster.marks.length === 1) {
            const mark = cluster.marks[0];
            return (
              <button
                data-pin-id={mark.id}
                disabled={passive}
                aria-hidden={passive || undefined}
                aria-label={`${t("pinAtTime", { time: formatClock(mark.time ?? 0) })} · ${t("comment", { label: mark.label })}: ${mark.text}`}
                key={mark.id}
                type="button"
                title={`${formatClock(mark.time ?? 0)} — ${mark.text}`}
                onClick={() => onJump(mark)}
                className="absolute top-1/2 flex size-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white bg-primary text-xs font-bold text-primary-foreground shadow transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-1"
                style={{ left: `${cluster.percent}%` }}
              >
                {mark.label}
              </button>
            );
          }

          const expanded = openCluster?.id === cluster.id;
          const timeText = formatClock(cluster.time);
          return (
            <button
              key={cluster.id}
              data-pin-group={cluster.id}
              data-pin-group-ids={cluster.marks.map((mark) => mark.id).join(" ")}
              disabled={passive}
              aria-hidden={passive || undefined}
              aria-expanded={expanded}
              aria-label={copy.groupedNotesButton(cluster.marks.length, timeText)}
              type="button"
              title={copy.groupedNotesButton(cluster.marks.length, timeText)}
              onClick={() => setOpenClusterId((current) => (current === cluster.id ? null : cluster.id))}
              className={cn(
                "absolute top-1/2 flex h-9 min-w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-primary px-2 text-xs font-bold text-primary-foreground shadow transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-1",
                expanded && "ring-2 ring-media-mark",
              )}
              style={{ left: `${cluster.percent}%` }}
            >
              +{cluster.marks.length}
            </button>
          );
        })}
      </div>

      {openCluster ? (
        <div
          role="region"
          aria-label={copy.groupedNotesHeading(openCluster.marks.length, formatClock(openCluster.time))}
          className="rounded-lg border border-white/20 bg-media-panel/95 p-2 text-white shadow-lg"
        >
          <div className="mb-1 flex items-center justify-between gap-2 px-1">
            <span className="text-xs font-medium text-white/80">
              {copy.groupedNotesHeading(openCluster.marks.length, formatClock(openCluster.time))}
            </span>
            <button
              type="button"
              aria-label={copy.closeGroup}
              onClick={() => closeCluster(openCluster.id)}
              className="inline-flex size-control-sm shrink-0 items-center justify-center rounded-md text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          <ul className="max-h-36 space-y-1 overflow-y-auto">
            {openCluster.marks.map((mark) => (
              <li key={mark.id}>
                <button
                  type="button"
                  data-pin-id={mark.id}
                  onClick={() => {
                    const clusterId = openCluster.id;
                    setOpenClusterId(null);
                    onJump(mark, { source: "group", clusterId });
                  }}
                  className="flex min-h-control w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary font-bold text-primary-foreground">
                    {mark.label}
                  </span>
                  <span className="shrink-0 font-mono text-white/75">
                    {formatClock(mark.time ?? 0)}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{mark.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
