import { lineTables } from "./line_schema";
import { lineAiTables } from "./line_ai_provider_schema";
import { lineAiReviewTables } from "./line_ai_review_schema";
import { lineCaptureMediaTables } from "./line_capture_media_schema";
import { lineCaptureTables } from "./line_capture_schema";
import { lineNewsTables } from "./line_news_schema";
import { lineNoticeTables } from "./line_notice_schema";
import { versionTables } from "./version_schema";
import { closingTables } from "./closing_schema";
import { sameTables } from "./same_schema";
import { chatPictureTables } from "./chat_picture_schema";
import { lineStoryTables } from "./line_story_schema";
import { lineNewIssueTables } from "./line_new_issue_schema";
import { agreementTables } from "./agreement_schema";
import { customerReportTables } from "./customer_report_schema";
import { lineReadyTables } from "./line_ready_schema";

import { defineSchema, defineTable } from "convex/server";
import { noteTables } from "./note_schema";
import { pushTables } from "./push_schema";
import { v } from "convex/values";
import { T3_DOCTOR_AUDIENCE, T3_TICKET_AUDIENCE } from "../shared/t3-doctor";
import { assignment, classification, routingTables } from "./routing_schema";
import { shopTables } from "./shop_schema";
import { businessTables, toldVia } from "./business_schema";
import { askTables, customerCheckValidator, latestReplyValidator, openAskValidator } from "./ask_schema";
import { stepTables } from "./steps_schema";
import { quoteValidator, ticketKind } from "./quote_schema";

export const tagColor = v.union(v.literal("slate"), v.literal("red"), v.literal("orange"), v.literal("green"), v.literal("blue"), v.literal("violet"));

export const customerQueueGroup = v.union(v.literal("active"), v.literal("waiting"), v.literal("done"));
export const ticketStatus = v.union(
  v.literal("new"),
  v.literal("acknowledged"),
  v.literal("in_progress"),
  v.literal("waiting"),
  v.literal("done"),
);

export const mediaJobKind = v.union(v.literal("cancellation"), v.literal("intent_expiry"), v.literal("ticket_purge"), v.literal("chat_pictures"));
export const mediaJobState = v.union(v.literal("pending"), v.literal("running"), v.literal("completed"), v.literal("failed"), v.literal("superseded"));

const ticketLifecycle = v.union(v.literal("active"), v.literal("archived"), v.literal("purging"));

export const actorRole = v.union(v.literal("staff"), v.literal("customer"));
export const staffRole = v.union(v.literal("owner"), v.literal("staff"));
export const principalStatus = v.union(v.literal("active"), v.literal("disabled"));
const invitationStatus = v.union(v.literal("pending"), v.literal("redeemed"), v.literal("revoked"));

/** A photo or video in R2. `key` is its random name there (shared/media-pass.ts). */
export const mediaItemValidator = v.object({
  key: v.string(),
  name: v.string(),
  size: v.number(),
  type: v.string(),
});
/** What a client says about a file it sent. Name, size and type were fixed before sending. */
export const storedMediaValidator = v.object({ key: v.string(), receipt: v.string() });

export const messageLinkValidator = v.union(
  v.object({ kind: v.literal("external"), url: v.string() }),
  v.object({ kind: v.literal("page"), pageId: v.id("ticketPages") }),
);

export const messageEvidenceValidator = v.union(
  v.object({ kind: v.literal("media"), mediaKey: v.string() }),
  v.object({ kind: v.literal("annotation"), annotationId: v.string() }),
);

export const pendingFileValidator = v.object({
  name: v.string(),
  size: v.number(),
  type: v.string(),
});

const annotationValidator = v.object({
  id: v.string(),
  label: v.number(),
  mediaIndex: v.number(),
  kind: v.union(v.literal("point"), v.literal("time")),
  x: v.optional(v.number()),
  y: v.optional(v.number()),
  time: v.optional(v.number()),
  text: v.string(),
  createdAt: v.number(),
  updatedAt: v.optional(v.number()),
  deletedAt: v.optional(v.number()),
});

export const annotationCreateInputValidator = v.object({
  mediaIndex: v.number(),
  kind: v.union(v.literal("point"), v.literal("time")),
  x: v.optional(v.number()),
  y: v.optional(v.number()),
  time: v.optional(v.number()),
  text: v.string(),
});

const annotationEventAction = v.union(
  v.literal("created"),
  v.literal("updated"),
  v.literal("deleted"),
  v.literal("restored"),
  v.literal("update_undone"),
);

