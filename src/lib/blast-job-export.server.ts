// Blast Analyzer — bulk conversation export stage. Server-only.
// Loads messages for the whole date range 100 at a time (one day per window)
// and keeps only the ones belonging to the contacts being analyzed, so the
// conversation stage needs no per-contact CRM calls. Kept messages go to a
// side table (not the progress record) so each save stays small.

import {
  extractMessages,
  messageChannel,
  messageContactId,
  messageDirectionLabel,
  messageId,
  messageText,
  messageTimestamp,
  valueText,
} from "./blast-helpers.server";
import { dailyUtcWindows, highLevelRequest, type HlClient } from "./blast-highlevel.server";
import {
  STEP_BUDGET_MS,
  describeApiError,
  type BlastJobInput,
  type BlastJobState,
  type JobLog,
  type SlimMessage,
} from "./blast-job-shared.server";
import type { BlastJobStore } from "./blast-job-store.server";

const EXPORT_PAGES_PER_STEP = 40;
const MAX_EXPORT_PAGES_PER_DAY = 500;
const FOLLOW_UP_DAYS = 14;

function slim(m: any, contactIdValue: string): SlimMessage {
  return {
    id: messageId(m),
    contactId: contactIdValue,
    direction: messageDirectionLabel(m),
    messageType: valueText(m, ["messageType", "type", "message_type"]) || "",
    channel: messageChannel(m) || "",
    source: String(m?.source || ""),
    body: messageText(m).slice(0, 1500),
    dateAdded: messageTimestamp(m) || "",
  };
}

function targetContactIds(state: BlastJobState): Set<string> {
  const tagSet = state.tagMode === "search" ? new Set(state.taggedIds || []) : null;
  return new Set(state.contacts.filter((c) => !tagSet || tagSet.has(c.id)).map((c) => c.id));
}

function fallbackToPerContact(state: BlastJobState, log: JobLog, why: string) {
  log(
    "warn",
    `${why} Falling back to loading each contact's conversation individually (slower, more CRM calls).`,
  );
  state.exportMode = "per-contact";
  state.messagesByContact = {};
  state.stage = "conversations";
}

export async function exportConversationMessages(
  client: HlClient,
  token: string,
  input: BlastJobInput,
  state: BlastJobState,
  log: JobLog,
  store: BlastJobStore,
) {
  const startedAt = Date.now();
  const targets = targetContactIds(state);
  if (!targets.size) {
    state.exportMode = "export";
    state.messagesByContact = {};
    state.stage = "conversations";
    return;
  }

  // Older runs kept messages inside the progress record — move them out.
  const legacy = Object.values(state.messagesByContact || {}).flat();
  if (legacy.length) await store.saveMessages(legacy);
  state.messagesByContact = {};

  if (!state.exportWindows) {
    const followUpEnd = Math.min(
      Date.parse(`${input.dateEnd}T23:59:59.999Z`) + FOLLOW_UP_DAYS * 86_400_000,
      Date.now(),
    );
    const endDay = new Date(followUpEnd).toISOString().slice(0, 10);
    state.exportWindows = dailyUtcWindows(
      input.dateStart,
      endDay < input.dateEnd ? input.dateEnd : endDay,
    );
    state.exportWindowIndex = 0;
    state.exportCursor = "";
    state.exportPage = 0;
    state.exportSeen = 0;
    state.exportSeenWithContact = 0;
    state.exportKept = 0;
    log(
      "info",
      `Loading conversation messages in bulk (100 per call) for ${state.exportWindows.length} day(s), including ${FOLLOW_UP_DAYS} days of follow-up after the end date, for ${targets.size} contact(s)…`,
    );
  }

  const pending: SlimMessage[] = [];
  const flush = async () => {
    if (pending.length) await store.saveMessages(pending.splice(0));
  };

  let pages = 0;
  while (pages < EXPORT_PAGES_PER_STEP) {
    if (pages > 0 && Date.now() - startedAt > STEP_BUDGET_MS) break;
    const windows = state.exportWindows!;
    const w = windows[state.exportWindowIndex || 0];
    if (!w) {
      await flush();
      if ((state.exportSeen || 0) === 0) {
        fallbackToPerContact(state, log, "The bulk message export returned no messages.");
        return;
      }
      if ((state.exportSeenWithContact || 0) === 0) {
        fallbackToPerContact(state, log, "The bulk message export did not include contact IDs.");
        return;
      }
      log(
        "info",
        `Bulk export done: ${state.exportSeen} message(s) scanned, ${state.exportKept} belong to the ${targets.size} contact(s) being analyzed.`,
      );
      state.exportMode = "export";
      state.stage = "conversations";
      return;
    }

    let payload: any;
    try {
      payload = await highLevelRequest(client, {
        method: "GET",
        endpointPath: "/conversations/messages/export",
        token,
        query: {
          locationId: client.locationId,
          startDate: w.startDate,
          endDate: w.endDate,
          limit: 100,
          pageLimit: 100,
          cursor: state.exportCursor || "",
        },
      });
    } catch (e: any) {
      const status = Number(e?.status);
      if (status === 429) {
        if (pages > 0) break; // keep what this step loaded; the runner pauses
        throw e;
      }
      if (
        [400, 401, 403, 404, 422].includes(status) &&
        !state.exportWindowIndex &&
        !state.exportPage
      ) {
        fallbackToPerContact(
          state,
          log,
          `Bulk message export unavailable (${describeApiError(e)}).`,
        );
        return;
      }
      throw e;
    }
    pages++;
    state.exportPage = (state.exportPage || 0) + 1;

    for (const m of extractMessages(payload)) {
      state.exportSeen = (state.exportSeen || 0) + 1;
      const cid = messageContactId(m);
      if (cid) state.exportSeenWithContact = (state.exportSeenWithContact || 0) + 1;
      if (!cid || !targets.has(cid)) continue;
      pending.push(slim(m, cid));
      state.exportKept = (state.exportKept || 0) + 1;
    }

    const cursor = String(
      payload?.nextCursor || payload?.cursor || payload?.meta?.nextCursor || "",
    );
    const hitCap = state.exportPage >= MAX_EXPORT_PAGES_PER_DAY;
    if (!cursor || hitCap) {
      if (hitCap && cursor)
        log(
          "warn",
          `${w.startDate.slice(0, 10)} has more than ${MAX_EXPORT_PAGES_PER_DAY * 100} messages; the rest of that day was skipped.`,
        );
      state.exportWindowIndex = (state.exportWindowIndex || 0) + 1;
      state.exportCursor = "";
      state.exportPage = 0;
    } else {
      state.exportCursor = cursor;
    }
  }
  await flush();
  log(
    "info",
    `Bulk export: day ${Math.min((state.exportWindowIndex || 0) + 1, state.exportWindows!.length)}/${state.exportWindows!.length}, ${state.exportSeen} message(s) scanned, ${state.exportKept} kept.`,
  );
}
