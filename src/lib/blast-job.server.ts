// Blast Analyzer v2 — Chunked Job Runner.
// Retrieves 90–180 days of pre-blast history + full post-blast history through report cutoff,
// enriches call transcripts & verified appointments strictly read-only, and runs v2 attribution.

import crypto from "node:crypto";
import {
  callTranscriptText,
  contactHasTag,
  extractMessages,
  isCallMessage,
  isInboundMessage,
  isOutboundMessage,
  messageId,
  messageText,
  messageTimestamp,
  timestampOf,
} from "./blast-helpers.server";
import {
  fetchCallTranscriptReadOnly,
  fetchContactAppointmentsReadOnly,
  highLevelRequest,
  type HlClient,
} from "./blast-highlevel.server";
import {
  blastContactAnalysisState,
  contactDndStatus,
  toTimelineMessage,
} from "./blast-rules.server";
import { classifyBlastReplyWithAi, type BlastAiConfig } from "./blast-ai.server";
import { mapWithConcurrency } from "./blast-progress.server";
import { emptyUnanalyzedReply, type BlastAnalysis, type BlastReply } from "./blast-core.server";
import {
  AUTOMATED_SOURCES,
  CONTACTS_PER_STEP,
  MAX_MESSAGE_PAGES,
  PRE_BLAST_EXTENDED_DAYS,
  PRE_BLAST_LOOKBACK_DAYS,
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
import {
  CLASSIFICATION_VERSION,
  type VerifiedAppointment,
} from "./blast-attribution-types";
import { computeBookingAttributionMetrics } from "./blast-attribution-metrics";

export * from "./blast-job-shared.server";

const OPEN_JOB_OR_QUOTE_CUE =
  /\b(quote|deposit|scheduled|appointment|drop[\s-]?off|install|ppf|ceramic|tint|wrap|warranty)\b/i;
const SCHEDULING_DISCUSSION_CUE =
  /\b(schedule|scheduled|book|booked|booking|appointment|appt|drop[\s-]?off|bring\s+it\s+in|available|availability|monday|tuesday|wednesday|thursday|friday|saturday|tomorrow)\b/i;

async function fetchContactMessagesWithPreBlastHistory(
  client: HlClient,
  token: string,
  contactIdValue: string,
  dateStartMs: number,
): Promise<{
  messages: any[];
  name: string;
  primaryConversationId: string | null;
  conversationCount: number;
  historyIncomplete: boolean;
  historyWarning: string;
}> {
  const search = await highLevelRequest(client, {
    method: "GET",
    endpointPath: "/conversations/search",
    token,
    query: { locationId: client.locationId, contactId: contactIdValue, limit: 5 },
  });
  const conversations: any[] = Array.isArray(search?.conversations) ? search.conversations : [];
  const name = conversations.map((c) => c.contactName || c.fullName || c.name).find(Boolean) || "";
  const primaryConversationId = conversations[0]?.id ? String(conversations[0].id) : null;
  const ninetyDayCutoff = dateStartMs - PRE_BLAST_LOOKBACK_DAYS * 86_400_000;
  const extendedCutoff = dateStartMs - PRE_BLAST_EXTENDED_DAYS * 86_400_000;

  const messages: any[] = [];
  const seen = new Set<string>();
  let historyIncomplete = false;
  let historyWarning = "";

  if (conversations.length > 3) {
    historyIncomplete = true;
    historyWarning = `Contact has ${conversations.length} conversation threads; the 3 most recent threads were inspected.`;
  }

  for (const conv of conversations.slice(0, 3)) {
    let lastMessageId = "";
    let targetCutoff = ninetyDayCutoff;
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

      // Extend from 90d to 180d when early messages reference an existing quote/job/booking
      if (
        oldest <= ninetyDayCutoff &&
        targetCutoff === ninetyDayCutoff &&
        pageItems.some((m) => OPEN_JOB_OR_QUOTE_CUE.test(messageText(m)))
      ) {
        targetCutoff = extendedCutoff;
      }

      if (!box?.nextPage || !box?.lastMessageId || oldest < targetCutoff) break;
      if (page === MAX_MESSAGE_PAGES - 1) {
        historyIncomplete = true;
        historyWarning = `Conversation history exceeded ${MAX_MESSAGE_PAGES * 100} messages before reaching the 90-day pre-blast cutoff.`;
      }
      lastMessageId = String(box.lastMessageId);
    }
  }

  return {
    messages,
    name,
    primaryConversationId,
    conversationCount: conversations.length,
    historyIncomplete,
    historyWarning,
  };
}

