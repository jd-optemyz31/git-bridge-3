// Blast Analyzer — chunked job runner.
// Each call to advanceBlastJob does a small, bounded slice of work and returns
// the new state, so no single request runs long enough to time out.
// Server-only.

import crypto from "node:crypto";
import {
  contactHasTag,
  isInboundMessage,
  isOutboundMessage,
  messageText,
  messageTimestamp,
  timestampOf,
  valueText,
  extractMessages,
} from "./blast-helpers.server";
import { highLevelRequest, type HlClient } from "./blast-highlevel.server";
import {
  selectAnchoredBlastThread,
  blastContactAnalysisState,
  messageDirectionLabel,
} from "./blast-rules.server";
import { classifyBlastReplyWithAi, type BlastAiConfig } from "./blast-ai.server";
import { detectScheduledService } from "./blast-schedule.server";
import { mapWithConcurrency } from "./blast-progress.server";
import type { BlastAnalysis, BlastReply } from "./blast-core.server";

export type BlastLogEntry = { at: string; level: "info" | "warn" | "error"; message: string };

export type BlastJobState = {
  stage: "workflow" | "enroll" | "conversations" | "finalize" | "done";
  workflowId: string;
  workflowName: string;
  windows: { startDate: string; endDate: string }[];
  windowIndex: number;
  cursor: { referenceId: string; referenceCreatedAt: string } | null;
  logsVersion: string;
  contacts: { id: string; name: string }[];
  contactIndex: number;
  replies: BlastReply[];
  stats: {
    noConversation: number;
    noBlastMatch: number;
    matchedNoReply: number;
    automatedSourceMatches: number;
    fetchErrors: number;
    missingTag?: number;
  };
};

export type BlastJobInput = {
  dateStart: string;
  dateEnd: string;
  workflowName: string;
  messagePhrase: string;
  replyTag?: string;
};

const AUTOMATED_SOURCES = new Set(["workflow", "bulk_actions", "campaign"]);
const ENROLL_PAGES_PER_STEP = 8;
const CONTACTS_PER_STEP = 6;
const MAX_MESSAGE_PAGES = 5;
const MAX_LOGS = 400;

export function initialJobState(): BlastJobState {
  return {
    stage: "workflow",
    workflowId: "",
    workflowName: "",
    windows: [],
    windowIndex: 0,
    cursor: null,
    logsVersion: "v4",
    contacts: [],
    contactIndex: 0,
    replies: [],
    stats: {
      noConversation: 0,
      noBlastMatch: 0,
      matchedNoReply: 0,
      automatedSourceMatches: 0,
      fetchErrors: 0,
    },
  };
}

export function appendLogs(existing: BlastLogEntry[], added: BlastLogEntry[]): BlastLogEntry[] {
  const all = [...existing, ...added];
  return all.length > MAX_LOGS ? all.slice(all.length - MAX_LOGS) : all;
}

export function describeApiError(error: any): string {
  const status = error?.status ? `${error.status}` : "";
  const detail = error?.detail ? String(error.detail) : "";
  const base = String(error?.message || "Unknown error");
  if (status === "401")
    return (
      `CRM rejected the private integration token (401). ${detail}`.trim() +
      " Check the token and its scopes on the Clients page."
    );
  if (status === "403" && /WORKFLOW_API_NOT_ENABLED/i.test(detail))
    return "Workflow API is not enabled for this sub-account. Turn on Settings → Labs → Workflows API & MCP in that sub-account, then retry.";
  if (status === "403")
    return `CRM refused access (403). ${detail} Make sure the token belongs to this location and has the needed scopes.`.trim();
  if (status === "429") return "CRM rate limit reached (429). Wait a minute and resume the run.";
  return [base, status && `(status ${status})`, detail].filter(Boolean).join(" ");
}

