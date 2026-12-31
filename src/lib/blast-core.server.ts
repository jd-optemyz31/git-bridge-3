// Blast Analyzer — core analysis types, live runner, and Cloud persistence.
// Server-only.

import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  contactId,
  contactName,
  isOutboundMessage,
  messageContactId,
  messageText,
} from "./blast-helpers.server";
import {
  highLevelExportMessages,
  highLevelSearchContacts,
  type HlClient,
} from "./blast-highlevel.server";
import {
  blastThreadForContact,
  contactDndStatus,
  blastContactAnalysisState,
} from "./blast-rules.server";
import { classifyBlastReplyWithAi, type BlastAiConfig } from "./blast-ai.server";
import { blastProgress, mapWithConcurrency, type BlastProgress } from "./blast-progress.server";
import {
  CLASSIFICATION_VERSION,
  type RecipientDenominatorType,
} from "./blast-attribution-types";
import {
  computeBookingAttributionMetrics,
  type BlastReplyV2Fields,
} from "./blast-attribution-metrics";

export type BlastReply = BlastReplyV2Fields;

export type BlastAnalysis = {
  id: string;
  clientId: string;
  clientName: string;
  locationId?: string | null | undefined;
  dateStart: string;
  dateEnd: string;
  replyTag: string;
  workflowName: string;
  messagePhrase: string;
  messageType: string;
  classificationVersion: string;
  recipientDenominatorType: RecipientDenominatorType;
  reanalyzedFromId?: string | null | undefined;
  warnings: string[];
  taggedContactCount: number;
  broadcastSize: number;
  scheduledCount: number;
  confirmedBookingsCount: number;
  newPaidBookingsCount: number;
  directAttributedCount: number;
  blastInfluencedCount: number;
  organicUnrelatedCount: number;
  preExistingCount: number;
  existingJobContinuationCount: number;
  warrantyCorrectiveCount: number;
  complimentaryAftercareCount: number;
  schedulingPendingCount: number;
  cancelledBookingsCount: number;
  attributionUncertainCount: number;
  manualReviewCount: number;
  totalRepliedContacts: number;
  analyzedContactCount: number;
  matchedBlastCount: number;
  noBlastMatchCount: number;
  matchedBlastWithoutReplyCount: number;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  optOutCount: number;
  needsReviewCount: number;
  summary: string;
  source: string;
  analysisMethod: string;
  replies: BlastReply[];
  createdAt: string;
};

export function emptyUnanalyzedReply(
  base: {
    id: string;
    contactId: string;
    contactName: string;
    conversationId?: string | null | undefined;
    doNotDisturb: boolean;
    dndChannel: string;
  },
  status: string,
  reason: string,
  extra: Partial<BlastReply> = {},
): BlastReply {
  return {
    id: base.id,
    contactId: base.contactId,
    contactName: base.contactName,
    conversationId: base.conversationId ?? null,
    blastSentDate: "",
    firstResponseDate: "",
    timeToFirstResponseMinutes: null,
    lastReplyDate: "",
    classification: "Not analyzed",
    replySubcategory: "",
    summary: reason,
    evidence: status,
    threadMessageCount: 0,
    blastContextMatched: false,
    confidence: null,
    replyConfidence: null,
    bookingConfidence: null,
    attributionConfidence: null,
    analysisMethod: "Not analyzed",
    analysisNote: "",
    reviewStatus: status,
    analysisStatus: status,
    analyzed: false,
    serviceRelevance: "Unclear",
    relevanceReason: reason,
    doNotDisturb: base.doNotDisturb,
    dndChannel: base.dndChannel,
    scheduledService: false,
    schedulingStatus: "No Booking",
    serviceRequested: "",
    serviceType: "Not Applicable",
    appointmentDate: "",
    blastAttribution: "Not Applicable",
    promotionAppliedToExistingBooking: false,
    blastGeneratedBooking: false,
    blastAssistedBooking: false,
    jobValue: null,
    jobValueStatus: "",
    preBlastContext: "",
    postBlastSummary: "",
    bookingEvidence: "",
    attributionEvidence: "",
    exclusionReason: reason,
    evidenceExcerpts: [],
    individualBookings: [],
    manualReviewFlag: false,
    manualReviewReason: "",
    historyIncomplete: false,
    historyWarning: "",
    manuallyCorrected: false,
    originalAiClassification: null,
    correctionReason: "",
    correctedAt: "",
    correctedByEmail: "",
    threadSnapshot: null,
    ...extra,
  };
}

