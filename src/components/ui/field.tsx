import { createContext, useContext, useId, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

const FieldContext = createContext<{ id: string; describedBy?: string; invalid: boolean } | null>(null);

type ControlProps = { id?: string; "aria-describedby"?: string; "aria-invalid"?: React.AriaAttributes["aria-invalid"] };

/** Lets a shared control pick up the id, hint and error of the Field around it. Its own props win. */
export function useFieldControl<T extends ControlProps>(props: T): T {
  const field = useContext(FieldContext);
  if (!field) return props;
  return {
    ...props,
    id: props.id ?? field.id,
    "aria-describedby": [props["aria-describedby"], field.describedBy].filter(Boolean).join(" ") || undefined,
    "aria-invalid": props["aria-invalid"] ?? (field.invalid || undefined),
  };
}

/**
 * Label, one control, then an optional error and hint. Put Input, Textarea, Select or PasswordInput inside.
 * The error is read with the control. Wrap it in role="alert" only when focus stays elsewhere.
 */
export function Field({ id, label, action, hint, error, labelHidden = false, className, children }: {
  /** Only when something outside the Field has to find the control. */
  id?: string;
  label: ReactNode;
  /** A small control at the end of the label row. */
  action?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  labelHidden?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const generated = useId();
  const controlId = id ?? generated;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  const name = <label htmlFor={controlId} className={labelHidden ? "sr-only" : "text-control font-medium"}>{label}</label>;
  return <div data-slot="field" className={cn("grid min-w-0 content-start gap-1", className)}>
    {action ? <div className="flex flex-wrap items-center justify-between gap-x-2">{name}{action}</div> : name}
    <FieldContext.Provider value={{ id: controlId, describedBy, invalid: Boolean(error) }}>{children}</FieldContext.Provider>
    {error ? <p id={errorId} className="flex items-start gap-1 text-xs text-destructive">
      <CircleAlert aria-hidden className="mt-0.5 size-3 shrink-0" /><span className="min-w-0">{error}</span>
    </p> : null}
    {hint ? <p id={hintId} className="text-xs text-muted-foreground">{hint}</p> : null}
  </div>;
}
