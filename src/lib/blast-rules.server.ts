// Blast Analyzer — Chronological Thread Splitting & Rule-Based Classification.
// Supports both legacy v1 callers and v2 pre/post-blast attribution timelines.

import {
  callDurationSeconds,
  callStatusText,
  callTranscriptText,
  isCallMessage,
  isInboundMessage,
  isOutboundMessage,
  messageChannel,
  messageContactId,
  messageId,
  messageText,
  messageTimestamp,
  timestampOf,
  valueText,
} from "./blast-helpers.server";
import type { IndividualBooking, ThreadTimelineMessage } from "./blast-attribution-types";
import {
  evaluatePostBlastInboundAuthenticity,
  inspectTimelineSignals,
  isAutomatedOrOtherBusinessInbound,
  isCustomerOptOutMessage,
} from "./blast-attribution-signals";
import type { RawAttributionCandidate } from "./blast-attribution-validator";

export type ThreadMessage = ThreadTimelineMessage;

export function toTimelineMessage(message: any): ThreadTimelineMessage {
  const call = isCallMessage(message);
  return {
    id: messageId(message) || undefined,
    direction: messageDirectionLabel(message),
    time: messageTimestamp(message),
    channel:
      messageChannel(message) || valueText(message, ["type", "messageType", "message_type"]) || "",
    text: messageText(message),
    source: valueText(message, ["source"]) || undefined,
    isCall: call,
    callDurationSeconds: call ? callDurationSeconds(message) : null,
    callStatus: call ? callStatusText(message) : undefined,
    callTranscript: call ? callTranscriptText(message) : undefined,
  };
}

function latestInboundMessage(messages: any[]): any {
  return [...messages].reverse().find((m) => isInboundMessage(m));
}

export function messageDirectionLabel(message: any): string {
  if (isInboundMessage(message)) return "inbound";
  if (isOutboundMessage(message)) return "outbound";
  return "unknown";
}

/**
 * Splits a contact's full chronological message list into:
 * - `preBlast`: messages strictly prior to the contact's matched outbound blast
 * - `matchedBlast`: the individual outbound blast message
 * - `postBlast`: messages strictly after the matched outbound blast through report cutoff
 * - exact response timing metrics (`blastSentDate`, `firstResponseDate`, `timeToFirstResponseMinutes`, `lastReplyDate`)
 */
