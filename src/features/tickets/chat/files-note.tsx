import { Notice } from "@/components/ui/notice";
import { useI18n } from "@/lib/i18n";
import { mediaUxCopy, type FileBatchPartition } from "@/lib/media-ux-copy";
import { useChatCopy } from "./chat-copy";

/** What was added at once, and what was not. */
export type FilesTaken = { added: number; rejected: FileBatchPartition["rejected"]; folders: string[]; /** The issue has all the photos it can take. */ full?: true };

/** The new files show themselves, so only files that were left out need a notice. */
export function FilesNote({ taken }: { taken: FilesTaken }) {
  const { t, language } = useI18n();
  const copy = useChatCopy();
  const summary = mediaUxCopy(language).selectionSummary(taken.added, taken.rejected.length + taken.folders.length);
  if (taken.full) return <Notice tone="warning" role="alert" data-slot="files-note">{t("imageLimit")}</Notice>;
  if (!taken.rejected.length && !taken.folders.length) return <p role="status" className="sr-only">{summary}</p>;
  return <Notice tone="warning" role="alert" data-slot="files-note">
    <p className="font-medium">{summary}</p>
    <ul className="text-xs leading-5">
      {taken.rejected.map(({ file, code }, index) => <li key={index}>{file.name}: {t(code)}</li>)}
      {taken.folders.map((name, index) => <li key={`folder-${index}`}>{name}: {copy.folder}</li>)}
    </ul>
  </Notice>;
}
