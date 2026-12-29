/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as adapters_line from "../adapters/line.js";
import type * as adapters_line_ai_provider from "../adapters/line_ai_provider.js";
import type * as adapters_line_attachment from "../adapters/line_attachment.js";
import type * as adapters_line_pdf from "../adapters/line_pdf.js";
import type * as adapters_storage from "../adapters/storage.js";
import type * as agent from "../agent.js";
import type * as agreement_schema from "../agreement_schema.js";
import type * as agreements from "../agreements.js";
import type * as annotation_state from "../annotation_state.js";
import type * as annotations from "../annotations.js";
import type * as ask_schema from "../ask_schema.js";
import type * as asks from "../asks.js";
import type * as auth from "../auth.js";
import type * as authz from "../authz.js";
import type * as chat_picture_actions from "../chat_picture_actions.js";
import type * as chat_picture_schema from "../chat_picture_schema.js";
import type * as chat_pictures from "../chat_pictures.js";
import type * as clerk_profile from "../clerk_profile.js";
import type * as closing_schema from "../closing_schema.js";
import type * as closings from "../closings.js";
import type * as conversations from "../conversations.js";
import type * as crons from "../crons.js";
import type * as customer_report_schema from "../customer_report_schema.js";
import type * as customer_reports from "../customer_reports.js";
import type * as domain_agent from "../domain/agent.js";
import type * as domain_agreements from "../domain/agreements.js";
import type * as domain_ask_hooks from "../domain/ask_hooks.js";
import type * as domain_asks from "../domain/asks.js";
import type * as domain_chat_pictures from "../domain/chat_pictures.js";
import type * as domain_closings from "../domain/closings.js";
import type * as domain_conversation from "../domain/conversation.js";
import type * as domain_customer_reports from "../domain/customer_reports.js";
import type * as domain_identity from "../domain/identity.js";
import type * as domain_inbox from "../domain/inbox.js";
import type * as domain_key_audit from "../domain/key_audit.js";
import type * as domain_line from "../domain/line.js";
import type * as domain_line_act from "../domain/line_act.js";
import type * as domain_line_ai_intake from "../domain/line_ai_intake.js";
import type * as domain_line_ai_review from "../domain/line_ai_review.js";
import type * as domain_line_ai_settings from "../domain/line_ai_settings.js";
import type * as domain_line_capture from "../domain/line_capture.js";
import type * as domain_line_chat_name from "../domain/line_chat_name.js";
import type * as domain_line_compose from "../domain/line_compose.js";
import type * as domain_line_draft from "../domain/line_draft.js";
import type * as domain_line_files from "../domain/line_files.js";
import type * as domain_line_media from "../domain/line_media.js";
import type * as domain_line_media_match from "../domain/line_media_match.js";
import type * as domain_line_media_retire from "../domain/line_media_retire.js";
import type * as domain_line_media_staff from "../domain/line_media_staff.js";
import type * as domain_line_media_staging from "../domain/line_media_staging.js";
import type * as domain_line_media_writes from "../domain/line_media_writes.js";
import type * as domain_line_mode from "../domain/line_mode.js";
import type * as domain_line_news from "../domain/line_news.js";
import type * as domain_line_notice_promise from "../domain/line_notice_promise.js";
import type * as domain_line_notices from "../domain/line_notices.js";
import type * as domain_line_people from "../domain/line_people.js";
import type * as domain_line_ready from "../domain/line_ready.js";
import type * as domain_line_ready_page from "../domain/line_ready_page.js";
import type * as domain_line_sent from "../domain/line_sent.js";
import type * as domain_line_story from "../domain/line_story.js";
import type * as domain_line_suggestions from "../domain/line_suggestions.js";
import type * as domain_line_talk from "../domain/line_talk.js";
import type * as domain_line_work from "../domain/line_work.js";
import type * as domain_media from "../domain/media.js";
import type * as domain_media_files from "../domain/media_files.js";
import type * as domain_media_jobs from "../domain/media_jobs.js";
import type * as domain_news from "../domain/news.js";
import type * as domain_operation from "../domain/operation.js";
import type * as domain_operations from "../domain/operations.js";
import type * as domain_page_files from "../domain/page_files.js";
import type * as domain_page_share from "../domain/page_share.js";
import type * as domain_pages from "../domain/pages.js";
import type * as domain_planned from "../domain/planned.js";
import type * as domain_projects from "../domain/projects.js";
import type * as domain_push from "../domain/push.js";
import type * as domain_read_once from "../domain/read_once.js";
import type * as domain_reads from "../domain/reads.js";
import type * as domain_requests from "../domain/requests.js";
import type * as domain_routing_identity from "../domain/routing_identity.js";
import type * as domain_routing_policy from "../domain/routing_policy.js";
import type * as domain_routing_suggestions from "../domain/routing_suggestions.js";
import type * as domain_shop_progress from "../domain/shop_progress.js";
import type * as domain_shop_rewards from "../domain/shop_rewards.js";
import type * as domain_shop_store from "../domain/shop_store.js";
import type * as domain_shop_tokens from "../domain/shop_tokens.js";
import type * as domain_staff_inbox from "../domain/staff_inbox.js";
import type * as domain_step_summary from "../domain/step_summary.js";
import type * as domain_steps from "../domain/steps.js";
import type * as domain_t3_keys from "../domain/t3_keys.js";
import type * as domain_tags from "../domain/tags.js";
import type * as domain_ticket_assignment from "../domain/ticket_assignment.js";
import type * as domain_ticket_search from "../domain/ticket_search.js";
import type * as domain_tickets from "../domain/tickets.js";
import type * as domain_turn from "../domain/turn.js";
import type * as domain_versions from "../domain/versions.js";
import type * as domain_worker_host from "../domain/worker_host.js";
import type * as functions from "../functions.js";
import type * as http from "../http.js";
import type * as identity from "../identity.js";
import type * as identity_recovery_access from "../identity_recovery_access.js";
import type * as identity_restore from "../identity_restore.js";
import type * as identity_rules from "../identity_rules.js";
import type * as identity_staff_recovery from "../identity_staff_recovery.js";
import type * as image_transfer from "../image_transfer.js";
import type * as inbox from "../inbox.js";
import type * as line from "../line.js";
import type * as line_ai_delivery from "../line_ai_delivery.js";
import type * as line_ai_processing from "../line_ai_processing.js";
import type * as line_ai_provider_schema from "../line_ai_provider_schema.js";
import type * as line_ai_retention from "../line_ai_retention.js";
import type * as line_ai_review_schema from "../line_ai_review_schema.js";
import type * as line_ai_reviews from "../line_ai_reviews.js";
import type * as line_ai_settings from "../line_ai_settings.js";
import type * as line_capture from "../line_capture.js";
import type * as line_capture_fixture from "../line_capture_fixture.js";
import type * as line_capture_media from "../line_capture_media.js";
import type * as line_capture_media_fetch from "../line_capture_media_fetch.js";
import type * as line_capture_media_http from "../line_capture_media_http.js";
import type * as line_capture_media_schema from "../line_capture_media_schema.js";
import type * as line_capture_schema from "../line_capture_schema.js";
import type * as line_crypto from "../line_crypto.js";
import type * as line_drafts from "../line_drafts.js";
import type * as line_file_actions from "../line_file_actions.js";
import type * as line_files from "../line_files.js";
import type * as line_jobs from "../line_jobs.js";
import type * as line_local from "../line_local.js";
import type * as line_new_issue_schema from "../line_new_issue_schema.js";
import type * as line_news from "../line_news.js";
import type * as line_news_schema from "../line_news_schema.js";
import type * as line_notice_schema from "../line_notice_schema.js";
import type * as line_notices from "../line_notices.js";
import type * as line_ready from "../line_ready.js";
import type * as line_ready_schema from "../line_ready_schema.js";
import type * as line_schema from "../line_schema.js";
import type * as line_story_schema from "../line_story_schema.js";
import type * as line_talk from "../line_talk.js";
import type * as line_webhook from "../line_webhook.js";
import type * as line_work from "../line_work.js";
import type * as local_fixtures from "../local_fixtures.js";
import type * as local_identity from "../local_identity.js";
import type * as local_smoke from "../local_smoke.js";
import type * as login_guard from "../login_guard.js";
import type * as mcp_protocol from "../mcp_protocol.js";
import type * as media_job_actions from "../media_job_actions.js";
import type * as media_views from "../media_views.js";
import type * as news from "../news.js";
import type * as page_drawing from "../page_drawing.js";
import type * as page_files from "../page_files.js";
import type * as page_http from "../page_http.js";
import type * as page_image_actions from "../page_image_actions.js";
import type * as pages from "../pages.js";
import type * as pilot_access from "../pilot_access.js";
import type * as pilot_release from "../pilot_release.js";
import type * as pilot_retention from "../pilot_retention.js";
import type * as planned from "../planned.js";
import type * as projects from "../projects.js";
import type * as push from "../push.js";
import type * as push_actions from "../push_actions.js";
import type * as push_schema from "../push_schema.js";
import type * as retention from "../retention.js";
import type * as routing_schema from "../routing_schema.js";
import type * as seed from "../seed.js";
import type * as session_auth from "../session_auth.js";
import type * as shop from "../shop.js";
import type * as shop_schema from "../shop_schema.js";
import type * as shop_store from "../shop_store.js";
import type * as staff_inbox from "../staff_inbox.js";
import type * as steps from "../steps.js";
import type * as steps_schema from "../steps_schema.js";
import type * as t3_config from "../t3_config.js";
import type * as t3_doctor from "../t3_doctor.js";
import type * as t3_identity from "../t3_identity.js";
import type * as t3_keys from "../t3_keys.js";
import type * as tag_rules from "../tag_rules.js";
import type * as ticket_key_http from "../ticket_key_http.js";
import type * as ticket_keys from "../ticket_keys.js";
import type * as ticket_requests from "../ticket_requests.js";
import type * as ticket_routing from "../ticket_routing.js";
import type * as ticket_search from "../ticket_search.js";
import type * as tickets from "../tickets.js";
import type * as uploads from "../uploads.js";
import type * as version_schema from "../version_schema.js";
import type * as versions from "../versions.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "adapters/line": typeof adapters_line;
  "adapters/line_ai_provider": typeof adapters_line_ai_provider;
  "adapters/line_attachment": typeof adapters_line_attachment;
  "adapters/line_pdf": typeof adapters_line_pdf;
  "adapters/storage": typeof adapters_storage;
  agent: typeof agent;
  agreement_schema: typeof agreement_schema;
  agreements: typeof agreements;
  annotation_state: typeof annotation_state;
  annotations: typeof annotations;
  ask_schema: typeof ask_schema;
  asks: typeof asks;
  auth: typeof auth;
  authz: typeof authz;
  chat_picture_actions: typeof chat_picture_actions;
  chat_picture_schema: typeof chat_picture_schema;
  chat_pictures: typeof chat_pictures;
  clerk_profile: typeof clerk_profile;
  closing_schema: typeof closing_schema;
  closings: typeof closings;
  conversations: typeof conversations;
  crons: typeof crons;
  customer_report_schema: typeof customer_report_schema;
  customer_reports: typeof customer_reports;
  "domain/agent": typeof domain_agent;
  "domain/agreements": typeof domain_agreements;
  "domain/ask_hooks": typeof domain_ask_hooks;
  "domain/asks": typeof domain_asks;
  "domain/chat_pictures": typeof domain_chat_pictures;
  "domain/closings": typeof domain_closings;
  "domain/conversation": typeof domain_conversation;
  "domain/customer_reports": typeof domain_customer_reports;
  "domain/identity": typeof domain_identity;
  "domain/inbox": typeof domain_inbox;
  "domain/key_audit": typeof domain_key_audit;
  "domain/line": typeof domain_line;
  "domain/line_act": typeof domain_line_act;
  "domain/line_ai_intake": typeof domain_line_ai_intake;
  "domain/line_ai_review": typeof domain_line_ai_review;
  "domain/line_ai_settings": typeof domain_line_ai_settings;
  "domain/line_capture": typeof domain_line_capture;
  "domain/line_chat_name": typeof domain_line_chat_name;
  "domain/line_compose": typeof domain_line_compose;
  "domain/line_draft": typeof domain_line_draft;
  "domain/line_files": typeof domain_line_files;
  "domain/line_media": typeof domain_line_media;
  "domain/line_media_match": typeof domain_line_media_match;
  "domain/line_media_retire": typeof domain_line_media_retire;
  "domain/line_media_staff": typeof domain_line_media_staff;
  "domain/line_media_staging": typeof domain_line_media_staging;
  "domain/line_media_writes": typeof domain_line_media_writes;
  "domain/line_mode": typeof domain_line_mode;
  "domain/line_news": typeof domain_line_news;
  "domain/line_notice_promise": typeof domain_line_notice_promise;
  "domain/line_notices": typeof domain_line_notices;
  "domain/line_people": typeof domain_line_people;
  "domain/line_ready": typeof domain_line_ready;
  "domain/line_ready_page": typeof domain_line_ready_page;
  "domain/line_sent": typeof domain_line_sent;
  "domain/line_story": typeof domain_line_story;
  "domain/line_suggestions": typeof domain_line_suggestions;
  "domain/line_talk": typeof domain_line_talk;
  "domain/line_work": typeof domain_line_work;
  "domain/media": typeof domain_media;
  "domain/media_files": typeof domain_media_files;
  "domain/media_jobs": typeof domain_media_jobs;
  "domain/news": typeof domain_news;
  "domain/operation": typeof domain_operation;
  "domain/operations": typeof domain_operations;
  "domain/page_files": typeof domain_page_files;
  "domain/page_share": typeof domain_page_share;
  "domain/pages": typeof domain_pages;
  "domain/planned": typeof domain_planned;
  "domain/projects": typeof domain_projects;
  "domain/push": typeof domain_push;
  "domain/read_once": typeof domain_read_once;
  "domain/reads": typeof domain_reads;
  "domain/requests": typeof domain_requests;
  "domain/routing_identity": typeof domain_routing_identity;
  "domain/routing_policy": typeof domain_routing_policy;
  "domain/routing_suggestions": typeof domain_routing_suggestions;
  "domain/shop_progress": typeof domain_shop_progress;
  "domain/shop_rewards": typeof domain_shop_rewards;
  "domain/shop_store": typeof domain_shop_store;
  "domain/shop_tokens": typeof domain_shop_tokens;
  "domain/staff_inbox": typeof domain_staff_inbox;
  "domain/step_summary": typeof domain_step_summary;
  "domain/steps": typeof domain_steps;
  "domain/t3_keys": typeof domain_t3_keys;
  "domain/tags": typeof domain_tags;
  "domain/ticket_assignment": typeof domain_ticket_assignment;
  "domain/ticket_search": typeof domain_ticket_search;
  "domain/tickets": typeof domain_tickets;
  "domain/turn": typeof domain_turn;
  "domain/versions": typeof domain_versions;
  "domain/worker_host": typeof domain_worker_host;
  functions: typeof functions;
  http: typeof http;
  identity: typeof identity;
  identity_recovery_access: typeof identity_recovery_access;
  identity_restore: typeof identity_restore;
  identity_rules: typeof identity_rules;
  identity_staff_recovery: typeof identity_staff_recovery;
  image_transfer: typeof image_transfer;
  inbox: typeof inbox;
  line: typeof line;
  line_ai_delivery: typeof line_ai_delivery;
  line_ai_processing: typeof line_ai_processing;
  line_ai_provider_schema: typeof line_ai_provider_schema;
  line_ai_retention: typeof line_ai_retention;
  line_ai_review_schema: typeof line_ai_review_schema;
  line_ai_reviews: typeof line_ai_reviews;
  line_ai_settings: typeof line_ai_settings;
  line_capture: typeof line_capture;
  line_capture_fixture: typeof line_capture_fixture;
  line_capture_media: typeof line_capture_media;
  line_capture_media_fetch: typeof line_capture_media_fetch;
  line_capture_media_http: typeof line_capture_media_http;
  line_capture_media_schema: typeof line_capture_media_schema;
  line_capture_schema: typeof line_capture_schema;
  line_crypto: typeof line_crypto;
  line_drafts: typeof line_drafts;
  line_file_actions: typeof line_file_actions;
  line_files: typeof line_files;
  line_jobs: typeof line_jobs;
  line_local: typeof line_local;
  line_new_issue_schema: typeof line_new_issue_schema;
  line_news: typeof line_news;
  line_news_schema: typeof line_news_schema;
  line_notice_schema: typeof line_notice_schema;
  line_notices: typeof line_notices;
  line_ready: typeof line_ready;
  line_ready_schema: typeof line_ready_schema;
  line_schema: typeof line_schema;
  line_story_schema: typeof line_story_schema;
  line_talk: typeof line_talk;
  line_webhook: typeof line_webhook;
  line_work: typeof line_work;
  local_fixtures: typeof local_fixtures;
  local_identity: typeof local_identity;
  local_smoke: typeof local_smoke;
  login_guard: typeof login_guard;
  mcp_protocol: typeof mcp_protocol;
  media_job_actions: typeof media_job_actions;
  media_views: typeof media_views;
  news: typeof news;
  page_drawing: typeof page_drawing;
  page_files: typeof page_files;
  page_http: typeof page_http;
  page_image_actions: typeof page_image_actions;
  pages: typeof pages;
  pilot_access: typeof pilot_access;
  pilot_release: typeof pilot_release;
  pilot_retention: typeof pilot_retention;
  planned: typeof planned;
  projects: typeof projects;
  push: typeof push;
  push_actions: typeof push_actions;
  push_schema: typeof push_schema;
  retention: typeof retention;
  routing_schema: typeof routing_schema;
  seed: typeof seed;
  session_auth: typeof session_auth;
  shop: typeof shop;
  shop_schema: typeof shop_schema;
  shop_store: typeof shop_store;
  staff_inbox: typeof staff_inbox;
  steps: typeof steps;
  steps_schema: typeof steps_schema;
  t3_config: typeof t3_config;
  t3_doctor: typeof t3_doctor;
  t3_identity: typeof t3_identity;
  t3_keys: typeof t3_keys;
  tag_rules: typeof tag_rules;
  ticket_key_http: typeof ticket_key_http;
  ticket_keys: typeof ticket_keys;
  ticket_requests: typeof ticket_requests;
  ticket_routing: typeof ticket_routing;
  ticket_search: typeof ticket_search;
  tickets: typeof tickets;
  uploads: typeof uploads;
  version_schema: typeof version_schema;
  versions: typeof versions;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPassword: import("@convex-dev/auth/components/password/_generated/component.js").ComponentApi<"authPassword">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
  authClerk: import("@convex-dev/auth/components/oauth/_generated/component.js").ComponentApi<"authClerk">;
};