export function splitBlastTimeline(
  rawMessages: any[],
  opts: {
    messagePhrase: string;
    dateStart?: string;
    dateEnd?: string;
  },
) {
  const phrase = String(opts.messagePhrase || "")
    .trim()
    .toLowerCase();
  const sorted = [...rawMessages]
    .filter((m) => {
      const text = messageText(m);
      return text || isCallMessage(m) || isInboundMessage(m) || isOutboundMessage(m);
    })
    .sort((a, b) => timestampOf(a) - timestampOf(b));

  if (!phrase || !sorted.length) {
    return {
      blastFound: false,
      matchedBlast: undefined as ThreadTimelineMessage | undefined,
      preBlast: [] as ThreadTimelineMessage[],
      postBlast: [] as ThreadTimelineMessage[],
      thread: [] as ThreadTimelineMessage[],
      latest: undefined as any,
      blastSentDate: "",
      firstResponseDate: "",
      timeToFirstResponseMinutes: null as number | null,
      lastReplyDate: "",
    };
  }

  const windowStart = opts.dateStart
    ? Date.parse(`${opts.dateStart}T00:00:00.000Z`) - 86_400_000
    : 0;
  const windowEnd = opts.dateEnd
    ? Date.parse(`${opts.dateEnd}T23:59:59.999Z`) + 2 * 86_400_000
    : Number.POSITIVE_INFINITY;

  // Prefer blast candidates sent within the blast window; fall back to any matching outbound message
  const allCandidates = sorted
    .map((m, idx) => ({ m, idx, ts: timestampOf(m) }))
    .filter(({ m }) => isOutboundMessage(m) && messageText(m).toLowerCase().includes(phrase));

  const inWindowCandidates = allCandidates.filter(
    ({ ts }) => !ts || (ts >= windowStart && ts <= windowEnd),
  );
  const candidates = (inWindowCandidates.length ? inWindowCandidates : allCandidates).reverse();

  let chosen = candidates.find(({ idx, ts }) =>
    sorted.slice(idx + 1).some((later) => {
      const lts = timestampOf(later);
      return isInboundMessage(later) && (!ts || !lts || lts >= ts);
    }),
  );
  if (!chosen && candidates[0]) {
    chosen = candidates[0];
  }

  if (!chosen) {
    return {
      blastFound: false,
      matchedBlast: undefined,
      preBlast: sorted.map(toTimelineMessage),
      postBlast: [] as ThreadTimelineMessage[],
      thread: [] as ThreadTimelineMessage[],
      latest: undefined,
      blastSentDate: "",
      firstResponseDate: "",
      timeToFirstResponseMinutes: null,
      lastReplyDate: "",
    };
  }

  const blastIdx = chosen.idx;
  const blastTs = chosen.ts;
  const matchedBlast = toTimelineMessage(chosen.m);
  const preRaw = sorted.slice(0, blastIdx);
  const postRaw = sorted.slice(blastIdx + 1);

  const preBlast = preRaw.map(toTimelineMessage);
  const postBlast = postRaw.map(toTimelineMessage);
  const inboundAfter = postRaw.filter((m) => isInboundMessage(m));
  const firstInbound = inboundAfter[0];
  const latest = inboundAfter.at(-1);

  const firstTs = firstInbound ? timestampOf(firstInbound) : 0;
  const timeToFirstResponseMinutes =
    blastTs > 0 && firstTs >= blastTs ? Math.round((firstTs - blastTs) / 60_000) : null;

  return {
    blastFound: true,
    matchedBlast,
    preBlast,
    postBlast,
    // Legacy `thread` begins with matchedBlast followed by postBlast
    thread: latest ? [matchedBlast, ...postBlast] : [],
    latest,
    blastSentDate: matchedBlast.time || "",
    firstResponseDate: firstInbound ? messageTimestamp(firstInbound) : "",
    timeToFirstResponseMinutes,
    lastReplyDate: latest ? messageTimestamp(latest) : "",
  };
}

export function blastThreadForContact(
  messages: any[],
  contactIdValue: string,
  messagePhrase: string,
  opts?: { dateStart?: string | undefined; dateEnd?: string | undefined },
) {
  const contactMessages = messages.filter(
    (m) => !contactIdValue || !messageContactId(m) || messageContactId(m) === contactIdValue,
  );
  const splitOpts: { messagePhrase: string; dateStart?: string; dateEnd?: string } = {
    messagePhrase,
  };
  if (opts?.dateStart !== undefined) splitOpts.dateStart = opts.dateStart;
  if (opts?.dateEnd !== undefined) splitOpts.dateEnd = opts.dateEnd;
  const split = splitBlastTimeline(contactMessages, splitOpts);
  return {
    ...split,
    latestCandidate: latestInboundMessage(contactMessages),
  };
}

export function selectAnchoredBlastThread(
  messages: any[],
  opts: {
    messagePhrase: string;
    textOf: (m: any) => string;
    timestampOf: (m: any) => number;
    isOutbound: (m: any) => boolean;
    isInbound: (m: any) => boolean;
    toThreadMessage: (m: any) => ThreadMessage;
  },
) {
  const phrase = String(opts.messagePhrase || "")
    .trim()
    .toLowerCase();
  if (!phrase || !messages.length) {
    return {
      thread: [] as ThreadMessage[],
      latest: undefined,
      matchedBlast: undefined,
      blastFound: false,
    };
  }
  const blastMessages = [...messages]
    .reverse()
    .filter((m) => opts.isOutbound(m) && opts.textOf(m).toLowerCase().includes(phrase));
  for (const blastMessage of blastMessages) {
    const blastTs = opts.timestampOf(blastMessage);
    const postBlast = messages.filter((m) => {
      const ts = opts.timestampOf(m);
      return !blastTs || !ts || ts >= blastTs;
    });
    const latest = [...postBlast].reverse().find((m) => opts.isInbound(m));
    if (latest) {
      return {
        thread: postBlast.map(opts.toThreadMessage),
        latest,
        matchedBlast: opts.toThreadMessage(blastMessage),
        blastFound: true,
      };
    }
  }
  return {
    thread: [] as ThreadMessage[],
    latest: undefined,
    matchedBlast: blastMessages[0] ? opts.toThreadMessage(blastMessages[0]) : undefined,
    blastFound: blastMessages.length > 0,
  };
}

