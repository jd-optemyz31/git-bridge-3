// Blast Analyzer v2 — Saved Report Mapping, Manual Corrections, & Non-Destructive Reanalysis.
// Server-only. Never touches external CRM records.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  normalizeBlastAttribution,
  normalizeSchedulingStatus,
  normalizeServiceType,
  type EvidenceExcerpt,
  type IndividualBooking,
  type OriginalAiSnapshot,
} from "./blast-attribution-types";
import { computeBookingAttributionMetrics } from "./blast-attribution-metrics";
import { readAiConfig } from "./blast-ai.server";
import { initialJobState, type BlastLogEntry } from "./blast-job-shared.server";
import { writeAuditLog, type BlastReply } from "./blast-core.server";

export function mapClassificationRowToReply(c: any, classificationVersion = "v1"): BlastReply {
  const isV1 = classificationVersion === "v1";
  const rawScheduling = c.scheduling_status;
  // Backward compatibility: v1 rows only stored `scheduled_service: boolean`
  const schedulingStatus =
    isV1 && (!rawScheduling || rawScheduling === "No Booking") && c.scheduled_service
      ? "Confirmed Booking"
      : normalizeSchedulingStatus(rawScheduling);
  const serviceType =
    isV1 && (!c.service_type || c.service_type === "Not Applicable") && c.scheduled_service
      ? "Unknown"
      : normalizeServiceType(c.service_type);
  const blastAttribution =
    isV1 &&
    (!c.blast_attribution || c.blast_attribution === "Not Applicable") &&
    c.scheduled_service
      ? "Attribution Uncertain"
      : normalizeBlastAttribution(c.blast_attribution);

  const analyzed =
    typeof c.analyzed === "boolean" ? c.analyzed : c.classification !== "Not analyzed";
  const replyConfidence = c.reply_confidence ?? c.confidence ?? null;

  return {
    id: c.id,
    contactId: c.contact_id ?? "",
    contactName: c.contact_name ?? "Unknown contact",
    conversationId: c.conversation_id ?? null,
    blastSentDate: c.blast_sent_date ?? "",
    firstResponseDate: c.first_response_date ?? "",
    timeToFirstResponseMinutes: c.time_to_first_response_minutes ?? null,
    lastReplyDate: c.last_reply_date ?? "",
    classification: c.classification ?? "Neutral",
    replySubcategory: c.reply_subcategory ?? "",
    summary: c.summary ?? "",
    evidence: c.evidence_message_ids ?? "",
    threadMessageCount: c.thread_message_count ?? 0,
    blastContextMatched: c.blast_context_matched ?? analyzed,
    confidence: replyConfidence,
    replyConfidence,
    bookingConfidence: c.booking_confidence ?? null,
    attributionConfidence: c.attribution_confidence ?? null,
    analysisMethod: c.analysis_method ?? "",
    analysisNote: "",
    reviewStatus: c.review_status ?? "Auto-classified",
    analysisStatus: c.analysis_status ?? (analyzed ? "Analyzed" : "Not analyzed"),
    analyzed,
    serviceRelevance: c.service_relevance ?? "Unclear",
    relevanceReason: c.relevance_reason ?? "",
    doNotDisturb: Boolean(c.do_not_disturb),
    dndChannel: c.dnd_channel ?? "",
    scheduledService: schedulingStatus === "Confirmed Booking",
    schedulingStatus,
    serviceRequested: c.service_requested ?? "",
    serviceType,
    appointmentDate: c.appointment_date ?? "",
    blastAttribution,
    promotionAppliedToExistingBooking: Boolean(c.promotion_applied_to_existing_booking),
    blastGeneratedBooking:
      schedulingStatus === "Confirmed Booking" &&
      serviceType === "New Paid Service" &&
      blastAttribution === "Directly Attributed to Blast",
    blastAssistedBooking:
      schedulingStatus === "Confirmed Booking" &&
      serviceType === "New Paid Service" &&
      blastAttribution === "Blast Influenced / Reactivated",
    jobValue: c.job_value != null ? Number(c.job_value) : null,
    jobValueStatus:
      c.job_value_status === "confirmed" || c.job_value_status === "estimated"
        ? c.job_value_status
        : "",
    preBlastContext: c.pre_blast_context ?? "",
    postBlastSummary: c.post_blast_summary ?? c.summary ?? "",
    bookingEvidence: c.booking_evidence ?? "",
    attributionEvidence: c.attribution_evidence ?? "",
    exclusionReason: c.exclusion_reason ?? "",
    evidenceExcerpts: Array.isArray(c.evidence_excerpts)
      ? (c.evidence_excerpts as EvidenceExcerpt[])
      : [],
    individualBookings: Array.isArray(c.individual_bookings)
      ? (c.individual_bookings as IndividualBooking[])
      : [],
    manualReviewFlag: Boolean(c.manual_review_flag),
    manualReviewReason: c.manual_review_reason ?? "",
    historyIncomplete: Boolean(c.history_incomplete),
    historyWarning: c.history_warning ?? "",
    manuallyCorrected: Boolean(c.manually_corrected),
    originalAiClassification:
      c.original_ai_classification && typeof c.original_ai_classification === "object"
        ? (c.original_ai_classification as OriginalAiSnapshot)
        : null,
    correctionReason: c.correction_reason ?? "",
    correctedAt: c.corrected_at ?? "",
    correctedByEmail: c.corrected_by_email ?? "",
    threadSnapshot:
      c.thread_snapshot && typeof c.thread_snapshot === "object" ? c.thread_snapshot : null,
  };
}

