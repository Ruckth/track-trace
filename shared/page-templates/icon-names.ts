/** Lucide shapes the page itself uses. `scripts/pages/build-client.mjs` reads this list. */
export const OWN_ICONS = [
  "chevron-left", "chevron-right", "circle-check", "circle-dashed", "copy", "eye", "external-link", "hand", "image-plus", "keyboard",
  "layout-grid", "mouse-pointer-click", "pause", "play", "pointer", "printer", "scan-line", "square-check-big", "toggle-right", "chevron-down",
] as const;
/** Shapes a content file may choose. */
export const PAGE_ICONS = [
  "archive", "bell", "camera", "circle", "circle-check", "circle-dashed", "circle-help", "circle-x", "clock", "folder", "hand", "inbox", "list", "loader", "lock",
  "log-in", "message-circle", "package", "plus", "receipt", "search", "send", "settings", "store", "user", "users", "wallet", "wrench",
] as const;
export type PageIcon = (typeof PAGE_ICONS)[number];
export type IconName = (typeof OWN_ICONS)[number] | PageIcon;
