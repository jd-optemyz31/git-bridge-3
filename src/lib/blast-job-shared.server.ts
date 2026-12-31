// Blast Analyzer — shared job types, constants and small helpers. Server-only.

import type { BlastReply } from "./blast-core.server";

export type BlastLogEntry = { at: string; level: "info" | "warn" | "error"; message: string };

export type BlastJobState = {
  stage: "workflow" | "enroll" | "tagged" | "export" | "conversations" | "finalize" | "done";
  workflowId: string;
  workflowName: string;
  windows: { startDate: string; endDate: string }[];
  windowIndex: number;
  cursor: { referenceId: string; referenceCreatedAt: string } | null;
  logsVersion: string;
  contacts: { id: string; name: string }[];
  /** Unique contacts enrolled in the workflow (broadcast size), kept after
   *  `contacts` is narrowed down to tagged contacts only. */
  enrolledCount?: number;
  contactIndex: number;
  replies: BlastReply[];
  /** "search": tagged IDs pre-loaded in bulk; "per-contact": check each contact. */
  tagMode?: "search" | "per-contact";
  tagPage?: number;
  tagVariant?: number;
  taggedIds?: string[];
  /** "export": messages pre-loaded in bulk; "per-contact": load each conversation. */
  exportMode?: "export" | "per-contact";
  exportWindows?: { startDate: string; endDate: string }[];
  exportWindowIndex?: number;
  exportCursor?: string;
  exportPage?: number;
  exportSeen?: number;
  exportSeenWithContact?: number;
  exportKept?: number;
  messagesByContact?: Record<string, SlimMessage[]>;
  stats: {
    noConversation: number;
    noBlastMatch: number;
    matchedNoReply: number;
    automatedSourceMatches: number;
    fetchErrors: number;
    missingTag?: number;
    incompleteHistoryCount?: number;
    appointmentsChecked?: number;
    appointmentScopeUnavailable?: boolean;
    callTranscriptsChecked?: number;
    callTranscriptScopeUnavailable?: boolean;
  };
};

export type SlimMessage = {
  id: string;
  contactId: string;
  direction: string;
  messageType: string;
  channel: string;
  source: string;
  body: string;
  dateAdded: string;
};

export type BlastJobInput = {
  dateStart: string;
  dateEnd: string;
  workflowName: string;
  messagePhrase: string;
  replyTag?: string;
  reanalyzedFromId?: string | null;
};

export type JobLog = (level: BlastLogEntry["level"], message: string) => void;

export const AUTOMATED_SOURCES = new Set(["workflow", "bulk_actions", "campaign"]);
export const ENROLL_PAGES_PER_STEP = 8;
export const TAG_PAGES_PER_STEP = 6;
export const MAX_TAG_PAGES = 100;
export const CONTACTS_PER_STEP = 6;
export const MAX_MESSAGE_PAGES = 12;
export const PRE_BLAST_LOOKBACK_DAYS = 90;
export const PRE_BLAST_EXTENDED_DAYS = 180;
const MAX_LOGS = 400;
/** Each step stops starting new CRM calls after this long, so requests stay short. */
export const STEP_BUDGET_MS = 20_000;

export function initialJobState(): BlastJobState {
  return {
    stage: "workflow",
    workflowId: "",
    workflowName: "",
    windows: [],
    windowIndex: 0,
    cursor: null,
    logsVersion: "v4",
    contacts: [],
    contactIndex: 0,
    replies: [],
    stats: {
      noConversation: 0,
      noBlastMatch: 0,
      matchedNoReply: 0,
      automatedSourceMatches: 0,
      fetchErrors: 0,
    },
  };
}

export function appendLogs(existing: BlastLogEntry[], added: BlastLogEntry[]): BlastLogEntry[] {
  const all = [...existing, ...added];
  return all.length > MAX_LOGS ? all.slice(all.length - MAX_LOGS) : all;
}

