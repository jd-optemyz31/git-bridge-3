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
import { resolveScheduledService } from "./blast-schedule.server";
import { mapWithConcurrency } from "./blast-progress.server";
import type { BlastAnalysis, BlastReply } from "./blast-core.server";
import {
  AUTOMATED_SOURCES,
  CONTACTS_PER_STEP,
  MAX_MESSAGE_PAGES,
  describeApiError,
  type BlastJobInput,
  type BlastJobState,
  type BlastLogEntry,
  type JobLog,
  type SlimMessage,
} from "./blast-job-shared.server";
import { resolveWorkflow, collectEnrollments } from "./blast-job-enroll.server";
import { collectTaggedContacts } from "./blast-job-tags.server";
import { exportConversationMessages } from "./blast-job-export.server";
import type { BlastJobStore } from "./blast-job-store.server";

export * from "./blast-job-shared.server";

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
  preloaded: Record<string, SlimMessage[]> | null,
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

  let fetched: { messages: any[]; name: string; conversationCount: number };
  if (state.exportMode === "export") {
    // Messages were already loaded in bulk — no CRM call needed.
    fetched = {
      messages: preloaded?.[contact.id] || [],
      name: "",
      conversationCount: 0,
    };
  } else {
    try {
      fetched = await fetchContactMessages(client, token, contact.id, dateStartMs);
    } catch (e: any) {
      if (Number(e?.status) === 429) throw e;
      state.stats.fetchErrors++;
      const msg = describeApiError(e);
      log("error", `${contact.name || contact.id}: could not load conversation — ${msg}`);
      return notAnalyzed("Fetch error", msg);
    }
  }
  if (fetched.name && !contact.name && base.contactName === contact.id)
    base.contactName = fetched.name;
  if (!fetched.messages.length) {
    state.stats.noConversation++;
    return notAnalyzed(
      "No conversation",
      state.exportMode === "export"
        ? "No conversation messages were found for this contact in the selected dates."
        : "No conversation messages were found for this contact.",
    );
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
    scheduledService: resolveScheduledService(
      analysis.scheduledService,
      anchor.thread,
      analysis.classification,
    ),
  };
}

async function analyzeContactsBatch(
  client: HlClient,
  token: string,
  input: BlastJobInput,
  aiConfig: BlastAiConfig,
  state: BlastJobState,
  log: JobLog,
  store: BlastJobStore,
) {
  // New runs narrow `contacts` to tagged contacts up front (enrolledCount set).
  // Older runs in bulk-tag mode still skip untagged contacts here (no CRM call).
  const tagSet =
    state.tagMode === "search" && state.enrolledCount === undefined
      ? new Set(state.taggedIds || [])
      : null;
  const bulk = state.exportMode === "export";
  // With bulk-exported messages only AI calls remain, so bigger batches are safe.
  const perStep = bulk ? 10 : state.tagMode === "search" ? 10 : CONTACTS_PER_STEP;
  const batch: { id: string; name: string }[] = [];
  let idx = state.contactIndex;
  let skipped = 0;
  while (idx < state.contacts.length && batch.length < perStep) {
    const c = state.contacts[idx++]!;
    if (tagSet && !tagSet.has(c.id)) {
      skipped++;
      continue;
    }
    batch.push(c);
  }
  // Tag already verified in bulk → don't re-check each contact's tags.
  const searchInput = state.tagMode === "search" ? { ...input, replyTag: "" } : input;
  let preloaded: Record<string, SlimMessage[]> | null = null;
  if (bulk && batch.length) {
    preloaded = await store.loadMessages(batch.map((c) => c.id));
    // Older runs may still hold messages in the progress record.
    for (const c of batch) {
      const legacy = state.messagesByContact?.[c.id];
      if (legacy?.length && !preloaded[c.id]?.length) preloaded[c.id] = legacy;
    }
  }
  const results = batch.length
    ? await mapWithConcurrency(batch, bulk ? 5 : 3, (c) =>
        analyzeContact(client, token, c, searchInput, aiConfig, state, log, preloaded),
      )
    : [];
  await store.saveReplies(results);
  if (skipped) state.stats.missingTag = (state.stats.missingTag || 0) + skipped;
  state.contactIndex = idx;
  const analyzed = results.filter((r) => r.analyzed).length;
  if (batch.length)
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
  allReplies?: BlastReply[],
): BlastAnalysis {
  const replies = allReplies ?? state.replies;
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
  // Broadcast size = unique contacts enrolled in the blast workflow (from its logs).
  const total = state.enrolledCount ?? state.contacts.length;
  const taggedCount =
    state.enrolledCount !== undefined
      ? state.contacts.length
      : total - (state.stats.missingTag || 0) - (state.stats.fetchErrors || 0);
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
      `${total} contact(s) received the blast (enrolled in the "${state.workflowName}" workflow in the selected dates).`,
      input.replyTag
        ? `${taggedCount} of them have the "${input.replyTag}" tag and were checked; the other ${Math.max(0, total - taggedCount)} were not loaded.`
        : "",
      `${matched} tagged contact(s) had the blast message (matched by phrase${state.stats.automatedSourceMatches ? ", sent by automation" : ""}) in their conversation.`,
      `${analyzed.length} replied after that blast and were classified.`,
      `${state.stats.matchedNoReply} tagged contact(s) had the blast but no reply after it.`,
      `${state.stats.noBlastMatch} tagged contact(s) had no message containing the blast phrase.`,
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
  store: BlastJobStore;
}): Promise<{ state: BlastJobState; logs: BlastLogEntry[] }> {
  const { client, token, input, aiConfig, state, store } = opts;
  const logs: BlastLogEntry[] = [];
  const log = (level: BlastLogEntry["level"], message: string) =>
    logs.push({ at: new Date().toISOString(), level, message });

  // Older runs kept results inside the progress record — move them out.
  if (state.replies?.length) {
    await store.saveReplies(state.replies);
    state.replies = [];
  }

  if (state.stage === "workflow") await resolveWorkflow(client, token, input, state, log);
  else if (state.stage === "enroll") await collectEnrollments(client, token, input, state, log);
  else if (state.stage === "tagged") await collectTaggedContacts(client, token, input, state, log);
  else if (state.stage === "export")
    await exportConversationMessages(client, token, input, state, log, store);
  else if (state.stage === "conversations")
    await analyzeContactsBatch(client, token, input, aiConfig, state, log, store);
  // Only tagged contacts are analyzed, so load each of their conversations
  // directly instead of scanning every message in the account. (Older runs
  // already mid bulk-export keep going in that mode.)
  if (state.stage === "conversations" && !state.exportMode) state.exportMode = "per-contact";
  return { state, logs };
}
