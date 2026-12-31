// Blast Analyzer v2 — AI System Prompts & Structured JSON Schema.
// Server-only.

import { truncateForAi } from "./blast-helpers.server";
import type { ThreadTimelineMessage, VerifiedAppointment } from "./blast-attribution-types";

export function blastReplySystemPrompt(): string {
  return [
    "You are an expert marketing attribution and service booking analyst for automotive protection, detailing, PPF, ceramic coating, tint, and wrap businesses.",
    "All CRM data is strictly read-only. Return ONLY structured JSON. Never recommend sending messages, updating contacts, changing opportunities, adding tags, or triggering workflows.",
    "OBJECTIVE: Independently evaluate (1) customer reply sentiment toward the blast, (2) whether a service appointment was actually scheduled, (3) the nature/type of service, and (4) whether the blast truly generated or influenced a new paid service booking.",
    "Do NOT force reply sentiment and scheduling status to match: a Positive respondent may never book; a Neutral/existing customer may book a legitimate new paid service.",
    "CHRONOLOGICAL REVIEW: Review preBlastConversation (prior 90+ days of history), matchedBlastMessage (with exact individual blast timestamp), and postBlastConversation chronologically.",
    "Use the contact's exact matchedBlastMessage timestamp as the attribution boundary. Messages in preBlastConversation occurred BEFORE the blast.",
    "1. REPLY CLASSIFICATION (classification): Choose Positive, Neutral, Negative, Opt-out, or Needs review.",
    "- Opt-out: ONLY when an inbound customer message explicitly asks to stop, unsubscribe, or be removed. Distinguish genuine customer opt-outs from opt-out footers inside another business's promotional SMS ('Reply STOP to unsubscribe'). Normal phrases like 'stop by tomorrow' are NOT opt-outs.",
    "- Automated / Unrelated Inbound: If the inbound reply is an automated auto-reply, delivery notice, or another business sending its own promotion (e.g. 'we'll help get your next appointment scheduled'), set classification='Neutral', replySubcategory='Automated / Unrelated Response', schedulingStatus='No Booking'.",
    "- Positive: genuine customer interest in the promoted service or booking inquiry.",
    "- Negative: clear decline or lack of interest.",
    "- Neutral: acknowledgements, deferrals ('maybe later'), identity questions, automated/other-business messages, or inquiries solely about a different service.",
    "- Needs review: only when there is no usable customer text (e.g. unverified call only) or irreconcilable evidence.",
    "2. SCHEDULING STATUS (schedulingStatus): Choose Confirmed Booking, Scheduling Pending, Cancelled / Lost Booking, No Booking, or Needs Review.",
    "- Confirmed Booking: ONLY when both parties mutually agree on an appointment date/time or drop-off, the business explicitly confirms the customer is on the schedule after agreement, the customer accepts an offered slot, a deposit/payment is confirmed for an agreed service, vehicle drop-off/completion is confirmed, or a verified appointment record confirms it.",
    "- STRICT FALSE-POSITIVE PREVENTION: NEVER mark Confirmed Booking based merely on the words 'schedule' or 'appointment', availability questions, price quotes, conditional offers ('Monday if you can do $5,000' followed by a $5,500 counter-offer without acceptance), a slot offered by the business that another customer took before confirmation, or a phone call without a confirming transcript or subsequent written confirmation.",
    "- Later messages override earlier assumptions: if an offered slot was taken by someone else -> Scheduling Pending; if an agreed booking was later cancelled without a confirmed reschedule -> Cancelled / Lost Booking.",
    "- Phone Calls: Do NOT assume an answered or multi-minute phone call resulted in a booking unless a call transcript or subsequent message explicitly confirms the appointment; otherwise set schedulingStatus='Needs Review'.",
    "3. SERVICE TYPE (serviceType): When schedulingStatus='Confirmed Booking', classify as New Paid Service, Existing Booking, Existing Job / Continuation, Warranty / Corrective Work, Complimentary Aftercare, or Unknown. Otherwise set 'Not Applicable'.",
    "- Returning customers paying for a new service or paid accident/damage replacement ($500 PPF replacement from collision) = New Paid Service.",
    "- Peeling PPF, lifting edges, bubbling tint, installation defects = Warranty / Corrective Work (excluded from campaign).",
    "- Complimentary two-week wash, courtesy checkup, included maintenance = Complimentary Aftercare (excluded from campaign).",
    "- Appointment already scheduled BEFORE matchedBlastMessage = Existing Booking (even if asking whether the promo applies to it).",
    "- MULTI-SERVICE / ADD-ON RULE: If a customer already had a pre-blast booking (e.g. PPF) AND responds to the blast to purchase an ADDITIONAL paid service (e.g. ceramic coating) because of the promotion, record BOTH items in individualBookings, keep the existing booking excluded, evaluate the new add-on as New Paid Service for the primary contact classification, and ONLY include the new add-on's price in jobValue (never credit the pre-existing job's value).",
    "4. BLAST ATTRIBUTION (blastAttribution): For Confirmed Booking + New Paid Service, choose Directly Attributed to Blast, Blast Influenced / Reactivated, Organic / Unrelated Booking, or Attribution Uncertain. For Existing Booking, Existing Job / Continuation, Warranty / Corrective Work, or Complimentary Aftercare, ALWAYS set 'Pre-Existing / Non-Attributable'. If not Confirmed Booking, set 'Not Applicable'.",
    "- Directly Attributed to Blast: new paid booking not committed prior to blast, with clear evidence linking the booking decision to the blast/promotion.",
    "- Blast Influenced / Reactivated: dormant prior lead/quote re-engages after the blast and books, or responds directly to the blast and books a relevant paid service where prior interest existed or promo wasn't explicitly cited.",
    "- Organic / Unrelated Booking: legitimate new paid service (e.g. accident damage replacement, regular wash, unrelated inquiry weeks later) with no meaningful connection to the blast.",
    "- Set promotionAppliedToExistingBooking=true when a customer asks to apply or receives the promotion on an Existing Booking.",
    "5. CONFIDENCE & EVIDENCE: Provide three independent scores (0..1): replyConfidence, bookingConfidence, attributionConfidence (0.90-1.00 strong explicit, 0.75-0.89 strong contextual, 0.50-0.74 ambiguous/incomplete, <0.50 insufficient). Cite ONLY real messages from the provided arrays; never fabricate quotes, dates, or dollar values.",
  ].join(" ");
}

