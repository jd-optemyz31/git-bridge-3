// Blast Analyzer v2 — Aggregate Dashboard Metrics, Conversion Rates, & CSV Builder.
// Isomorphic: used by server persistence, manual-correction recalculation, UI, and tests.

import type {
  BlastAttribution,
  EvidenceExcerpt,
  IndividualBooking,
  OriginalAiSnapshot,
  RecipientDenominatorType,
  SchedulingStatus,
  ServiceType,
  ThreadTimelineMessage,
} from "./blast-attribution-types";
import { formatDurationMinutes } from "./blast-attribution-types";

export type BlastReplyV2Fields = {
  id: string;
  contactId: string;
  contactName: string;
  conversationId?: string | null | undefined;
  blastSentDate: string;
  firstResponseDate: string;
  timeToFirstResponseMinutes: number | null;
  lastReplyDate: string;
  classification: string;
  replySubcategory: string;
  summary: string;
  evidence: string;
  threadMessageCount: number;
  blastContextMatched: boolean;
  confidence: number | null;
  replyConfidence: number | null;
  bookingConfidence: number | null;
  attributionConfidence: number | null;
  analysisMethod: string;
  analysisNote: string;
  reviewStatus: string;
  analysisStatus: string;
  analyzed: boolean;
  serviceRelevance: string;
  relevanceReason: string;
  doNotDisturb: boolean;
  dndChannel: string;
  scheduledService: boolean;
  schedulingStatus: SchedulingStatus;
  serviceRequested: string;
  serviceType: ServiceType;
  appointmentDate: string;
  blastAttribution: BlastAttribution;
  promotionAppliedToExistingBooking: boolean;
  blastGeneratedBooking: boolean;
  blastAssistedBooking: boolean;
  jobValue: number | null;
  jobValueStatus: "confirmed" | "estimated" | "";
  preBlastContext: string;
  postBlastSummary: string;
  bookingEvidence: string;
  attributionEvidence: string;
  exclusionReason: string;
  evidenceExcerpts: EvidenceExcerpt[];
  individualBookings: IndividualBooking[];
  manualReviewFlag: boolean;
  manualReviewReason: string;
  historyIncomplete: boolean;
  historyWarning: string;
  manuallyCorrected: boolean;
  originalAiClassification: OriginalAiSnapshot | null;
  correctionReason: string;
  correctedAt: string;
  correctedByEmail: string;
  threadSnapshot?:
    | {
        preBlast: ThreadTimelineMessage[];
        matchedBlast?: ThreadTimelineMessage | undefined;
        postBlast: ThreadTimelineMessage[];
      }
    | null
    | undefined;
};

export type BookingAttributionSummary = {
  // Primary Campaign Conversion Headlines
  blastGeneratedBookings: number;
  blastAssistedBookings: number;
  totalBlastRelatedBookings: number;
  blastRelatedEstimatedValue: number;

  // Section 10 Breakdown
  totalConfirmedBookings: number;
  newPaidServiceBookings: number;
  directlyAttributedBookings: number;
  blastInfluencedBookings: number;
  organicUnrelatedBookings: number;
  preExistingBookings: number;
  existingJobContinuations: number;
  warrantyCorrectiveAppointments: number;
  complimentaryAftercare: number;
  schedulingPending: number;
  cancelledBookings: number;
  attributionUncertain: number;
  needsManualReview: number;
  automatedUnrelatedCount: number;
  promotionAppliedToExistingCount: number;

  // Individual vs Unique Customer Counts (Section 11)
  totalIndividualConfirmedBookings: number;
  totalIndividualBlastRelatedBookings: number;

  // Unique Customer Conversion Rates (Section 11)
  uniqueBlastRecipients: number;
  uniqueRespondents: number;
  positiveRespondents: number;
  uniqueDirectBookingCustomers: number;
  uniqueBlastRelatedBookingCustomers: number;
  positiveWithBlastBookingCustomers: number;

  replyRatePct: number;
  positiveResponseRatePct: number;
  directBookingRatePct: number;
  blastRelatedBookingRatePct: number;
  positiveToBookingConversionRatePct: number;
};

function pct(numerator: number, denominator: number): number {
  if (!denominator || denominator <= 0 || numerator <= 0) return 0;
  return Math.round((numerator / denominator) * 10000) / 100;
}

function uniqueKey(r: Pick<BlastReplyV2Fields, "contactId" | "id">, idx: number): string {
  return r.contactId?.trim() || r.id || `row-${idx}`;
}

