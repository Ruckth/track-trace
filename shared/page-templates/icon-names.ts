/** Lucide shapes the page itself uses. `scripts/pages/build-client.mjs` reads this list. */
export const OWN_ICONS = [
  "chevron-left", "chevron-right", "circle-check", "circle-dashed", "copy", "eye", "external-link", "hand", "image-plus", "keyboard",
  "layout-grid", "mouse-pointer-click", "pause", "play", "pointer", "printer", "scan-line", "square-check-big", "toggle-right", "chevron-down",
  "arrow-right", "circle-slash", "clock", "flag", "lock", "monitor", "rotate-ccw", "smartphone", "wrench", "check", "circle-dot-dashed", "sparkles", "search", "undo-2", "list", "share-2", "ellipsis", "x",
] as const;
/** Shapes a content file may choose. */
export const PAGE_ICONS = [
  "archive", "banknote", "bell", "book-open", "building", "calendar", "calendar-check", "camera", "chart-column", "circle", "circle-check", "circle-dashed", "circle-help", "circle-x",
  "clipboard-list", "clock", "credit-card", "database", "download", "file-text", "folder", "gift", "globe", "hand", "headset", "image", "inbox", "key", "landmark", "languages", "layers",
  "layout-template", "link", "list", "list-checks", "loader", "lock", "log-in", "mail", "map", "map-pin", "merge", "message-circle", "monitor", "monitor-check", "package", "pencil", "percent",
  "phone", "plus", "printer", "qr-code", "receipt", "refresh-cw", "search", "search-check", "send", "settings", "shield-check", "shopping-cart", "smartphone", "star", "store", "tag", "timer",
  "trash-2", "truck", "undo-2", "upload", "user", "user-check", "users", "wallet", "wrench", "zap",
] as const;
export type PageIcon = (typeof PAGE_ICONS)[number];
export type IconName = (typeof OWN_ICONS)[number] | PageIcon;