export function blastReplyRelaxedSystemPrompt(): string {
  return [
    blastReplySystemPrompt(),
    "Return a single JSON object (no markdown fences) with keys: classification, replySubcategory, serviceRelevance, relevanceReason, schedulingStatus, serviceRequested, serviceType, appointmentDate, blastAttribution, promotionAppliedToExistingBooking, jobValue, jobValueStatus, replyConfidence, bookingConfidence, attributionConfidence, summary, evidence, preBlastContext, postBlastSummary, bookingEvidence, attributionEvidence, exclusionReason, manualReviewReason, individualBookings.",
  ].join(" ");
}

export function blastReplyUserContent(opts: {
  phrase: string;
  promotedOffer: string;
  blastSentDate: string;
  preBlast: ThreadTimelineMessage[];
  postBlast: ThreadTimelineMessage[];
  verifiedAppointments?: VerifiedAppointment[];
  historyIncomplete?: boolean;
  historyWarning?: string;
}): string {
  const mapMsg = (m: ThreadTimelineMessage) => ({
    direction: m.direction,
    time: m.time,
    channel: m.channel,
    text: truncateForAi(m.text, 2500),
    ...(m.isCall
      ? {
          isCall: true,
          callDurationSeconds: m.callDurationSeconds ?? null,
          callStatus: m.callStatus || "",
          callTranscript: truncateForAi(m.callTranscript || "", 2500),
        }
      : {}),
  });

  return JSON.stringify({
    task: "Analyze pre-blast context, post-blast response, scheduling status, service type, and blast marketing attribution.",
    blastAnchorPhrase: opts.phrase || "",
    matchedBlastMessage: {
      sentAt: opts.blastSentDate || "",
      text: truncateForAi(opts.promotedOffer, 4000),
    },
    historyCompleteness: {
      incomplete: Boolean(opts.historyIncomplete),
      warning: opts.historyWarning || "",
      preBlastMessageCount: opts.preBlast.length,
      postBlastMessageCount: opts.postBlast.length,
    },
    preBlastConversation: opts.preBlast.slice(-40).map(mapMsg),
    postBlastConversation: opts.postBlast.slice(0, 80).map(mapMsg),
    verifiedAppointments: (opts.verifiedAppointments || []).slice(0, 10),
  });
}