export type ManualCorrectionInput = {
  replyId: string;
  analysisId: string;
  classification: string;
  schedulingStatus: string;
  serviceType: string;
  blastAttribution: string;
  serviceRequested?: string | undefined;
  appointmentDate?: string | undefined;
  jobValue?: number | null | undefined;
  promotionAppliedToExistingBooking?: boolean | undefined;
  correctionReason: string;
};

/**
 * Persists an internal manual review override on `blast_reply_classifications`,
 * preserves the original AI snapshot on first override, enforces deterministic
 * invariants (Section 13), and recalculates `blast_analyses` dashboard metrics.
 * Never performs any external CRM call.
 */
export async function applyManualReplyCorrection(
  supabase: SupabaseClient<Database>,
  userId: string,
  userEmail: string,
  input: ManualCorrectionInput,
) {
  const { data: existing, error: fetchErr } = await supabase
    .from("blast_reply_classifications")
    .select("*")
    .eq("id", input.replyId)
    .eq("blast_analysis_id", input.analysisId)
    .single();
  if (fetchErr || !existing) throw new Error("Contact classification record not found.");

  const { data: reportRow, error: repErr } = await supabase
    .from("blast_analyses")
    .select("*")
    .eq("id", input.analysisId)
    .single();
  if (repErr || !reportRow) throw new Error("Blast report not found.");

  const schedulingStatus = normalizeSchedulingStatus(input.schedulingStatus);
  let serviceType = normalizeServiceType(input.serviceType);
  let blastAttribution = normalizeBlastAttribution(input.blastAttribution);
  let jobValue =
    input.jobValue != null && Number.isFinite(Number(input.jobValue))
      ? Math.max(0, Number(input.jobValue))
      : null;

  // Enforce deterministic Section 13 invariants on manual edits too
  if (schedulingStatus !== "Confirmed Booking") {
    serviceType = "Not Applicable";
    blastAttribution = "Not Applicable";
    jobValue = null;
  } else {
    if (serviceType === "Not Applicable") serviceType = "Unknown";
    if (
      serviceType === "Existing Booking" ||
      serviceType === "Existing Job / Continuation" ||
      serviceType === "Warranty / Corrective Work" ||
      serviceType === "Complimentary Aftercare"
    ) {
      blastAttribution = "Pre-Existing / Non-Attributable";
    } else if (serviceType === "New Paid Service" && blastAttribution === "Not Applicable") {
      blastAttribution = "Attribution Uncertain";
    }
  }

  const blastGeneratedBooking =
    schedulingStatus === "Confirmed Booking" &&
    serviceType === "New Paid Service" &&
    blastAttribution === "Directly Attributed to Blast";
  const blastAssistedBooking =
    schedulingStatus === "Confirmed Booking" &&
    serviceType === "New Paid Service" &&
    blastAttribution === "Blast Influenced / Reactivated";

  // Preserve original AI snapshot if not already saved
  const preservedOriginal: OriginalAiSnapshot =
    existing.original_ai_classification && typeof existing.original_ai_classification === "object"
      ? (existing.original_ai_classification as unknown as OriginalAiSnapshot)
      : {
          classification: existing.classification,
          schedulingStatus: normalizeSchedulingStatus(existing.scheduling_status),
          serviceType: normalizeServiceType(existing.service_type),
          blastAttribution: normalizeBlastAttribution(existing.blast_attribution),
          jobValue: existing.job_value != null ? Number(existing.job_value) : null,
          appointmentDate: existing.appointment_date ?? "",
          replyConfidence: existing.reply_confidence ?? existing.confidence ?? null,
          bookingConfidence: existing.booking_confidence ?? null,
          attributionConfidence: existing.attribution_confidence ?? null,
        };

  const nowIso = new Date().toISOString();
  const manualFlag =
    input.classification === "Needs review" ||
    schedulingStatus === "Needs Review" ||
    blastAttribution === "Attribution Uncertain";

  const { error: upErr } = await supabase
    .from("blast_reply_classifications")
    .update({
      classification: input.classification,
      scheduling_status: schedulingStatus,
      scheduled_service: schedulingStatus === "Confirmed Booking",
      service_type: serviceType,
      blast_attribution: blastAttribution,
      service_requested:
        input.serviceRequested !== undefined
          ? input.serviceRequested.trim() || null
          : existing.service_requested,
      appointment_date:
        input.appointmentDate !== undefined
          ? input.appointmentDate.trim() || null
          : existing.appointment_date,
      job_value: jobValue,
      job_value_status: jobValue != null ? "confirmed" : null,
      promotion_applied_to_existing_booking:
        input.promotionAppliedToExistingBooking ?? existing.promotion_applied_to_existing_booking,
      blast_generated_booking: blastGeneratedBooking,
      blast_assisted_booking: blastAssistedBooking,
      manual_review_flag: manualFlag,
      review_status: "Manually reviewed",
      manually_corrected: true,
      original_ai_classification: preservedOriginal as any,
      correction_reason: input.correctionReason.trim(),
      corrected_at: nowIso,
      corrected_by_user_id: userId,
      corrected_by_email: userEmail || null,
    })
    .eq("id", input.replyId);
  if (upErr) throw new Error(`Failed to save manual correction: ${upErr.message}`);

  // Reload all replies for this report and recalculate aggregate dashboard metrics
  const { data: allRows, error: listErr } = await supabase
    .from("blast_reply_classifications")
    .select("*")
    .eq("blast_analysis_id", input.analysisId);
  if (listErr) throw new Error(`Failed to reload replies: ${listErr.message}`);

  const mapped = (allRows ?? []).map((r) =>
    mapClassificationRowToReply(r, reportRow.classification_version || "v2"),
  );
  const analyzed = mapped.filter((r) => r.analyzed);
  const clsCounts = analyzed.reduce<Record<string, number>>((acc, r) => {
    acc[r.classification] = (acc[r.classification] || 0) + 1;
    return acc;
  }, {});
  const metrics = computeBookingAttributionMetrics(mapped, {
    broadcastSize: reportRow.broadcast_size ?? 0,
    taggedContactCount: reportRow.tagged_contact_count ?? 0,
    recipientDenominatorType: reportRow.recipient_denominator_type,
  });

  const { error: repUpErr } = await supabase
    .from("blast_analyses")
    .update({
      positive_count: clsCounts["Positive"] || 0,
      neutral_count: clsCounts["Neutral"] || 0,
      negative_count: clsCounts["Negative"] || 0,
      opt_out_count: clsCounts["Opt-out"] || 0,
      needs_review_count: clsCounts["Needs review"] || 0,
      scheduled_count: metrics.totalConfirmedBookings,
      confirmed_bookings_count: metrics.totalConfirmedBookings,
      new_paid_bookings_count: metrics.newPaidServiceBookings,
      direct_attributed_count: metrics.directlyAttributedBookings,
      blast_influenced_count: metrics.blastInfluencedBookings,
      organic_unrelated_count: metrics.organicUnrelatedBookings,
      pre_existing_count: metrics.preExistingBookings,
      existing_job_continuation_count: metrics.existingJobContinuations,
      warranty_corrective_count: metrics.warrantyCorrectiveAppointments,
      complimentary_aftercare_count: metrics.complimentaryAftercare,
      scheduling_pending_count: metrics.schedulingPending,
      cancelled_bookings_count: metrics.cancelledBookings,
      attribution_uncertain_count: metrics.attributionUncertain,
      manual_review_count: metrics.needsManualReview,
      updated_at: nowIso,
    })
    .eq("id", input.analysisId);
  if (repUpErr) throw new Error(`Failed to update report totals: ${repUpErr.message}`);

  await writeAuditLog(supabase, {
    userId,
    clientId: reportRow.client_id,
    action: "blast.reply.manual_correction",
    targetType: "blast_reply_classification",
    targetId: input.replyId,
    message: `Manual override applied (${input.classification} / ${schedulingStatus} / ${blastAttribution}): ${input.correctionReason.slice(0, 200)}`,
  });

  return { ok: true };
}

