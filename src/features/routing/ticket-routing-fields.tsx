import type { Id } from "@convex/_generated/dataModel";
import { Choice } from "@/components/ui/choice";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { useI18n } from "@/lib/i18n";
import type { TicketRoutingClassification } from "../../../shared/ticket-routing";
import { useRoutingVocabulary } from "./adapters/convex";
import { useRoutingFieldCopy } from "./routing-field-copy";

type Vocabulary = { code: string; en: string; th: string }[];
export function RoutingClassificationFields({ products, symptoms, value, onChange, disabled, customer = false }: {
  products: Vocabulary; symptoms: Vocabulary; value?: TicketRoutingClassification;
  onChange: (value: TicketRoutingClassification) => void; disabled?: boolean;
  /** How the work is assigned is for staff only. */
  customer?: boolean;
}) {
  const copy = useRoutingFieldCopy();
  const { language } = useI18n();
  const classification = value ?? { restricted: false };
  return <div className="grid gap-2 sm:grid-cols-2">
    {([{ field: "product", values: products }, { field: "symptom", values: symptoms }] as const)
      .filter(({ field, values }) => values.length > 0 || classification[field])
      .map(({ field, values }) => <Field key={field} label={copy[field]}>
        <Select disabled={disabled} value={classification[field] ?? ""} onChange={event => {
          onChange({ ...classification, [field]: event.target.value || undefined });
        }}>
          <option value="">{copy.unknown}</option>
          {values.map(item => <option key={item.code} value={item.code}>{item[language]}</option>)}
          {classification[field] && !values.some(item => item.code === classification[field]) &&
            <option value={classification[field]} disabled>{copy.unknown} ({classification[field]})</option>}
        </Select>
      </Field>)}
    {!customer && <Choice className="sm:col-span-2" disabled={disabled} checked={classification.restricted}
      onChange={event => onChange({ ...classification, restricted: event.target.checked })}>{copy.restricted}</Choice>}
  </div>;
}

export function TicketRoutingFields({ projectId, value, onChange, disabled, customer }: {
  projectId: Id<"projects">; value?: TicketRoutingClassification;
  onChange: (value?: TicketRoutingClassification) => void; disabled: boolean; customer?: boolean;
}) {
  const vocab = useRoutingVocabulary(projectId);
  return <RoutingClassificationFields products={vocab?.products ?? []} symptoms={vocab?.symptoms ?? []} value={value} onChange={next => {
    onChange(next.restricted || next.product || next.symptom ? next : undefined);
  }} disabled={disabled} customer={customer} />;
}
