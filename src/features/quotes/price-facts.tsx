import { useCopy } from "@/lib/i18n";
import { baht } from "../../../shared/page-templates/client/sums";
import type { Price } from "../../../shared/request";
import { priceCopy } from "./price-copy";

export function PriceFacts({ price }: { price: Price }) {
  const copy = useCopy(priceCopy);
  return <dl className="divide-y text-sm">
    {[[copy.gets, price.gets], [copy.price, price.baht ? baht(price.baht * 100) : copy.free], [copy.time, copy.days(price.days)]].map(([label, value], index) =>
      <div key={label} className="flex flex-wrap justify-between gap-x-3 py-2">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className={index === 1 ? "text-lg font-semibold tabular-nums" : "min-w-0 [overflow-wrap:anywhere] font-medium"}>{value}</dd>
      </div>)}
  </dl>;
}