const ticketEventAction = v.union(
  v.literal("tags_changed"),
  v.literal("created"),
  v.literal("media_attached"),
  v.literal("edited"),
  v.literal("edit_undone"),
  v.literal("urgency_changed"),
  v.literal("urgency_undone"),
  v.literal("planned_changed"),
  v.literal("planned_undone"),
  v.literal("status_changed"),
  v.literal("status_undone"),
  v.literal("archived"),
  v.literal("restored"),
  v.literal("annotation_changed"),
  v.literal("purge_claimed"),
  // Problem or Request, and a Request's price steps. Only staff read these.
  v.literal("kind_changed"),
  v.literal("kind_undone"),
  v.literal("quote_changed"),
  v.literal("quote_undone"),
  // The answer in a LINE chat to "Can you still work?". It changes nothing by itself.
  v.literal("can_work"),
  v.literal("cannot_work"),
  // Which customer it is for. Only staff change it, and only staff read these two.
  v.literal("customer_changed"),
  v.literal("customer_undone"),
);

const replyEvent = v.union(v.literal("reply"), v.literal("answers"), v.literal("fixed"), v.literal("not_fixed"));
export const nudgeKind = v.union(v.literal("due_tomorrow"), v.literal("due_today"), v.literal("quiet"), v.literal("asked_when"), v.literal("news_late"), v.literal("line_waiting"), v.literal("cannot_work"), v.literal("reports_ready"), v.literal("line_question"),
  v.literal("untaken"), v.literal("untaken_owner"),
  v.literal("price_ok"), v.literal("price_change"));

const ticketStateValidator = v.object({
  title: v.string(),
  // Kept only where the text changed.
  description: v.optional(v.string()),
  status: ticketStatus,
  urgencyScore: v.optional(v.number()),
  plannedFor: v.optional(v.number()),
  version: v.number(),
  mediaCount: v.number(),
  annotationCount: v.number(),
  lifecycle: ticketLifecycle,
  archivedAt: v.optional(v.number()),
  tagIds: v.optional(v.array(v.id("ticketTags"))),
  // Kept only where the customer changed, for staff.
  businessId: v.optional(v.id("businesses")),
  ownerCustomerId: v.optional(v.id("customers")),
  // Kept only where the kind or the price steps changed, for staff.
  kind: v.optional(ticketKind),
  quote: v.optional(quoteValidator),
  // Set on `before` only, so undoing a reopen puts the customer's check back.
  customerCheck: v.optional(customerCheckValidator),
});

const ticketCreatedVia = v.union(v.literal("codex"), v.literal("line"));

export const ticketKeyPermission = v.union(v.literal("read"), v.literal("change"));
const staffKeyFields = {
  selector: v.string(),
  digest: v.string(),
  epochTag: v.string(),
  deployment: v.string(),
  staffId: v.string(),
  generation: v.number(),
  projectId: v.id("projects"),
  machineLabel: v.string(),
  createdAt: v.number(),
  expiresAt: v.number(),
  revokedAt: v.optional(v.number()),
  revokedBy: v.optional(v.string()),
  replacedKeyId: v.optional(v.id("t3DoctorKeys")),
};

const uploadIntentStatus = v.union(
  v.literal("pending"),
  v.literal("expiring"),
  v.literal("attached"),
  v.literal("cancelled"),
  v.literal("cleaned"),
);

/** One text, or Thai and English. */
const pageTitle = v.union(v.string(), v.object({ th: v.string(), en: v.string() }));
const pageManifestEntry = v.object({ rasterType: v.optional(v.string()), path: v.string(), size: v.number(), sha256: v.string() });

