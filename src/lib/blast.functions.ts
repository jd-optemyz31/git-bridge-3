// Blast Analyzer — server functions (RPC wrappers).
// Thin wrappers only: handlers delegate to imported server-only helpers.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { decryptToken } from "./blast-helpers.server";
import { readAiConfig } from "./blast-ai.server";
import {
  JOB_VIEW_COLUMNS,
  advanceBlastJob,
  appendLogs,
  buildAnalysis,
  describeApiError,
  initialJobState,
  jobPercent,
  jobRowToView,
  type BlastJobState,
  type BlastLogEntry,
} from "./blast-job.server";
import { createJobStore } from "./blast-job-store.server";
import {
  persistBlastAnalysis,
  writeAuditLog,
  type BlastAnalysis,
  type BlastReply,
} from "./blast-core.server";

export type { BlastAnalysis, BlastReply } from "./blast-core.server";
export type { BlastJobView, BlastLogEntry } from "./blast-job.server";

// ---------------------------------------------------------------------------
// List ALL saved analyses across clients (for the Reports area)
// ---------------------------------------------------------------------------

export type BlastReportListItem = {
  id: string;
  clientId: string;
  clientName: string | null;
  dateStart: string;
  dateEnd: string;
  replyTag: string;
  messagePhrase: string;
  taggedContactCount: number;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  optOutCount: number;
  needsReviewCount: number;
  totalRepliedContacts: number;
  analysisMethod: string | null;
  summary: string | null;
  createdAt: string;
};

export const listAllBlastAnalyses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: rows, error } = await context.supabase
      .from("blast_analyses")
      .select(
        "id, client_id, date_start, date_end, reply_tag, message_phrase, total_replied_contacts, positive_count, neutral_count, negative_count, opt_out_count, needs_review_count, analysis_method, summary, created_at, clients(name)",
      )
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r: any): BlastReportListItem => {
      const clientJoin = (r as any)["clients"];
      const clientName = clientJoin && typeof clientJoin === "object" ? clientJoin.name : null;
      return {
        id: r.id,
        clientId: r.client_id,
        clientName,
        dateStart: r.date_start,
        dateEnd: r.date_end,
        replyTag: r.reply_tag,
        messagePhrase: r.message_phrase,
        taggedContactCount: r.total_replied_contacts ?? 0,
        positiveCount: r.positive_count ?? 0,
        neutralCount: r.neutral_count ?? 0,
        negativeCount: r.negative_count ?? 0,
        optOutCount: r.opt_out_count ?? 0,
        needsReviewCount: r.needs_review_count ?? 0,
        totalRepliedContacts: r.total_replied_contacts ?? 0,
        analysisMethod: r.analysis_method ?? null,
        summary: r.summary ?? null,
        createdAt: r.created_at,
      };
    });
  });

// ---------------------------------------------------------------------------
// List saved analyses for a client
// ---------------------------------------------------------------------------

export type BlastAnalysisSummary = {
  id: string;
  clientId: string;
  dateStart: string;
  dateEnd: string;
  replyTag: string;
  messagePhrase: string;
  taggedContactCount: number;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  optOutCount: number;
  needsReviewCount: number;
  totalRepliedContacts: number;
  analysisMethod: string | null;
  summary: string | null;
  createdAt: string;
};

const listSchema = z.object({ clientId: z.string().uuid() });

export const listBlastAnalyses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((data) => listSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("blast_analyses")
      .select("*")
      .eq("client_id", data.clientId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (rows ?? []).map((r: any): BlastAnalysisSummary => ({
      id: r.id,
      clientId: r.client_id,
      dateStart: r.date_start,
      dateEnd: r.date_end,
      replyTag: r.reply_tag,
      messagePhrase: r.message_phrase,
      taggedContactCount: r.total_replied_contacts ?? 0,
      positiveCount: r.positive_count ?? 0,
      neutralCount: r.neutral_count ?? 0,
      negativeCount: r.negative_count ?? 0,
      optOutCount: r.opt_out_count ?? 0,
      needsReviewCount: r.needs_review_count ?? 0,
      totalRepliedContacts: r.total_replied_contacts ?? 0,
      analysisMethod: r.analysis_method ?? null,
      summary: r.summary ?? null,
      createdAt: r.created_at,
    }));
  });

