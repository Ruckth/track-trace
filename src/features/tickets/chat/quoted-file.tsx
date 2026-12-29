import { SmallPicture, VideoStill } from "@/components/small-picture";
import { useI18n } from "@/lib/i18n";
import { useLocalCopy } from "@/lib/local-copies";
import { formatClock } from "@/lib/types";

/** The photo, video or note that a message is about: a small picture instead of a file name. */
export function QuotedFile({ file, note }: {
  file: { key: string; name: string; type: string; url?: string };
  note?: { label: number; text: string; time?: number };
}) {
  const { t } = useI18n();
  const video = file.type.startsWith("video/"), local = useLocalCopy(file.key, file.url ?? "");
  return <span title={file.name || undefined} className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
    {video ? <VideoStill url={file.url ?? ""} still={local} className="size-[2.125rem] rounded-md" />
      : <span className="size-[2.125rem] shrink-0 overflow-hidden rounded-md bg-muted">
        {local ? <img src={local} alt="" className="size-full object-cover" /> : file.url && <SmallPicture url={file.url} className="size-full object-cover" />}
      </span>}
    <span className="min-w-0">
      <span className="block truncate font-medium">{note ? note.time === undefined ? t("threadAboutNote", { label: note.label }) : t("threadAboutMoment", { time: formatClock(note.time) })
        : t(video ? "threadAboutVideo" : "threadAboutPhoto")}</span>
      {note && <span className="line-clamp-2 [overflow-wrap:anywhere]">{note.text}</span>}
    </span>
  </span>;
}
