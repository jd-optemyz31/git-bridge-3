// Blast Analyzer v2 — Types, Enums, Normalizers, and Formatters.
// Isomorphic: safe in server functions, UI components, and tests.

export const CLASSIFICATION_VERSION = "v2";

export const REPLY_CLASSIFICATIONS = [
  "Positive",
  "Neutral",
  "Negative",
  "Opt-out",
  "Needs review",
] as const;
export type ReplyClassification = (typeof REPLY_CLASSIFICATIONS)[number];

export const SCHEDULING_STATUSES = [
  "Confirmed Booking",
  "Scheduling Pending",
  "Cancelled / Lost Booking",
  "No Booking",
  "Needs Review",
] as const;
export type SchedulingStatus = (typeof SCHEDULING_STATUSES)[number];

export const SERVICE_TYPES = [
  "New Paid Service",
  "Existing Booking",
  "Existing Job / Continuation",
  "Warranty / Corrective Work",
  "Complimentary Aftercare",
  "Unknown",
  "Not Applicable",
] as const;
export type ServiceType = (typeof SERVICE_TYPES)[number];

export const BLAST_ATTRIBUTIONS = [
  "Directly Attributed to Blast",
  "Blast Influenced / Reactivated",
  "Organic / Unrelated Booking",
  "Pre-Existing / Non-Attributable",
  "Attribution Uncertain",
  "Not Applicable",
] as const;
export type BlastAttribution = (typeof BLAST_ATTRIBUTIONS)[number];

export type RecipientDenominatorType =
  | "workflow_enrollment"
  | "verified_delivery"
  | "tagged_contacts";

export type EvidenceExcerpt = {
  direction: "inbound" | "outbound" | "call" | "appointment" | "unknown";
  timestamp: string;
  channel: string;
  phase: "pre-blast" | "blast" | "post-blast";
  text: string;
};

export type IndividualBooking = {
  service: string;
  schedulingStatus: SchedulingStatus;
  serviceType: ServiceType;
  blastAttribution: BlastAttribution;
  appointmentDate: string;
  jobValue: number | null;
  jobValueStatus: "confirmed" | "estimated" | "";
  promotionAppliedToExistingBooking: boolean;
  excludedFromCampaign: boolean;
  exclusionReason: string;
};

export type OriginalAiSnapshot = {
  classification: string;
  schedulingStatus: SchedulingStatus;
  serviceType: ServiceType;
  blastAttribution: BlastAttribution;
  jobValue: number | null;
  appointmentDate: string;
  replyConfidence: number | null;
  bookingConfidence: number | null;
  attributionConfidence: number | null;
};

export type ThreadTimelineMessage = {
  id?: string | undefined;
  direction: string;
  time: string;
  channel: string;
  text: string;
  source?: string | undefined;
  isCall?: boolean | undefined;
  callDurationSeconds?: number | null | undefined;
  callStatus?: string | undefined;
  callTranscript?: string | undefined;
};

export type VerifiedAppointment = {
  id: string;
  title: string;
  startTime: string;
  status: string;
  createdAt?: string | undefined;
};

export function normalizeSchedulingStatus(value: unknown): SchedulingStatus {
  const clean = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  if (clean === "confirmed booking" || clean === "confirmed") return "Confirmed Booking";
  if (clean === "scheduling pending" || clean === "pending") return "Scheduling Pending";
  if (
    clean === "cancelled / lost booking" ||
    clean === "canceled / lost booking" ||
    clean === "cancelled" ||
    clean === "canceled" ||
    clean === "lost booking" ||
    clean === "cancelled booking"
  ) {
    return "Cancelled / Lost Booking";
  }
  if (clean === "needs review" || clean === "review needed" || clean === "manual review") {
    return "Needs Review";
  }
  return "No Booking";
}

export function normalizeServiceType(value: unknown): ServiceType {
  const clean = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  if (clean === "new paid service" || clean === "new paid" || clean === "paid service") {
    return "New Paid Service";
  }
  if (clean === "existing booking" || clean === "pre existing booking") {
    return "Existing Booking";
  }
  if (
    clean === "existing job / continuation" ||
    clean === "existing job" ||
    clean === "continuation" ||
    clean === "existing job continuation"
  ) {
    return "Existing Job / Continuation";
  }
  if (
    clean === "warranty / corrective work" ||
    clean === "warranty" ||
    clean === "corrective work" ||
    clean === "warranty work"
  ) {
    return "Warranty / Corrective Work";
  }
  if (
    clean === "complimentary aftercare" ||
    clean === "complimentary" ||
    clean === "aftercare" ||
    clean === "courtesy"
  ) {
    return "Complimentary Aftercare";
  }
  if (clean === "unknown") return "Unknown";
  return "Not Applicable";
}

export function normalizeBlastAttribution(value: unknown): BlastAttribution {
  const clean = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  if (
    clean === "directly attributed to blast" ||
    clean === "directly attributed" ||
    clean === "direct"
  ) {
    return "Directly Attributed to Blast";
  }
  if (
    clean === "blast influenced / reactivated" ||
    clean === "blast influenced" ||
    clean === "influenced" ||
    clean === "reactivated"
  ) {
    return "Blast Influenced / Reactivated";
  }
  if (
    clean === "organic / unrelated booking" ||
    clean === "organic / unrelated" ||
    clean === "organic" ||
    clean === "unrelated"
  ) {
    return "Organic / Unrelated Booking";
  }
  if (
    clean === "pre existing / non attributable" ||
    clean === "pre-existing / non-attributable" ||
    clean === "pre existing" ||
    clean === "non attributable"
  ) {
    return "Pre-Existing / Non-Attributable";
  }
  if (clean === "attribution uncertain" || clean === "uncertain") {
    return "Attribution Uncertain";
  }
  return "Not Applicable";
}

export function clampScore(value: unknown, fallback = 0.5): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const normalized = n > 1 && n <= 100 ? n / 100 : n;
  return Math.max(0, Math.min(1, Math.round(normalized * 100) / 100));
}

export function confidenceTierLabel(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "Not scored";
  const pct = Math.round(score * 100);
  if (pct >= 90) return "Strong explicit (90–100%)";
  if (pct >= 75) return "Strong contextual (75–89%)";
  if (pct >= 50) return "Ambiguous / incomplete (50–74%)";
  return "Insufficient (<50%)";
}

export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes < 0) return "—";
  if (minutes < 1) return "< 1m";
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  const rem = Math.round(minutes % 60);
  if (hours < 24) return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}
