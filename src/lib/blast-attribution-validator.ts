// Blast Analyzer v2 — Deterministic Post-Classification Validator & Contextual Rules Engine.
// Enforces Section 7, 8, 9, and 13 invariants on both AI and rules-fallback outputs.

import {
  clampScore,
  normalizeBlastAttribution,
  normalizeSchedulingStatus,
  normalizeServiceType,
  type BlastAttribution,
  type EvidenceExcerpt,
  type IndividualBooking,
  type SchedulingStatus,
  type ServiceType,
  type ThreadTimelineMessage,
  type VerifiedAppointment,
} from "./blast-attribution-types";
import {
  buildRealEvidenceExcerpts,
  evaluatePostBlastInboundAuthenticity,
  inspectTimelineSignals,
  isCustomerOptOutMessage,
} from "./blast-attribution-signals";

export type RawAttributionCandidate = {
  classification: string;
  replySubcategory?: string | undefined;
  serviceRelevance?: string | undefined;
  relevanceReason?: string | undefined;
  summary?: string | undefined;
  evidence?: string | undefined;
  schedulingStatus?: string | undefined;
  serviceRequested?: string | undefined;
  serviceType?: string | undefined;
  appointmentDate?: string | undefined;
  blastAttribution?: string | undefined;
  promotionAppliedToExistingBooking?: boolean | undefined;
  jobValue?: number | null | undefined;
  jobValueStatus?: string | undefined;
  replyConfidence?: number | null | undefined;
  bookingConfidence?: number | null | undefined;
  attributionConfidence?: number | null | undefined;
  preBlastContext?: string | undefined;
  postBlastSummary?: string | undefined;
  bookingEvidence?: string | undefined;
  attributionEvidence?: string | undefined;
  exclusionReason?: string | undefined;
  manualReviewReason?: string | undefined;
  individualBookings?: IndividualBooking[] | undefined;
  analysisMethod: string;
  analysisNote?: string | undefined;
};

export type ValidatedAttributionOutput = {
  classification: string;
  replySubcategory: string;
  serviceRelevance: string;
  relevanceReason: string;
  summary: string;
  evidence: string;
  schedulingStatus: SchedulingStatus;
  serviceRequested: string;
  serviceType: ServiceType;
  appointmentDate: string;
  blastAttribution: BlastAttribution;
  promotionAppliedToExistingBooking: boolean;
  blastGeneratedBooking: boolean;
  blastAssistedBooking: boolean;
  scheduledService: boolean;
  jobValue: number | null;
  jobValueStatus: "confirmed" | "estimated" | "";
  replyConfidence: number;
  bookingConfidence: number;
  attributionConfidence: number;
  preBlastContext: string;
  postBlastSummary: string;
  bookingEvidence: string;
  attributionEvidence: string;
  exclusionReason: string;
  manualReviewFlag: boolean;
  manualReviewReason: string;
  reviewStatus: string;
  individualBookings: IndividualBooking[];
  evidenceExcerpts: EvidenceExcerpt[];
  analysisMethod: string;
  analysisNote: string;
};

