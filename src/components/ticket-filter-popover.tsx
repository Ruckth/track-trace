import { useId, type ReactNode, type Ref } from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { Filter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface TicketFilterPopoverProps {
  activeCount: number;
  children: ReactNode;
  triggerRef?: Ref<HTMLButtonElement>;
  onClear: () => void;
}

export function TicketFilterPopover({ activeCount, children, triggerRef, onClear }: TicketFilterPopoverProps) {
  const { t } = useI18n();
  const label = activeCount > 0 ? t("ticketFiltersApplied", { count: activeCount }) : t("ticketFilters");

  return (
    <Popover>
      <PopoverTrigger
        data-slot="ticket-filter-trigger"
        render={<Button ref={triggerRef} type="button" variant="outline" size={activeCount > 0 ? "default" : "icon"}
          className={cn("shrink-0", activeCount > 0 && "gap-1 px-2 text-primary")} />}
        aria-label={label}
      >
        <Filter aria-hidden="true" />
        {activeCount > 0 && <span aria-hidden="true" data-slot="ticket-filter-indicator" className="text-xs font-semibold tabular-nums">{activeCount}</span>}
      </PopoverTrigger>
      <PopoverContent data-slot="ticket-filter-panel" align="end" sideOffset={8} className="w-[28rem] overflow-hidden">
        <PopoverTitle className="shrink-0">{t("ticketFilters")}</PopoverTitle>
        <div className="min-h-0 min-w-0 space-y-2 overflow-y-auto overscroll-contain p-0.5">{children}</div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t pt-2">
          <Button type="button" size="sm" variant="ghost" onClick={onClear}>{t("ticketFiltersClear")}</Button>
          <PopoverPrimitive.Close render={<Button type="button" size="sm" />}>
            {t("ticketFiltersDone")}
          </PopoverPrimitive.Close>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function FilterChoices<Value extends string>({ label, options, value, onChange }: {
  label: string;
  options: ReadonlyArray<{ value: Value; label: string; count?: number }>;
  value: Value;
  onChange: (value: Value) => void;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-control font-medium">{label}</legend>
      {options.map(option => (
        <Choice key={option.value} type="radio" className="px-2 hover:bg-muted has-[:checked]:font-semibold" name={name} value={option.value}
          checked={value === option.value} onChange={() => onChange(option.value)}
          detail={option.count === undefined ? undefined : `(${option.count})`}>{option.label}</Choice>
      ))}
    </fieldset>
  );
}
