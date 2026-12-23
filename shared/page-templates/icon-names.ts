/** Lucide shapes the page itself uses. `scripts/pages/build-client.mjs` reads this list. */
export const OWN_ICONS = [
  "chevron-left", "chevron-right", "circle-check", "circle-dashed", "copy", "eye", "external-link", "hand", "image-plus", "keyboard",
  "layout-grid", "mouse-pointer-click", "pause", "play", "pointer", "scan-line", "square-check-big", "toggle-right",
] as const;
export type IconName = (typeof OWN_ICONS)[number];