export function validateAndNormalizeAttribution(opts: {
  candidate: RawAttributionCandidate;
  preBlast: ThreadTimelineMessage[];
  matchedBlast?: ThreadTimelineMessage | undefined;
  postBlast: ThreadTimelineMessage[];
  verifiedAppointments?: VerifiedAppointment[];
  historyIncomplete?: boolean;
  historyWarning?: string;
  isRulesFallback?: boolean;
}): ValidatedAttributionOutput {
  const {
    candidate,
    preBlast,
    matchedBlast,
    postBlast,
    verifiedAppointments = [],
    historyIncomplete = false,
    historyWarning = "",
    isRulesFallback = false,
  } = opts;

  const authenticity = evaluatePostBlastInboundAuthenticity(postBlast);
  const signals = inspectTimelineSignals({
    preBlast,
    matchedBlast,
    postBlast,
    verifiedAppointments,
  });
  const excerpts = buildRealEvidenceExcerpts({ preBlast, matchedBlast, postBlast });

  let classification = candidate.classification || "Neutral";
  let replySubcategory = candidate.replySubcategory || "";
  let schedulingStatus = normalizeSchedulingStatus(candidate.schedulingStatus);
  let serviceType = normalizeServiceType(candidate.serviceType);
  let blastAttribution = normalizeBlastAttribution(candidate.blastAttribution);
  let promotionAppliedToExistingBooking = Boolean(candidate.promotionAppliedToExistingBooking);
  let jobValue =
    candidate.jobValue != null && Number.isFinite(Number(candidate.jobValue))
      ? Math.max(0, Number(candidate.jobValue))
      : null;
  let jobValueStatus: "confirmed" | "estimated" | "" =
    candidate.jobValueStatus === "confirmed" || candidate.jobValueStatus === "estimated"
      ? candidate.jobValueStatus
      : jobValue != null
        ? "estimated"
        : "";

  let replyConfidence = clampScore(candidate.replyConfidence, 0.8);
  let bookingConfidence = clampScore(candidate.bookingConfidence, 0.8);
  let attributionConfidence = clampScore(candidate.attributionConfidence, 0.8);

  const preBlastContext =
    candidate.preBlastContext ||
    (preBlast.length
      ? `${preBlast.length} message(s) found prior to the blast.`
      : "No conversation history prior to this blast.");
  const postBlastSummary = candidate.postBlastSummary || candidate.summary || "";
  let bookingEvidence = candidate.bookingEvidence || "";
  let attributionEvidence = candidate.attributionEvidence || "";
  let exclusionReason = candidate.exclusionReason || "";
  const validationNotes: string[] = [];

  // 1. Automated / Unrelated Inbound Guard (Section 8, Test 8)
  if (authenticity.allAutomatedOrUnrelated) {
    classification = "Neutral";
    replySubcategory = "Automated / Unrelated Response";
    schedulingStatus = "No Booking";
    serviceType = "Not Applicable";
    blastAttribution = "Not Applicable";
    promotionAppliedToExistingBooking = false;
    jobValue = null;
    jobValueStatus = "";
    bookingEvidence =
      "Inbound message was detected as an automated or third-party business message.";
    attributionEvidence = "";
    exclusionReason =
      "Automated or third-party promotional/notification message, not a customer lead.";
    replyConfidence = Math.max(replyConfidence, 0.9);
    bookingConfidence = 0.95;
    attributionConfidence = 0.95;
    validationNotes.push("Automated / unrelated inbound message excluded from leads and bookings.");
  } else if (authenticity.hasCustomerOptOut) {
    classification = "Opt-out";
  } else if (classification === "Opt-out" && !authenticity.hasCustomerOptOut) {
    const hasRawStop = postBlast.some(
      (m) =>
        String(m.direction || "").toLowerCase() === "inbound" && isCustomerOptOutMessage(m.text),
    );
    if (!hasRawStop) {
      classification = "Neutral";
      validationNotes.push(
        "Cleared false-positive Opt-out lacking explicit customer opt-out instruction.",
      );
    }
  }

  // 2. Chronological False-Positive Scheduling Overrides (Section 7 & Section 9)
  if (!authenticity.allAutomatedOrUnrelated) {
    if (signals.cancelledWithoutRebook) {
      if (schedulingStatus === "Confirmed Booking") {
        validationNotes.push(
          "Overrode Confirmed Booking to Cancelled / Lost Booking due to later cancellation without rebooking.",
        );
      }
      schedulingStatus = "Cancelled / Lost Booking";
      exclusionReason =
        exclusionReason || "Appointment was cancelled and no replacement booking was confirmed.";
    } else if (signals.slotTakenWithoutRebook) {
      if (schedulingStatus === "Confirmed Booking") {
        validationNotes.push(
          "Overrode Confirmed Booking to Scheduling Pending because offered slot was taken before confirmation.",
        );
      }
      schedulingStatus = "Scheduling Pending";
      exclusionReason =
        exclusionReason ||
        "Offered appointment slot was taken by another customer without rebooking.";
    } else if (signals.unresolvedNegotiation && schedulingStatus === "Confirmed Booking") {
      schedulingStatus = "Scheduling Pending";
      validationNotes.push(
        "Overrode Confirmed Booking to Scheduling Pending because pricing negotiation remained unresolved.",
      );
      exclusionReason =
        exclusionReason || "Appointment remained conditional on unresolved pricing negotiation.";
    } else if (signals.unverifiedSchedulingCall) {
      schedulingStatus = "Needs Review";
      bookingConfidence = Math.min(bookingConfidence, 0.45);
      bookingEvidence =
        bookingEvidence ||
        "Phone call occurred after scheduling discussion, but no call transcript or subsequent booking confirmation is available.";
      validationNotes.push(
        "Set Scheduling Status to Needs Review: phone call occurred after scheduling discussion without transcript or written confirmation.",
      );
    } else if (
      isRulesFallback &&
      schedulingStatus === "Confirmed Booking" &&
      !signals.hasVerifiedBookingEvidence
    ) {
      schedulingStatus = signals.discussedScheduling ? "Scheduling Pending" : "No Booking";
      validationNotes.push(
        "Rules fallback prevented unconfirmed booking from being marked Confirmed Booking.",
      );
    } else if (
      schedulingStatus === "Confirmed Booking" &&
      !signals.hasVerifiedBookingEvidence &&
      !bookingEvidence.trim()
    ) {
      schedulingStatus = signals.discussedScheduling ? "Scheduling Pending" : "Needs Review";
      bookingConfidence = Math.min(bookingConfidence, 0.55);
      validationNotes.push(
        "Downgraded Confirmed Booking because no mutual confirmation or verified appointment evidence was found.",
      );
    }
  }

  // 3. Service Type & Attribution Validation (Sections 5, 6, 13, Tests 2, 3, 4, 9, 12)
  if (schedulingStatus !== "Confirmed Booking") {
    serviceType = "Not Applicable";
    blastAttribution = "Not Applicable";
    jobValue = null;
    jobValueStatus = "";
    if (schedulingStatus === "Scheduling Pending" && !exclusionReason) {
      exclusionReason = "Customer expressed scheduling intent, but no appointment was confirmed.";
    } else if (schedulingStatus === "Needs Review" && !exclusionReason) {
      exclusionReason = "Insufficient evidence to confirm whether an appointment was finalized.";
    }
  } else {
    if (signals.asksPromoOnExistingBookingOnly) {
      serviceType = "Existing Booking";
      blastAttribution = "Pre-Existing / Non-Attributable";
      promotionAppliedToExistingBooking = true;
      exclusionReason =
        exclusionReason ||
        "Appointment was already scheduled prior to the blast; customer inquired about applying the promotion to the existing booking.";
    } else if (signals.hasComplimentarySignal && !signals.addsAdditionalPromoService) {
      serviceType = "Complimentary Aftercare";
      blastAttribution = "Pre-Existing / Non-Attributable";
      exclusionReason = exclusionReason || "Complimentary non-revenue aftercare appointment.";
    } else if (signals.hasWarrantySignal && !signals.addsAdditionalPromoService) {
      serviceType = "Warranty / Corrective Work";
      blastAttribution = "Pre-Existing / Non-Attributable";
      exclusionReason =
        exclusionReason || "Warranty or corrective appointment for a previous installation.";
    } else if (
      signals.preBlastHasConfirmedBooking &&
      !signals.addsAdditionalPromoService &&
      serviceType === "New Paid Service" &&
      (candidate.individualBookings || []).length <= 1
    ) {
      serviceType = "Existing Booking";
      blastAttribution = "Pre-Existing / Non-Attributable";
      if (signals.referencesPromo) promotionAppliedToExistingBooking = true;
      validationNotes.push(
        "Reclassified to Existing Booking because appointment was already confirmed before the blast with no additional paid service.",
      );
      exclusionReason = exclusionReason || "Appointment was already confirmed prior to the blast.";
    }

    if (serviceType === "Not Applicable") serviceType = "Unknown";

    if (
      serviceType === "Existing Booking" ||
      serviceType === "Existing Job / Continuation" ||
      serviceType === "Warranty / Corrective Work" ||
      serviceType === "Complimentary Aftercare"
    ) {
      blastAttribution = "Pre-Existing / Non-Attributable";
      if (!exclusionReason) {
        exclusionReason = `Excluded from blast-generated bookings (${serviceType}).`;
      }
      jobValue = null;
      jobValueStatus = "";
    } else if (serviceType === "Unknown") {
      if (
        blastAttribution === "Directly Attributed to Blast" ||
        blastAttribution === "Blast Influenced / Reactivated"
      ) {
        blastAttribution = "Attribution Uncertain";
        validationNotes.push(
          "Downgraded attribution to Attribution Uncertain because service type is Unknown.",
        );
      }
    } else if (serviceType === "New Paid Service") {
      if (
        blastAttribution === "Not Applicable" ||
        blastAttribution === "Pre-Existing / Non-Attributable"
      ) {
        blastAttribution = "Attribution Uncertain";
      }
      if (
        blastAttribution === "Directly Attributed to Blast" &&
        !attributionEvidence.trim() &&
        !signals.referencesPromo
      ) {
        blastAttribution = signals.preBlastHadDormantInquiry
          ? "Blast Influenced / Reactivated"
          : "Attribution Uncertain";
        validationNotes.push(
          "Adjusted Directly Attributed booking due to absence of explicit campaign attribution evidence.",
        );
      }
      if (
        signals.hasUnrelatedAccidentSignal &&
        !signals.referencesPromo &&
        (blastAttribution === "Directly Attributed to Blast" ||
          blastAttribution === "Blast Influenced / Reactivated")
      ) {
        blastAttribution = "Organic / Unrelated Booking";
        exclusionReason =
          exclusionReason ||
          "Paid replacement triggered by unrelated vehicle damage with no promotional connection.";
        validationNotes.push(
          "Reclassified to Organic / Unrelated Booking because booking stemmed from unrelated vehicle damage without promo involvement.",
        );
      }
    }
  }

  // 4. Normalize Individual Bookings & Exclude Pre-Existing Value (Test 12)
  let individualBookings: IndividualBooking[] = Array.isArray(candidate.individualBookings)
    ? candidate.individualBookings.map((b) => {
        const st = normalizeSchedulingStatus(b.schedulingStatus);
        const svt =
          st === "Confirmed Booking" ? normalizeServiceType(b.serviceType) : "Not Applicable";
        const attr =
          st !== "Confirmed Booking"
            ? "Not Applicable"
            : svt === "Existing Booking" ||
                svt === "Existing Job / Continuation" ||
                svt === "Warranty / Corrective Work" ||
                svt === "Complimentary Aftercare"
              ? "Pre-Existing / Non-Attributable"
              : normalizeBlastAttribution(b.blastAttribution);
        const excluded =
          st !== "Confirmed Booking" ||
          svt !== "New Paid Service" ||
          (attr !== "Directly Attributed to Blast" && attr !== "Blast Influenced / Reactivated");
        return {
          service: String(b.service || candidate.serviceRequested || "Service"),
          schedulingStatus: st,
          serviceType: svt,
          blastAttribution: attr,
          appointmentDate: String(b.appointmentDate || ""),
          jobValue:
            b.jobValue != null && Number.isFinite(Number(b.jobValue))
              ? Math.max(0, Number(b.jobValue))
              : null,
          jobValueStatus:
            b.jobValueStatus === "confirmed" || b.jobValueStatus === "estimated"
              ? b.jobValueStatus
              : "",
          promotionAppliedToExistingBooking: Boolean(b.promotionAppliedToExistingBooking),
          excludedFromCampaign: excluded,
          exclusionReason: String(b.exclusionReason || ""),
        };
      })
    : [];

  if (individualBookings.length > 1) {
    const campaignBookings = individualBookings.filter((b) => !b.excludedFromCampaign);
    const excludedBookings = individualBookings.filter((b) => b.excludedFromCampaign);
    if (campaignBookings.length > 0) {
      const summed = campaignBookings.reduce(
        (acc, b) => (b.jobValue != null ? acc + b.jobValue : acc),
        0,
      );
      const anyHasVal = campaignBookings.some((b) => b.jobValue != null);
      jobValue = anyHasVal ? summed : null;
      if (excludedBookings.length > 0 && !exclusionReason) {
        exclusionReason = `Excluded pre-existing/non-attributable work (${excludedBookings
          .map((b) => b.service)
          .join(", ")}) from campaign booking value.`;
      }
    }
  } else if (individualBookings.length === 0 && schedulingStatus !== "No Booking") {
    individualBookings = [
      {
        service: candidate.serviceRequested || "Service",
        schedulingStatus,
        serviceType,
        blastAttribution,
        appointmentDate: candidate.appointmentDate || "",
        jobValue,
        jobValueStatus,
        promotionAppliedToExistingBooking,
        excludedFromCampaign: !(
          schedulingStatus === "Confirmed Booking" &&
          serviceType === "New Paid Service" &&
          (blastAttribution === "Directly Attributed to Blast" ||
            blastAttribution === "Blast Influenced / Reactivated")
        ),
        exclusionReason,
      },
    ];
  }

  // 5. Incomplete History Penalty
  if (historyIncomplete) {
    attributionConfidence = Math.min(attributionConfidence, 0.65);
    if (historyWarning) validationNotes.push(historyWarning);
  }

  // 6. Derived Campaign Conversion Booleans
  const scheduledService = schedulingStatus === "Confirmed Booking";
  const blastGeneratedBooking =
    schedulingStatus === "Confirmed Booking" &&
    serviceType === "New Paid Service" &&
    blastAttribution === "Directly Attributed to Blast";
  const blastAssistedBooking =
    schedulingStatus === "Confirmed Booking" &&
    serviceType === "New Paid Service" &&
    blastAttribution === "Blast Influenced / Reactivated";

  // 7. Automatic Manual Review Flagging
  const reviewReasons: string[] = [];
  if (candidate.manualReviewReason) reviewReasons.push(candidate.manualReviewReason);
  if (classification === "Needs review")
    reviewReasons.push("Reply sentiment requires manual review.");
  if (schedulingStatus === "Needs Review") {
    reviewReasons.push(
      signals.unverifiedSchedulingCall
        ? "Phone call occurred after scheduling discussion without transcript or booking confirmation."
        : "Scheduling outcome could not be verified from messages.",
    );
  }
  if (schedulingStatus === "Confirmed Booking" && blastAttribution === "Attribution Uncertain") {
    reviewReasons.push("Confirmed booking has uncertain blast attribution.");
  }
  if (schedulingStatus === "Confirmed Booking" && serviceType === "Unknown") {
    reviewReasons.push(
      "Confirmed booking has unknown service type (new revenue vs existing work).",
    );
  }
  if (schedulingStatus === "Confirmed Booking" && bookingConfidence < 0.75) {
    reviewReasons.push(`Low booking confidence (${Math.round(bookingConfidence * 100)}%).`);
  }
  if ((blastGeneratedBooking || blastAssistedBooking) && attributionConfidence < 0.75) {
    reviewReasons.push(
      `Ambiguous attribution confidence (${Math.round(attributionConfidence * 100)}%).`,
    );
  }
  if (historyIncomplete && schedulingStatus !== "No Booking") {
    reviewReasons.push(
      historyWarning || "Conversation history prior to the blast may be incomplete.",
    );
  }

  const manualReviewFlag = reviewReasons.length > 0;
  const manualReviewReason = [...new Set(reviewReasons)].join(" ");
  const reviewStatus = manualReviewFlag ? "Review needed" : "Auto-classified";
  const combinedMethod =
    validationNotes.length > 0 && !candidate.analysisMethod.includes("validation")
      ? `${candidate.analysisMethod} + validation`
      : candidate.analysisMethod;
  const combinedNote = [candidate.analysisNote || "", ...validationNotes]
    .filter(Boolean)
    .join(" ")
    .trim();

  return {
    classification,
    replySubcategory,
    serviceRelevance: candidate.serviceRelevance || "Unclear",
    relevanceReason: candidate.relevanceReason || "",
    summary: candidate.summary || postBlastSummary,
    evidence: candidate.evidence || "",
    schedulingStatus,
    serviceRequested: candidate.serviceRequested || "",
    serviceType,
    appointmentDate: candidate.appointmentDate || "",
    blastAttribution,
    promotionAppliedToExistingBooking,
    blastGeneratedBooking,
    blastAssistedBooking,
    scheduledService,
    jobValue,
    jobValueStatus,
    replyConfidence,
    bookingConfidence,
    attributionConfidence,
    preBlastContext,
    postBlastSummary: postBlastSummary || candidate.summary || "",
    bookingEvidence,
    attributionEvidence,
    exclusionReason,
    manualReviewFlag,
    manualReviewReason,
    reviewStatus,
    individualBookings,
    evidenceExcerpts: excerpts,
    analysisMethod: combinedMethod,
    analysisNote: combinedNote,
  };
}
