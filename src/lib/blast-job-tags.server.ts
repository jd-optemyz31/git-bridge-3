// Blast Analyzer — bulk reply-tag lookup stage. Server-only.
// Loads every contact carrying the reply tag in pages of 100 (one CRM call
// per 100 contacts) instead of one call per workflow contact.

import { contactHasTag, contactId, extractContacts } from "./blast-helpers.server";
import { highLevelRequest, type HlClient } from "./blast-highlevel.server";
import {
  MAX_TAG_PAGES,
  STEP_BUDGET_MS,
  TAG_PAGES_PER_STEP,
  describeApiError,
  type BlastJobInput,
  type BlastJobState,
  type JobLog,
} from "./blast-job-shared.server";

// The CRM stores tags in lowercase, so the search value is lowercased.
// Variants are tried in order until one returns contacts.
const TAG_FILTER_VARIANTS = [
  (tag: string) => ({ field: "tags", operator: "eq", value: tag.toLowerCase() }),
  (tag: string) => ({ field: "tags", operator: "contains", value: [tag.toLowerCase()] }),
  (tag: string) => ({ field: "tags", operator: "contains", value: tag.toLowerCase() }),
  (tag: string) => ({ field: "tags", operator: "eq", value: tag }),
];

export async function collectTaggedContacts(
  client: HlClient,
  token: string,
  input: BlastJobInput,
  state: BlastJobState,
  log: JobLog,
) {
  const tag = (input.replyTag || "").trim();
  const startedAt = Date.now();
  const fallback = (why: string) => {
    log("warn", `${why} Falling back to checking each contact's tags individually (slower).`);
    state.tagMode = "per-contact";
    state.taggedIds = [];
    state.stage = "conversations";
  };
  if (state.tagPage === undefined) log("info", `Loading all contacts tagged "${tag}" in bulk…`);
  const ids = new Set(state.taggedIds || []);
  for (let i = 0; i < TAG_PAGES_PER_STEP + TAG_FILTER_VARIANTS.length; i++) {
    if (i > 0 && Date.now() - startedAt > STEP_BUDGET_MS) break;
    const page = (state.tagPage || 0) + 1;
    const variant = state.tagVariant || 0;
    const filter = TAG_FILTER_VARIANTS[variant]!(tag);
    const hasNextVariant = variant + 1 < TAG_FILTER_VARIANTS.length;
    let payload: any;
    try {
      payload = await highLevelRequest(client, {
        method: "POST",
        endpointPath: "/contacts/search",
        token,
        body: { locationId: client.locationId, page, pageLimit: 100, filters: [filter] },
      });
    } catch (e: any) {
      if (Number(e?.status) === 429) {
        if (i > 0) break;
        throw e;
      }
      if ([400, 422].includes(Number(e?.status)) && page === 1 && hasNextVariant) {
        state.tagVariant = variant + 1;
        continue;
      }
      fallback(`Bulk tag search failed (${describeApiError(e)}).`);
      return;
    }
    const items = extractContacts(payload);
    // No results with this filter shape on page 1 → try the next shape.
    if (!items.length && page === 1 && hasNextVariant) {
      state.tagVariant = variant + 1;
      continue;
    }
    let tagged = 0;
    for (const c of items) {
      const id = contactId(c);
      if (id && contactHasTag(c, tag)) {
        ids.add(id);
        tagged++;
      }
    }
    state.tagPage = page;
    state.taggedIds = [...ids];
    // The API ignored the filter (a page full of untagged contacts) → don't trust it.
    if (items.length && !tagged && page === 1) {
      if (hasNextVariant) {
        state.tagVariant = variant + 1;
        state.tagPage = 0;
        continue;
      }
      fallback("The CRM ignored the tag filter.");
      return;
    }
    if (items.length < 100 || page >= MAX_TAG_PAGES) {
      if (items.length >= 100) {
        fallback(`More than ${MAX_TAG_PAGES * 100} contacts have this tag.`);
        return;
      }
      // Broadcast size = everyone enrolled; from here on only tagged contacts are worked on.
      state.enrolledCount = state.contacts.length;
      if (!ids.size) {
        log(
          "warn",
          `No contacts in this account have the "${tag}" tag. Check the tag name — nothing will be analyzed.`,
        );
        state.tagMode = "search";
        state.taggedIds = [];
        state.contacts = [];
        state.stage = "conversations";
        return;
      }
      state.contacts = state.contacts.filter((c) => ids.has(c.id));
      log(
        "info",
        `${ids.size} contact(s) in the account have the "${tag}" tag; ${state.contacts.length} of them went through the workflow and will be analyzed.`,
      );
      state.tagMode = "search";
      state.taggedIds = [];
      state.stage = "conversations";
      return;
    }
  }
  log("info", `Loaded ${ids.size} tagged contact(s) so far…`);
}
