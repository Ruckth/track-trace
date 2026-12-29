import { useEffect } from "react";

/** Alt with Up or Down opens the issue above or below the open one, in the order on the screen. On a phone the list is hidden behind an issue, so nothing happens there. */
export function useRowKeys() {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const down = event.key === "ArrowDown";
      if ((!down && event.key !== "ArrowUp") || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
      if ((event.target as Element).closest("select, [role=dialog], [role=alertdialog], [role=menu], [role=listbox]") || document.querySelector("[role=dialog][data-open], [role=alertdialog][data-open], [role=menu][data-open]")) return;
      const rows = [...document.querySelectorAll<HTMLElement>("#customer-list button[data-ticket-id]")].filter(row => row.getClientRects().length);
      const at = rows.findIndex(row => row.getAttribute("aria-current") === "true");
      const next = down ? rows[at + 1] : at > 0 ? rows[at - 1] : undefined;
      if (!next) return;
      event.preventDefault();
      next.scrollIntoView({ block: "nearest" });
      next.click();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
}
