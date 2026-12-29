/** Versions are named year, month and count: 26.12.03. Staff may also type another name. */
export const VERSION_NAME = 20;
export const VERSION_NOTE = 200;

/** A name as it is kept. Letters, digits, dot, dash and underscore. */
export function cleanVersionName(value: string) {
  const name = value.trim();
  if (!new RegExp(`^[A-Za-z0-9][A-Za-z0-9._-]{0,${VERSION_NAME - 1}}$`).test(name)) throw new Error("VERSION_NAME_INVALID");
  return name;
}

/** The next count of this month in Bangkok, after the highest that is taken. */
export function nextVersionName(names: readonly string[], now: number) {
  const date = new Date(now + 7 * 3_600_000).toISOString(), month = `${date.slice(2, 4)}.${date.slice(5, 7)}`;
  const taken = names.flatMap(name => name.startsWith(`${month}.`) && /^\d+$/.test(name.slice(6)) ? [Number(name.slice(6))] : []);
  return `${month}.${String(Math.max(0, ...taken) + 1).padStart(2, "0")}`;
}
