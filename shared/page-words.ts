/**
 * The words of a template page, from the content file kept with it (`PAGE_SOURCE`). Only for reading
 * what it says: picture names, ids and drawing settings are left out.
 */
const NOT_WORDS = new Set(["template", "version", "date", "icon", "id", "src", "file", "path", "picture", "pictures", "before", "after", "image", "box", "spot", "shape", "kind", "type", "brand", "look", "design", "moves", "link", "url"]);
const FILE = /\.(png|jpe?g|webp|avif|html?)$/i;

export function pageWords(saved: string, language: "th" | "en") {
  const found: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") {
      if (!FILE.test(value) && !/^https?:\/\//i.test(value)) found.push(value);
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      const fields = value as Record<string, unknown>;
      // Words in two languages are one thing said: the reader's one is enough.
      if (typeof fields[language] === "string" && Object.keys(fields).every(key => key === "th" || key === "en")) walk(fields[language]);
      else for (const [key, field] of Object.entries(fields)) if (!NOT_WORDS.has(key) || (field && typeof field === "object")) walk(field);
    }
  };
  walk(JSON.parse((JSON.parse(saved) as { content: string }).content));
  return found.join("\n");
}
