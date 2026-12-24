/**
 * Hosted Ticket page contract shared by the Ticket UI, the CLI and the Convex
 * HTTP routes: limits, path safety, served media types and response headers.
 * Every rule is enforced again on the server; clients only fail earlier.
 */

export const PAGE_LIMITS = {
  maxFiles: 50,
  maxTotalBytes: 10 * 1024 * 1024,
  /** Multipart framing on top of the file bytes. Convex accepts 20 MiB. */
  maxRequestBytes: 11 * 1024 * 1024,
  maxPathLength: 240,
  maxDepth: 12,
  /** Published plus in-flight pages on one Ticket. */
  maxPagesPerTicket: 20,
  /** Pages only staff see, linked from steps. Pages no step links to any more are retired. */
  maxStaffPagesPerTicket: 60,
  /** Template pages of one Ticket, whoever may open them. Counted apart from the two above. */
  maxTemplatePagesPerTicket: 20,
  /** Files of one template page: its pictures, the drawn page and what it was made from. */
  maxTemplateFiles: 120,
} as const;

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
};

export const PAGE_FILE_EXTENSIONS = Object.keys(TYPES);

function extension(path: string) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** Default media type for a bundle path. Validated image bytes can override it. */
export function pageContentType(path: string) {
  return TYPES[extension(path)];
}

export function isPageHtml(path: string) {
  return ["html", "htm"].includes(extension(path));
}

/** Hidden files such as `.DS_Store` are skipped by folder clients, never served. */
export function isHiddenPagePath(path: string) {
  return path.split("/").some(segment => segment.startsWith("."));
}

/**
 * A relative POSIX path inside the page. NFC-normalized so a file named on
 * macOS matches the URL a browser requests.
 */
