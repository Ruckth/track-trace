/** The price counts again when somebody switches a row or chooses something else. */
import { chosenExtras, fits, isAsked, onAnswers } from "./choices";
import { calm, find, findAll, partSetups } from "./core";
import { baht, countPrice } from "./sums";

partSetups.money = part => {
  const rows = findAll(part, ".it"), box = find(part, ".tot"), big = find(box, ".bigp"), { vat, shares } = JSON.parse(box.dataset.sum!) as { vat: number; shares: number[] };
  let shown = 0, frame = 0;
  function count() {
    const taken = rows.filter(row => {
      const input = find<HTMLInputElement>(row, "input"), on = row.dataset.when ? fits(JSON.parse(row.dataset.when)) : input ? input.checked : true;
      row.classList.toggle("off", !on);
      if (row.dataset.when) row.hidden = !on;
      return on;
    });
    const sum = countPrice(taken.map(row => ({ price: Number(row.dataset.price), per: row.dataset.per })), vat, shares);
    for (const key of ["work", "tax", "month", "year"] as const) {
      const line = find(box, `[data-line=${key}]`);
      if (!line) continue;
      line.hidden = (key === "month" || key === "year") && !sum[key];
      line.lastElementChild!.textContent = baht(sum[key]);
    }
    findAll(box, ".pays b").forEach((amount, index) => { amount.textContent = baht(sum.parts[index]); });
    const from = shown, started = performance.now();
    shown = sum.total;
    cancelAnimationFrame(frame);
    // The end is not shown before the counting, or it would be there twice.
    if (!from || from === sum.total || calm()) { big.textContent = baht(sum.total); return; }
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / 450);
      big.textContent = t < 1 ? baht(Math.round((from + (sum.total - from) * (1 - (1 - t) ** 3)) / 100) * 100) : baht(sum.total);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }
  part.addEventListener("change", count);
  onAnswers(() => {
    if (isAsked()) for (const row of rows) {
      const input = find<HTMLInputElement>(row, "input");
      if (input) { input.checked = chosenExtras()?.includes(row.dataset.id!) ?? input.defaultChecked; input.disabled = true; }
    }
    count();
  });
  count();
};