// ---------------------------------------------------------------------------
// Get a single analysis with its classified replies
// ---------------------------------------------------------------------------

const getSchema = z.object({ id: z.string().uuid() });

export type BlastAnalysisDetail = BlastAnalysisSummary & {
  clientName: string | null;
  workflowName: string | null;
  broadcastSize: number;
  scheduledCount: number;
  replies: BlastReply[];
};

export const getBlastAnalysis = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((data) => getSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { data: row, error } = await context.supabase
      .from("blast_analyses")
      .select("*, clients(name)")
      .eq("id", data.id)
      .single();
    if (error || !row) throw new Error("Analysis not found.");

    const { data: clsRows } = await context.supabase
      .from("blast_reply_classifications")
      .select("*")
      .eq("blast_analysis_id", data.id)
      .order("created_at", { ascending: true });

    const replies: BlastReply[] = (clsRows ?? []).map((c: any): BlastReply => ({
      id: c.id,
      contactId: c.contact_id ?? "",
      contactName: c.contact_name ?? "Unknown contact",
      lastReplyDate: c.last_reply_date ?? "",
      classification: c.classification,
      summary: c.summary ?? "",
      evidence: "",
      threadMessageCount: 0,
      blastContextMatched: false,
      confidence: c.confidence ?? null,
      analysisMethod: c.analysis_method ?? "",
      analysisNote: "",
      reviewStatus: c.review_status ?? "pending",
      analysisStatus: "Analyzed",
      analyzed: true,
      serviceRelevance: "Unclear",
      relevanceReason: "",
      doNotDisturb: false,
      dndChannel: "",
      scheduledService: !!c.scheduled_service,
    }));

    const clientJoin = (row as any)["clients"];
    const clientName = clientJoin && typeof clientJoin === "object" ? clientJoin.name : null;

    return {
      id: row.id,
      clientId: row.client_id,
      clientName,
      workflowName: row.workflow_name_or_id ?? null,
      broadcastSize: (row as any).broadcast_size ?? 0,
      scheduledCount: (row as any).scheduled_count ?? 0,
      dateStart: row.date_start,
      dateEnd: row.date_end,
      replyTag: row.reply_tag,
      messagePhrase: row.message_phrase,
      taggedContactCount: row.tagged_contact_count ?? row.total_replied_contacts ?? 0,
      positiveCount: row.positive_count ?? 0,
      neutralCount: row.neutral_count ?? 0,
      negativeCount: row.negative_count ?? 0,
      optOutCount: row.opt_out_count ?? 0,
      needsReviewCount: row.needs_review_count ?? 0,
      totalRepliedContacts: row.total_replied_contacts ?? 0,
      analysisMethod:
        ((row as Record<string, unknown>)["analysis_method"] as string | null) ?? null,
      summary: row.summary ?? null,
      createdAt: row.created_at,
      replies,
    } satisfies BlastAnalysisDetail;
  });

// ---------------------------------------------------------------------------
// Chunked blast jobs: start → step (repeat) → done
// ---------------------------------------------------------------------------

const startSchema = z.object({
  clientId: z.string().uuid(),
  dateStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  workflowName: z.string().trim().min(1, "Workflow name is required").max(200),
  messagePhrase: z.string().trim().min(3, "Blast message phrase is required").max(500),
  replyTag: z.string().trim().min(1, "Reply tag is required").max(200),
});

export type RunBlastResult = {
  analysis: BlastAnalysis;
};