function thirtyDayWindows(dateStart: string, dateEnd: string) {
  const start = Date.parse(`${dateStart}T00:00:00.000Z`);
  const end = Date.parse(`${dateEnd}T23:59:59.999Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end)
    throw new Error("A valid date range is required.");
  const day = 86_400_000;
  const windows: { startDate: string; endDate: string }[] = [];
  for (let s = start; s <= end; s += 30 * day) {
    windows.push({
      startDate: new Date(s).toISOString(),
      endDate: new Date(Math.min(end, s + 30 * day - 1)).toISOString(),
    });
  }
  return windows;
}

function logContactId(log: any): string {
  return (
    valueText(log, ["contactId", "contact_id"]) ||
    valueText(log?.contact || {}, ["id", "_id"]) ||
    ""
  );
}
function logContactName(log: any): string {
  const c = log?.contact || {};
  const full = [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
  return (
    valueText(log, ["contactName", "contact_name", "fullName", "name"]) ||
    c.name ||
    full ||
    c.email ||
    log?.email ||
    ""
  );
}

function threadMessage(m: any) {
  return {
    direction: messageDirectionLabel(m),
    time: messageTimestamp(m),
    channel: valueText(m, ["messageType", "channel", "type"]) || "",
    text: messageText(m),
  };
}

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------

async function resolveWorkflow(
  client: HlClient,
  token: string,
  input: BlastJobInput,
  state: BlastJobState,
  log: (l: BlastLogEntry["level"], m: string) => void,
) {
  log("info", `Looking up workflow "${input.workflowName}" in the CRM…`);
  const payload = await highLevelRequest(client, {
    method: "GET",
    endpointPath: "/workflows/",
    token,
    query: { locationId: client.locationId },
  });
  const workflows: any[] = Array.isArray(payload?.workflows) ? payload.workflows : [];
  log("info", `${workflows.length} workflow(s) found in this location.`);
  const needle = input.workflowName.trim().toLowerCase();
  const exact = workflows.filter(
    (w) =>
      String(w.id) === input.workflowName.trim() || String(w.name || "").toLowerCase() === needle,
  );
  const partial = workflows.filter((w) =>
    String(w.name || "")
      .toLowerCase()
      .includes(needle),
  );
  const matches = exact.length ? exact : partial;
  if (!matches.length) {
    throw new Error(
      `No workflow named "${input.workflowName}" was found. Check the spelling (names are matched case-insensitively).`,
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `"${input.workflowName}" matches ${matches.length} workflows: ${matches
        .slice(0, 8)
        .map((w) => `"${w.name}"`)
        .join(", ")}. Enter the full exact name.`,
    );
  }
  const wf = matches[0];
  state.workflowId = String(wf.id);
  state.workflowName = String(wf.name || wf.id);
  state.windows = thirtyDayWindows(input.dateStart, input.dateEnd);
  state.windowIndex = 0;
  state.cursor = null;
  state.stage = "enroll";
  log("info", `Using workflow "${state.workflowName}" (${wf.status || "unknown status"}).`);
  const sixtyDaysAgo = Date.now() - 60 * 86_400_000;
  if (Date.parse(`${input.dateStart}T00:00:00.000Z`) < sixtyDaysAgo) {
    log(
      "warn",
      "The CRM only keeps workflow logs for the last 60 days. Contacts who entered before that will not be found.",
    );
  }
}

async function fetchWorkflowLogPage(
  client: HlClient,
  token: string,
  state: BlastJobState,
  window: { startDate: string; endDate: string },
) {
  const versions = state.logsVersion === "v3" ? ["v3"] : ["v4", "v3"];
  let lastError: any;
  for (const version of versions) {
    try {
      const payload = await highLevelRequest(client, {
        method: "GET",
        endpointPath: `/workflows/${state.workflowId}/logs`,
        token,
        apiVersion: version,
        query: {
          locationId: client.locationId,
          statuses: "added_to_workflow",
          startDate: window.startDate,
          endDate: window.endDate,
          limit: 100,
          ...(state.cursor
            ? {
                action: "next",
                referenceId: state.cursor.referenceId,
                referenceCreatedAt: state.cursor.referenceCreatedAt,
              }
            : {}),
        },
      });
      state.logsVersion = version;
      return payload;
    } catch (e: any) {
      lastError = e;
      if (![400, 401].includes(Number(e?.status))) throw e;
    }
  }
  throw lastError;
}

async function collectEnrollments(
  client: HlClient,
  token: string,
  state: BlastJobState,
  log: (l: BlastLogEntry["level"], m: string) => void,
) {
  const known = new Set(state.contacts.map((c) => c.id));
  for (let i = 0; i < ENROLL_PAGES_PER_STEP; i++) {
    const window = state.windows[state.windowIndex];
    if (!window) {
      state.stage = "conversations";
      log(
        "info",
        `${state.contacts.length} unique contact(s) went through the workflow in this date range.`,
      );
      if (!state.contacts.length) {
        log(
          "warn",
          "No contacts entered this workflow in the selected dates. Check the date range and workflow name.",
        );
      }
      return;
    }
    let payload: any;
    try {
      payload = await fetchWorkflowLogPage(client, token, state, window);
    } catch (e: any) {
      // Keep the pages already collected in this step; the next step retries.
      if (Number(e?.status) === 429 && i > 0) {
        log("warn", "CRM rate limit hit — saving progress and pausing before the next page.");
        return;
      }
      throw e;
    }
    const logs: any[] = Array.isArray(payload?.logs) ? payload.logs : [];
    let added = 0;
    for (const entry of logs) {
      const id = logContactId(entry);
      if (!id || known.has(id)) continue;
      known.add(id);
      state.contacts.push({ id, name: logContactName(entry) });
      added++;
    }
    const next = payload?.nextCursor;
    if (next && next.referenceId && next.referenceCreatedAt) {
      state.cursor = {
        referenceId: String(next.referenceId),
        referenceCreatedAt: String(next.referenceCreatedAt),
      };
    } else {
      log(
        "info",
        `Window ${state.windowIndex + 1}/${state.windows.length} done (${window.startDate.slice(0, 10)} → ${window.endDate.slice(0, 10)}).`,
      );
      state.windowIndex += 1;
      state.cursor = null;
    }
    if (added)
      log("info", `+${added} contact(s) from workflow logs (total ${state.contacts.length}).`);
  }
}

async function fetchContactMessages(
  client: HlClient,
  token: string,
  contactIdValue: string,
  dateStartMs: number,
): Promise<{ messages: any[]; name: string; conversationCount: number }> {
  const search = await highLevelRequest(client, {
    method: "GET",
    endpointPath: "/conversations/search",
    token,
    query: { locationId: client.locationId, contactId: contactIdValue, limit: 5 },
  });
  const conversations: any[] = Array.isArray(search?.conversations) ? search.conversations : [];
  const name = conversations.map((c) => c.contactName || c.fullName || c.name).find(Boolean) || "";
  const messages: any[] = [];
  const seen = new Set<string>();
  for (const conv of conversations.slice(0, 3)) {
    let lastMessageId = "";
    for (let page = 0; page < MAX_MESSAGE_PAGES; page++) {
      const payload = await highLevelRequest(client, {
        method: "GET",
        endpointPath: `/conversations/${conv.id}/messages`,
        token,
        apiVersion: "2021-04-15",
        query: { limit: 100, ...(lastMessageId ? { lastMessageId } : {}) },
      });
      const pageItems = extractMessages(payload);
      for (const m of pageItems) {
        const id = String(m.id || "");
        if (id && seen.has(id)) continue;
        if (id) seen.add(id);
        messages.push(m);
      }
      const box =
        payload?.messages && !Array.isArray(payload.messages) ? payload.messages : payload;
      const oldest = pageItems.reduce(
        (min, m) => Math.min(min, timestampOf(m) || Infinity),
        Infinity,
      );
      if (!box?.nextPage || !box?.lastMessageId || oldest < dateStartMs) break;
      lastMessageId = String(box.lastMessageId);
    }
  }
  return { messages, name, conversationCount: conversations.length };
}

async function analyzeContact(
  client: HlClient,
  token: string,
  contact: { id: string; name: string },
  input: BlastJobInput,
  aiConfig: BlastAiConfig,
  state: BlastJobState,
  log: (l: BlastLogEntry["level"], m: string) => void,
): Promise<BlastReply> {
  const dateStartMs = Date.parse(`${input.dateStart}T00:00:00.000Z`);
  const dateEndMs = Date.parse(`${input.dateEnd}T23:59:59.999Z`) + 14 * 86_400_000;
  const base = {
    id: crypto.randomUUID(),
    contactId: contact.id,
    contactName: contact.name || contact.id,
    doNotDisturb: false,
    dndChannel: "",
  };
  const notAnalyzed = (
    status: string,
    reason: string,
    extra: Partial<BlastReply> = {},
  ): BlastReply => ({
    ...base,
    lastReplyDate: "",
    classification: "Not analyzed",
    summary: reason,
    evidence: status,
    threadMessageCount: 0,
    blastContextMatched: false,
    confidence: null,
    analysisMethod: "Not analyzed",
    analysisNote: "",
    reviewStatus: status,
    analysisStatus: status,
    analyzed: false,
    serviceRelevance: "Unclear",
    relevanceReason: reason,
    scheduledService: false,
    ...extra,
  });

  const replyTag = (input.replyTag || "").trim();
  if (replyTag) {
    try {
      const payload = await highLevelRequest(client, {
        method: "GET",
        endpointPath: `/contacts/${contact.id}`,
        token,
      });
      const record = payload?.contact || payload;
      const full = [record?.firstName, record?.lastName].filter(Boolean).join(" ").trim();
      if (!contact.name && (record?.contactName || full))
        base.contactName = record.contactName || full;
      if (!contactHasTag(record, replyTag)) {
        state.stats.missingTag = (state.stats.missingTag || 0) + 1;
        return notAnalyzed("Missing tag", `This contact does not have the "${replyTag}" tag.`);
      }
    } catch (e: any) {
      // Rate limit: abort the batch so it is retried instead of skipping the contact.
      if (Number(e?.status) === 429) throw e;
      state.stats.fetchErrors++;
      const msg = describeApiError(e);
      log("error", `${contact.name || contact.id}: could not load contact tags — ${msg}`);
      return notAnalyzed("Fetch error", msg);
    }
  }

  let fetched;
  try {
    fetched = await fetchContactMessages(client, token, contact.id, dateStartMs);
  } catch (e: any) {
    if (Number(e?.status) === 429) throw e;
    state.stats.fetchErrors++;
    const msg = describeApiError(e);
    log("error", `${contact.name || contact.id}: could not load conversation — ${msg}`);
    return notAnalyzed("Fetch error", msg);
  }
  if (fetched.name && !contact.name && base.contactName === contact.id)
    base.contactName = fetched.name;
  if (!fetched.messages.length) {
    state.stats.noConversation++;
    return notAnalyzed("No conversation", "No conversation messages were found for this contact.");
  }

  const ordered = fetched.messages
    .filter((m) => {
      const ts = timestampOf(m);
      return !ts || (ts >= dateStartMs && ts <= dateEndMs);
    })
    .sort((a, b) => timestampOf(a) - timestampOf(b));

  const phrase = input.messagePhrase.trim().toLowerCase();
  const phraseOutbound = ordered.filter(
    (m) => isOutboundMessage(m) && messageText(m).toLowerCase().includes(phrase),
  );
  const automated = phraseOutbound.filter((m) =>
    AUTOMATED_SOURCES.has(String(m.source || "").toLowerCase()),
  );
  // Prefer blast messages sent by automation (workflow / bulk / campaign).
  const useAutomated = automated.length > 0;
  if (useAutomated) state.stats.automatedSourceMatches++;
  const anchor = selectAnchoredBlastThread(ordered, {
    messagePhrase: input.messagePhrase,
    textOf: messageText,
    timestampOf,
    isOutbound: (m) =>
      isOutboundMessage(m) &&
      (!useAutomated || AUTOMATED_SOURCES.has(String(m.source || "").toLowerCase())),
    isInbound: isInboundMessage,
    toThreadMessage: threadMessage,
  });

  const state2 = blastContactAnalysisState({
    blastFound: anchor.blastFound,
    latest: anchor.latest,
  });
  if (!state2.eligible) {
    if (!anchor.blastFound) state.stats.noBlastMatch++;
    else state.stats.matchedNoReply++;
    const reason = anchor.blastFound
      ? "The blast message was found, but the contact did not reply after it."
      : `No outbound message containing the blast phrase was found in this contact's conversation (${ordered.length} message(s) checked).`;
    return notAnalyzed(state2.status, reason, {
      blastContextMatched: anchor.blastFound,
      threadMessageCount: anchor.thread.length,
    });
  }

  const analysis = await classifyBlastReplyWithAi({
    phrase: input.messagePhrase,
    promotedOffer: anchor.matchedBlast?.text || "",
    thread: anchor.thread,
    aiConfig,
  });
  if (analysis.analysisNote && analysis.analysisMethod.includes("Rules")) {
    log("warn", `${base.contactName}: AI fallback — ${analysis.analysisNote}`);
  }
  return {
    ...base,
    lastReplyDate: messageTimestamp(anchor.latest) || "",
    classification: analysis.classification,
    summary: analysis.summary,
    evidence: analysis.evidence,
    threadMessageCount: anchor.thread.length,
    blastContextMatched: true,
    confidence: analysis.confidence,
    analysisMethod: analysis.analysisMethod,
    analysisNote: analysis.analysisNote,
    reviewStatus: analysis.reviewStatus,
    analysisStatus: "Analyzed",
    analyzed: true,
    serviceRelevance: analysis.serviceRelevance,
    relevanceReason: analysis.relevanceReason,
    scheduledService: detectScheduledService(anchor.thread, analysis.classification),
  };
}

