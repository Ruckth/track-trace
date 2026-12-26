import { SmallPicture, VideoStill } from "@/components/small-picture";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type { MediaItem } from "@/lib/types";

/** The files of one message. */
export function MessageFiles({ files, onOpen }: { files: MediaItem[]; onOpen: (key: string) => void }) {
  const { t } = useI18n();
  return <ul className="flex flex-wrap gap-2" aria-label={t("detailMedia", { count: files.length })}>
    {files.map(file => <li key={file.key} className="min-w-0 max-w-full"><MessageFile file={file} open={() => onOpen(file.key)} /></li>)}
  </ul>;
}

function MessageFile({ file, open }: { file: MediaItem; open: () => void }) {
  const { t } = useI18n();
  return <Button type="button" variant="outline" wrap className="justify-start" onClick={open} aria-label={t("threadOpenAttachment", { name: file.name })}>
    {file.type.startsWith("image/") ? <SmallPicture url={file.url} width={56} height={40} loading="lazy" className="h-10 w-14 shrink-0 rounded object-cover" />
      : <VideoStill url={file.url} className="h-10 w-14 rounded" />}
    <span className="min-w-0 [overflow-wrap:anywhere]">{file.name}</span>
  </Button>;
}