export async function generateLiveBlastAnalysis({
  client,
  token,
  dateStart,
  dateEnd,
  replyTag,
  workflowName,
  messagePhrase,
  aiConfig,
  onProgress,
}: {
  client: HlClient;
  token: string;
  dateStart: string;
  dateEnd: string;
  replyTag: string;
  workflowName: string;
  messagePhrase: string;
  aiConfig: BlastAiConfig;
  onProgress?: ((p: BlastProgress) => void | Promise<void>) | undefined;
}): Promise<BlastAnalysis> {
  if (onProgress) await onProgress(blastProgress("contacts", { count: 0 }));
  const contacts = await highLevelSearchContacts(client, token, {
    dateStart,
    dateEnd,
    replyTag,
    limit: 100,
    maxPages: 500,
    createdDateFilter: false,
    onPageProgress: ({ mode, count }) => onProgress?.(blastProgress("contacts", { mode, count })),
  });

  const lookbackStart = new Date(Date.parse(`${dateStart}T00:00:00.000Z`) - 90 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const cutoffEnd = new Date().toISOString().slice(0, 10);
  const effectiveEnd = cutoffEnd > dateEnd ? cutoffEnd : dateEnd;
  const messageWindowCount = dailyUtcWindowsCount(lookbackStart, effectiveEnd);
  if (onProgress)
    await onProgress(blastProgress("messages", { done: 0, total: messageWindowCount }));
  const messages = await highLevelExportMessages(client, token, {
    dateStart: lookbackStart,
    dateEnd: effectiveEnd,
    onWindowProgress: ({ done, total, messageCount }) =>
      onProgress?.(
        blastProgress("messages", {
          done,
          total,
          count: messageCount,
          detail: `${done} of ${total} date windows exported; ${messageCount.toLocaleString()} messages loaded read-only.`,
        }),
      ),
  });

  if (onProgress) await onProgress(blastProgress("matching", { count: contacts.length }));
  const contactIds = new Set(contacts.map((c) => contactId(c)));
  const contactContexts = contacts.map((contact) => {
    const id = contactId(contact);
    const ctx = blastThreadForContact(messages, id, messagePhrase, { dateStart, dateEnd });
    return {
      contact,
      contactId: id,
      ...ctx,
    };
  });

  const contactsWithMatchedBlast = contactContexts.filter((c) => c.blastFound);
  const contactsWithInboundReplies = contactContexts.filter((c) => c.blastFound && c.latest);
  const total = contactContexts.length;
  if (onProgress) await onProgress(blastProgress("classifying", { done: 0, total }));

  let progressDone = 0;
  const replies = await mapWithConcurrency(contactContexts, 5, async (ctx) => {
    const dndStatus = contactDndStatus(ctx.contact, ctx.matchedBlast?.channel || "SMS");
    const analysisState = blastContactAnalysisState({
      blastFound: ctx.blastFound,
      latest: ctx.latest,
    });
    if (!analysisState.eligible) {
      progressDone++;
      if (onProgress) await onProgress(blastProgress("classifying", { done: progressDone, total }));
      return emptyUnanalyzedReply(
        {
          id: crypto.randomUUID(),
          contactId: ctx.contactId,
          contactName: contactName(ctx.contact),
          doNotDisturb: dndStatus.isDnd,
          dndChannel: dndStatus.isDnd ? dndStatus.channel : "",
        },
        analysisState.status,
        analysisState.reason,
        {
          blastSentDate: ctx.blastSentDate,
          lastReplyDate: ctx.lastReplyDate,
          blastContextMatched: ctx.blastFound,
          threadMessageCount: ctx.postBlast.length,
        },
      );
    }

    const analysis = await classifyBlastReplyWithAi({
      phrase: messagePhrase,
      promotedOffer: ctx.matchedBlast?.text || "",
      blastSentDate: ctx.blastSentDate,
      preBlast: ctx.preBlast,
      matchedBlast: ctx.matchedBlast,
      postBlast: ctx.postBlast,
      dndStatus,
      aiConfig,
    });
    progressDone++;
    if (onProgress) await onProgress(blastProgress("classifying", { done: progressDone, total }));
    return {
      id: crypto.randomUUID(),
      contactId: ctx.contactId,
      contactName: contactName(ctx.contact),
      conversationId: null,
      blastSentDate: ctx.blastSentDate,
      firstResponseDate: ctx.firstResponseDate,
      timeToFirstResponseMinutes: ctx.timeToFirstResponseMinutes,
      lastReplyDate: ctx.lastReplyDate,
      classification: analysis.classification,
      replySubcategory: analysis.replySubcategory,
      summary: analysis.summary,
      evidence: analysis.evidence,
      threadMessageCount: ctx.preBlast.length + ctx.postBlast.length + 1,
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
      doNotDisturb: dndStatus.isDnd,
      dndChannel: dndStatus.isDnd ? dndStatus.channel : "",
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
      historyIncomplete: false,
      historyWarning: "",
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
        preBlast: ctx.preBlast.slice(-25),
        matchedBlast: ctx.matchedBlast,
        postBlast: ctx.postBlast.slice(0, 40),
      },
    } satisfies BlastReply;
  });

  const phraseMatches = messages.filter((m) => {
    if (!messagePhrase) return false;
    const cid = messageContactId(m);
    return (
      isOutboundMessage(m) &&
      !contactIds.has(cid) &&
      messageText(m).toLowerCase().includes(messagePhrase.toLowerCase())
    );
  });
  const broadcastSize = contacts.length + phraseMatches.length;
  const analyzedReplies = replies.filter((r) => r.analyzed);
  const counts = analyzedReplies.reduce<Record<string, number>>((acc, r) => {
    acc[r.classification] = (acc[r.classification] || 0) + 1;
    return acc;
  }, {});
  const metrics = computeBookingAttributionMetrics(replies, {
    broadcastSize,
    taggedContactCount: contacts.length,
    recipientDenominatorType: "verified_delivery",
  });

  return {
    id: crypto.randomUUID(),
    clientId: client.id,
    clientName: client.name,
    locationId: client.locationId,
    dateStart,
    dateEnd,
    replyTag,
    workflowName,
    messagePhrase,
    messageType: "SMS",
    classificationVersion: CLASSIFICATION_VERSION,
    recipientDenominatorType: "verified_delivery",
    warnings: [],
    taggedContactCount: contacts.length,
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
    totalRepliedContacts: analyzedReplies.length,
    analyzedContactCount: analyzedReplies.length,
    matchedBlastCount: contactsWithMatchedBlast.length,
    noBlastMatchCount: Math.max(0, contacts.length - contactsWithMatchedBlast.length),
    matchedBlastWithoutReplyCount: Math.max(
      0,
      contactsWithMatchedBlast.length - contactsWithInboundReplies.length,
    ),
    positiveCount: counts["Positive"] || 0,
    neutralCount: counts["Neutral"] || 0,
    negativeCount: counts["Negative"] || 0,
    optOutCount: counts["Opt-out"] || 0,
    needsReviewCount: counts["Needs review"] || 0,
    summary: `${contacts.length} tagged contact(s) evaluated with 90-day pre-blast and full post-blast history.`,
    source: "live",
    analysisMethod: aiConfig.apiKey ? "AI + validation" : "Rules + validation",
    replies,
    createdAt: new Date().toISOString(),
  };
}