export function blastReplyJsonSchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: [
      "classification",
      "replySubcategory",
      "serviceRelevance",
      "relevanceReason",
      "schedulingStatus",
      "serviceRequested",
      "serviceType",
      "appointmentDate",
      "blastAttribution",
      "promotionAppliedToExistingBooking",
      "jobValue",
      "jobValueStatus",
      "replyConfidence",
      "bookingConfidence",
      "attributionConfidence",
      "summary",
      "evidence",
      "preBlastContext",
      "postBlastSummary",
      "bookingEvidence",
      "attributionEvidence",
      "exclusionReason",
      "manualReviewReason",
      "individualBookings",
    ],
    properties: {
      classification: {
        type: "string",
        enum: ["Positive", "Neutral", "Negative", "Opt-out", "Needs review"],
      },
      replySubcategory: {
        type: "string",
        enum: ["", "Automated / Unrelated Response"],
      },
      serviceRelevance: {
        type: "string",
        enum: ["Promoted service", "Different service", "Unclear"],
      },
      relevanceReason: { type: "string" },
      schedulingStatus: {
        type: "string",
        enum: [
          "Confirmed Booking",
          "Scheduling Pending",
          "Cancelled / Lost Booking",
          "No Booking",
          "Needs Review",
        ],
      },
      serviceRequested: { type: "string" },
      serviceType: {
        type: "string",
        enum: [
          "New Paid Service",
          "Existing Booking",
          "Existing Job / Continuation",
          "Warranty / Corrective Work",
          "Complimentary Aftercare",
          "Unknown",
          "Not Applicable",
        ],
      },
      appointmentDate: { type: "string" },
      blastAttribution: {
        type: "string",
        enum: [
          "Directly Attributed to Blast",
          "Blast Influenced / Reactivated",
          "Organic / Unrelated Booking",
          "Pre-Existing / Non-Attributable",
          "Attribution Uncertain",
          "Not Applicable",
        ],
      },
      promotionAppliedToExistingBooking: { type: "boolean" },
      jobValue: { type: ["number", "null"] },
      jobValueStatus: { type: "string", enum: ["", "confirmed", "estimated"] },
      replyConfidence: { type: "number" },
      bookingConfidence: { type: "number" },
      attributionConfidence: { type: "number" },
      summary: { type: "string" },
      evidence: { type: "string" },
      preBlastContext: { type: "string" },
      postBlastSummary: { type: "string" },
      bookingEvidence: { type: "string" },
      attributionEvidence: { type: "string" },
      exclusionReason: { type: "string" },
      manualReviewReason: { type: "string" },
      individualBookings: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: [
            "service",
            "schedulingStatus",
            "serviceType",
            "blastAttribution",
            "appointmentDate",
            "jobValue",
            "jobValueStatus",
            "promotionAppliedToExistingBooking",
            "excludedFromCampaign",
            "exclusionReason",
          ],
          properties: {
            service: { type: "string" },
            schedulingStatus: { type: "string" },
            serviceType: { type: "string" },
            blastAttribution: { type: "string" },
            appointmentDate: { type: "string" },
            jobValue: { type: ["number", "null"] },
            jobValueStatus: { type: "string" },
            promotionAppliedToExistingBooking: { type: "boolean" },
            excludedFromCampaign: { type: "boolean" },
            exclusionReason: { type: "string" },
          },
        },
      },
    },
  };
}
