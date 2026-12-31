// Blast Analyzer v2 — Automated/Unrelated Inbound Detection & Timeline Signal Inspection.
// Pure isomorphic TypeScript.

import type {
  EvidenceExcerpt,
  ThreadTimelineMessage,
  VerifiedAppointment,
} from "./blast-attribution-types";

const PROMO_OPT_OUT_FOOTER_PATTERN =
  /\b(reply\s+stop\s+to\s+(?:unsubscribe|opt[\s-]?out|stop|cancel)|text\s+stop\s+to\s+(?:unsubscribe|opt[\s-]?out|end)|msg\s*(?:&|and)\s*data\s*rates\s*may\s*apply|to\s+opt[\s-]?out\s+reply\s+stop)\b/i;

const AUTOMATED_AUTO_REPLY_PATTERN =
  /\b(auto[\s-]?reply|automatic\s+reply|i(?:'m| am)\s+driving\s+right\s+now|sent\s+from\s+my\s+car|currently\s+out\s+of\s+(?:the\s+)?office|away\s+from\s+my\s+(?:phone|desk)|do\s+not\s+reply\s+to\s+this\s+automated)\b/i;

const DELIVERY_NOTIFICATION_PATTERN =
  /\b(your\s+(?:package|order|delivery|shipment)\s+(?:has\s+been\s+delivered|is\s+out\s+for\s+delivery|has\s+shipped)|tracking\s+number\s*:|usps|fedex|ups\s+delivery)\b/i;

const OTHER_BUSINESS_PROMO_PATTERN =
  /\b(we(?:'ll| will)\s+help\s+get\s+your\s+next\s+appointment\s+scheduled|schedule\s+your\s+next\s+(?:visit|service|appointment)\s+(?:with\s+us|today|online)|book\s+online\s+at\s+https?:\/\/|thank\s+you\s+for\s+choosing\s+[A-Z][\w\s&']{2,25}!|reminder:\s*your\s+appointment\s+(?:with|at)\s+[A-Z]|exclusive\s+offer\s+from\s+[A-Z]|visit\s+our\s+website\s+to\s+book|our\s+team\s+is\s+ready\s+to\s+(?:help|serve)\s+you|click\s+the\s+link\s+below\s+to\s+(?:schedule|book|claim))\b/i;

export function hasPromotionalOptOutFooter(text: string): boolean {
  return PROMO_OPT_OUT_FOOTER_PATTERN.test(String(text || ""));
}

export function isAutomatedOrOtherBusinessInbound(text: string): boolean {
  const clean = String(text || "").trim();
  if (!clean) return false;
  if (AUTOMATED_AUTO_REPLY_PATTERN.test(clean)) return true;
  if (DELIVERY_NOTIFICATION_PATTERN.test(clean)) return true;
  if (PROMO_OPT_OUT_FOOTER_PATTERN.test(clean)) return true;
  if (OTHER_BUSINESS_PROMO_PATTERN.test(clean)) return true;
  return false;
}

export function isCustomerOptOutMessage(text: string): boolean {
  const raw = String(text || "").trim();
  if (!raw) return false;
  if (hasPromotionalOptOutFooter(raw) || isAutomatedOrOtherBusinessInbound(raw)) {
    return false;
  }
  const normalized = raw
    .toLowerCase()
    .replace(/[.!?,;:'"()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (["stop", "please stop", "stop please", "unsubscribe", "stop all"].includes(normalized)) {
    return true;
  }
  return /\b(unsubscribe(?:\s+me)?|remove\s+me(?:\s+from\s+(?:this|your)\s+(?:list|messages?))?|do\s+not\s+(?:contact|text|message|call)\s+me|don't\s+(?:contact|text|message|call)\s+me|take\s+me\s+off(?:\s+(?:this|your)\s+(?:list|messages?))?|opt\s+me\s+out|stop\s+(?:texting|messaging|contacting|calling|sending)(?:\s+me)?|stop\s+(?:all\s+)?(?:messages?|texts?|sms))\b/i.test(
    normalized,
  );
}

export function evaluatePostBlastInboundAuthenticity(postBlastMessages: ThreadTimelineMessage[]) {
  const inbound = postBlastMessages.filter(
    (m) => String(m.direction || "").toLowerCase() === "inbound",
  );
  const textInbound = inbound.filter((m) => String(m.text || "").trim().length > 0 && !m.isCall);
  if (!textInbound.length) {
    return {
      allAutomatedOrUnrelated: false,
      hasCustomerOptOut: false,
      optOutEvidence: "",
      automatedEvidence: "",
      humanInboundMessages: [] as ThreadTimelineMessage[],
    };
  }
  const humanInboundMessages = textInbound.filter(
    (m) => !isAutomatedOrOtherBusinessInbound(m.text),
  );
  const automatedMessages = textInbound.filter((m) => isAutomatedOrOtherBusinessInbound(m.text));
  const optOutMsg = [...humanInboundMessages]
    .reverse()
    .find((m) => isCustomerOptOutMessage(m.text));
  return {
    allAutomatedOrUnrelated: humanInboundMessages.length === 0 && automatedMessages.length > 0,
    hasCustomerOptOut: Boolean(optOutMsg),
    optOutEvidence: optOutMsg?.text || "",
    automatedEvidence: automatedMessages[0]?.text || "",
    humanInboundMessages,
  };
}

// ---------------------------------------------------------------------------
// Chronological Timeline Signal Detectors
// ---------------------------------------------------------------------------

const CANCELLATION_PATTERN =
  /\b((?:need|have|had|going|want)\s+to\s+cancel|cancel\s+(?:my|the|our|that)\s+(?:appointment|booking|drop[\s-]?off|service)|can\s+you\s+cancel|please\s+cancel|won't\s+be\s+able\s+to\s+make\s+it|can't\s+make\s+it\s+(?:in|anymore|on)|have\s+to\s+pass\s+for\s+now,\s*cancel|cancelled\s+(?:your|the)\s+appointment)\b/i;

const SLOT_TAKEN_UNAVAILABLE_PATTERN =
  /\b(someone\s+else\s+(?:just\s+)?(?:booked|took|grabbed)\s+that|another\s+customer\s+(?:just\s+)?(?:took|booked)\s+that|(?:slot|time|appointment)\s+(?:was\s+just\s+|is\s+no\s+longer\s+)(?:taken|booked|available)|no\s+longer\s+have\s+that\s+(?:time|slot|opening))\b/i;

const BUSINESS_CONFIRMATION_PATTERN =
  /\b(have\s+you\s+(?:on\s+the\s+schedule|down\s+for|booked|scheduled|confirmed)|you(?:'re| are)\s+(?:all\s+)?(?:on\s+the\s+schedule|booked|scheduled|confirmed|locked\s+in|set\s+for)|(?:appointment|booking)\s+(?:is\s+)?(?:confirmed|booked|scheduled|locked\s+in)|(?:—|-|,)\s*confirmed\b|we(?:'ll|\s+will)\s+see\s+you\s+(?:on\s+|at\s+|then|monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow)|perfect,?\s*see\s+you\s+then|got\s+you\s+(?:down|scheduled|booked)\s+for|added\s+.{1,65}?\s+to\s+your\s+(?:[\w\d]+\s+){0,4}?(?:appointment|booking|schedule)|deposit\s+(?:received|confirmed)|payment\s+(?:received|confirmed)|thanks\s+for\s+(?:the\s+)?(?:deposit|payment)|your\s+(?:vehicle|car|truck|suv)\s+is\s+ready\s+for\s+pick[\s-]?up)\b/i;

const CUSTOMER_ACCEPTANCE_PATTERN =
  /\b((?:that|this|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+works(?:\s+for\s+me)?|yes,?\s*i(?:'ll| will)\s+be\s+there|i(?:'ll| will)\s+(?:bring|drop)\s+it\s+(?:in|off)\s+then|see\s+you\s+(?:then|on\s+\w+|tomorrow|at\s+\d)|lock\s+(?:me|that)\s+in|put\s+me\s+down\s+for\s+that|just\s+(?:paid|sent)\s+(?:the\s+)?(?:deposit|payment)|paid\s+the\s+invoice|confirmed,?\s*thank(?:s|\s+you)|dropping\s+it\s+off\s+now)\b/i;

const BUSINESS_SLOT_OFFER_PATTERN =
  /\b(would\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|\d{1,2}(?::\d{2})?)\b.*?\bwork|i\s+have\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|\d{1,2}(?::\d{2})?)\b.*?\b(?:available|open)|we\s+have\s+an?\s+opening\s+on|can\s+get\s+you\s+in\s+(?:on|this|next))\b/i;

const PRICE_COUNTER_OR_CONDITIONAL_PATTERN =
  /\b(if\s+you\s+can\s+do\s+.*?\s+for\s+\$\s*[\d,]+|can\s+you\s+do\s+(?:it\s+for\s+)?\$\s*[\d,]+|would\s+you\s+take\s+\$\s*[\d,]+|(?:total|price)\s+would\s+be\s+\$\s*[\d,]+|best\s+(?:we|i)\s+can\s+do\s+is\s+\$\s*[\d,]+|we\s+couldn't\s+do\s+\$\s*[\d,]+|a\s+little\s+(?:steep|high|out\s+of\s+budget)|still\s+working\s+on\s+the\s+price)\b/i;

const WILL_CALL_TO_SCHEDULE_PATTERN =
  /\b(i(?:'ll| will)\s+call\s+(?:you\s+)?(?:tomorrow|later|today|soon|monday|this\s+week)?(?:\s+to\s+(?:schedule|book|set\s+it\s+up))?|let\s+me\s+call\s+you|give\s+you\s+a\s+call\s+to\s+(?:schedule|book))\b/i;

const SCHEDULING_INTENT_PATTERN =
  /\b(schedule|appointment|availability|available|openings?|book|bring\s+it\s+in|drop\s+(?:it\s+)?off|what\s+days?|next\s+week|this\s+week)\b/i;

const WARRANTY_CORRECTIVE_PATTERN =
  /\b(peeling|lifting|bubbling|bubbles\s+in\s+the\s+(?:tint|film|ppf)|creasing|defect|warranty|fix\s+the\s+(?:ppf|tint|wrap|coating|edges?)|edges?\s+(?:are|is)\s+(?:lifting|peeling|coming\s+up)|re[\s-]?do|reinstall|touch[\s-]?up\s+from\s+(?:last|my|the)\s+install|issue\s+with\s+(?:my|the)\s+(?:ppf|tint|coating|wrap))\b/i;

const COMPLIMENTARY_AFTERCARE_PATTERN =
  /\b(complimentary\s+(?:first\s+|two[\s-]?week\s+|2[\s-]?week\s+)?(?:wash|check|inspection|detail)|free\s+(?:two[\s-]?week|2[\s-]?week|first|follow[\s-]?up)\s+(?:wash|check|inspection)|two[\s-]?week\s+(?:check[\s-]?up|wash|inspection|follow[\s-]?up)|2[\s-]?week\s+(?:check[\s-]?up|wash|inspection)|courtesy\s+(?:wash|detail|inspection|recheck)|included\s+(?:maintenance|wash|inspection)|post[\s-]?install(?:ation)?\s+(?:check|wash|inspection))\b/i;

const UNRELATED_ACCIDENT_REPAIR_PATTERN =
  /\b((?:got\s+in\s+an?\s+|had\s+an?\s+|involved\s+in\s+an?\s+)?(?:accident|collision|fender\s+bender|hit\s+and\s+run)|someone\s+(?:hit|scraped|backed\s+into|keyed)\s+(?:my|the)\s+(?:car|bumper|door|fender|hood|truck)|damaged\s+in\s+an?\s+(?:unrelated\s+)?(?:incident|accident)|body\s+shop\s+just\s+finished|replace\s+(?:the\s+)?(?:damaged\s+|previously\s+installed\s+)?(?:ppf|film|tint|wrap))\b/i;

const PROMO_REFERENCE_PATTERN =
  /\b(promo(?:tion)?|special|offer|deal|discount|\$\s*\d+\s*(?:off|discount)|\d+%\s*off|black\s+friday|cyber\s+monday|flash\s+sale|holiday\s+(?:deal|special|offer)|saw\s+your\s+text|got\s+your\s+(?:text|blast|message)|redeem|apply\s+(?:the|that|this)\s+(?:promo|discount|offer|deal))\b/i;

export function inspectTimelineSignals(opts: {
  preBlast: ThreadTimelineMessage[];
  matchedBlast?: ThreadTimelineMessage | undefined;
  postBlast: ThreadTimelineMessage[];
  verifiedAppointments?: VerifiedAppointment[];
}) {
  const { preBlast, matchedBlast, postBlast, verifiedAppointments = [] } = opts;
  const inboundPost = postBlast.filter(
    (m) => String(m.direction || "").toLowerCase() === "inbound" && !m.isCall && m.text.trim(),
  );
  const outboundPost = postBlast.filter(
    (m) => String(m.direction || "").toLowerCase() === "outbound" && !m.isCall && m.text.trim(),
  );
  const postBlastCalls = postBlast.filter(
    (m) =>
      m.isCall ||
      String(m.channel || "")
        .toLowerCase()
        .includes("call"),
  );
  const transcriptConfirmsBooking = postBlastCalls.some(
    (c) =>
      String(c.callTranscript || "").trim().length > 15 &&
      (BUSINESS_CONFIRMATION_PATTERN.test(c.callTranscript || "") ||
        CUSTOMER_ACCEPTANCE_PATTERN.test(c.callTranscript || "")),
  );

  let lastConfirmationIdx = -1;
  let lastCancellationIdx = -1;
  let lastSlotTakenIdx = -1;
  let lastUnresolvedCounterIdx = -1;
  let confirmationQuote = "";

  for (let i = 0; i < postBlast.length; i++) {
    const m = postBlast[i]!;
    if (m.isCall) continue;
    const text = String(m.text || "");
    const dir = String(m.direction || "").toLowerCase();

    if (CANCELLATION_PATTERN.test(text)) lastCancellationIdx = i;
    if (dir === "outbound" && SLOT_TAKEN_UNAVAILABLE_PATTERN.test(text)) lastSlotTakenIdx = i;
    if (PRICE_COUNTER_OR_CONDITIONAL_PATTERN.test(text)) lastUnresolvedCounterIdx = i;

    if (dir === "outbound" && BUSINESS_CONFIRMATION_PATTERN.test(text)) {
      const hasCustomerSide = postBlast.some(
        (other) =>
          String(other.direction || "").toLowerCase() === "inbound" &&
          !other.isCall &&
          !isAutomatedOrOtherBusinessInbound(other.text) &&
          (SCHEDULING_INTENT_PATTERN.test(other.text) ||
            CUSTOMER_ACCEPTANCE_PATTERN.test(other.text) ||
            PROMO_REFERENCE_PATTERN.test(other.text) ||
            /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i.test(
              other.text,
            )),
      );
      if (hasCustomerSide) {
        lastConfirmationIdx = i;
        confirmationQuote = text;
      }
    }
    if (
      dir === "inbound" &&
      !isAutomatedOrOtherBusinessInbound(text) &&
      CUSTOMER_ACCEPTANCE_PATTERN.test(text)
    ) {
      const priorBusinessOffer = postBlast
        .slice(0, i)
        .some(
          (prev) =>
            String(prev.direction || "").toLowerCase() === "outbound" &&
            (BUSINESS_SLOT_OFFER_PATTERN.test(prev.text) ||
              BUSINESS_CONFIRMATION_PATTERN.test(prev.text) ||
              /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i.test(
                prev.text,
              )),
        );
      if (priorBusinessOffer) {
        lastConfirmationIdx = i;
        confirmationQuote = text;
      }
    }
  }

  const blastTs = matchedBlast?.time ? Date.parse(matchedBlast.time) : 0;
  const verifiedPostBlastAppt = verifiedAppointments.find((a) => {
    const status = String(a.status || "").toLowerCase();
    if (status.includes("cancel") || status.includes("delete") || status.includes("noshow")) {
      return false;
    }
    const createdTs = a.createdAt ? Date.parse(a.createdAt) : 0;
    const startTs = a.startTime ? Date.parse(a.startTime) : 0;
    return (createdTs && blastTs && createdTs >= blastTs) || (!createdTs && startTs > blastTs);
  });

  const preBlastHasConfirmedBooking =
    preBlast.some((m) => {
      const dir = String(m.direction || "").toLowerCase();
      return (
        (dir === "outbound" && BUSINESS_CONFIRMATION_PATTERN.test(m.text)) ||
        (dir === "inbound" &&
          /\b(my\s+(?:upcoming\s+)?appointment|already\s+(?:scheduled|booked)|scheduled\s+for\s+\w+)\b/i.test(
            m.text,
          ))
      );
    }) ||
    inboundPost.some((m) =>
      /\b(my\s+(?:upcoming|existing|scheduled)\s+appointment|already\s+(?:have\s+an?\s+appointment|scheduled|booked)|scheduled\s+(?:for|this|next)\s+\w+\s+already|apply\s+to\s+my\s+(?:upcoming|existing)\s+appointment)\b/i.test(
        m.text,
      ),
    );

  const preBlastHadDormantInquiry = preBlast.length > 0 && !preBlastHasConfirmedBooking;
  const cancelledWithoutRebook =
    lastCancellationIdx > -1 && lastCancellationIdx > lastConfirmationIdx;
  const slotTakenWithoutRebook = lastSlotTakenIdx > -1 && lastSlotTakenIdx > lastConfirmationIdx;
  const unresolvedNegotiation =
    lastUnresolvedCounterIdx > -1 && lastUnresolvedCounterIdx >= lastConfirmationIdx;

  const hasMutualMessageConfirmation =
    (lastConfirmationIdx > -1 &&
      !cancelledWithoutRebook &&
      !slotTakenWithoutRebook &&
      !unresolvedNegotiation) ||
    Boolean(preBlastHasConfirmedBooking && !cancelledWithoutRebook);

  const hasVerifiedBookingEvidence =
    hasMutualMessageConfirmation ||
    transcriptConfirmsBooking ||
    Boolean(verifiedPostBlastAppt && !cancelledWithoutRebook);

  const discussedScheduling =
    inboundPost.some(
      (m) =>
        !isAutomatedOrOtherBusinessInbound(m.text) &&
        (SCHEDULING_INTENT_PATTERN.test(m.text) || WILL_CALL_TO_SCHEDULE_PATTERN.test(m.text)),
    ) || outboundPost.some((m) => BUSINESS_SLOT_OFFER_PATTERN.test(m.text));

  const unverifiedSchedulingCall =
    postBlastCalls.length > 0 &&
    !hasVerifiedBookingEvidence &&
    (discussedScheduling ||
      inboundPost.some((m) => WILL_CALL_TO_SCHEDULE_PATTERN.test(m.text)) ||
      inboundPost.length === 0);

  const allInboundText = inboundPost.map((m) => m.text).join(" \n ");
  const hasWarrantySignal = WARRANTY_CORRECTIVE_PATTERN.test(allInboundText);
  const hasComplimentarySignal = COMPLIMENTARY_AFTERCARE_PATTERN.test(allInboundText);
  const hasUnrelatedAccidentSignal = UNRELATED_ACCIDENT_REPAIR_PATTERN.test(allInboundText);
  const referencesPromo = PROMO_REFERENCE_PATTERN.test(allInboundText);

  const addsAdditionalPromoService =
    preBlastHasConfirmedBooking &&
    inboundPost.some((m) =>
      /\b(add\s+(?:on\s+|the\s+)?|also\s+(?:do|add|get|book|want)|throw\s+in|include\s+(?:the\s+)?|tack\s+on)\b/i.test(
        m.text,
      ),
    ) &&
    lastConfirmationIdx > -1;

  const asksPromoOnExistingBookingOnly =
    preBlastHasConfirmedBooking &&
    !addsAdditionalPromoService &&
    inboundPost.some((m) =>
      /\b(apply\s+(?:this|that|the|it)?\s*(?:promo(?:tion)?|discount|offer|deal|special)?\s*(?:to|on|toward)\s+my\s+(?:upcoming|existing|scheduled|current)?\s*(?:appointment|booking)|does\s+(?:this|the)\s+(?:promo(?:tion)?|discount|offer|deal|special)\s+(?:apply|work|count)\s+(?:for|on|toward)\s+my\s+(?:upcoming|existing|scheduled)?\s*(?:appointment|booking)|applies\s+to\s+(?:my|our)\s+(?:upcoming|existing|scheduled)?\s*(?:appointment|booking)|honored?\s+on\s+my\s+(?:upcoming|existing)?\s*appointment)\b/i.test(
        m.text,
      ),
    );

  return {
    hasVerifiedBookingEvidence,
    hasMutualMessageConfirmation,
    confirmationQuote,
    transcriptConfirmsBooking,
    verifiedPostBlastAppt,
    preBlastHasConfirmedBooking,
    preBlastHadDormantInquiry,
    cancelledWithoutRebook,
    slotTakenWithoutRebook,
    unresolvedNegotiation,
    discussedScheduling,
    unverifiedSchedulingCall,
    postBlastCallCount: postBlastCalls.length,
    hasWarrantySignal,
    hasComplimentarySignal,
    hasUnrelatedAccidentSignal,
    referencesPromo,
    addsAdditionalPromoService,
    asksPromoOnExistingBookingOnly,
  };
}

export function buildRealEvidenceExcerpts(opts: {
  preBlast: ThreadTimelineMessage[];
  matchedBlast?: ThreadTimelineMessage | undefined;
  postBlast: ThreadTimelineMessage[];
  maxExcerpts?: number;
}): EvidenceExcerpt[] {
  const { preBlast, matchedBlast, postBlast, maxExcerpts = 8 } = opts;
  const excerpts: EvidenceExcerpt[] = [];
  const dirOf = (m: ThreadTimelineMessage): EvidenceExcerpt["direction"] => {
    const d = String(m.direction || "").toLowerCase();
    if (d.includes("in")) return "inbound";
    if (d.includes("out")) return "outbound";
    return "unknown";
  };

  for (const m of preBlast.filter((x) => String(x.text || "").trim()).slice(-2)) {
    excerpts.push({
      direction: dirOf(m),
      timestamp: m.time || "",
      channel: m.channel || "SMS",
      phase: "pre-blast",
      text: String(m.text || "")
        .trim()
        .slice(0, 500),
    });
  }
  if (matchedBlast && String(matchedBlast.text || "").trim()) {
    excerpts.push({
      direction: "outbound",
      timestamp: matchedBlast.time || "",
      channel: matchedBlast.channel || "SMS",
      phase: "blast",
      text: String(matchedBlast.text || "")
        .trim()
        .slice(0, 500),
    });
  }
  const remaining = Math.max(2, maxExcerpts - excerpts.length);
  const relevantPost = postBlast.filter(
    (m) => String(m.text || "").trim() || m.isCall || String(m.callTranscript || "").trim(),
  );
  const selected =
    relevantPost.length <= remaining
      ? relevantPost
      : [
          ...relevantPost.slice(0, Math.ceil(remaining / 2)),
          ...relevantPost.slice(-(remaining - Math.ceil(remaining / 2))),
        ];
  for (const m of selected) {
    const callDesc = m.isCall
      ? `[Phone call${m.callDurationSeconds ? ` · ${Math.round(m.callDurationSeconds / 60)}m ${m.callDurationSeconds % 60}s` : ""}${m.callTranscript ? `: ${m.callTranscript}` : " · no transcript available"}]`
      : "";
    excerpts.push({
      direction: m.isCall ? "call" : dirOf(m),
      timestamp: m.time || "",
      channel: m.channel || (m.isCall ? "Call" : "SMS"),
      phase: "post-blast",
      text: (callDesc || String(m.text || "").trim()).slice(0, 500),
    });
  }
  return excerpts;
}