export function computeBookingAttributionMetrics(
  replies: BlastReplyV2Fields[],
  opts: {
    broadcastSize: number;
    taggedContactCount: number;
    recipientDenominatorType?: RecipientDenominatorType | string | null | undefined;
  },
): BookingAttributionSummary {
  const analyzed = replies.filter((r) => r.analyzed);
  const uniqueRecipientCount = Math.max(
    opts.broadcastSize || 0,
    opts.taggedContactCount || 0,
    analyzed.length,
  );

  // Deduplicate by contactId for unique-customer conversion rates (Section 11)
  const respondentKeys = new Set<string>();
  const positiveKeys = new Set<string>();
  const directCustomerKeys = new Set<string>();
  const blastRelatedCustomerKeys = new Set<string>();
  const positiveWithBlastBookingKeys = new Set<string>();

  let totalConfirmedBookings = 0;
  let newPaidServiceBookings = 0;
  let directlyAttributedBookings = 0;
  let blastInfluencedBookings = 0;
  let organicUnrelatedBookings = 0;
  let preExistingBookings = 0;
  let existingJobContinuations = 0;
  let warrantyCorrectiveAppointments = 0;
  let complimentaryAftercare = 0;
  let schedulingPending = 0;
  let cancelledBookings = 0;
  let attributionUncertain = 0;
  let needsManualReview = 0;
  let automatedUnrelatedCount = 0;
  let promotionAppliedToExistingCount = 0;
  let blastRelatedEstimatedValue = 0;

  let totalIndividualConfirmedBookings = 0;
  let totalIndividualBlastRelatedBookings = 0;

  analyzed.forEach((r, idx) => {
    const key = uniqueKey(r, idx);
    const isAutomated = r.replySubcategory === "Automated / Unrelated Response";
    if (isAutomated) {
      automatedUnrelatedCount++;
    } else {
      respondentKeys.add(key);
    }

    if (r.classification === "Positive") positiveKeys.add(key);
    if (
      r.manualReviewFlag ||
      r.classification === "Needs review" ||
      r.schedulingStatus === "Needs Review"
    ) {
      needsManualReview++;
    }
    if (r.promotionAppliedToExistingBooking) promotionAppliedToExistingCount++;

    const st = r.schedulingStatus;
    if (st === "Scheduling Pending") {
      schedulingPending++;
    } else if (st === "Cancelled / Lost Booking") {
      cancelledBookings++;
    } else if (st === "Confirmed Booking") {
      totalConfirmedBookings++;

      // Count individual bookings when multiple services were discussed (e.g. Test 12)
      const confirmedItems = (r.individualBookings || []).filter(
        (b) => b.schedulingStatus === "Confirmed Booking",
      );
      if (confirmedItems.length > 0) {
        totalIndividualConfirmedBookings += confirmedItems.length;
        totalIndividualBlastRelatedBookings += confirmedItems.filter(
          (b) =>
            b.serviceType === "New Paid Service" &&
            (b.blastAttribution === "Directly Attributed to Blast" ||
              b.blastAttribution === "Blast Influenced / Reactivated"),
        ).length;
        // Also tally pre-existing sub-bookings when a customer added an add-on to an existing booking
        for (const sub of confirmedItems) {
          if (sub.excludedFromCampaign && confirmedItems.length > 1) {
            if (sub.serviceType === "Existing Booking") preExistingBookings++;
            else if (sub.serviceType === "Existing Job / Continuation") existingJobContinuations++;
            else if (sub.serviceType === "Warranty / Corrective Work")
              warrantyCorrectiveAppointments++;
            else if (sub.serviceType === "Complimentary Aftercare") complimentaryAftercare++;
          }
        }
      } else {
        totalIndividualConfirmedBookings += 1;
      }

      if (r.serviceType === "New Paid Service") {
        newPaidServiceBookings++;
        if (r.blastAttribution === "Directly Attributed to Blast") {
          directlyAttributedBookings++;
          directCustomerKeys.add(key);
          blastRelatedCustomerKeys.add(key);
          if (confirmedItems.length === 0) totalIndividualBlastRelatedBookings += 1;
          if (r.classification === "Positive") positiveWithBlastBookingKeys.add(key);
          if (r.jobValue != null && r.jobValue > 0) blastRelatedEstimatedValue += r.jobValue;
        } else if (r.blastAttribution === "Blast Influenced / Reactivated") {
          blastInfluencedBookings++;
          blastRelatedCustomerKeys.add(key);
          if (confirmedItems.length === 0) totalIndividualBlastRelatedBookings += 1;
          if (r.classification === "Positive") positiveWithBlastBookingKeys.add(key);
          if (r.jobValue != null && r.jobValue > 0) blastRelatedEstimatedValue += r.jobValue;
        } else if (r.blastAttribution === "Organic / Unrelated Booking") {
          organicUnrelatedBookings++;
        } else {
          attributionUncertain++;
        }
      } else if (r.serviceType === "Existing Booking") {
        preExistingBookings++;
      } else if (r.serviceType === "Existing Job / Continuation") {
        existingJobContinuations++;
      } else if (r.serviceType === "Warranty / Corrective Work") {
        warrantyCorrectiveAppointments++;
      } else if (r.serviceType === "Complimentary Aftercare") {
        complimentaryAftercare++;
      } else {
        attributionUncertain++;
      }
    }
  });

  const blastGeneratedBookings = directlyAttributedBookings;
  const blastAssistedBookings = blastInfluencedBookings;
  const totalBlastRelatedBookings = blastGeneratedBookings + blastAssistedBookings;

  const uniqueRespondents = respondentKeys.size;
  const positiveRespondents = positiveKeys.size;
  const uniqueDirectBookingCustomers = directCustomerKeys.size;
  const uniqueBlastRelatedBookingCustomers = blastRelatedCustomerKeys.size;
  const positiveWithBlastBookingCustomers = positiveWithBlastBookingKeys.size;

  return {
    blastGeneratedBookings,
    blastAssistedBookings,
    totalBlastRelatedBookings,
    blastRelatedEstimatedValue: Math.round(blastRelatedEstimatedValue * 100) / 100,

    totalConfirmedBookings,
    newPaidServiceBookings,
    directlyAttributedBookings,
    blastInfluencedBookings,
    organicUnrelatedBookings,
    preExistingBookings,
    existingJobContinuations,
    warrantyCorrectiveAppointments,
    complimentaryAftercare,
    schedulingPending,
    cancelledBookings,
    attributionUncertain,
    needsManualReview,
    automatedUnrelatedCount,
    promotionAppliedToExistingCount,

    totalIndividualConfirmedBookings,
    totalIndividualBlastRelatedBookings,

    uniqueBlastRecipients: uniqueRecipientCount,
    uniqueRespondents,
    positiveRespondents,
    uniqueDirectBookingCustomers,
    uniqueBlastRelatedBookingCustomers,
    positiveWithBlastBookingCustomers,

    replyRatePct: pct(uniqueRespondents, uniqueRecipientCount),
    positiveResponseRatePct: pct(positiveRespondents, uniqueRecipientCount),
    directBookingRatePct: pct(uniqueDirectBookingCustomers, uniqueRecipientCount),
    blastRelatedBookingRatePct: pct(uniqueBlastRelatedBookingCustomers, uniqueRecipientCount),
    positiveToBookingConversionRatePct: pct(positiveWithBlastBookingCustomers, positiveRespondents),
  };
}

