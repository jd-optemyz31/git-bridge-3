// Comprehensive Test Suite for Blast Analyzer v2:
// Covers all 12 required classification & attribution scenarios (Section 15),
// strict false-positive prevention (Section 7), automated message detection (Section 8),
// phone call handling (Section 9), deterministic validation (Section 13), and
// unique-customer vs individual-booking conversion rates (Section 11).

import { describe, expect, test } from "bun:test";
import { classifyBlastReplyWithAi, type BlastAiConfig } from "./blast-ai.server";
import { splitBlastTimeline } from "./blast-rules.server";
import {
  computeBookingAttributionMetrics,
  type BlastReplyV2Fields,
} from "./blast-attribution-metrics";
import type { ThreadTimelineMessage } from "./blast-attribution-types";

const RULES_CONFIG: BlastAiConfig = {
  provider: "openrouter",
  baseUrl: "https://openrouter.ai/api/v1",
  apiKey: "",
  model: "anthropic/claude-haiku-5.5",
};

const MOCK_AI_CONFIG: BlastAiConfig = {
  provider: "openrouter",
  baseUrl: "https://openrouter.ai/api/v1",
  apiKey: "mock-key",
  model: "anthropic/claude-haiku-5.5",
};

function msg(
  direction: "inbound" | "outbound",
  time: string,
  text: string,
  extra: Partial<ThreadTimelineMessage> = {},
): ThreadTimelineMessage {
  return {
    direction,
    time,
    channel: extra.channel || "SMS",
    text,
    ...extra,
  };
}

