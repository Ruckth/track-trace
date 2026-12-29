export const DARK_PHONE = "(prefers-color-scheme: dark)";
/** --background of src/index.css, for the browser's own bar. */
const BAR = { light: "#ffffff", dark: "#15181e" };

/** Light or dark, for the whole page. Staff always see dark; customers see what their phone or computer is set to. */
export function applyLook(customer: boolean, phoneIsDark = window.matchMedia(DARK_PHONE).matches) {
  const dark = !customer || phoneIsDark;
  document.documentElement.classList.toggle("dark", dark);
  document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content = dark ? BAR.dark : BAR.light;
}