async function analyzeContactsBatch(
  client: HlClient,
  token: string,
  input: BlastJobInput,
  aiConfig: BlastAiConfig,
  state: BlastJobState,
  log: (l: BlastLogEntry["level"], m: string) => void,
) {
  const batch = state.contacts.slice(state.contactIndex, state.contactIndex + CONTACTS_PER_STEP);
  if (!batch.length) {
    state.stage = "finalize";
    return;
  }
  const results = await mapWithConcurrency(batch, 2, (c) =>
    analyzeContact(client, token, c, input, aiConfig, state, log),
  );
  state.replies.push(...results);
  state.contactIndex += batch.length;
  const analyzed = results.filter((r) => r.analyzed).length;
  log(
    "info",
    `Checked ${state.contactIndex}/${state.contacts.length} contacts (${analyzed} reply/replies classified in this batch).`,
  );
  if (state.contactIndex >= state.contacts.length) state.stage = "finalize";
}

export function buildAnalysis(
  client: HlClient,
  input: BlastJobInput,
  state: BlastJobState,
  aiConfig: BlastAiConfig,
): BlastAnalysis {
  const replies = state.replies;
  const analyzed = replies.filter((r) => r.analyzed);
  const counts = analyzed.reduce<Record<string, number>>((acc, r) => {
    acc[r.classification] = (acc[r.classification] || 0) + 1;
    return acc;
  }, {});
  const matched = replies.filter((r) => r.blastContextMatched).length;
  const aiCount = analyzed.filter((r) => r.analysisMethod.startsWith("AI")).length;
  const ruleCount = analyzed.filter((r) => r.analysisMethod.includes("Rules")).length;
  const method =
    [aiCount ? "AI" : "", ruleCount ? (aiConfig.apiKey ? "rules fallback" : "rules") : ""]
      .filter(Boolean)
      .join(" + ") || "No classifications";
  const total = state.contacts.length;
  return {
    id: crypto.randomUUID(),
    clientId: client.id,
    clientName: client.name,
    dateStart: input.dateStart,
    dateEnd: input.dateEnd,
    replyTag: input.replyTag || "",
    workflowName: state.workflowName,
    messagePhrase: input.messagePhrase,
    messageType: "SMS",
    taggedContactCount: total,
    broadcastSize: total,
    scheduledCount: analyzed.filter((r) => r.scheduledService).length,
    totalRepliedContacts: analyzed.length,
    analyzedContactCount: analyzed.length,
    matchedBlastCount: matched,
    noBlastMatchCount: state.stats.noBlastMatch,
    matchedBlastWithoutReplyCount: state.stats.matchedNoReply,
    positiveCount: counts["Positive"] || 0,
    neutralCount: counts["Neutral"] || 0,
    negativeCount: counts["Negative"] || 0,
    optOutCount: counts["Opt-out"] || 0,
    needsReviewCount: counts["Needs review"] || 0,
    summary: [
      `${total} contact(s) went through the "${state.workflowName}" workflow in the selected dates.`,
      input.replyTag
        ? `${total - (state.stats.missingTag || 0) - (state.stats.fetchErrors || 0)} of them have the "${input.replyTag}" tag; ${state.stats.missingTag || 0} without the tag were skipped.`
        : "",
      `${matched} had the blast message (matched by phrase${state.stats.automatedSourceMatches ? ", sent by automation" : ""}) in their conversation.`,
      `${analyzed.length} replied after that blast and were classified.`,
      `${state.stats.matchedNoReply} received the blast but did not reply.`,
      `${state.stats.noBlastMatch} had no message containing the blast phrase.`,
      state.stats.noConversation ? `${state.stats.noConversation} had no conversation at all.` : "",
      state.stats.fetchErrors
        ? `${state.stats.fetchErrors} could not be loaded (see run log).`
        : "",
      `${aiCount} classified by AI${ruleCount ? `, ${ruleCount} by rules` : ""}.`,
    ]
      .filter(Boolean)
      .join("\n"),
    source: "live",
    analysisMethod: method,
    replies,
    createdAt: new Date().toISOString(),
  };
}