describe("Blast Analyzer v2 — Required 12 Scenarios & Validation Invariants", () => {
  test("TEST 1: Customer references $450 Black Friday discount, books PPF + ceramic coating, and confirms deposit payment", async () => {
    const blast = msg(
      "outbound",
      "2026-11-25T16:00:00Z",
      "Black Friday Special: Take $450 off full front PPF + ceramic coating packages this week! Reply to claim.",
    );
    const postBlast = [
      msg(
        "inbound",
        "2026-11-25T16:18:00Z",
        "Hey! I want to redeem the $450 Black Friday discount for PPF and ceramic coating on my Model Y.",
      ),
      msg(
        "outbound",
        "2026-11-25T16:25:00Z",
        "Awesome! Total with the $450 discount is $3,250. Does Tuesday Dec 2 at 9:00 AM work for drop-off?",
      ),
      msg(
        "inbound",
        "2026-11-25T16:31:00Z",
        "Tuesday at 9 AM works! Just paid the $300 booking deposit link.",
      ),
      msg(
        "outbound",
        "2026-11-25T16:33:00Z",
        "Deposit received — you are confirmed on our schedule for Tuesday Dec 2 at 9:00 AM!",
      ),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "$450 off full front PPF",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast: [],
      matchedBlast: blast,
      postBlast,
      aiConfig: RULES_CONFIG,
    });

    expect(res.classification).toBe("Positive");
    expect(res.schedulingStatus).toBe("Confirmed Booking");
    expect(res.serviceType).toBe("New Paid Service");
    expect(res.blastAttribution).toBe("Directly Attributed to Blast");
    expect(res.blastGeneratedBooking).toBe(true);
    expect(res.scheduledService).toBe(true);
  });

  test("TEST 2: Customer already scheduled 3 days before blast asks whether promo applies to upcoming appointment", async () => {
    const preBlast = [
      msg(
        "inbound",
        "2026-11-22T14:00:00Z",
        "Can I bring my truck in next Thursday at 10 AM for tint?",
      ),
      msg(
        "outbound",
        "2026-11-22T14:05:00Z",
        "Absolutely, I have you confirmed on the schedule for Thursday at 10:00 AM.",
      ),
    ];
    const blast = msg(
      "outbound",
      "2026-11-25T16:00:00Z",
      "Holiday Special: 20% off window tint and ceramic packages!",
    );
    const postBlast = [
      msg(
        "inbound",
        "2026-11-25T17:10:00Z",
        "Hi! Does this 20% promotion apply to my upcoming appointment already scheduled for Thursday?",
      ),
      msg(
        "outbound",
        "2026-11-25T17:20:00Z",
        "Yes, we'll honor that promo on your Thursday 10 AM appointment! See you then.",
      ),
    ];

    // Even if an AI mistakenly tried to claim Directly Attributed, validator must enforce Existing Booking + Pre-Existing + promo flag
    const res = await classifyBlastReplyWithAi({
      phrase: "20% off window tint",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast,
      matchedBlast: blast,
      postBlast,
      aiConfig: MOCK_AI_CONFIG,
      customAiCaller: async () => ({
        classification: "Positive",
        schedulingStatus: "Confirmed Booking",
        serviceType: "New Paid Service",
        blastAttribution: "Directly Attributed to Blast",
        promotionAppliedToExistingBooking: false,
        replyConfidence: 0.9,
        bookingConfidence: 0.9,
        attributionConfidence: 0.9,
        summary: "Customer asked if promo applies to upcoming appointment.",
        bookingEvidence: "Thursday 10 AM confirmed.",
        attributionEvidence: "Asked about 20% promo.",
      }),
    });

    expect(res.schedulingStatus).toBe("Confirmed Booking");
    expect(res.serviceType).toBe("Existing Booking");
    expect(res.blastAttribution).toBe("Pre-Existing / Non-Attributable");
    expect(res.promotionAppliedToExistingBooking).toBe(true);
    expect(res.blastGeneratedBooking).toBe(false);
    expect(res.blastAssistedBooking).toBe(false);
  });

  test("TEST 3: Customer requests complimentary two-week wash following earlier PPF installation", async () => {
    const preBlast = [
      msg(
        "outbound",
        "2026-11-10T22:00:00Z",
        "Your full PPF installation is complete and ready for pickup! Remember you get a complimentary two-week wash.",
      ),
    ];
    const blast = msg(
      "outbound",
      "2026-11-25T16:00:00Z",
      "Winter Ceramic Special — save $300 this week!",
    );
    const postBlast = [
      msg(
        "inbound",
        "2026-11-26T15:00:00Z",
        "Hey guys, can I come in Friday at 1 PM for my complimentary two-week wash after my PPF install?",
      ),
      msg(
        "outbound",
        "2026-11-26T15:10:00Z",
        "Of course! I have you on the schedule for Friday at 1:00 PM for your courtesy wash.",
      ),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "Winter Ceramic Special",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast,
      matchedBlast: blast,
      postBlast,
      aiConfig: RULES_CONFIG,
    });

    expect(res.schedulingStatus).toBe("Confirmed Booking");
    expect(res.serviceType).toBe("Complimentary Aftercare");
    expect(res.blastAttribution).toBe("Pre-Existing / Non-Attributable");
    expect(res.blastGeneratedBooking).toBe(false);
    expect(res.blastAssistedBooking).toBe(false);
  });

  test("TEST 4: Customer reports peeling PPF and schedules warranty corrective appointment", async () => {
    const blast = msg("outbound", "2026-11-25T16:00:00Z", "Holiday Detailing & Ceramic Special!");
    const postBlast = [
      msg(
        "inbound",
        "2026-11-26T18:00:00Z",
        "The PPF on my front bumper edge is peeling and lifting up. Can I bring it in Monday at 11 to fix it?",
      ),
      msg(
        "outbound",
        "2026-11-26T18:12:00Z",
        "So sorry about that! Yes, you're scheduled for Monday at 11:00 AM and we'll take care of that under warranty.",
      ),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "Holiday Detailing & Ceramic Special",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast: [],
      matchedBlast: blast,
      postBlast,
      aiConfig: RULES_CONFIG,
    });

    expect(res.schedulingStatus).toBe("Confirmed Booking");
    expect(res.serviceType).toBe("Warranty / Corrective Work");
    expect(res.blastAttribution).toBe("Pre-Existing / Non-Attributable");
    expect(res.blastGeneratedBooking).toBe(false);
  });

  test("TEST 5: Customer requests Wednesday availability, business offers 3 PM, then says another customer took that slot", async () => {
    const blast = msg(
      "outbound",
      "2026-11-25T16:00:00Z",
      "Save $250 on Ceramic Coating this week!",
    );
    const postBlast = [
      msg(
        "inbound",
        "2026-11-25T17:00:00Z",
        "Interested in the ceramic coating! What do you have Wednesday?",
      ),
      msg("outbound", "2026-11-25T17:05:00Z", "I have Wednesday at 3 PM available."),
      msg(
        "outbound",
        "2026-11-25T17:45:00Z",
        "Sorry, someone else just booked that appointment! Want Thursday instead?",
      ),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "Save $250 on Ceramic Coating",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast: [],
      matchedBlast: blast,
      postBlast,
      aiConfig: MOCK_AI_CONFIG,
      customAiCaller: async () => ({
        classification: "Positive",
        serviceRelevance: "Promoted service",
        schedulingStatus: "Confirmed Booking", // Deliberately wrong AI claim to prove validator overrides it!
        serviceType: "New Paid Service",
        blastAttribution: "Directly Attributed to Blast",
        replyConfidence: 0.9,
        bookingConfidence: 0.8,
        attributionConfidence: 0.8,
      }),
    });

    expect(res.classification).toBe("Positive");
    expect(res.schedulingStatus).toBe("Scheduling Pending");
    expect(res.scheduledService).toBe(false);
    expect(res.blastGeneratedBooking).toBe(false);
  });

  test("TEST 6: Customer wants Monday drop-off conditional on $5,000 price; shop counters at $5,500 with no agreement", async () => {
    const blast = msg("outbound", "2026-11-25T16:00:00Z", "Full Track PPF + Ceramic Special!");
    const postBlast = [
      msg(
        "inbound",
        "2026-11-25T18:00:00Z",
        "I would like to drop off Monday if you can do everything for $5,000.",
      ),
      msg(
        "outbound",
        "2026-11-25T18:10:00Z",
        "We can do Monday, but the total would be $5,500 for full body PPF and coating.",
      ),
      msg("inbound", "2026-11-25T18:20:00Z", "Hmm $5,500 is steep, can you come closer to $5,100?"),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "Full Track PPF + Ceramic Special",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast: [],
      matchedBlast: blast,
      postBlast,
      aiConfig: RULES_CONFIG,
    });

    expect(res.classification).toBe("Positive");
    expect(res.schedulingStatus).toBe("Scheduling Pending");
    expect(res.scheduledService).toBe(false);
    expect(res.blastGeneratedBooking).toBe(false);
  });

  test("TEST 7: Customer says they will call tomorrow to schedule; 8-min phone call occurs with no transcript or confirmation", async () => {
    const blast = msg("outbound", "2026-11-25T16:00:00Z", "Ceramic Coating Promo — $300 off!");
    const postBlast = [
      msg("inbound", "2026-11-25T19:00:00Z", "Sounds good, I'll call you tomorrow to schedule."),
      msg("inbound", "2026-11-26T15:30:00Z", "", {
        channel: "Call",
        isCall: true,
        callDurationSeconds: 480,
        callStatus: "completed",
        callTranscript: "",
      }),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "Ceramic Coating Promo",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast: [],
      matchedBlast: blast,
      postBlast,
      aiConfig: MOCK_AI_CONFIG,
      customAiCaller: async () => ({
        classification: "Positive",
        serviceRelevance: "Promoted service",
        schedulingStatus: "Confirmed Booking", // AI over-assumed from 8-min call — validator MUST block!
        serviceType: "New Paid Service",
        blastAttribution: "Directly Attributed to Blast",
      }),
    });

    expect(res.schedulingStatus).toBe("Needs Review");
    expect(res.scheduledService).toBe(false);
    expect(res.blastGeneratedBooking).toBe(false);
    expect(res.manualReviewFlag).toBe(true);
  });

  test("TEST 8: Another automotive business sends its own promotional SMS containing 'we'll help get your next appointment scheduled'", async () => {
    const blast = msg("outbound", "2026-11-25T16:00:00Z", "Holiday Ceramic Special — book now!");
    const postBlast = [
      msg(
        "inbound",
        "2026-11-25T16:01:00Z",
        "Thanks for texting Metro Tire & Auto! Reply YES for winter tire deals and we'll help get your next appointment scheduled. Msg&data rates may apply. Reply STOP to unsubscribe.",
      ),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "Holiday Ceramic Special",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast: [],
      matchedBlast: blast,
      postBlast,
      aiConfig: RULES_CONFIG,
    });

    expect(res.classification).toBe("Neutral");
    expect(res.replySubcategory).toBe("Automated / Unrelated Response");
    expect(res.schedulingStatus).toBe("No Booking");
    expect(res.scheduledService).toBe(false);
  });

  test("TEST 9: Existing customer requests $500 replacement of damaged PPF from an unrelated fender-bender", async () => {
    const preBlast = [
      msg(
        "outbound",
        "2026-09-10T20:00:00Z",
        "Thanks again for trusting us with your Porsche PPF!",
      ),
    ];
    const blast = msg(
      "outbound",
      "2026-11-25T16:00:00Z",
      "Holiday Ceramic Coating Sale — 20% off!",
    );
    const postBlast = [
      msg(
        "inbound",
        "2026-12-03T15:00:00Z",
        "Hey guys, someone scraped my front bumper in a parking lot fender bender and damaged the PPF. Can I pay the $500 to replace the bumper PPF this Friday at 9 AM?",
      ),
      msg(
        "outbound",
        "2026-12-03T15:12:00Z",
        "Sorry to hear that! Yes, $500 covers the new bumper PPF replacement — I have you confirmed on the schedule for Friday at 9:00 AM.",
      ),
      msg("inbound", "2026-12-03T15:14:00Z", "Perfect, see you Friday at 9."),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "Holiday Ceramic Coating Sale",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast,
      matchedBlast: blast,
      postBlast,
      aiConfig: RULES_CONFIG,
    });

    expect(res.schedulingStatus).toBe("Confirmed Booking");
    expect(res.serviceType).toBe("New Paid Service");
    expect(res.blastAttribution).toBe("Organic / Unrelated Booking");
    expect(res.blastGeneratedBooking).toBe(false);
    expect(res.blastAssistedBooking).toBe(false);
  });

  test("TEST 10: Previously dormant lead responds to blast, reopens prior quote, discusses promo, and schedules service", async () => {
    const preBlast = [
      msg("inbound", "2026-09-15T18:00:00Z", "How much for full ceramic coating on a Tahoe?"),
      msg(
        "outbound",
        "2026-09-15T18:10:00Z",
        "Our 5-year ceramic package for a Tahoe is $1,495. Want to get on the books?",
      ),
    ];
    const blast = msg(
      "outbound",
      "2026-11-25T16:00:00Z",
      "Black Friday Ceramic Promo: $250 off any 5-year ceramic package!",
    );
    const postBlast = [
      msg(
        "inbound",
        "2026-11-25T16:40:00Z",
        "Hey! You quoted me $1,495 back in September — can I use this $250 promo on that Tahoe quote and get scheduled?",
      ),
      msg(
        "outbound",
        "2026-11-25T16:48:00Z",
        "Yes! That brings it to $1,245. Does Wednesday at 8:30 AM work for drop-off?",
      ),
      msg("inbound", "2026-11-25T16:52:00Z", "Yes Wednesday at 8:30 works, put me down!"),
      msg(
        "outbound",
        "2026-11-25T16:55:00Z",
        "You're all set and confirmed for Wednesday at 8:30 AM!",
      ),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "Black Friday Ceramic Promo",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast,
      matchedBlast: blast,
      postBlast,
      aiConfig: RULES_CONFIG,
    });

    expect(res.schedulingStatus).toBe("Confirmed Booking");
    expect(res.serviceType).toBe("New Paid Service");
    expect(
      ["Blast Influenced / Reactivated", "Directly Attributed to Blast"].includes(
        res.blastAttribution,
      ),
    ).toBe(true);
    expect(res.blastGeneratedBooking || res.blastAssistedBooking).toBe(true);
  });

  test("TEST 11: Customer books a service following the blast and later cancels without rescheduling", async () => {
    const blast = msg("outbound", "2026-11-25T16:00:00Z", "Save $300 on PPF this week!");
    const postBlast = [
      msg(
        "inbound",
        "2026-11-25T17:00:00Z",
        "Let's book the PPF special! Can I come Thursday at 9?",
      ),
      msg(
        "outbound",
        "2026-11-25T17:05:00Z",
        "Confirmed! You're on the schedule for Thursday at 9:00 AM.",
      ),
      msg(
        "inbound",
        "2026-11-26T20:00:00Z",
        "Hey I need to cancel my appointment for Thursday, unexpected travel came up and I won't be able to reschedule right now.",
      ),
      msg(
        "outbound",
        "2026-11-26T20:10:00Z",
        "No problem, we cancelled Thursday for you. Reach out anytime.",
      ),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "Save $300 on PPF",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast: [],
      matchedBlast: blast,
      postBlast,
      aiConfig: RULES_CONFIG,
    });

    expect(res.schedulingStatus).toBe("Cancelled / Lost Booking");
    expect(res.scheduledService).toBe(false);
    expect(res.blastGeneratedBooking).toBe(false);
    expect(res.blastAssistedBooking).toBe(false);
  });

  test("TEST 12: Customer already has $4,000 PPF appointment pre-blast, then adds $900 ceramic coating add-on specifically because of the blast promo", async () => {
    const preBlast = [
      msg(
        "inbound",
        "2026-11-20T15:00:00Z",
        "Let's lock in Tuesday Dec 2 for the $4,000 full PPF wrap.",
      ),
      msg(
        "outbound",
        "2026-11-20T15:08:00Z",
        "You are confirmed on the schedule for Tuesday Dec 2 for full PPF ($4,000).",
      ),
    ];
    const blast = msg(
      "outbound",
      "2026-11-25T16:00:00Z",
      "Black Friday Add-On Special: Add Ceramic Coating for just $900!",
    );
    const postBlast = [
      msg(
        "inbound",
        "2026-11-25T16:30:00Z",
        "Just got your Black Friday promo text! Can we also add the $900 ceramic coating special while my car is in on Dec 2 for PPF?",
      ),
      msg(
        "outbound",
        "2026-11-25T16:38:00Z",
        "Absolutely! I added the $900 ceramic coating promo package to your Dec 2 booking — confirmed!",
      ),
      msg("inbound", "2026-11-25T16:40:00Z", "Awesome, thank you!"),
    ];

    const res = await classifyBlastReplyWithAi({
      phrase: "Add Ceramic Coating for just $900",
      promotedOffer: blast.text,
      blastSentDate: blast.time,
      preBlast,
      matchedBlast: blast,
      postBlast,
      aiConfig: RULES_CONFIG,
    });

    expect(res.schedulingStatus).toBe("Confirmed Booking");
    expect(res.serviceType).toBe("New Paid Service");
    expect(res.blastAttribution).toBe("Directly Attributed to Blast");
    // Original $4,000 PPF must NOT be credited — only the $900 add-on!
    expect(res.jobValue).toBe(900);
    expect(res.individualBookings.length).toBe(2);
    const existingPpf = res.individualBookings.find((b) => b.excludedFromCampaign);
    const newCeramic = res.individualBookings.find((b) => !b.excludedFromCampaign);
    expect(existingPpf?.serviceType).toBe("Existing Booking");
    expect(newCeramic?.serviceType).toBe("New Paid Service");
    expect(newCeramic?.jobValue).toBe(900);
  });

  test("Timeline splitter & unique-customer conversion metrics do not inflate rates when 1 customer books 2 services", () => {
    const split = splitBlastTimeline(
      [
        { id: "1", direction: "inbound", dateAdded: "2026-10-01T10:00:00Z", body: "Old question" },
        {
          id: "2",
          direction: "outbound",
          dateAdded: "2026-11-25T16:00:00Z",
          body: "Promo phrase here",
        },
        {
          id: "3",
          direction: "inbound",
          dateAdded: "2026-11-25T16:30:00Z",
          body: "Yes let's do it",
        },
      ],
      { messagePhrase: "Promo phrase" },
    );
    expect(split.preBlast.length).toBe(1);
    expect(split.postBlast.length).toBe(1);
    expect(split.timeToFirstResponseMinutes).toBe(30);

    const sampleReply: BlastReplyV2Fields = {
      id: "r1",
      contactId: "contact-1",
      contactName: "Alex Rivera",
      blastSentDate: "2026-11-25T16:00:00Z",
      firstResponseDate: "2026-11-25T16:30:00Z",
      timeToFirstResponseMinutes: 30,
      lastReplyDate: "2026-11-25T16:40:00Z",
      classification: "Positive",
      replySubcategory: "",
      summary: "Booked two new services.",
      evidence: "Yes let's do it",
      threadMessageCount: 4,
      blastContextMatched: true,
      confidence: 0.92,
      replyConfidence: 0.92,
      bookingConfidence: 0.94,
      attributionConfidence: 0.91,
      analysisMethod: "AI + validation",
      analysisNote: "",
      reviewStatus: "Auto-classified",
      analysisStatus: "Analyzed",
      analyzed: true,
      serviceRelevance: "Promoted service",
      relevanceReason: "",
      doNotDisturb: false,
      dndChannel: "",
      scheduledService: true,
      schedulingStatus: "Confirmed Booking",
      serviceRequested: "PPF + Window Tint",
      serviceType: "New Paid Service",
      appointmentDate: "2026-12-02",
      blastAttribution: "Directly Attributed to Blast",
      promotionAppliedToExistingBooking: false,
      blastGeneratedBooking: true,
      blastAssistedBooking: false,
      jobValue: 2400,
      jobValueStatus: "confirmed",
      preBlastContext: "",
      postBlastSummary: "",
      bookingEvidence: "Confirmed Dec 2",
      attributionEvidence: "Redeemed promo",
      exclusionReason: "",
      evidenceExcerpts: [],
      individualBookings: [
        {
          service: "PPF",
          schedulingStatus: "Confirmed Booking",
          serviceType: "New Paid Service",
          blastAttribution: "Directly Attributed to Blast",
          appointmentDate: "2026-12-02",
          jobValue: 1900,
          jobValueStatus: "confirmed",
          promotionAppliedToExistingBooking: false,
          excludedFromCampaign: false,
          exclusionReason: "",
        },
        {
          service: "Window Tint",
          schedulingStatus: "Confirmed Booking",
          serviceType: "New Paid Service",
          blastAttribution: "Directly Attributed to Blast",
          appointmentDate: "2026-12-02",
          jobValue: 500,
          jobValueStatus: "confirmed",
          promotionAppliedToExistingBooking: false,
          excludedFromCampaign: false,
          exclusionReason: "",
        },
      ],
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
    };

    const metrics = computeBookingAttributionMetrics([sampleReply], {
      broadcastSize: 100,
      taggedContactCount: 5,
      recipientDenominatorType: "workflow_enrollment",
    });

    // 1 unique customer out of 100 recipients -> 1% Direct Booking Rate (NOT 2%), while tracking 2 individual bookings!
    expect(metrics.uniqueDirectBookingCustomers).toBe(1);
    expect(metrics.directBookingRatePct).toBe(1);
    expect(metrics.totalIndividualBlastRelatedBookings).toBe(2);
    expect(metrics.positiveToBookingConversionRatePct).toBe(100);
  });
});