function dailyUtcWindowsCount(dateStart: string, dateEnd: string): number {
  if (!dateStart || !dateEnd) return 1;
  const rangeStart = Date.parse(`${dateStart}T00:00:00.000Z`);
  const rangeEnd = Date.parse(`${dateEnd}T23:59:59.999Z`);
  if (!Number.isFinite(rangeStart) || !Number.isFinite(rangeEnd) || rangeStart > rangeEnd) return 1;
  return Math.max(1, Math.round((rangeEnd - rangeStart) / 86_400_000) + 1);
}

export async function persistBlastAnalysis(
  supabase: SupabaseClient<Database>,
  analysis: BlastAnalysis,
  userId: string,
): Promise<string> {
  const { data, error } = await supabase
    .from("blast_analyses")
    .insert({
      id: analysis.id,
      client_id: analysis.clientId,
      date_start: analysis.dateStart,
      date_end: analysis.dateEnd,
      reply_tag: analysis.replyTag,
      workflow_name_or_id: analysis.workflowName || null,
      message_phrase: analysis.messagePhrase,
      classification_version: analysis.classificationVersion || CLASSIFICATION_VERSION,
      recipient_denominator_type: analysis.recipientDenominatorType || "workflow_enrollment",
      reanalyzed_from_id: analysis.reanalyzedFromId || null,
      warnings: (analysis.warnings || []) as any,
      total_replied_contacts: analysis.totalRepliedContacts,
      tagged_contact_count: analysis.taggedContactCount,
      broadcast_size: analysis.broadcastSize,
      scheduled_count: analysis.confirmedBookingsCount,
      confirmed_bookings_count: analysis.confirmedBookingsCount,
      new_paid_bookings_count: analysis.newPaidBookingsCount,
      direct_attributed_count: analysis.directAttributedCount,
      blast_influenced_count: analysis.blastInfluencedCount,
      organic_unrelated_count: analysis.organicUnrelatedCount,
      pre_existing_count: analysis.preExistingCount,
      existing_job_continuation_count: analysis.existingJobContinuationCount,
      warranty_corrective_count: analysis.warrantyCorrectiveCount,
      complimentary_aftercare_count: analysis.complimentaryAftercareCount,
      scheduling_pending_count: analysis.schedulingPendingCount,
      cancelled_bookings_count: analysis.cancelledBookingsCount,
      attribution_uncertain_count: analysis.attributionUncertainCount,
      manual_review_count: analysis.manualReviewCount,
      positive_count: analysis.positiveCount,
      negative_count: analysis.negativeCount,
      neutral_count: analysis.neutralCount,
      opt_out_count: analysis.optOutCount,
      needs_review_count: analysis.needsReviewCount,
      analysis_method: analysis.analysisMethod || null,
      summary: analysis.summary,
      created_by_user_id: userId,
    })
    .select("id")
    .single();
  if (error) throw new Error(`Failed to save blast analysis: ${error.message}`);

  const analysisId = data.id;
  const rows = analysis.replies.map((r) => ({
    blast_analysis_id: analysisId,
    contact_id: r.contactId || null,
    contact_name: r.contactName || null,
    conversation_id: r.conversationId || null,
    classification: r.classification,
    reply_subcategory: r.replySubcategory || null,
    summary: r.summary || null,
    evidence_message_ids: r.evidence ? r.evidence.slice(0, 500) : null,
    confidence: r.replyConfidence ?? r.confidence ?? null,
    reply_confidence: r.replyConfidence ?? r.confidence ?? null,
    booking_confidence: r.bookingConfidence ?? null,
    attribution_confidence: r.attributionConfidence ?? null,
    analysis_method: r.analysisMethod || null,
    analysis_status: r.analysisStatus || (r.analyzed ? "Analyzed" : "Not analyzed"),
    analyzed: r.analyzed,
    blast_context_matched: r.blastContextMatched,
    thread_message_count: r.threadMessageCount || 0,
    service_relevance: r.serviceRelevance || null,
    relevance_reason: r.relevanceReason || null,
    do_not_disturb: r.doNotDisturb,
    dnd_channel: r.dndChannel || null,
    review_status: r.reviewStatus || "Auto-classified",
    scheduled_service: r.schedulingStatus === "Confirmed Booking",
    scheduling_status: r.schedulingStatus,
    service_requested: r.serviceRequested || null,
    service_type: r.serviceType,
    appointment_date: r.appointmentDate || null,
    blast_attribution: r.blastAttribution,
    promotion_applied_to_existing_booking: r.promotionAppliedToExistingBooking,
    blast_generated_booking: r.blastGeneratedBooking,
    blast_assisted_booking: r.blastAssistedBooking,
    job_value: r.jobValue,
    job_value_status: r.jobValueStatus || null,
    blast_sent_date: r.blastSentDate || null,
    first_response_date: r.firstResponseDate || null,
    time_to_first_response_minutes: r.timeToFirstResponseMinutes,
    last_reply_date: r.lastReplyDate || null,
    pre_blast_context: r.preBlastContext || null,
    post_blast_summary: r.postBlastSummary || null,
    booking_evidence: r.bookingEvidence || null,
    attribution_evidence: r.attributionEvidence || null,
    exclusion_reason: r.exclusionReason || null,
    evidence_excerpts: (r.evidenceExcerpts || []) as any,
    individual_bookings: (r.individualBookings || []) as any,
    manual_review_flag: r.manualReviewFlag,
    manual_review_reason: r.manualReviewReason || null,
    history_incomplete: r.historyIncomplete,
    history_warning: r.historyWarning || null,
    manually_corrected: r.manuallyCorrected,
    original_ai_classification: (r.originalAiClassification ?? null) as any,
    correction_reason: r.correctionReason || null,
    corrected_at: r.correctedAt || null,
    corrected_by_email: r.correctedByEmail || null,
    thread_snapshot: (r.threadSnapshot ?? null) as any,
  }));

  for (let i = 0; i < rows.length; i += 250) {
    const { error: clsErr } = await supabase
      .from("blast_reply_classifications")
      .insert(rows.slice(i, i + 250));
    if (clsErr) throw new Error(`Failed to save classifications: ${clsErr.message}`);
  }
  return analysisId;
}

export async function writeAuditLog(
  supabase: SupabaseClient<Database>,
  event: {
    userId?: string | null | undefined;
    clientId?: string | null | undefined;
    action: string;
    targetType?: string | undefined;
    targetId?: string | undefined;
    status?: string | undefined;
    message?: string | undefined;
  },
): Promise<void> {
  try {
    await supabase.from("api_audit_logs").insert({
      user_id: event.userId || null,
      client_id: event.clientId || null,
      action: String(event.action || "unknown").slice(0, 120),
      target_type: String(event.targetType || "").slice(0, 80),
      target_id: String(event.targetId || "").slice(0, 160),
      status: event.status === "failure" ? "failure" : "success",
      message: String(event.message || "").slice(0, 500),
    });
  } catch {
    // audit is best-effort
  }
}