export default defineSchema({
  ...lineTables,
  ...lineAiTables,
  ...lineAiReviewTables,
  ...lineCaptureTables,
  ...lineCaptureMediaTables,
  ...lineNewsTables,
  ...lineNoticeTables,
  ...versionTables,
  ...closingTables,
  ...sameTables,
  ...chatPictureTables,
  ...lineStoryTables,
  ...lineNewIssueTables,
  ...agreementTables,
  ...customerReportTables,
  ...lineReadyTables,
  ...askTables,
  ...businessTables,
  ...pushTables,
  ...noteTables,

  projectIntakeStaff: defineTable({
    projectId: v.id("projects"), staffId: v.string(),
  }).index("by_project_staff", ["projectId", "staffId"]),
  // Each category change advances its generation; items from an earlier generation stay hidden.
  staffInboxPreferences: defineTable({
    projectId: v.id("projects"), staffId: v.string(), intake: v.boolean(), assignment: v.boolean(),
    intakeGeneration: v.optional(v.number()), assignmentGeneration: v.optional(v.number()),
    reply: v.optional(v.boolean()), replyGeneration: v.optional(v.number()),
    mention: v.optional(v.boolean()), mentionGeneration: v.optional(v.number()),
    nudge: v.optional(v.boolean()), nudgeGeneration: v.optional(v.number()),
  }).index("by_project_staff", ["projectId", "staffId"]),
  staffInbox: defineTable({
    projectId: v.id("projects"), staffId: v.string(),
    // A reminder about something else than a Ticket names that instead: the notice whose news is late,
    // or the month whose reports wait to be sent.
    ticketId: v.optional(v.id("tickets")), noticeId: v.optional(v.id("lineNotices")), reportMonth: v.optional(v.number()),
    // A customer's question in LINE that waits for an answer.
    questionId: v.optional(v.id("lineQuestions")),
    category: v.union(v.literal("intake"), v.literal("assignment"), v.literal("reply"), v.literal("nudge"), v.literal("mention")),
    // Set on `mention` items only: the team note that names this person.
    noteId: v.optional(v.id("ticketNotes")),
    // Set on `reply` items only.
    event: v.optional(replyEvent),
    // Set on `nudge` items only, with the planned day it is about.
    kind: v.optional(nudgeKind),
    day: v.optional(v.number()),
    // On a `line_waiting` item: how many LINE suggestions ended unread, instead of saying that some wait.
    ended: v.optional(v.number()),
    // Unread news this item took the place of, oldest first, so an undo brings it back.
    replaced: v.optional(v.array(replyEvent)),
    assignmentEventId: v.optional(v.id("ticketAssignmentEvents")),
    intakeMembership: v.optional(v.id("projectIntakeStaff")), readAt: v.optional(v.number()),
    projectVisibilityVersion: v.number(), visibilityVersion: v.number(),
    // Pilot epoch and preference generation at insertion; the epoch is absent outside a pilot.
    pilotEpoch: v.optional(v.string()), preferenceGeneration: v.number(),
  }).index("by_recipient", ["projectId", "staffId"]).index("by_ticket", ["ticketId"])
    .index("by_recipient_read", ["projectId", "staffId", "readAt"]).index("by_notice", ["noticeId"])
    .index("by_report", ["projectId", "reportMonth"]).index("by_question", ["questionId"])
    // For the morning push of what came in the night.
    .index("by_staff_read", ["staffId", "readAt"]),
  customerInbox: defineTable({
    customerId: v.id("customers"), memberId: v.id("projectMembers"),
    projectId: v.id("projects"), ticketId: v.id("tickets"),
    // Absent means a status item, which alone carries `eventId` and `status`.
    kind: v.optional(v.union(v.literal("status"), v.literal("ask"), v.literal("reply"), v.literal("reminder"))),
    askId: v.optional(v.id("customerAsks")), eventId: v.optional(v.id("ticketEvents")),
    projectVisibilityVersion: v.number(), visibilityVersion: v.number(), status: v.optional(ticketStatus),
    restored: v.boolean(), readAt: v.optional(v.number()),
    /** When the first unread message this `reply` item stands for was written. Items from before 27 December 2026 have none. */
    newFrom: v.optional(v.number()),
    pilotEpoch: v.optional(v.string()), preferenceGeneration: v.optional(v.number()),
  }).index("by_member", ["memberId"]).index("by_ticket", ["ticketId"])
    .index("by_member_read", ["memberId", "readAt"])
    .index("by_member_ticket", ["memberId", "ticketId", "readAt"]),
  // Personal staff keys. The audience decides what a key opens.
  t3DoctorKeys: defineTable(v.union(
    v.object({ ...staffKeyFields, audience: v.literal(T3_DOCTOR_AUDIENCE), hostId: v.string(), releaseId: v.string(), combinationId: v.string() }),
    // `sessionId` is the key's own audit identity; it can never sign in.
    v.object({ ...staffKeyFields, audience: v.literal(T3_TICKET_AUDIENCE), permission: ticketKeyPermission, sessionId: v.id("sessionAdmissions") }),
  )).index("by_selector", ["selector"])
    .index("by_staff_created", ["staffId", "createdAt"])
    .index("by_staff_active", ["staffId", "generation", "epochTag", "revokedAt", "expiresAt"]),

  ...routingTables,
  ...shopTables,
  ...stepTables,
  ticketTags: defineTable({
    name: v.string(), normalizedName: v.string(), color: tagColor,
    createdBy: v.id("sessionAdmissions"), createdAt: v.number(),
  }).index("by_normalized_name", ["normalizedName"]),
  projects: defineTable({
    name: v.string(),
    inboxVisibilityVersion: v.optional(v.number()),
    // Immutable once created: it prefixes every Ticket reference in the Project.
    key: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    archivedAt: v.optional(v.number()),
  }).index("by_key", ["key"]),
  // Which customers may see and create Tickets in a Project. Staff need no row.
  projectMembers: defineTable({
    projectId: v.id("projects"),
    customerId: v.id("customers"),
    statusInboxEnabled: v.optional(v.boolean()),
    statusInboxGeneration: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_project", ["projectId", "customerId"])
    .index("by_customer", ["customerId"]),
  // Open Tickets of each person, for the Team view of Today (domain/staff_load.ts). No `staffId`: nobody's.
  staffLoad: defineTable({
    projectId: v.id("projects"), staffId: v.optional(v.string()), open: v.number(), oldest: v.optional(v.number()),
  }).index("by_project_staff", ["projectId", "staffId"]),
  tickets: defineTable({
    projectId: v.id("projects"),
    projectKey: v.string(),
    title: v.string(),
    description: v.string(),
    // For search: the title, description and last closing as cleaned words, and the pieces indexed from them.
    searchText: v.string(),
    searchPieces: v.optional(v.string()),
    status: ticketStatus,
    customerQueueGroup,
    // Absent: nobody chose, and it behaves like a problem.
    kind: v.optional(ticketKind),
    quote: v.optional(quoteValidator),
    // Set while a written price waits for an Owner: when it was written.
    okWaits: v.optional(v.number()),
    urgencyScore: v.optional(v.number()),
    // The place in the staff queue (shared/ticket-queue.ts). Absent only until the backfill reached the row.
    queueKey: v.optional(v.number()),
    // What Today reads by (`todayKeys` in shared/ticket-queue.ts). Rows from before get both from `ticket_queue:backfill`.
    todayLane: v.optional(v.union(v.literal("wrote"), v.literal("wroteFree"), v.literal("taken"), v.literal("free"),
      v.literal("priceWrote"), v.literal("priceWroteFree"), v.literal("price"), v.literal("priceFree"))),
    quietSince: v.optional(v.number()),
    // The day it will be ready: the start of one day in Bangkok (shared/planned-day.ts).
    plannedFor: v.optional(v.number()),
    // Reminders about that day already sent, so none is sent twice. Each holds the day it was sent for.
    nudged: v.optional(v.object({ before: v.optional(v.number()), on: v.optional(v.number()), asked: v.optional(v.number()),
      // When the team, and then the Owners, heard that nobody had taken it.
      untaken: v.optional(v.number()), untakenOwners: v.optional(v.number()) })),
    assignment: v.optional(assignment),
    assigneeStaffId: v.optional(v.string()),
    // The assignment event that began the current assignee's interval.
    assigneeEventId: v.optional(v.id("ticketAssignmentEvents")),
    routingClassification: v.optional(classification),
    tagIds: v.optional(v.array(v.id("ticketTags"))),
    ticketNumber: v.number(),
    media: v.array(mediaItemValidator),
    annotations: v.array(annotationValidator),
    version: v.number(),
    lifecycle: ticketLifecycle,
    archivedAt: v.optional(v.number()),
    purgeBlocked: v.optional(v.boolean()),
    inboxVisibilityVersion: v.optional(v.number()),
    // A step plan exists. Staff lists use it to load totals only for big Tickets.
    hasSteps: v.optional(v.boolean()),
    replyMediaKeys: v.optional(v.array(v.string())),
    latestReply: v.optional(latestReplyValidator),
    // Both absent when there is nothing to show.
    openAsks: v.optional(v.array(openAskValidator)),
    customerCheck: v.optional(customerCheckValidator),
    // Files sent on LINE that could not be put on the Ticket.
    filesMissed: v.optional(v.number()),
    // How many times it was opened again after it was resolved, so that lists need no read per row.
    cameBack: v.optional(v.number()),
    // Something was once written down as agreed in its LINE chat.
    agreed: v.optional(v.boolean()),
    // The customer's latest messages, answers and verdicts, also when nobody was alerted, for an assignment that is undone.
    customerNews: v.optional(v.array(v.object({ event: replyEvent, at: v.number() }))),
    // The customer it belongs to: the people of that business read it (docs/identity.md).
    // Absent: none, or not brought over yet, and then only its own person does.
    businessId: v.optional(v.id("businesses")),
    // Its own person: who it came from or is for. A Ticket can have a business and no person.
    ownerCustomerId: v.optional(v.id("customers")),
    // People who wrote on it, so they hear what comes next. Absent: at most its own person did.
    writers: v.optional(v.array(v.id("customers"))),
    // Who sent it, once its own person is or was somebody else. Its first words are theirs.
    senderId: v.optional(v.id("customers")),
    origin: actorRole,
    createdVia: v.optional(ticketCreatedVia),
    // How they told us, when a colleague wrote it down for them.
    toldVia: v.optional(toldVia),
    // When it was last resolved. A Ticket opened again keeps it, so it counts only while the status is done.
    doneAt: v.optional(v.number()),
    // The problem it shares with other Tickets of its Project. Staff only.
    sharedId: v.optional(v.id("sharedProblems")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_lifecycle_archive", ["lifecycle", "purgeBlocked", "archivedAt"])
    .index("by_planned", ["lifecycle", "plannedFor"])
    .index("by_untaken", ["lifecycle", "status", "assigneeStaffId", "createdAt"])
    .index("by_project_assignee_lane", ["projectId", "lifecycle", "assigneeStaffId", "status", "ticketNumber"])
    .index("by_project_assignee", ["projectId", "lifecycle", "assigneeStaffId", "ticketNumber"])
    .index("by_project_number", ["projectId", "ticketNumber"])
    .index("by_project_lane", ["projectId", "lifecycle", "status", "ticketNumber"])
    .index("by_owner_project_group", ["ownerCustomerId", "projectId", "lifecycle", "customerQueueGroup", "ticketNumber"])
    .index("by_owner_project", ["ownerCustomerId", "projectId", "lifecycle", "ticketNumber"])
    .index("by_owner_archived", ["ownerCustomerId", "projectId", "lifecycle", "archivedAt"])
    .index("by_business_project_group", ["businessId", "projectId", "lifecycle", "customerQueueGroup", "ticketNumber"])
    .index("by_business_project_lane", ["businessId", "projectId", "lifecycle", "status", "ticketNumber"])
    .index("by_business_project", ["businessId", "projectId", "lifecycle", "ticketNumber"])
    .index("by_business_done", ["businessId", "projectId", "lifecycle", "status", "doneAt"])
    .index("by_business_archived", ["businessId", "projectId", "lifecycle", "archivedAt"])
    // Finds what the backfill still has to bring over (convex/businesses.ts).
    .index("by_owner_business", ["ownerCustomerId", "businessId"])
    // The staff queue, highest queueKey first, and its filters (domain/staff_list.ts).
    .index("by_project_queue", ["projectId", "lifecycle", "queueKey"])
    .index("by_project_status_queue", ["projectId", "lifecycle", "status", "queueKey"])
    .index("by_project_assignee_queue", ["projectId", "lifecycle", "assigneeStaffId", "queueKey"])
    .index("by_business_queue", ["businessId", "projectId", "lifecycle", "queueKey"])
    .index("by_project_updated", ["projectId", "lifecycle", "updatedAt"])
    // The groups of Today (domain/today.ts).
    .index("by_project_lane_queue", ["projectId", "lifecycle", "todayLane", "queueKey"])
    .index("by_project_today", ["projectId", "lifecycle", "todayLane", "plannedFor", "queueKey"])
    // The prices that wait for an Owner, the longest waiting first.
    .index("by_project_ok_waits", ["projectId", "lifecycle", "okWaits"])
    .index("by_project_quiet", ["projectId", "lifecycle", "todayLane", "plannedFor", "quietSince"])
    .index("by_project_assignee_check", ["projectId", "lifecycle", "assigneeStaffId", "customerCheck", "doneAt"])
    .index("by_project_check", ["projectId", "lifecycle", "customerCheck", "doneAt"])
    .index("by_project_ticket", ["projectKey", "ticketNumber"])
    .index("by_shared", ["sharedId"])
    .index("by_project_lifecycle", ["projectId", "lifecycle", "ticketNumber"])
    .searchIndex("search_pieces", { searchField: "searchPieces", filterFields: ["projectId", "ownerCustomerId", "businessId", "lifecycle", "status", "assigneeStaffId"] }),
  // The Convex Auth user (the core's opaque userId). Exactly one principal kind:
  // a pending Google identity has no workspace access until it is bound.
  users: defineTable({
    kind: v.union(v.literal("pending"), v.literal("staff"), v.literal("customer"), v.literal("revoked")),
    staffId: v.optional(v.id("staff")),
    customerId: v.optional(v.id("customers")),
    googleSubject: v.optional(v.string()),
    googleEmail: v.optional(v.string()),
    googleEmailVerified: v.optional(v.boolean()),
    googleName: v.optional(v.string()),
    googleVerifiedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_google_subject", ["googleSubject"]),
  staff: defineTable({
    userId: v.id("users"),
    googleSubject: v.string(),
    email: v.string(),
    name: v.string(),
    role: staffRole,
    status: principalStatus,
    // Disable, replacement and re-enable advance the generation and validAfter.
    generation: v.number(),
    validAfter: v.number(),
    // Named pilot epoch this principal was enrolled or reconciled into.
    pilotEpoch: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"])
    .index("by_email", ["email"])
    .index("by_status_role", ["status", "role"]),
  customers: defineTable({
    userId: v.id("users"),
    // Normalized lowercase ASCII; the username component stores the same value.
    username: v.string(),
    displayName: v.string(),
    // The customer this person belongs to. Absent only until the backfill reached them.
    businessId: v.optional(v.id("businesses")),
    // While their Tickets follow them to another customer: when that last came further.
    movingSince: v.optional(v.number()),
    status: principalStatus,
    generation: v.number(),
    validAfter: v.number(),
    pilotEpoch: v.optional(v.string()),
    clerkManaged: v.optional(v.boolean()),
    // Saved recovery code digest, bound to customerId and generation.
    recoveryCodeDigest: v.optional(v.string()),
    recoveryCodeGeneration: v.optional(v.number()),
    recoveryCodeCreatedAt: v.optional(v.number()),
    credentialEpoch: v.optional(v.string()),
    recoveryEnrollmentRequired: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"])
    .index("by_username", ["username"])
    .index("by_business", ["businessId", "status"]),
  pilotRelease: defineTable({
    ticketDisposalDeadline: v.optional(v.number()),
    retention: v.optional(v.object({
      challengeHours: v.number(), invitationDays: v.number(), attemptDays: v.number(), auditDays: v.number(), inboxDays: v.number(),
    })),
    epoch: v.string(),
    manifestDigest: v.string(),
    previousEpoch: v.optional(v.string()),
    deploymentOrigin: v.string(),
    projectIds: v.array(v.id("projects")),
  }),
  customerRestoreCases: defineTable({
    epoch: v.string(),
    requestId: v.string(),
    customerId: v.id("customers"),
    userId: v.id("users"),
    generation: v.number(),
    evidenceRef: v.string(),
    verifierId: v.string(),
    reviewerId: v.optional(v.string()),
    expiresAt: v.number(),
    approvedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
  }).index("by_epoch_request", ["epoch", "requestId"])
    .index("by_epoch_customer", ["epoch", "customerId", "expiresAt"]),
  // Only a verified sign-in completion inserts a row, in the same mutation that
  // minted the Convex Auth session. Protected handlers require a live match.
  sessionAdmissions: defineTable({
    authSessionId: v.string(),
    userId: v.id("users"),
    principal: v.union(v.literal("pending"), v.literal("staff"), v.literal("customer")),
    staffId: v.optional(v.id("staff")),
    customerId: v.optional(v.id("customers")),
    generation: v.number(),
    // "key" rows belong to a Ticket key and "line" rows to somebody in a LINE chat: `authSessionId` is not a session, so no browser can use one.
    method: v.union(v.literal("google"), v.literal("password"), v.literal("clerk"), v.literal("key"), v.literal("line")),
    // Named pilot epoch the session was admitted under; absent outside a pilot.
    pilotEpoch: v.optional(v.string()),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
  }).index("by_auth_session", ["authSessionId"])
    .index("by_user", ["userId", "createdAt"]),
  googleFlows: defineTable({
    stateDigest: v.string(),
    startedAt: v.number(),
    consumedAt: v.optional(v.number()),
    pilotEpoch: v.optional(v.string()),
  }).index("by_state", ["stateDigest"])
    .index("by_started", ["startedAt"]),
  staffInvitations: defineTable({
    email: v.string(),
    role: staffRole,
    secretDigest: v.string(),
    status: invitationStatus,
    expiresAt: v.number(),
    createdByStaffId: v.id("staff"),
    redeemedByStaffId: v.optional(v.id("staff")),
    pilotEpoch: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_secret", ["secretDigest"])
    .index("by_status", ["status", "createdAt"])
    .index("by_expiry", ["expiresAt"]),
  projectInvitations: defineTable({
    eligibilityConfirmed: v.optional(v.literal(true)),
    // Who the Owner made the link for. Only the Owner's list shows it.
    label: v.optional(v.string()),
    // Whose people the link adds to. Without one, whoever uses it becomes a customer of their own.
    businessId: v.optional(v.id("businesses")),
    projectId: v.id("projects"),
    secretDigest: v.string(),
    status: invitationStatus,
    expiresAt: v.number(),
    createdByStaffId: v.id("staff"),
    redeemedByCustomerId: v.optional(v.id("customers")),
    pilotEpoch: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_secret", ["secretDigest"])
    .index("by_project", ["projectId", "status", "createdAt"])
    .index("by_expiry", ["expiresAt"]),
  // Fresh single-use proof for sensitive actions and staff mailbox confirmation.
  identityChallenges: defineTable({
    admissionId: v.id("sessionAdmissions"),
    purpose: v.string(),
    intentDigest: v.string(),
    codeDigest: v.string(),
    failedAttempts: v.number(),
    expiresAt: v.number(),
    consumedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_admission", ["admissionId", "purpose", "createdAt"])
    .index("by_created", ["createdAt"]),
  // Local test identity sender only; refused outside the disposable backend.
  identityOutbox: defineTable({
    to: v.string(),
    purpose: v.string(),
    code: v.string(),
    createdAt: v.number(),
  }).index("by_to", ["to", "createdAt"]),
  identityAudit: defineTable({
    action: v.string(),
    actorStaffId: v.optional(v.id("staff")),
    staffId: v.optional(v.id("staff")),
    customerId: v.optional(v.id("customers")),
    detail: v.optional(v.string()),
    restoreCaseId: v.optional(v.id("customerRestoreCases")),
    previousUserId: v.optional(v.id("users")),
    replacementUserId: v.optional(v.id("users")),
    createdAt: v.number(),
  }).index("by_created", ["createdAt"]),
  // Attempt budgets for recovery, invitations and action proof.
  identityAttempts: defineTable({
    key: v.string(),
    attempts: v.number(),
    firstAttemptAt: v.number(),
    lockedUntil: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]).index("by_updated", ["updatedAt"]),
  ticketTotals: defineTable({
    projectId: v.id("projects"),
    status: ticketStatus,
    // A change picks one shard at random, so busy Projects do not fight over one row. Readers sum them.
    shard: v.number(),
    count: v.number(),
  }).index("by_project_status_shard", ["projectId", "status", "shard"]),
  ticketCounters: defineTable({
    name: v.string(),
    nextNumber: v.number(),
    updatedAt: v.number(),
  }).index("by_name", ["name"]),
  ticketMessages: defineTable({
    ticketId: v.id("tickets"),
    role: actorRole,
    authorSessionId: v.id("sessionAdmissions"),
    staffId: v.optional(v.id("staff")),
    customerId: v.optional(v.id("customers")),
    body: v.string(),
    requestId: v.string(),
    inReplyTo: v.optional(v.id("ticketMessages")),
    // On every staff message, never on a customer's.
    requestReply: v.optional(v.boolean()),
    answerVersion: v.optional(v.number()),
    answerRequest: v.optional(v.union(v.id("ticketMessages"), v.null())),
    /** A customer's files that found a new question when they arrived. They do not answer it. */
    late: v.optional(v.literal(true)),
    link: v.optional(messageLinkValidator),
    evidence: v.optional(messageEvidenceValidator),
    askId: v.optional(v.id("customerAsks")),
    // Keys into the Ticket's own `media` ledger, hydrated on read.
    mediaKeys: v.optional(v.array(v.string())),
    uploadIntentId: v.optional(v.id("uploadIntents")),
  }).index("by_ticket", ["ticketId"])
    .index("by_ticket_role_request_reply", ["ticketId", "role", "requestReply"])
    .index("by_ticket_request", ["ticketId", "requestId"]),
  ticketEvents: defineTable({
    ticketId: v.id("tickets"),
    action: ticketEventAction,
    before: v.optional(ticketStateValidator),
    after: v.optional(ticketStateValidator),
    sessionId: v.id("sessionAdmissions"),
    createdVia: v.optional(ticketCreatedVia),
    actorRole: actorRole,
    actorCustomerId: v.optional(v.id("customers")),
    actorStaffId: v.optional(v.id("staff")),
    sourceEventId: v.optional(v.id("ticketEvents")),
    // Why the planned day moved. The customer reads it.
    reason: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_ticket", ["ticketId", "createdAt"]),
  annotationEvents: defineTable({
    ticketId: v.id("tickets"),
    ticketEventId: v.optional(v.id("ticketEvents")),
    annotationId: v.string(),
    action: annotationEventAction,
    before: v.optional(annotationValidator),
    after: v.optional(annotationValidator),
    sessionId: v.id("sessionAdmissions"),
    actorRole: actorRole,
    actorCustomerId: v.optional(v.id("customers")),
    actorStaffId: v.optional(v.id("staff")),
    createdAt: v.number(),
  })
    .index("by_ticket", ["ticketId", "createdAt"])
    .index("by_annotation", ["ticketId", "annotationId", "createdAt"]),
  ticketRequests: defineTable({
    operation: v.string(),
    requestId: v.string(),
    actorRole,
    actorCustomerId: v.optional(v.id("customers")),
    actorStaffId: v.optional(v.id("staff")),
    projectId: v.id("projects"),
    digestVersion: v.number(),
    inputDigest: v.string(),
    outcome: v.union(v.literal("committed"), v.literal("unavailable")),
    ticketId: v.optional(v.id("tickets")),
    jobId: v.optional(v.id("mediaJobs")),
    eventId: v.optional(v.id("ticketEvents")),
    version: v.number(),
    createdAt: v.number(),
  }).index("by_operation_request", ["operation", "requestId"])
    .index("by_ticket", ["ticketId"]),
  // One row per file name, written before the file is sent, so nothing in R2 is without an owner.
  mediaAssets: defineTable({
    key: v.string(),
    intentId: v.id("uploadIntents"),
    ticketId: v.optional(v.id("tickets")),
    lifecycle: v.union(v.literal("pending"), v.literal("attached"), v.literal("deleting"), v.literal("deleted")),
    jobId: v.optional(v.id("mediaJobs")),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"])
    .index("by_intent", ["intentId", "lifecycle"])
    .index("by_ticket", ["ticketId", "lifecycle"]),
  mediaJobs: defineTable({
    kind: mediaJobKind,
    resourceScope: v.string(),
    intentId: v.optional(v.id("uploadIntents")),
    ticketId: v.optional(v.id("tickets")),
    keys: v.array(v.string()),
    completedKeys: v.array(v.string()),
    phase: v.union(v.literal("delete_media"), v.literal("delete_ticket"), v.literal("delete_events"), v.literal("complete")),
    state: mediaJobState,
    attempt: v.number(),
    maxAttempts: v.number(),
    leaseId: v.optional(v.string()),
    leaseStartedAt: v.optional(v.number()),
    leaseExpiresAt: v.optional(v.number()),
    availableAt: v.number(),
    lastOutcome: v.optional(v.union(v.literal("deleted"), v.literal("absent_verified"), v.literal("failed_retryable"), v.literal("failed_permanent"), v.literal("unknown"), v.literal("not_configured"), v.literal("ownership_conflict"))),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_scope", ["resourceScope", "state"])
    .index("by_available", ["state", "availableAt"])
    .index("by_lease", ["state", "leaseExpiresAt"])
    .index("by_kind_state", ["kind", "state", "createdAt"])
    .index("by_state_created", ["state", "createdAt"]),
  mediaJobCounters: defineTable({
    key: v.string(),
    count: v.number(),
  }).index("by_key", ["key"]),
  // A hosted page published from a Ticket. `files` is the durable ownership record
  // of every file this row stored: in Convex File Storage, or in R2 (`folder`).
  ticketPages: defineTable({
    ticketId: v.id("tickets"),
    projectId: v.id("projects"),
    requestId: v.string(),
    actorRole,
    actorCustomerId: v.optional(v.id("customers")),
    actorStaffId: v.optional(v.id("staff")),
    sessionId: v.id("sessionAdmissions"),
    // Who opens it. Only a page anyone with the link may open has a share key; that is the absent value.
    audience: v.optional(v.union(v.literal("staff"), v.literal("customer"))),
    // Drawn from one content file (docs/page-templates.md). Absent: an HTML page.
    template: v.optional(v.string()),
    title: v.optional(pageTitle),
    // Its first picture as a data address of about 2 KB, for the message that shares it.
    preview: v.optional(v.string()),
    // It shows a price, so staff are asked to look twice before anybody with the link can open it.
    priced: v.optional(v.literal(true)),
    // Its first pictures, by path, which a LINE group may see when it is shared; and that staff left them out.
    pictures: v.optional(v.array(v.string())), noPictures: v.optional(v.literal(true)),
    // Where the page Worker finds the files (docs/page-files.md).
    folder: v.string(),
    // An action is removing the folder until then, so the page cannot be sent again now.
    clearingUntil: v.optional(v.number()),
    // A new version of that page. Once stored, the two change files: the page keeps its id, its readers and its link,
    // and this row ends with the old files, so the usual cleanup removes them.
    replaces: v.optional(v.id("ticketPages")),
    inputDigest: v.string(),
    entryPath: v.string(),
    manifest: v.array(pageManifestEntry),
    // What the page Worker confirmed. A page is complete when these are the files of the manifest.
    files: v.array(v.object({ path: v.string(), size: v.number(), sha256: v.string() })),
    totalBytes: v.number(),
    state: v.union(v.literal("staging"), v.literal("published"), v.literal("revoked"), v.literal("abandoned")),
    shareKey: v.optional(v.string()),
    expiresAt: v.number(),
    // Set while the files await the gated reclaim sweep.
    reclaimAfter: v.optional(v.number()),
    publishedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_request", ["requestId"])
    // For the pages a ready answer in LINE may link to.
    .index("by_project", ["projectId", "state"])
    .index("by_share_key", ["shareKey"])
    .index("by_ticket", ["ticketId", "state", "createdAt"])
    .index("by_ticket_kind", ["ticketId", "state", "template", "audience", "createdAt"])
    .index("by_state_expires", ["state", "expiresAt"])
    .index("by_reclaim", ["reclaimAfter"]),
  uploadIntents: defineTable({
    sessionId: v.id("sessionAdmissions"),
    secret: v.string(),
    idempotencyKey: v.string(),
    files: v.array(mediaItemValidator),
    status: uploadIntentStatus,
    ticketId: v.optional(v.id("tickets")),
    actorRole: actorRole,
    actorCustomerId: v.optional(v.id("customers")),
    actorStaffId: v.optional(v.id("staff")),
    createdAt: v.number(),
    expiresAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_actor", ["actorRole", "actorCustomerId", "actorStaffId", "createdAt"])
    .index("by_idempotency", ["actorRole", "actorCustomerId", "actorStaffId", "idempotencyKey"])
    .index("by_expires_at", ["status", "expiresAt"]),
});