export const startBlastJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => startSchema.parse(data))
  .handler(async ({ data, context }) => {
    if (data.dateStart > data.dateEnd) throw new Error("Start date must be before end date.");
    const { data: clientRow, error: clientErr } = await context.supabase
      .from("clients")
      .select("id, name, ghl_private_integration_token_encrypted")
      .eq("id", data.clientId)
      .single();
    if (clientErr || !clientRow) throw new Error("Client not found or no access.");
    if (!clientRow.ghl_private_integration_token_encrypted)
      throw new Error("This client has no private integration token. Add one on the Clients page.");

    const aiConfig = readAiConfig();
    const logs: BlastLogEntry[] = [
      {
        at: new Date().toISOString(),
        level: "info",
        message: `Run started for ${clientRow.name}: workflow "${data.workflowName}", ${data.dateStart} → ${data.dateEnd}, phrase "${data.messagePhrase}"${data.replyTag ? `, only contacts tagged "${data.replyTag}"` : ""}.`,
      },
      {
        at: new Date().toISOString(),
        level: aiConfig.apiKey ? "info" : "warn",
        message: aiConfig.apiKey
          ? `AI classification: ${aiConfig.provider} · ${aiConfig.model}.`
          : "No AI key configured — replies will be classified with rules only.",
      },
    ];
    const { data: job, error } = await context.supabase
      .from("blast_jobs")
      .insert({
        client_id: data.clientId,
        user_id: context.userId,
        status: "running",
        phase: "workflow",
        phase_label: "Finding workflow",
        percent: 1,
        reply_tag: data.replyTag || "",
        message_phrase: data.messagePhrase,
        workflow_name: data.workflowName,
        date_start: data.dateStart,
        date_end: data.dateEnd,
        state: initialJobState() as any,
        logs: logs as any,
      })
      .select("id")
      .single();
    if (error || !job) throw new Error(error?.message || "Could not create the run.");
    return { jobId: job.id as string };
  });

const stepSchema = z.object({ jobId: z.string().uuid() });