export function normalizePagePath(raw: string) {
  const path = raw.normalize("NFC");
  const segments = path.split("/");
  if (!path || path.length > PAGE_LIMITS.maxPathLength || segments.length > PAGE_LIMITS.maxDepth
    || /[\u0000-\u001f\u007f\\?#]/.test(path)
    || segments.some(segment => !segment || segment.startsWith(".") || segment.trim() !== segment)) {
    throw new Error("PAGE_PATH_INVALID");
  }
  return path;
}

export type PageFileInput = { path: string; size: number };

/** Validates one bundle; returns normalized paths in input order. */
export function validatePageBundle<T extends PageFileInput>(entry: string, files: T[]) {
  if (files.length === 0) throw new Error("PAGE_FILES_REQUIRED");
  if (files.length > PAGE_LIMITS.maxFiles) throw new Error("PAGE_FILE_LIMIT");
  const seen = new Set<string>();
  let total = 0;
  const normalized = files.map(file => {
    const path = normalizePagePath(file.path);
    if (seen.has(path)) throw new Error("PAGE_PATH_DUPLICATE");
    seen.add(path);
    if (!pageContentType(path)) throw new Error("PAGE_FILE_TYPE_UNSUPPORTED");
    if (!Number.isSafeInteger(file.size) || file.size < 0) throw new Error("PAGE_FILE_INVALID");
    total += file.size;
    return { ...file, path };
  });
  if (total > PAGE_LIMITS.maxTotalBytes) throw new Error("PAGE_TOO_LARGE");
  const entryPath = normalizePagePath(entry);
  if (!seen.has(entryPath) || !isPageHtml(entryPath)) throw new Error("PAGE_ENTRY_INVALID");
  return { entry: entryPath, files: normalized, totalBytes: total };
}

/** Who may open a page. Absent: anyone with the link. */
export type PageAudience = "staff" | "customer";
/** A page's name: one text, or Thai and English. */
export type PageTitle = string | { th: string; en: string };
export const pageName = (title: PageTitle, language: "th" | "en" = "en") => typeof title === "string" ? title : title[language];

/** What a template page was made from. Kept in Convex for staff, never served and never sent to Cloudflare. */
export const PAGE_SOURCE = ".source/page.json";
export const isPageSource = (path: string) => path.startsWith(".source/");
export const TEMPLATE_ENTRY = "index.html";

/** The files of a template page have names only the server gives: hashes, the page, and its source. */
export function validateTemplateFiles<T extends PageFileInput>(files: T[]) {
  if (files.length > PAGE_LIMITS.maxTemplateFiles) throw new Error("PAGE_FILE_LIMIT");
  const paths = new Set(files.map(file => file.path));
  if (paths.size !== files.length) throw new Error("PAGE_PATH_DUPLICATE");
  if (!paths.has(TEMPLATE_ENTRY) || !paths.has(PAGE_SOURCE) || files.some(file => !Number.isSafeInteger(file.size) || file.size < 1
    || ![TEMPLATE_ENTRY, PAGE_SOURCE].includes(file.path) && !/^[0-9a-f]{16}\.(avif|webp)$/.test(file.path))) throw new Error("PAGE_FILE_INVALID");
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (totalBytes > PAGE_LIMITS.maxTotalBytes) throw new Error("PAGE_TOO_LARGE");
  return { entry: TEMPLATE_ENTRY, files, totalBytes };
}

/** The only HTML file, else a root `index.html`; otherwise the uploader must choose. */
export function defaultPageEntry(paths: string[]) {
  const html = paths.filter(isPageHtml);
  if (html.length === 1) return html[0];
  return html.find(path => path === "index.html" || path === "index.htm");
}

export async function sha256Hex(bytes: ArrayBuffer | Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export type PageManifestEntry = { rasterType?: string; path: string; size: number; sha256: string };

/**
 * Canonical retry fingerprint: Ticket, entry and every path, size and content
 * hash of the received files. Originals sent for server conversion carry
 * `imagePolicy: "server"`, so the same bytes under the other policy (which
 * stores them as prepared) can never replay as this request.
 */
export function pageFingerprintInput(input: { ticketId: string; entry: string; files: PageManifestEntry[]; imagePolicy?: "server"; audience?: "staff" }) {
  const files = [...input.files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    .map(file => [file.path, file.size, file.sha256]);
  return JSON.stringify({ v: 1, ticketId: input.ticketId, entry: input.entry, files, ...(input.imagePolicy ? { imagePolicy: input.imagePolicy } : {}), ...(input.audience ? { audience: input.audience } : {}) });
}

export function encodePagePath(path: string) {
  return path.split("/").map(encodeURIComponent).join("/");
}

export const SHARE_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function pageUrl(siteUrl: string, shareKey: string, entry: string) {
  return `${siteUrl.replace(/\/+$/, "")}/p/${shareKey}/${encodePagePath(entry)}`;
}

/**
 * Splits `/p/<key>/<path>` from a request URL. A missing path means the entry
 * page; a trailing slash means that folder's `index.html`.
 */
export function parseServedPath(pathname: string) {
  const match = /^\/p\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (!match || !SHARE_KEY_PATTERN.test(match[1])) return null;
  const rest = match[2] ?? "";
  if (!rest) return { shareKey: match[1], path: undefined };
  let decoded: string;
  try { decoded = rest.split("/").map(decodeURIComponent).join("/"); } catch { return null; }
  if (decoded.endsWith("/")) decoded += "index.html";
  try { return { shareKey: match[1], path: normalizePagePath(decoded) }; } catch { return null; }
}

/**
 * A template page is drawn by our own code, so it may do a little more than an HTML
 * page from an agent: its links open in a new tab, and it can print. The frame that
 * shows it needs the same words.
 */
export const TEMPLATE_SANDBOX = "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals";
/**
 * The phone's own share menu, for a message a page shows. It opens only after a press. The page has no
 * origin of its own, so there is no narrower name than `*` for it.
 */
export const PAGE_ALLOW = "web-share *";

/**
 * Uploaded pages run in an opaque-origin sandbox on the Convex HTTP host. Only
 * inline code, embedded data and files under this page's own URL prefix load.
 * Only a staff viewing address names `framedBy`: the Ticket app shows it in a frame.
 */
export function pageSecurityHeaders(siteUrl: string, shareKey: string, framedBy: readonly string[] = [], sandbox = "allow-scripts"): Record<string, string> {
  const prefix = `${siteUrl.replace(/\/+$/, "")}/p/${shareKey}/`;
  const csp = [
    `sandbox ${sandbox}`,
    "default-src 'none'",
    `script-src 'unsafe-inline' ${prefix}`,
    `style-src 'unsafe-inline' ${prefix}`,
    `img-src data: blob: ${prefix}`,
    `font-src data: ${prefix}`,
    `media-src data: blob: ${prefix}`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${framedBy.length ? framedBy.join(" ") : "'none'"}`,
  ].join("; ");
  return {
    "Content-Security-Policy": csp,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    // It cannot name an origin, so a framed page relies on frame-ancestors alone.
    ...(framedBy.length ? {} : { "X-Frame-Options": "DENY" }),
    // The sandboxed document has an opaque origin, so fonts and module scripts
    // are cross-origin CORS loads. No credentials are ever involved.
    "Access-Control-Allow-Origin": "*",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  };
}

/** Added after a page a step links to: the spot staff jump to stands out. */
export const SPOT_STYLE = "<style>:target{outline:3px solid #f59e0b!important;outline-offset:4px;border-radius:4px;scroll-margin:15vh}</style>";

/** The `id` of a place inside a page, as in `receipt.html#total`. */
export const isPageSpot = (value: string) => value.length <= 80 && /^[\p{L}\p{M}\p{N}_][\p{L}\p{M}\p{N}_.:-]*$/u.test(value);

/**
 * The one multipart body every client sends to `POST /v1/tickets/{ticket}/pages`:
 * `entry`, a `manifest` mapping part names to relative paths, and one part per file.
 */
export function pageFormData(entry: string, files: Array<{ path: string; blob: Blob }>) {
  return filledForm("entry", entry, files);
}

/** A template page: `page` holds the text of its content file, and the parts are its pictures and its design file. */
export function templateFormData(source: string, files: Array<{ path: string; blob: Blob }>) {
  return filledForm("page", source, files);
}

function filledForm(name: "entry" | "page", value: string, files: Array<{ path: string; blob: Blob }>) {
  const form = new FormData();
  form.set(name, value);
  form.set("manifest", JSON.stringify(files.map((file, index) => ({ part: `f${index}`, path: file.path }))));
  files.forEach((file, index) => form.set(`f${index}`, file.blob, file.path.split("/").at(-1)));
  return form;
}

/** LINE opens an address with this in the phone's own browser, where a customer is signed in and downloads work. */
export const outsideLine = (url: string) => `${url}${url.includes("?") ? "&" : "?"}openExternalBrowser=1`;
