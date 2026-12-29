/** Staff only, and apart from project-controls.tsx so customers never download it. */
import { useEffect, useState, type FormEvent } from "react";
import { useCreateProject, useProjects } from "@/app/adapter";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { projectKeyExample, suggestProjectKey } from "../../shared/ticket-numbers";
import { onProjectOpened } from "@/components/project-controls";
import { useStaffCopy } from "@/lib/staff-copy";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { localizeError, useI18n } from "@/lib/i18n";

/** Names the notice, so that the Customers screen (features/customers) can take it away instead of standing under it. */
const PROJECT_CREATED = "project-created";

export function NewProjectDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (key: string) => void;
}) {
  const { t } = useI18n();
  const s = useStaffCopy();
  const createProject = useCreateProject();
  const projects = useProjects();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [keyError, setKeyError] = useState("");
  const example = projectKeyExample(key);
  // A single letter can still become a key, so it waits for the button.
  const problem = keyError || (!/^\s*(?:[A-Z][A-Z0-9]{0,9}\s*)?$/.test(key) ? s.keyRule : "");

  useEffect(() => {
    if (open) return;
    setName("");
    setKey("");
    setKeyEdited(false);
    setKeyError("");
  }, [open]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!example) { setKeyError(s.keyRule); return; }
    setBusy(true);
    let createdKey: string | null = null;
    try {
      const project = await createProject({ name, key });
      onProjectOpened(project.key, () => toast.success(t("projectCreated", { key: project.key }), { id: PROJECT_CREATED }));
      createdKey = project.key;
    } catch (error) {
      // Key errors, including a duplicate key, stay beside the field being corrected.
      setKeyError(localizeError(error, t));
    }
    setBusy(false);
    if (createdKey !== null) {
      onCreated(createdKey);
      onOpenChange(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)} title={t("newProject")}>
      <form className="space-y-4" onSubmit={(event) => void onSubmit(event)}>
        <Field label={t("projectName")}>
          <Input
            value={name}
            maxLength={80}
            autoFocus
            onChange={(event) => {
              setName(event.target.value);
              setKeyError("");
              if (!keyEdited) setKey(suggestProjectKey(event.target.value, projects?.map(project => project.key)));
            }}
          />
        </Field>
        <Field label={t("projectKey")} error={problem && <span role="alert">{problem}</span>}>
          <Input className="font-mono uppercase"
            value={key}
            maxLength={10}
            aria-describedby="project-key-preview"
            onChange={(event) => {
              setKey(event.target.value.toUpperCase());
              setKeyEdited(true);
              setKeyError("");
            }}
          />
          <span id="project-key-preview" aria-live="polite" className="block text-xs text-muted-foreground">
            {problem ? null : example ? s.keyPreview(example) : s.keyRule}
          </span>
        </Field>
        <DialogFooter busy={busy} onCancel={() => onOpenChange(false)}>
          <Button busy={busy} type="submit" disabled={!name.trim() || !key.trim()}>
            <Plus />
            {busy ? t("creatingProject") : t("createProject")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