function csvCell(value: unknown): string {
  const str = value == null ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildBlastReportCsv(opts: {
  clientName: string;
  workflowName?: string | null | undefined;
  dateStart: string;
  dateEnd: string;
  classificationVersion: string;
  replies: BlastReplyV2Fields[];
}): string {
  const headers = [
    "Contact Name",
    "Contact ID",
    "Analyzed",
    "Blast Sent Date",
    "First Response Date",
    "Time to First Response",
    "Last Response Date",
    "Reply Classification",
    "Reply Subcategory",
    "Scheduling Status",
    "Service Requested",
    "Service Type",
    "Appointment Date",
    "Blast Attribution",
    "Blast-Generated Booking",
    "Blast-Assisted Booking",
    "Promotion Applied to Existing Booking",
    "Job Value",
    "Job Value Status",
    "Reply Confidence (%)",
    "Booking Confidence (%)",
    "Attribution Confidence (%)",
    "Manual Review Flag",
    "Manual Review Reason",
    "Manually Corrected",
    "Correction Reason",
    "Original AI Classification",
    "Analysis Method",
    "Analysis Summary",
    "Pre-Blast Context",
    "Post-Blast Summary",
    "Booking Evidence",
    "Attribution Evidence",
    "Exclusion Reason",
    "History Incomplete",
    "History Warning",
    "Classification Version",
  ];

  const rows = opts.replies.map((r) => [
    r.contactName,
    r.contactId,
    r.analyzed ? "Yes" : "No",
    r.blastSentDate,
    r.firstResponseDate,
    formatDurationMinutes(r.timeToFirstResponseMinutes),
    r.lastReplyDate,
    r.classification,
    r.replySubcategory,
    r.schedulingStatus,
    r.serviceRequested,
    r.serviceType,
    r.appointmentDate,
    r.blastAttribution,
    r.blastGeneratedBooking ? "Yes" : "No",
    r.blastAssistedBooking ? "Yes" : "No",
    r.promotionAppliedToExistingBooking ? "Yes" : "No",
    r.jobValue != null ? r.jobValue.toFixed(2) : "",
    r.jobValueStatus,
    r.replyConfidence != null ? Math.round(r.replyConfidence * 100) : "",
    r.bookingConfidence != null ? Math.round(r.bookingConfidence * 100) : "",
    r.attributionConfidence != null ? Math.round(r.attributionConfidence * 100) : "",
    r.manualReviewFlag ? "Yes" : "No",
    r.manualReviewReason,
    r.manuallyCorrected ? "Yes" : "No",
    r.correctionReason,
    r.originalAiClassification
      ? `${r.originalAiClassification.classification} / ${r.originalAiClassification.schedulingStatus} / ${r.originalAiClassification.blastAttribution}`
      : "",
    r.analysisMethod,
    r.summary,
    r.preBlastContext,
    r.postBlastSummary,
    r.bookingEvidence,
    r.attributionEvidence,
    r.exclusionReason,
    r.historyIncomplete ? "Yes" : "No",
    r.historyWarning,
    opts.classificationVersion,
  ]);

  return [headers.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))].join(
    "\r\n",
  );
}