// ---------------------------------------------------------------------------
// Rule-based sentiment & v2 contextual rules fallback
// ---------------------------------------------------------------------------

const temporaryNeutralPattern =
  /\b(not ready(?: right)? now|not now|maybe later|another time|check back later|reach out later)\b/i;
const negativePattern =
  /\b(no thanks|no thank you|not interested|not a fit|no interest|already have|too expensive|pass|do not need|don't need|no longer interested)\b/i;
const positivePattern =
  /\b(yes|sure|sounds good|please send|send me|tell me more|more information|details|pricing|price|quote|cost|how much|call me|book|schedule|availability|available|next steps?|move forward|proceed|i(?:'m| am) interested|we(?:'re| are) interested|interested in|i(?:'ll| will) stop by|stop by (?:today|tomorrow|later)|come by|drop by|drop off|bring it in|see you (?:today|tomorrow|then)|apply|discount|promo|special|offer)\b/i;
const positiveVisitPattern =
  /\b(i(?:'ll| will) stop by|stop by (?:today|tomorrow|later)|come by|drop by|see you (?:today|tomorrow|then))\b/i;
const explicitNeutralPattern =
  /\b(ok|okay|thanks|thank you|who is this|what is this about|received|got it)\b/i;

function latestMatchingText(messages: { text: string }[], pattern: RegExp): string {
  return [...messages].reverse().find((m) => pattern.test(m.text))?.text || "";
}

export type RuleResult = {
  classification: string;
  replySubcategory?: string;
  evidenceText: string;
  signalMatched: boolean;
  signalType: string;
};

export function classifyConversationByRules(thread: ThreadTimelineMessage[]): RuleResult {
  const inbound = thread
    .filter((m) => String(m.direction || "").toLowerCase() === "inbound")
    .map((m) => ({
      text: String(m.text || "")
        .replace(/\s+/g, " ")
        .trim(),
      isCall: Boolean(
        m.isCall ||
        String(m.channel || "")
          .toLowerCase()
          .includes("call"),
      ),
    }));
  const readable = inbound.filter((m) => m.text && !m.isCall);
  if (!readable.length) {
    return {
      classification: "Needs review",
      evidenceText: "",
      signalMatched: false,
      signalType: inbound.some((m) => m.isCall) ? "call-only" : "missing-text",
    };
  }

  const humanReadable = readable.filter((m) => !isAutomatedOrOtherBusinessInbound(m.text));
  if (!humanReadable.length) {
    return {
      classification: "Neutral",
      replySubcategory: "Automated / Unrelated Response",
      evidenceText: readable[0]?.text || "",
      signalMatched: true,
      signalType: "automated-unrelated",
    };
  }

  const optOut =
    [...humanReadable].reverse().find((m) => isCustomerOptOutMessage(m.text))?.text || "";
  if (optOut) {
    return {
      classification: "Opt-out",
      evidenceText: optOut,
      signalMatched: true,
      signalType: "opt-out",
    };
  }

  const positiveMessages = humanReadable.filter(
    (m) => positivePattern.test(m.text) && !negativePattern.test(m.text),
  );
  const positiveEvidence = latestMatchingText(positiveMessages, positivePattern);
  if (positiveEvidence) {
    return {
      classification: "Positive",
      evidenceText: positiveEvidence,
      signalMatched: true,
      signalType: positiveVisitPattern.test(positiveEvidence) ? "positive-visit" : "positive",
    };
  }

  const tempNeutral = latestMatchingText(humanReadable, temporaryNeutralPattern);
  if (tempNeutral) {
    return {
      classification: "Neutral",
      evidenceText: tempNeutral,
      signalMatched: true,
      signalType: "temporary-neutral",
    };
  }

  const negativeEvidence = latestMatchingText(humanReadable, negativePattern);
  if (negativeEvidence) {
    return {
      classification: "Negative",
      evidenceText: negativeEvidence,
      signalMatched: true,
      signalType: "negative",
    };
  }

  const explicitNeutral = latestMatchingText(humanReadable, explicitNeutralPattern);
  if (explicitNeutral) {
    return {
      classification: "Neutral",
      evidenceText: explicitNeutral,
      signalMatched: true,
      signalType: "neutral",
    };
  }

  return {
    classification: "Neutral",
    evidenceText: humanReadable.at(-1)?.text || "",
    signalMatched: false,
    signalType: "neutral",
  };
}

function extractDollarAmounts(text: string): number[] {
  const matches = [...String(text || "").matchAll(/\$\s*([\d,]+(?:\.\d{1,2})?)/g)];
  return matches
    .map((m) => Number(String(m[1]).replace(/,/g, "")))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function detectServiceLabel(text: string): string {
  const found: string[] = [];
  if (/\b(ppf|paint\s+protection\s+film|clear\s+bra)\b/i.test(text)) found.push("PPF");
  if (/\b(ceramic\s+coating|ceramic)\b/i.test(text)) found.push("Ceramic Coating");
  if (/\b(window\s+tint|tint)\b/i.test(text)) found.push("Window Tint");
  if (/\b(vinyl\s+wrap|wrap)\b/i.test(text)) found.push("Vinyl Wrap");
  if (/\b(wash|detail(?:ing)?)\b/i.test(text)) found.push("Detailing / Wash");
  return found.join(" + ") || "Automotive Service";
}

/**
 * Contextual rules-based v2 candidate builder used when no AI key is configured
 * or when AI encounters an API failure. Never upgrades uncertain bookings via
 * single keyword matches; requires structural mutual confirmation.
 */
export function buildContextualRulesCandidate(opts: {
  preBlast: ThreadTimelineMessage[];
  matchedBlast?: ThreadTimelineMessage | undefined;
  postBlast: ThreadTimelineMessage[];
  analysisMethod: string;
  analysisNote?: string;
}): RawAttributionCandidate {
  const { preBlast, matchedBlast, postBlast, analysisMethod, analysisNote = "" } = opts;
  const auth = evaluatePostBlastInboundAuthenticity(postBlast);
  const rule = classifyConversationByRules(postBlast);
  const sig = inspectTimelineSignals({ preBlast, matchedBlast, postBlast });

  if (auth.allAutomatedOrUnrelated) {
    return {
      classification: "Neutral",
      replySubcategory: "Automated / Unrelated Response",
      serviceRelevance: "Unclear",
      summary:
        "Automated or third-party promotional message; excluded from customer leads and bookings.",
      evidence: auth.automatedEvidence,
      schedulingStatus: "No Booking",
      serviceRequested: "",
      serviceType: "Not Applicable",
      blastAttribution: "Not Applicable",
      replyConfidence: 0.92,
      bookingConfidence: 0.95,
      attributionConfidence: 0.95,
      analysisMethod,
      analysisNote,
    };
  }

  const postText = postBlast.map((m) => m.text).join(" ");
  const serviceRequested = detectServiceLabel(postText);

  let classification = rule.classification;
  if (
    sig.unverifiedSchedulingCall &&
    classification !== "Opt-out" &&
    classification !== "Negative"
  ) {
    // Preserve Needs review visibility for unverified scheduling calls
    classification = "Needs review";
  } else if (
    (sig.hasComplimentarySignal || sig.hasWarrantySignal || sig.hasUnrelatedAccidentSignal) &&
    !sig.referencesPromo &&
    classification === "Positive"
  ) {
    // Non-promotional service/warranty/aftercare contact is Neutral toward the blast promotion
    classification = "Neutral";
  }

  let schedulingStatus = "No Booking";
  if (sig.cancelledWithoutRebook) {
    schedulingStatus = "Cancelled / Lost Booking";
  } else if (sig.unverifiedSchedulingCall) {
    schedulingStatus = "Needs Review";
  } else if (sig.slotTakenWithoutRebook || sig.unresolvedNegotiation) {
    schedulingStatus = "Scheduling Pending";
  } else if (sig.hasMutualMessageConfirmation) {
    schedulingStatus = "Confirmed Booking";
  } else if (sig.discussedScheduling) {
    schedulingStatus = "Scheduling Pending";
  }

  let serviceType = "Not Applicable";
  let blastAttribution = "Not Applicable";
  let promotionAppliedToExistingBooking = false;
  let jobValue: number | null = null;
  let individualBookings: IndividualBooking[] | undefined = undefined;
  let attributionEvidence = "";
  let exclusionReason = "";

  if (schedulingStatus === "Confirmed Booking") {
    if (sig.addsAdditionalPromoService) {
      serviceType = "New Paid Service";
      blastAttribution = sig.referencesPromo
        ? "Directly Attributed to Blast"
        : "Blast Influenced / Reactivated";
      const preService = detectServiceLabel(preBlast.map((m) => m.text).join(" "));
      const postAmounts = extractDollarAmounts(postText);
      const addOnVal = postAmounts.length ? postAmounts[postAmounts.length - 1]! : null;
      jobValue = addOnVal;
      attributionEvidence =
        "Customer added an additional paid service after receiving the promotional blast.";
      exclusionReason = `Pre-existing ${preService} booking excluded from campaign totals.`;
      individualBookings = [
        {
          service: preService,
          schedulingStatus: "Confirmed Booking",
          serviceType: "Existing Booking",
          blastAttribution: "Pre-Existing / Non-Attributable",
          appointmentDate: "",
          jobValue: null,
          jobValueStatus: "",
          promotionAppliedToExistingBooking: false,
          excludedFromCampaign: true,
          exclusionReason: "Already scheduled before the blast.",
        },
        {
          service: detectServiceLabel(
            postBlast
              .filter((m) => String(m.direction).toLowerCase() === "inbound")
              .map((m) => m.text)
              .join(" "),
          ),
          schedulingStatus: "Confirmed Booking",
          serviceType: "New Paid Service",
          blastAttribution: blastAttribution as any,
          appointmentDate: "",
          jobValue: addOnVal,
          jobValueStatus: addOnVal != null ? "confirmed" : "",
          promotionAppliedToExistingBooking: false,
          excludedFromCampaign: false,
          exclusionReason: "",
        },
      ];
    } else if (sig.asksPromoOnExistingBookingOnly) {
      serviceType = "Existing Booking";
      blastAttribution = "Pre-Existing / Non-Attributable";
      promotionAppliedToExistingBooking = true;
      exclusionReason = "Appointment was already confirmed prior to the blast.";
    } else if (sig.hasComplimentarySignal) {
      serviceType = "Complimentary Aftercare";
      blastAttribution = "Pre-Existing / Non-Attributable";
      exclusionReason = "Complimentary post-service follow-up wash/inspection.";
    } else if (sig.hasWarrantySignal) {
      serviceType = "Warranty / Corrective Work";
      blastAttribution = "Pre-Existing / Non-Attributable";
      exclusionReason = "Warranty or workmanship corrective visit.";
    } else if (sig.preBlastHasConfirmedBooking) {
      serviceType = "Existing Booking";
      blastAttribution = "Pre-Existing / Non-Attributable";
      promotionAppliedToExistingBooking = sig.referencesPromo;
      exclusionReason = "Appointment was already scheduled before the blast.";
    } else {
      serviceType = "New Paid Service";
      const amounts = extractDollarAmounts(postText);
      // Exclude discount amounts like "$450 off" when a larger job total is also stated
      jobValue = amounts.length > 1 ? Math.max(...amounts) : (amounts[0] ?? null);
      if (sig.hasUnrelatedAccidentSignal && !sig.referencesPromo) {
        blastAttribution = "Organic / Unrelated Booking";
        exclusionReason = "Paid damage replacement unrelated to the promotional campaign.";
      } else if (sig.referencesPromo && !sig.preBlastHadDormantInquiry) {
        blastAttribution = "Directly Attributed to Blast";
        attributionEvidence =
          "Customer directly referenced the blast promotion and confirmed a new paid booking.";
      } else if (
        sig.preBlastHadDormantInquiry &&
        (sig.referencesPromo || classification === "Positive")
      ) {
        blastAttribution = "Blast Influenced / Reactivated";
        attributionEvidence =
          "Previously dormant lead re-engaged after the blast and confirmed a booking.";
      } else {
        blastAttribution = "Attribution Uncertain";
      }
    }
  }

  return {
    classification,
    replySubcategory: rule.replySubcategory || "",
    serviceRelevance: sig.referencesPromo ? "Promoted service" : "Unclear",
    summary: `Reply classified as ${classification}; scheduling status: ${schedulingStatus}.`,
    evidence: rule.evidenceText,
    schedulingStatus,
    serviceRequested: schedulingStatus === "No Booking" ? "" : serviceRequested,
    serviceType,
    appointmentDate: "",
    blastAttribution,
    promotionAppliedToExistingBooking,
    jobValue,
    jobValueStatus: jobValue != null ? "estimated" : "",
    replyConfidence: rule.signalMatched ? 0.78 : 0.58,
    bookingConfidence: schedulingStatus === "Confirmed Booking" ? 0.82 : 0.72,
    attributionConfidence:
      blastAttribution === "Directly Attributed to Blast" ||
      blastAttribution === "Pre-Existing / Non-Attributable"
        ? 0.82
        : 0.68,
    preBlastContext: preBlast.length
      ? `${preBlast.length} pre-blast message(s) reviewed (${sig.preBlastHasConfirmedBooking ? "existing booking detected" : "prior inquiry / no active booking"}).`
      : "No pre-blast messages in the prior history window.",
    postBlastSummary: `${postBlast.length} post-blast event(s) reviewed.`,
    bookingEvidence: sig.confirmationQuote || "",
    attributionEvidence,
    exclusionReason,
    individualBookings,
    analysisMethod,
    analysisNote,
  };
}

// ---------------------------------------------------------------------------
// DND + analysis state + legacy guards
// ---------------------------------------------------------------------------

export function normalizeDndChannel(channel: string): string {
  const n = String(channel || "SMS")
    .replace(/^TYPE_/i, "")
    .replace(/[^a-z0-9]/gi, "")
    .toLowerCase();
  const map: Record<string, string> = {
    sms: "SMS",
    text: "SMS",
    email: "Email",
    call: "Call",
    phone: "Call",
    voicemail: "Voicemail",
    whatsapp: "WhatsApp",
    gmb: "GMB",
    googlemybusiness: "GMB",
    fb: "FB",
    facebook: "FB",
  };
  return map[n] || "SMS";
}

export function contactDndStatus(contact: any, channel = "SMS") {
  const normalizedChannel = normalizeDndChannel(channel);
  if (contact?.dnd === true) return { isDnd: true, channel: normalizedChannel, source: "overall" };
  const settings: Record<string, any> =
    contact?.dndSettings && typeof contact.dndSettings === "object" ? contact.dndSettings : {};
  const entry = Object.entries(settings).find(
    ([k]) => normalizeDndChannel(k) === normalizedChannel,
  )?.[1];
  const status = String(entry?.status || "")
    .trim()
    .toLowerCase();
  const isDnd = status === "active" || status === "permanent";
  return { isDnd, channel: normalizedChannel, source: isDnd ? "channel" : "none" };
}

export function blastContactAnalysisState({
  blastFound,
  latest,
}: {
  blastFound: boolean;
  latest?: any;
}) {
  if (!blastFound) {
    return {
      eligible: false,
      status: "No blast match",
      reason:
        "The contact has the reply tag, but the required outbound blast phrase was not found in the conversation history.",
    };
  }
  if (!latest) {
    return {
      eligible: false,
      status: "No post-blast reply",
      reason:
        "The outbound blast matched, but no later inbound customer message or call was found.",
    };
  }
  return { eligible: true, status: "Analyzed", reason: "" };
}

export function applyBlastClassificationGuards({
  classification,
  serviceRelevance = "Unclear",
  ruleResult,
}: {
  classification: string;
  serviceRelevance?: string;
  ruleResult: RuleResult;
}): string {
  if (ruleResult.signalType === "automated-unrelated") return "Neutral";
  if (ruleResult.classification === "Opt-out") return "Opt-out";
  if (serviceRelevance === "Different service" && classification !== "Opt-out") return "Neutral";
  if (classification === "Opt-out" && ruleResult.signalType === "positive-visit") return "Positive";
  if (
    serviceRelevance === "Promoted service" &&
    ruleResult.classification === "Positive" &&
    classification !== "Opt-out"
  )
    return "Positive";
  if (classification === "Needs review" && ruleResult.signalMatched)
    return ruleResult.classification;
  if (classification === "Negative" && ruleResult.signalType === "temporary-neutral")
    return "Neutral";
  return classification;
}
