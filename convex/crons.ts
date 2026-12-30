import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval("recover media jobs", { minutes: 1 }, internal.retention.recover);
// Provider execution, recovery and purge claims check MEDIA_CLEANUP_ENABLED.
// Expiry only records intent and reservations while disabled.
crons.interval("expire abandoned uploads", { minutes: 5 }, internal.retention.expireIntents);
crons.interval("claim archived Tickets", { hours: 1 }, internal.retention.claimPurges);

// Expiry only records abandoned page uploads; reclaim removes the files of pages
// that ended and is gated by MEDIA_CLEANUP_ENABLED.
crons.interval("expire page uploads", { minutes: 5 }, internal.pages.expireStaging);
crons.interval("reclaim page storage", { minutes: 5 }, internal.pages.reclaim);
crons.interval("expire approved pilot records", { hours: 1 }, internal.pilot_retention.expire);
crons.interval("expire LINE assistant records", { minutes: 5 }, internal.line_ai_retention.expire);
crons.interval("expire manual LINE intake", { minutes: 5 }, internal.line_capture.cleanup, {});
crons.interval("recover LINE capture media", { minutes: 1 }, internal.line_capture_media.recoverStaging, {});
crons.interval("expire LINE capture media", { minutes: 5 }, internal.line_capture_media.expireMedia, {});
// Gated by MEDIA_CLEANUP_ENABLED.
crons.interval("remove LINE capture files", { minutes: 5 }, internal.line_capture_media.reclaim, {});
crons.interval("expire LINE intake", { minutes: 5 }, internal.line_webhook.cleanupExpiredAiIntake, {});
crons.interval("recover LINE analysis", { minutes: 1 }, internal.line_ai_processing.recover);
crons.interval("recover LINE replies", { minutes: 1 }, internal.line_ai_delivery.recover);
crons.interval("recover LINE news", { minutes: 1 }, internal.line_news.recover);
crons.interval("expire LINE news", { hours: 1 }, internal.line_news.expire);
crons.interval("remove empty shared problems", { hours: 1 }, internal.same.expire);
crons.interval("expire unused chat pictures", { hours: 1 }, internal.chat_pictures.expire);
// Sends from 9:00 in Bangkok, and writes down what it sent.
crons.hourly("remind about planned days", { minuteUTC: 0 }, internal.planned.remind, {});
// 8:00 in Bangkok: what came in the night and still matters.
crons.daily("push what came in the night", { hourUTC: 1, minuteUTC: 0 }, internal.push.morning, {});
// 9:00 in Bangkok. Writes drafts from the first workday of a month through the 7th.
crons.daily("write monthly reports", { hourUTC: 2, minuteUTC: 0 }, internal.customer_reports.monthly, {});

export default crons;