/**
 * Starts a non-destructive v2 reanalysis job from an existing saved report's parameters.
 * Original saved report and its rows remain completely untouched.
 */
export async function startReportReanalysisJob(
  supabase: SupabaseClient<Database>,
  userId: string,
  reportId: string,
): Promise<{ jobId: string }> {
  const { data: reportRow, error } = await supabase
    .from("blast_analyses")
    .select("*, clients(id, name, ghl_private_integration_token_encrypted)")
    .eq("id", reportId)
    .single();
  if (error || !reportRow) throw new Error("Saved report not found.");

  const clientJoin = (reportRow as Record<string, any>)["clients"];
  if (!clientJoin?.ghl_private_integration_token_encrypted) {
    throw new Error("This client has no private integration token configured.");
  }
  const workflowName = (reportRow.workflow_name_or_id || "").trim();
  if (!workflowName) {
    throw new Error(
      "This historical report has no saved workflow name. Start a new run on the Blast Analyzer page with the workflow name.",
    );
  }
  const replyTag = (reportRow.reply_tag || "").trim();
  if (!replyTag) {
    throw new Error(
      "This historical report has no saved reply tag. Start a new run on the Blast Analyzer page with a reply tag.",
    );
  }

  const aiConfig = readAiConfig();
  const logs: BlastLogEntry[] = [
    {
      at: new Date().toISOString(),
      level: "info",
      message: `v2 Reanalysis started from saved report ${reportId.slice(0, 8)} (original report preserved): ${clientJoin.name}, workflow "${workflowName}", ${reportRow.date_start} → ${reportRow.date_end}.`,
    },
    {
      at: new Date().toISOString(),
      level: aiConfig.apiKey ? "info" : "warn",
      message: aiConfig.apiKey
        ? `AI classification: ${aiConfig.provider} · ${aiConfig.model} (v2 pre/post-blast attribution).`
        : "No AI key configured — replies will be classified with contextual v2 rules + validation.",
    },
  ];

  const { data: job, error: jobErr } = await supabase
    .from("blast_jobs")
    .insert({
      client_id: reportRow.client_id,
      user_id: userId,
      status: "running",
      phase: "workflow",
      phase_label: "Finding workflow (v2 reanalysis)",
      percent: 1,
      reply_tag: replyTag,
      message_phrase: reportRow.message_phrase,
      workflow_name: workflowName,
      date_start: reportRow.date_start,
      date_end: reportRow.date_end,
      reanalyze_of_analysis_id: reportId,
      state: initialJobState() as any,
      logs: logs as any,
    })
    .select("id")
    .single();
  if (jobErr || !job) throw new Error(jobErr?.message || "Could not create reanalysis run.");
  return { jobId: job.id };
}