export const stepBlastJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => stepSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { data: job, error } = await context.supabase
      .from("blast_jobs")
      .select("*, clients(id, name, ghl_location_id, ghl_private_integration_token_encrypted)")
      .eq("id", data.jobId)
      .single();
    if (error || !job) throw new Error("Run not found.");
    const row = job as any;
    if (row.status !== "running") return jobRowToView(row);

    const clientRow = row.clients;
    const existingLogs: BlastLogEntry[] = Array.isArray(row.logs) ? row.logs : [];
    const state: BlastJobState = row.state || initialJobState();
    const input = {
      dateStart: row.date_start,
      dateEnd: row.date_end,
      workflowName: row.workflow_name || "",
      messagePhrase: row.message_phrase || "",
      replyTag: row.reply_tag || "",
    };

    const fail = async (message: string) => {
      const logs = appendLogs(existingLogs, [
        { at: new Date().toISOString(), level: "error", message: `Run stopped: ${message}` },
      ]);
      const { data: updated } = await context.supabase
        .from("blast_jobs")
        .update({ status: "failed", error: message, logs: logs as any, phase_label: "Failed" })
        .eq("id", data.jobId)
        .select(JOB_VIEW_COLUMNS)
        .single();
      return jobRowToView(updated ?? { ...row, status: "failed", error: message, logs });
    };

    const token = decryptToken(clientRow?.ghl_private_integration_token_encrypted);
    if (!token)
      return fail(
        "The client's private integration token is missing or unreadable. Re-enter it on the Clients page.",
      );

    const client = {
      id: clientRow.id,
      name: clientRow.name,
      locationId: clientRow.ghl_location_id,
      tokenCiphertext: clientRow.ghl_private_integration_token_encrypted,
    };
    const aiConfig = readAiConfig();
    const store = createJobStore(context.supabase, data.jobId);

    try {
      if (state.stage === "finalize") {
        const stored = await store.loadReplies();
        const analysis = buildAnalysis(client, input, state, aiConfig, [
          ...(state.replies || []),
          ...stored,
        ]);
        await persistBlastAnalysis(context.supabase, analysis, context.userId);
        await writeAuditLog(context.supabase, {
          userId: context.userId,
          clientId: client.id,
          action: "blast.generate",
          targetType: "blast_analysis",
          targetId: analysis.id,
          message: "Live blast analysis completed.",
        });
        await store.clearMessages().catch(() => undefined);
        state.stage = "done";
        const logs = appendLogs(existingLogs, [
          {
            at: new Date().toISOString(),
            level: "info",
            message: `Report saved: ${analysis.totalRepliedContacts} reply/replies classified out of ${analysis.taggedContactCount} workflow contact(s).`,
          },
        ]);
        const { data: updated } = await context.supabase
          .from("blast_jobs")
          .update({
            status: "done",
            phase: "done",
            phase_label: "Complete",
            percent: 100,
            blast_analysis_id: analysis.id,
            workflow_id: state.workflowId,
            state: { ...state, replies: [], messagesByContact: {}, contacts: [] } as any,
            logs: logs as any,
          })
          .eq("id", data.jobId)
          .select(JOB_VIEW_COLUMNS)
          .single();
        return jobRowToView(updated ?? row);
      }

      const { state: next, logs: added } = await advanceBlastJob({
        client,
        token,
        input,
        aiConfig,
        state,
        store,
      });
      const { percent, label } = jobPercent(next);
      const logs = appendLogs(existingLogs, added);
      const { data: updated, error: upErr } = await context.supabase
        .from("blast_jobs")
        .update({
          phase: next.stage,
          phase_label: label,
          percent,
          workflow_id: next.workflowId || null,
          state: next as any,
          logs: logs as any,
        })
        .eq("id", data.jobId)
        .select(JOB_VIEW_COLUMNS)
        .single();
      if (upErr) throw new Error(`Could not save progress: ${upErr.message}`);
      return jobRowToView(updated);
    } catch (e: any) {
      if (Number(e?.status) === 429) {
        // Rate limited: keep the run alive and tell the browser how long to pause
        // (the CRM's Retry-After when given, else 20s; capped at 2 minutes).
        const waitMs = Math.min(Math.max(Number(e?.retryAfterMs) || 0, 20_000), 120_000);
        const logs = appendLogs(existingLogs, [
          {
            at: new Date().toISOString(),
            level: "warn",
            message: `CRM rate limit reached — pausing ${Math.round(waitMs / 1000)} seconds, then continuing automatically.`,
          },
        ]);
        const { data: updated } = await context.supabase
          .from("blast_jobs")
          .update({ logs: logs as any, phase_label: "Paused for rate limit — resuming shortly" })
          .eq("id", data.jobId)
          .select(JOB_VIEW_COLUMNS)
          .single();
        return { ...jobRowToView(updated ?? { ...row, logs }), waitMs };
      }
      return fail(describeApiError(e));
    }
  });

export const listBlastJobs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("blast_jobs")
      .select(
        "id, client_id, status, percent, phase_label, error, workflow_name, message_phrase, date_start, date_end, logs, blast_analysis_id, created_at, clients(name)",
      )
      .order("created_at", { ascending: false })
      .limit(15);
    if (error) throw new Error(error.message);
    return (data ?? []).map(jobRowToView);
  });

const cancelSchema = z.object({ jobId: z.string().uuid() });

export const cancelBlastJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => cancelSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("blast_jobs")
      .update({ status: "cancelled", phase_label: "Cancelled", error: "Cancelled by user." })
      .eq("id", data.jobId)
      .eq("status", "running");
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Re-open a failed, cancelled or stalled run so it continues from its last saved step.
export const resumeBlastJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => cancelSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("blast_jobs")
      .update({ status: "running", error: null, phase_label: "Resuming" })
      .eq("id", data.jobId)
      .in("status", ["failed", "running", "cancelled"]);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// ---------------------------------------------------------------------------
// Delete a saved blast analysis report
// ---------------------------------------------------------------------------

const deleteSchema = z.object({ id: z.string().uuid() });

export const deleteBlastAnalysis = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data) => deleteSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("blast_analyses").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// Re-export so callers can import progress shaping without reaching into the
// server-only module directly.
export { blastProgress } from "./blast-progress.server";