export async function advanceBlastJob(opts: {
  client: HlClient;
  token: string;
  input: BlastJobInput;
  aiConfig: BlastAiConfig;
  state: BlastJobState;
}): Promise<{ state: BlastJobState; logs: BlastLogEntry[] }> {
  const { client, token, input, aiConfig, state } = opts;
  const logs: BlastLogEntry[] = [];
  const log = (level: BlastLogEntry["level"], message: string) =>
    logs.push({ at: new Date().toISOString(), level, message });

  if (state.stage === "workflow") await resolveWorkflow(client, token, input, state, log);
  else if (state.stage === "enroll") await collectEnrollments(client, token, state, log);
  else if (state.stage === "conversations")
    await analyzeContactsBatch(client, token, input, aiConfig, state, log);
  return { state, logs };
}

export function jobPercent(state: BlastJobState): { percent: number; label: string } {
  switch (state.stage) {
    case "workflow":
      return { percent: 2, label: "Finding workflow" };
    case "enroll": {
      const r = state.windows.length ? state.windowIndex / state.windows.length : 0;
      return {
        percent: 5 + Math.round(r * 15),
        label: `Loading workflow contacts (${state.contacts.length})`,
      };
    }
    case "conversations": {
      const r = state.contacts.length ? state.contactIndex / state.contacts.length : 1;
      return {
        percent: 20 + Math.round(r * 75),
        label: `Analyzing conversations ${state.contactIndex}/${state.contacts.length}`,
      };
    }
    case "finalize":
      return { percent: 97, label: "Saving report" };
    default:
      return { percent: 100, label: "Complete" };
  }
}

export type BlastJobView = {
  id: string;
  clientId: string;
  clientName: string | null;
  status: string;
  percent: number;
  phaseLabel: string;
  error: string | null;
  workflowName: string;
  messagePhrase: string;
  dateStart: string;
  dateEnd: string;
  logs: BlastLogEntry[];
  analysisId: string | null;
  createdAt: string;
  /** Set when the server asks the browser to pause before the next step (rate limit). */
  waitMs?: number;
};

export function jobRowToView(r: any): BlastJobView {
  const c = r?.clients;
  return {
    id: r.id,
    clientId: r.client_id,
    clientName: c && typeof c === "object" ? (c.name ?? null) : null,
    status: r.status,
    percent: r.percent ?? 0,
    phaseLabel: r.phase_label ?? "",
    error: r.error ?? null,
    workflowName: r.workflow_name ?? "",
    messagePhrase: r.message_phrase ?? "",
    dateStart: r.date_start ?? "",
    dateEnd: r.date_end ?? "",
    logs: Array.isArray(r.logs) ? r.logs : [],
    analysisId: r.blast_analysis_id ?? null,
    createdAt: r.created_at,
  };
}