async function analyzeContact(
  client: HlClient,
  token: string,
  contact: { id: string; name: string },
  input: BlastJobInput,
  aiConfig: BlastAiConfig,
  state: BlastJobState,
  log: JobLog,
  preloaded: Record<string, SlimMessage[]> | null,
): Promise<BlastReply> {
  const dateStartMs = Date.parse(`${input.dateStart}T00:00:00.000Z`);
  const blastWindowStart = dateStartMs - 86_400_000;
  const blastWindowEnd = Date.parse(`${input.dateEnd}T23:59:59.999Z`) + 2 * 86_400_000;
  const extendedHistoryStart = dateStartMs - PRE_BLAST_EXTENDED_DAYS * 86_400_000;
  const reportCutoffMs = Date.now() + 3_600_000;

  let dndInfo = { isDnd: false, channel: "SMS", source: "none" };
  let contactRecord: any = null;
  const base = {
    id: crypto.randomUUID(),
    contactId: contact.id,
    contactName: contact.name || contact.id,
    conversationId: null as string | null,
    doNotDisturb: false,
    dndChannel: "",
  };

  const replyTag = (input.replyTag || "").trim();
  if (replyTag) {
    try {
      const payload = await highLevelRequest(client, {
        method: "GET",
        endpointPath: `/contacts/${contact.id}`,
        token,
      });
      contactRecord = payload?.contact || payload;
      const full = [contactRecord?.firstName, contactRecord?.lastName]
        .filter(Boolean)
        .join(" ")
        .trim();
      if (!contact.name && (contactRecord?.contactName || full)) {
        base.contactName = contactRecord.contactName || full;
      }
      dndInfo = contactDndStatus(contactRecord, "SMS");
      base.doNotDisturb = dndInfo.isDnd;
      base.dndChannel = dndInfo.isDnd ? dndInfo.channel : "";
      if (!contactHasTag(contactRecord, replyTag)) {
        state.stats.missingTag = (state.stats.missingTag || 0) + 1;
        return emptyUnanalyzedReply(
          base,
          "Missing tag",
          `This contact does not have the "${replyTag}" tag.`,
        );
      }
    } catch (e: any) {
      if (Number(e?.status) === 429) throw e;
      state.stats.fetchErrors++;
      const msg = describeApiError(e);
      log("error", `${contact.name || contact.id}: could not load contact tags — ${msg}`);
      return emptyUnanalyzedReply(base, "Fetch error", msg);
    }
  }

  let fetched: {
    messages: any[];
    name: string;
    primaryConversationId: string | null;
    conversationCount: number;
    historyIncomplete: boolean;
    historyWarning: string;
  };

  if (state.exportMode === "export") {
    fetched = {
      messages: preloaded?.[contact.id] || [],
      name: "",
      primaryConversationId: null,
      conversationCount: 0,
      historyIncomplete: true,
      historyWarning:
        "Resumed bulk-export run loaded messages starting from the blast window; 90-day pre-blast history was unavailable.",
    };
  } else {
    try {
      fetched = await fetchContactMessagesWithPreBlastHistory(
        client,
        token,
        contact.id,
        dateStartMs,
      );
    } catch (e: any) {
      if (Number(e?.status) === 429) throw e;
      state.stats.fetchErrors++;
      const msg = describeApiError(e);
      log("error", `${contact.name || contact.id}: could not load conversation — ${msg}`);
      return emptyUnanalyzedReply(base, "Fetch error", msg);
    }
  }

  base.conversationId = fetched.primaryConversationId;
  if (fetched.name && !contact.name && base.contactName === contact.id) {
    base.contactName = fetched.name;
  }
  if (fetched.historyIncomplete) {
    state.stats.incompleteHistoryCount = (state.stats.incompleteHistoryCount || 0) + 1;
    log("warn", `${base.contactName}: ${fetched.historyWarning}`);
  }

  if (!fetched.messages.length) {
    state.stats.noConversation++;
    return emptyUnanalyzedReply(
      base,
      "No conversation",
      "No conversation messages were found for this contact.",
    );
  }

  // Keep full chronological timeline from 180 days pre-blast through report cutoff
  const ordered = fetched.messages
    .filter((m) => {
      const ts = timestampOf(m);
      return !ts || (ts >= extendedHistoryStart && ts <= reportCutoffMs);
    })
    .sort((a, b) => timestampOf(a) - timestampOf(b));

  const phrase = input.messagePhrase.trim().toLowerCase();
  const allPhraseMatches = ordered
    .map((m, idx) => ({ m, idx, ts: timestampOf(m) }))
    .filter(({ m }) => isOutboundMessage(m) && messageText(m).toLowerCase().includes(phrase));

  const inWindowMatches = allPhraseMatches.filter(
    ({ ts }) => !ts || (ts >= blastWindowStart && ts <= blastWindowEnd),
  );
  const candidatePool = inWindowMatches.length ? inWindowMatches : allPhraseMatches;
  const automatedPool = candidatePool.filter(({ m }) =>
    AUTOMATED_SOURCES.has(String(m.source || "").toLowerCase()),
  );
  if (automatedPool.length > 0) state.stats.automatedSourceMatches++;
  const prioritized = (automatedPool.length ? automatedPool : candidatePool).slice().reverse();

  let chosen = prioritized.find(({ idx, ts }) =>
    ordered.slice(idx + 1).some((later) => {
      const lts = timestampOf(later);
      return (isInboundMessage(later) || isCallMessage(later)) && (!ts || !lts || lts >= ts);
    }),
  );
  if (!chosen && prioritized[0]) chosen = prioritized[0];

  const blastFound = Boolean(chosen);
  const preRaw = chosen ? ordered.slice(0, chosen.idx) : [];
  const postRaw = chosen ? ordered.slice(chosen.idx + 1) : [];
  const inboundPost = postRaw.filter((m) => isInboundMessage(m) || isCallMessage(m));
  const firstInbound = inboundPost[0];
  const latestInbound = inboundPost.at(-1);

  const analysisState = blastContactAnalysisState({
    blastFound,
    latest: latestInbound,
  });

  if (!analysisState.eligible || !chosen) {
    if (!blastFound) state.stats.noBlastMatch++;
    else state.stats.matchedNoReply++;
    const reason = blastFound
      ? "The blast message was found, but the contact did not reply after it."
      : `No outbound message containing the blast phrase was found (${ordered.length} message(s) checked).`;
    return emptyUnanalyzedReply(base, analysisState.status, reason, {
      blastSentDate: chosen ? messageTimestamp(chosen.m) : "",
      blastContextMatched: blastFound,
      threadMessageCount: ordered.length,
      historyIncomplete: fetched.historyIncomplete,
      historyWarning: fetched.historyWarning,
    });
  }

  // Enrich any post-blast phone calls lacking inline transcripts (strictly read-only)
  const combinedText = ordered.map((m) => messageText(m)).join(" ");
  const hasSchedDiscussion = SCHEDULING_DISCUSSION_CUE.test(combinedText);

  if (hasSchedDiscussion) {
    for (const m of postRaw) {
      if (isCallMessage(m) && !callTranscriptText(m)) {
        const mid = messageId(m);
        if (mid) {
          state.stats.callTranscriptsChecked = (state.stats.callTranscriptsChecked || 0) + 1;
          const tr = await fetchCallTranscriptReadOnly(client, token, mid);
          if (!tr.scopeAvailable) state.stats.callTranscriptScopeUnavailable = true;
          if (tr.transcript) m.callTranscript = tr.transcript;
        }
      }
    }
  }

  // Check read-only verified appointments when scheduling was discussed
  let verifiedAppointments: VerifiedAppointment[] = [];
  if (hasSchedDiscussion && state.exportMode !== "export") {
    state.stats.appointmentsChecked = (state.stats.appointmentsChecked || 0) + 1;
    const apptRes = await fetchContactAppointmentsReadOnly(client, token, contact.id);
    if (!apptRes.scopeAvailable) state.stats.appointmentScopeUnavailable = true;
    verifiedAppointments = apptRes.appointments;
  }

  const matchedBlast = toTimelineMessage(chosen.m);
  const preBlast = preRaw.map(toTimelineMessage);
  const postBlast = postRaw.map(toTimelineMessage);
  const blastTs = chosen.ts;
  const firstTs = firstInbound ? timestampOf(firstInbound) : 0;
  const timeToFirstResponseMinutes =
    blastTs > 0 && firstTs >= blastTs ? Math.round((firstTs - blastTs) / 60_000) : null;

  if (!contactRecord && dndInfo.source === "none") {
    dndInfo = { isDnd: false, channel: matchedBlast.channel || "SMS", source: "none" };
  }

  const analysis = await classifyBlastReplyWithAi({
    phrase: input.messagePhrase,
    promotedOffer: matchedBlast.text || "",
    blastSentDate: matchedBlast.time || "",
    preBlast,
    matchedBlast,
    postBlast,
    verifiedAppointments,
    historyIncomplete: fetched.historyIncomplete,
    historyWarning: fetched.historyWarning,
    dndStatus: dndInfo,
    aiConfig,
  });

  if (analysis.analysisNote && analysis.analysisMethod.includes("Rules")) {
    log("warn", `${base.contactName}: AI fallback — ${analysis.analysisNote}`);
  }

  return {
    id: base.id,
    contactId: base.contactId,
    contactName: base.contactName,
    conversationId: base.conversationId,
    blastSentDate: matchedBlast.time || "",
    firstResponseDate: firstInbound ? messageTimestamp(firstInbound) : "",
    timeToFirstResponseMinutes,
    lastReplyDate: latestInbound ? messageTimestamp(latestInbound) : "",
    classification: analysis.classification,
    replySubcategory: analysis.replySubcategory,
    summary: analysis.summary,
    evidence: analysis.evidence,
    threadMessageCount: preBlast.length + postBlast.length + 1,
    blastContextMatched: true,
    confidence: analysis.replyConfidence,
    replyConfidence: analysis.replyConfidence,
    bookingConfidence: analysis.bookingConfidence,
    attributionConfidence: analysis.attributionConfidence,
    analysisMethod: analysis.analysisMethod,
    analysisNote: analysis.analysisNote,
    reviewStatus: analysis.reviewStatus,
    analysisStatus: "Analyzed",
    analyzed: true,
    serviceRelevance: analysis.serviceRelevance,
    relevanceReason: analysis.relevanceReason,
    doNotDisturb: base.doNotDisturb,
    dndChannel: base.dndChannel,
    scheduledService: analysis.scheduledService,
    schedulingStatus: analysis.schedulingStatus,
    serviceRequested: analysis.serviceRequested,
    serviceType: analysis.serviceType,
    appointmentDate: analysis.appointmentDate,
    blastAttribution: analysis.blastAttribution,
    promotionAppliedToExistingBooking: analysis.promotionAppliedToExistingBooking,
    blastGeneratedBooking: analysis.blastGeneratedBooking,
    blastAssistedBooking: analysis.blastAssistedBooking,
    jobValue: analysis.jobValue,
    jobValueStatus: analysis.jobValueStatus,
    preBlastContext: analysis.preBlastContext,
    postBlastSummary: analysis.postBlastSummary,
    bookingEvidence: analysis.bookingEvidence,
    attributionEvidence: analysis.attributionEvidence,
    exclusionReason: analysis.exclusionReason,
    evidenceExcerpts: analysis.evidenceExcerpts,
    individualBookings: analysis.individualBookings,
    manualReviewFlag: analysis.manualReviewFlag,
    manualReviewReason: analysis.manualReviewReason,
    historyIncomplete: fetched.historyIncomplete,
    historyWarning: fetched.historyWarning,
    manuallyCorrected: false,
    originalAiClassification: {
      classification: analysis.classification,
      schedulingStatus: analysis.schedulingStatus,
      serviceType: analysis.serviceType,
      blastAttribution: analysis.blastAttribution,
      jobValue: analysis.jobValue,
      appointmentDate: analysis.appointmentDate,
      replyConfidence: analysis.replyConfidence,
      bookingConfidence: analysis.bookingConfidence,
      attributionConfidence: analysis.attributionConfidence,
    },
    correctionReason: "",
    correctedAt: "",
    correctedByEmail: "",
    threadSnapshot: {
      preBlast: preBlast.slice(-25),
      matchedBlast,
      postBlast: postBlast.slice(0, 40),
    },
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
  const tagSet =
    state.tagMode === "search" && state.enrolledCount === undefined
      ? new Set(state.taggedIds || [])
      : null;
  const bulk = state.exportMode === "export";
  const perStep = bulk ? 10 : CONTACTS_PER_STEP;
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
  const searchInput = state.tagMode === "search" ? { ...input, replyTag: "" } : input;
  let preloaded: Record<string, SlimMessage[]> | null = null;
  if (bulk && batch.length) {
    preloaded = await store.loadMessages(batch.map((c) => c.id));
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
  if (batch.length) {
    log(
      "info",
      `Checked ${state.contactIndex}/${state.contacts.length} contacts (${analyzed} reply/replies classified in this batch).`,
    );
  }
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
    [
      aiCount ? "AI + validation" : "",
      ruleCount ? (aiConfig.apiKey ? "rules fallback + validation" : "rules + validation") : "",
    ]
      .filter(Boolean)
      .join(" + ") || "No classifications";

  // Broadcast size = unique contacts enrolled in the blast workflow
  const broadcastSize = state.enrolledCount ?? state.contacts.length;
  // Tagged contacts = exact number of contacts carrying the selected reply tag
  const taggedCount =
    state.enrolledCount !== undefined
      ? state.contacts.length
      : Math.max(0, broadcastSize - (state.stats.missingTag || 0) - (state.stats.fetchErrors || 0));

  const denominatorType = state.workflowId ? "workflow_enrollment" : "tagged_contacts";
  const metrics = computeBookingAttributionMetrics(replies, {
    broadcastSize,
    taggedContactCount: taggedCount,
    recipientDenominatorType: denominatorType,
  });

  const warnings: string[] = [];
  if (state.stats.incompleteHistoryCount) {
    warnings.push(
      `${state.stats.incompleteHistoryCount} contact(s) had truncated or multi-thread message history; attribution confidence was capped and flagged where applicable.`,
    );
  }
  if (state.stats.fetchErrors) {
    warnings.push(
      `${state.stats.fetchErrors} contact(s) encountered CRM read errors and could not be fully loaded.`,
    );
  }
  if (state.stats.appointmentScopeUnavailable) {
    warnings.push(
      "Calendar appointment read scope is not enabled on this token; booking verification relied on conversation message confirmations.",
    );
  }
  if (state.stats.callTranscriptScopeUnavailable) {
    warnings.push(
      "Call transcription read endpoint was unavailable for one or more phone calls; unconfirmed post-scheduling calls were flagged for Needs Review.",
    );
  }

  return {
    id: crypto.randomUUID(),
    clientId: client.id,
    clientName: client.name,
    locationId: client.locationId,
    dateStart: input.dateStart,
    dateEnd: input.dateEnd,
    replyTag: input.replyTag || "",
    workflowName: state.workflowName,
    messagePhrase: input.messagePhrase,
    messageType: "SMS",
    classificationVersion: CLASSIFICATION_VERSION,
    recipientDenominatorType: denominatorType,
    reanalyzedFromId: input.reanalyzedFromId ?? null,
    warnings,
    taggedContactCount: taggedCount,
    broadcastSize,
    scheduledCount: metrics.totalConfirmedBookings,
    confirmedBookingsCount: metrics.totalConfirmedBookings,
    newPaidBookingsCount: metrics.newPaidServiceBookings,
    directAttributedCount: metrics.directlyAttributedBookings,
    blastInfluencedCount: metrics.blastInfluencedBookings,
    organicUnrelatedCount: metrics.organicUnrelatedBookings,
    preExistingCount: metrics.preExistingBookings,
    existingJobContinuationCount: metrics.existingJobContinuations,
    warrantyCorrectiveCount: metrics.warrantyCorrectiveAppointments,
    complimentaryAftercareCount: metrics.complimentaryAftercare,
    schedulingPendingCount: metrics.schedulingPending,
    cancelledBookingsCount: metrics.cancelledBookings,
    attributionUncertainCount: metrics.attributionUncertain,
    manualReviewCount: metrics.needsManualReview,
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
      `${broadcastSize} unique contact(s) enrolled in the "${state.workflowName}" workflow in the selected dates (denominator: workflow enrollment).`,
      input.replyTag
        ? `${taggedCount} contact(s) carried the "${input.replyTag}" reply tag and were analyzed with 90-day pre-blast and full post-blast history.`
        : "",
      `${matched} tagged contact(s) matched the outbound blast phrase${state.stats.automatedSourceMatches ? " (automation source verified)" : ""}.`,
      `${analyzed.length} replied after their individual blast timestamp and were classified.`,
      `Blast-generated bookings: ${metrics.blastGeneratedBookings} direct + ${metrics.blastAssistedBookings} blast-assisted (${metrics.totalBlastRelatedBookings} total blast-related out of ${metrics.totalConfirmedBookings} confirmed booking(s)).`,
      state.stats.matchedNoReply
        ? `${state.stats.matchedNoReply} tagged contact(s) had the blast but no reply after it.`
        : "",
      state.stats.noBlastMatch
        ? `${state.stats.noBlastMatch} tagged contact(s) had no message containing the blast phrase.`
        : "",
      `${aiCount} classified by AI${ruleCount ? `, ${ruleCount} by rules` : ""} (v2 attribution + deterministic validation).`,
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

  if (state.stage === "conversations" && !state.exportMode) state.exportMode = "per-contact";
  return { state, logs };
}