export function describeApiError(error: any): string {
  const status = error?.status ? `${error.status}` : "";
  const detail = error?.detail ? String(error.detail) : "";
  const base = String(error?.message || "Unknown error");
  if (status === "401")
    return (
      `CRM rejected the private integration token (401). ${detail}`.trim() +
      " Check the token and its scopes on the Clients page."
    );
  if (status === "403" && /WORKFLOW_API_NOT_ENABLED/i.test(detail))
    return "Workflow API is not enabled for this sub-account. Turn on Settings → Labs → Workflows API & MCP in that sub-account, then retry.";
  if (status === "403")
    return `CRM refused access (403). ${detail} Make sure the token belongs to this location and has the needed scopes.`.trim();
  if (status === "429")
    return "CRM rate limit reached (429). Wait a minute, then press Resume — no progress is lost.";
  return [base, status && `(status ${status})`, detail].filter(Boolean).join(" ");
}

export function thirtyDayWindows(dateStart: string, dateEnd: string) {
  const start = Date.parse(`${dateStart}T00:00:00.000Z`);
  const end = Date.parse(`${dateEnd}T23:59:59.999Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end)
    throw new Error("A valid date range is required.");
  const day = 86_400_000;
  const windows: { startDate: string; endDate: string }[] = [];
  for (let s = start; s <= end; s += 30 * day) {
    windows.push({
      startDate: new Date(s).toISOString(),
      endDate: new Date(Math.min(end, s + 30 * day - 1)).toISOString(),
    });
  }
  return windows;
}

export function jobPercent(state: BlastJobState): { percent: number; label: string } {
  switch (state.stage) {
    case "workflow":
      return { percent: 2, label: "Finding workflow" };
    case "enroll": {
      const r = state.windows.length ? state.windowIndex / state.windows.length : 0;
      return {
        percent: 5 + Math.round(r * 15),
        label: `Loading workflow contacts (${state.contacts.length})`,
      };
    }
    case "tagged":
      return {
        percent: 20,
        label: `Loading tagged contacts (${(state.taggedIds || []).length})`,
      };
    case "export": {
      const total = state.exportWindows?.length || 0;
      const r = total ? (state.exportWindowIndex || 0) / total : 0;
      return {
        percent: 20 + Math.round(r * 20),
        label: `Loading messages in bulk (day ${Math.min((state.exportWindowIndex || 0) + 1, total || 1)}/${total || 1})`,
      };
    }
    case "conversations": {
      const r = state.contacts.length ? state.contactIndex / state.contacts.length : 1;
      return {
        percent: 40 + Math.round(r * 55),
        label: `Analyzing conversations ${state.contactIndex}/${state.contacts.length}`,
      };
    }
    case "finalize":
      return { percent: 97, label: "Saving report" };
    default:
      return { percent: 100, label: "Complete" };
  }
}

export type BlastJobView = {
  id: string;
  clientId: string;
  clientName: string | null;
  status: string;
  percent: number;
  phaseLabel: string;
  error: string | null;
  workflowName: string;
  messagePhrase: string;
  dateStart: string;
  dateEnd: string;
  logs: BlastLogEntry[];
  analysisId: string | null;
  createdAt: string;
  /** Set when the server asks the browser to pause before the next step (rate limit). */
  waitMs?: number;
};

/** Columns needed for the run view — excludes the (large) progress state. */
export const JOB_VIEW_COLUMNS =
  "id, client_id, status, percent, phase_label, error, workflow_name, message_phrase, date_start, date_end, logs, blast_analysis_id, created_at, clients(name)";

export function jobRowToView(r: any): BlastJobView {
  const c = r?.clients;
  return {
    id: r.id,
    clientId: r.client_id,
    clientName: c && typeof c === "object" ? (c.name ?? null) : null,
    status: r.status,
    percent: r.percent ?? 0,
    phaseLabel: r.phase_label ?? "",
    error: r.error ?? null,
    workflowName: r.workflow_name ?? "",
    messagePhrase: r.message_phrase ?? "",
    dateStart: r.date_start ?? "",
    dateEnd: r.date_end ?? "",
    logs: Array.isArray(r.logs) ? r.logs : [],
    analysisId: r.blast_analysis_id ?? null,
    createdAt: r.created_at,
  };
}
