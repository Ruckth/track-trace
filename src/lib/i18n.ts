import { createContext, createElement, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { errorCode } from "../../shared/errors";
import { customerCopy } from "./customer-copy";
import { clockOptions, saveLanguage, savedLanguage, type Language } from "./language";
import { translations, type TranslationKey } from "./shared-copy";
import { fetchText, type LanguageText } from "./text-files";

export { resolveLanguage, type Language } from "./language";
export { translations, type TranslationKey } from "./shared-copy";

/** Who is reading. Customers get the wording in customer-copy.ts; staff get the shared strings. */
export type Audience = "staff" | "customer";
type I18n = { language: Language; audience: Audience; setLanguage: (language: Language) => void; t: (key: TranslationKey, values?: Record<string, string | number>) => string; formatDate: (timestamp: number) => string; formatDay: (timestamp: number) => string };
const I18nContext = createContext<I18n | null>(null);

export function translate(language: Language, key: TranslationKey, values: Record<string, string | number> = {}, audience: Audience = "staff") {
  const text = (audience === "customer" ? customerCopy[language][key] : undefined) ?? translations[language][key];
  return text.replace(/{{(\w+)}}/g, (_, name) => String(values[name] ?? ""));
}

const dayOptions: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatLocalizedDate(language: Language, timestamp: number, part: "minute" | "day" = "minute") {
  const key = `${language} ${part}`;
  let formatter = dateFormatters.get(key);
  if (!formatter) dateFormatters.set(key, formatter = new Intl.DateTimeFormat(
    language === "th" ? "th-TH-u-ca-buddhist" : "en-US", part === "day" ? dayOptions : { ...dayOptions, ...clockOptions(language) }));
  return formatter.format(timestamp);
}

const hasText = (language: Language) => Boolean(translations[language]);

/** In the browser the shared text arrives one language at a time (scripts/text-files.ts). Nothing may render in a language before this. */
export function addText(language: Language, text: LanguageText) {
  Object.assign(translations, { [language]: text.translations });
  Object.assign(customerCopy, { [language]: text.customerCopy });
}

async function loadText(language: Language) {
  if (!hasText(language)) addText(language, await fetchText(language));
}

/** The other language follows once the first screen has had the line to itself, so switching is instant and works offline. */
const OTHER_LANGUAGE_DELAY_MS = 8_000;

export function LanguageProvider({ initial, onSwitchFailed, children }: {
  /** The language whose text is already here. */
  initial?: Language;
  onSwitchFailed?: (message: string) => void;
  children: ReactNode;
}) {
  const [language, setLanguageState] = useState<Language>(() => initial ?? savedLanguage());
  // Differs from `language` only while a choice waits for its text.
  const [wanted, setWanted] = useState(language);
  useLayoutEffect(() => { document.documentElement.lang = language; }, [language]);
  useEffect(() => {
    const load = () => void loadText(language === "en" ? "th" : "en").catch(() => undefined);
    const timer = setTimeout(load, OTHER_LANGUAGE_DELAY_MS);
    window.addEventListener("online", load);
    return () => { clearTimeout(timer); window.removeEventListener("online", load); };
  }, [language]);
  useEffect(() => {
    if (wanted === language) return;
    let latest = true;
    loadText(wanted).then(() => {
      if (!latest) return;
      setLanguageState(wanted);
      saveLanguage(wanted);
    }, () => {
      if (!latest) return;
      setWanted(language);
      onSwitchFailed?.(translate(language, "genericError"));
    });
    return () => { latest = false; };
  }, [wanted, language, onSwitchFailed]);
  const value = useMemo<I18n>(() => ({
    language,
    audience: "staff",
    setLanguage(next) {
      setWanted(next);
      if (!hasText(next)) return;
      setLanguageState(next);
      saveLanguage(next);
    },
    t(key, values = {}) { return translate(language, key, values); },
    formatDate(timestamp) { return formatLocalizedDate(language, timestamp); },
    formatDay(timestamp) { return formatLocalizedDate(language, timestamp, "day"); },
  }), [language]);
  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n() { const value = useContext(I18nContext); if (!value) throw new Error("I18N_CONTEXT_MISSING"); return value; }

/** The text for the current language. Every text file exports a record like `{ en, th }`; this is the one way to read it. */
export function useCopy<Copy>(copy: Record<Language, Copy>): Copy { return copy[useI18n().language]; }

/** Words everything below for one reader. Language and its setter stay the provider's. */
export function AudienceProvider({ audience, children }: { audience: Audience; children: ReactNode }) {
  const parent = useI18n();
  const value = useMemo<I18n>(() => ({
    ...parent,
    audience,
    t(key, values = {}) { return translate(parent.language, key, values, audience); },
  }), [parent, audience]);
  return createElement(I18nContext.Provider, { value }, children);
}

/** Stable server and client error codes mapped to localized copy. */
const errorKeys: Record<string, TranslationKey> = {
  UNKNOWN_OUTCOME: "operationUnknown",
  DRAFT_LOCKED: "draftLocked",
  SESSION_EXPIRED: "sessionExpired",
  INCORRECT_PASSWORD: "incorrectPassword",
  AUTH_RATE_LIMITED: "rateLimited",
  INVALID_SIGNIN_CLIENT: "genericError",
  REQUIRED_TICKET: "requiredTicket",
  IMAGE_INVALID: "invalidRaster",
  PAGE_IMAGE_INVALID: "invalidRaster",
  IMAGE_ANIMATION_UNSUPPORTED: "imageAnimationUnsupported",
  IMAGE_FORMAT_UNSUPPORTED: "imageFormatUnsupported",
  IMAGE_VIDEO_ONLY: "imageVideoOnly",
  IMAGE_SOURCE_TOO_LARGE: "sourceImageTooLarge",
  IMAGE_TOO_LARGE: "imageTooLarge",
  VIDEO_TOO_LARGE: "videoTooLarge",
  MEDIA_LIMIT_EXCEEDED: "mediaLimitExceeded",
  INVALID_MEDIA_REFERENCE: "uploadIntentInvalid",
  UPLOAD_INTENT_INVALID: "uploadIntentInvalid",
  UPLOAD_INTENT_NOT_FOUND: "uploadIntentInvalid",
  UPLOAD_INCOMPLETE: "uploadIncomplete",
  PILOT_MEDIA_DISABLED: "pilotMediaDisabled",
  PILOT_UNAVAILABLE: "pilotUnavailable",
  UPLOAD_VERIFICATION_FAILED: "uploadIntentInvalid",
  MEDIA_OWNERSHIP_CONFLICT: "uploadIntentInvalid",
  MEDIA_NOT_ATTACHABLE: "uploadIntentInvalid",
  UPLOAD_REQUEST_CONFLICT: "requestIdConflict",
  UPLOAD_WRITE_UNKNOWN: "submissionUnknown",
  UPLOAD_CLEANUP_FAILED: "uploadCleanupFailed",
  INVALID_MEDIA_INDEX: "mediaUnavailable",
  MEDIA_STORAGE_NOT_CONFIGURED: "uploadUnavailable",
  TOO_MANY_UPLOADS: "tooManyUploads",
  INVALID_UPLOAD_REQUEST: "uploadIntentInvalid",
  INVALID_FILE_METADATA: "invalidFile",
  MEDIA_UNAVAILABLE: "mediaUnavailable",
  CREATE_TICKET_FAILED: "submitFailed",
  PHOTO_UPLOAD_FAILED: "photoUploadFailed",
  MEDIA_UPLOAD_FAILED: "mediaUploadFailed",
  REQUIRED_TITLE: "requiredTitle",
  REQUIRED_MEDIA: "requiredMedia",
  TITLE_TOO_LONG: "titleTooLong",
  DESCRIPTION_TOO_LONG: "descriptionTooLong",
  INVALID_TAG_NAME: "invalidTagName",
  TAG_ALREADY_EXISTS: "tagAlreadyExists",
  TAG_NOT_FOUND: "tagNotFound",
  TOO_MANY_TAGS: "tooManyTags",
  VERSION_CONFLICT: "versionConflict",
  STEP_CHANGED: "stepChanged",
  STEP_PART_MISSING: "stepChanged",
  STEP_PLAN_MISSING: "stepChanged",
  STEP_PLAN_NOT_APPROVED: "stepChanged",
  STEP_PLAN_CHANGED: "stepPlanChanged",
  STEP_PLAN_EMPTY: "stepPlanEmpty",
  STEP_PART_EXISTS: "stepPartExists",
  STEP_PART_LIMIT: "stepPartLimit",
  STEP_NAME_INVALID: "stepNameInvalid",
  STEP_TEXT_INVALID: "stepTextInvalid",
  STEP_ANSWER_REQUIRED: "stepAnswerRequired",
  REQUEST_ID_CONFLICT: "requestIdConflict",
  ANNOTATION_LIMIT_EXCEEDED: "annotationLimitExceeded",
  NAMED_STAFF_REQUIRED: "routingNamedStaff",
  OWNER_REQUIRED: "routingOwner",
  STALE_ROUTING_POLICY: "routingPolicyChanged",
  INVALID_ROUTING_CONFIGURATION: "routingConfigInvalid",
  ROUTING_LIMIT: "routingConfigInvalid",
  UNKNOWN_ROUTING_CODE: "routingCodeUnknown",
  INELIGIBLE_ASSIGNEE: "routingAssigneeUnavailable",
  ROUTING_REASON_REQUIRED: "routingReasonRequired",
  TICKET_UNAVAILABLE: "ticketMissing",
  COMMENT_NOT_FOUND: "commentMissing",
  COMMENT_UNDO_UNAVAILABLE: "undoUnavailable",
  EDIT_UNDO_UNAVAILABLE: "undoUnavailable",
  STATUS_UNDO_UNAVAILABLE: "undoUnavailable",
  URGENCY_UNDO_UNAVAILABLE: "undoUnavailable",
  INVALID_URGENCY_SCORE: "invalidUrgencyScore",
  PLANNED_UNDO_UNAVAILABLE: "undoUnavailable",
  CUSTOMER_UNDO_UNAVAILABLE: "undoUnavailable",
  CUSTOMER_UNDO_UNAVAILABLE_SAID: "undoUnavailable",
  INVALID_PLANNED_DAY: "invalidPlannedDay",
  PLANNED_TICKET_CLOSED: "plannedTicketClosed",
  STAFF_ONLY: "staffOnlyAction",
  INVALID_LINK: "threadInvalidLink",
  TICKET_RESOLVED: "threadResolved",
  CUSTOMER_ONLY: "customerOnlyAction",
  CUSTOMER_ACCOUNTS_UNAVAILABLE: "accountsUnavailable",
  INVALID_EMAIL: "invalidEmail",
  WEAK_PASSWORD: "weakPassword",
  PASSWORD_TOO_LONG: "passwordTooLongError",
  EMAIL_ALREADY_REGISTERED: "emailTaken",
  INVALID_CREDENTIALS: "invalidCredentials",
  PASSWORD_MISMATCH: "passwordMismatch",
  INVALID_PASSWORD_RECORD: "genericError",
  PROJECT_NOT_FOUND: "projectMissing",
  PROJECT_REQUIRED: "projectMissing",
  PROJECT_KEY_TAKEN: "projectKeyTaken",
  INVALID_PROJECT_KEY: "invalidProjectKey",
  REQUIRED_PROJECT_NAME: "requiredProjectName",
  PROJECT_NAME_TOO_LONG: "projectNameTooLong",
  INVALID_USERNAME: "invalidUsername",
  USERNAME_UNAVAILABLE: "usernameUnavailable",
  USERNAME_TAKEN: "usernameTaken",
  INVALID_DISPLAY_NAME: "invalidDisplayName",
  PASSWORD_TOO_SHORT: "passwordTooShort",
  PASSWORD_HAS_SURROUNDING_WHITESPACE: "passwordSurroundingSpace",
  PASSWORD_TOO_COMMON: "passwordTooCommon",
  RATE_LIMITED: "rateLimited",
  INVITE_NOT_FOUND: "inviteNotFound",
  INVITE_USED: "inviteUsed",
  INVITE_EXPIRED: "inviteExpired",
  INVITE_REVOKED: "inviteRevoked",
  INVITE_OTHER_CUSTOMER: "inviteOther",
  SIGN_OUT_REQUIRED: "signOutRequired",
  IDENTITY_SENDER_UNAVAILABLE: "identitySenderUnavailable",
  WRONG_GOOGLE_ACCOUNT: "wrongGoogleAccount",
  PROOF_REQUIRED: "proofRequired",
  INVALID_CODE: "invalidCode",
  LAST_OWNER: "lastOwner",
  STAFF_BINDING_CHANGED: "googleBindingStale",
  STAFF_BINDING_REVOKED: "googleBindingNeedsReplacement",
  INDEPENDENT_OWNER_REQUIRED: "googleIndependentOwner",
  PENDING_IDENTITY_REQUIRED: "googlePendingRequired",
  INVALID_EVIDENCE_REFERENCE: "googleEvidenceInvalid",
  OWNER_ONLY: "ownerOnly",
  ACCESS_UNAVAILABLE: "accessUnavailable",
  SIGN_IN_RESTART_REQUIRED: "signInRestart",
  IDENTITY_PENDING: "sessionExpired",
  RECOVERY_FAILED: "recoverFailed",
  RECOVERY_ENROLLMENT_REQUIRED: "recoveryEnrollmentDescription",
  PASSWORD_REUSE: "passwordReuse",
  CUSTOMER_NOT_FOUND: "customerNotFound",
  PAGE_FILES_REQUIRED: "pageFilesRequired",
  PAGE_FILE_LIMIT: "pageFileLimit",
  PAGE_TOO_LARGE: "pageTooLarge",
  PAGE_FILE_TYPE_UNSUPPORTED: "pageFileType",
  PAGE_PATH_INVALID: "pageFilesInvalid",
  PAGE_PATH_DUPLICATE: "pageFilesInvalid",
  PAGE_FILE_INVALID: "pageFilesInvalid",
  PAGE_FORM_INVALID: "pageFilesInvalid",
  PAGE_ENTRY_INVALID: "pageEntryInvalid",
  PAGE_LIMIT_REACHED: "pageLimit",
  PAGE_TEMPLATE_LIMIT_REACHED: "pageTemplateLimit",
  PAGE_CONTENT_INVALID: "pageContentInvalid",
  PAGE_PUBLISH_UNKNOWN: "pagePublishRetry",
  PAGE_UPLOAD_INCOMPLETE: "pagePublishRetry",
  PAGE_UPLOAD_EXPIRED: "pagePublishRetry",
  PAGE_UPLOAD_BUSY: "pagePublishRetry",
  PAGE_REQUEST_CONFLICT: "requestIdConflict",
  PAGE_REVOKED: "requestIdConflict",
  PAGE_HOST_NOT_CONFIGURED: "pageHostUnavailable",
  ORIGIN_NOT_ALLOWED: "pageHostUnavailable",
  PAGE_UNAVAILABLE: "pageUnavailable",
  PAGE_NO_CUSTOMER: "pageNoCustomer",
  AUTH_REQUIRED: "sessionExpired",
  ASK_INVALID: "askInvalid",
  ASK_TOO_LARGE: "askTooLarge",
  ASK_INCOMPLETE: "askIncomplete",
  ASK_ANSWER_INCOMPLETE: "askAnswerIncomplete",
  ASK_UNAVAILABLE: "askUnavailable",
  ASK_CONFLICT: "askConflict",
  ASK_PAGE_PRIVATE: "askWithPage",
  PAGE_ANSWERED: "pageAnswered",
  ASK_LIMIT: "askLimit",
  ASK_REMINDED: "askReminded",
  ASK_WITHDRAWN: "askWithdrawn",
  ASK_LOCKED: "askLocked",
  PRICE_OWN_PERSON: "askPrice",
};

export function errorMessageKey(error: unknown): TranslationKey {
  const code = errorCode(error);
  return code && Object.prototype.hasOwnProperty.call(errorKeys, code) ? errorKeys[code] : "genericError";
}

export function localizeError(error: unknown, t: I18n["t"]) {
  return t(errorMessageKey(error));
}
