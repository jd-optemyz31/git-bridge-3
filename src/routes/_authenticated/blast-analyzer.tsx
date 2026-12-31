import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Bomb, Loader2, FileText, Play, Square, ChevronDown, ChevronRight } from "lucide-react";
import { listClients } from "@/lib/clients.functions";
import {
  startBlastJob,
  stepBlastJob,
  listBlastJobs,
  cancelBlastJob,
  resumeBlastJob,
  getBlastAnalysis,
  type BlastJobView,
  type BlastLogEntry,
} from "@/lib/blast.functions";
import { BlastReportView } from "@/components/blast-report-view";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";

const searchSchema = z.object({
  jobId: z.string().uuid().optional(),
});

export const Route = createFileRoute("/_authenticated/blast-analyzer")({
  validateSearch: (search) => searchSchema.parse(search),
  head: () => ({
    meta: [
      { title: "Blast Analyzer — Lead Hero Health Check" },
      {
        name: "description",
        content:
          "Analyze SMS blast replies, verify confirmed bookings, and measure marketing attribution.",
      },
      { property: "og:title", content: "Blast Analyzer — Lead Hero Health Check" },
      {
        property: "og:description",
        content:
          "Analyze SMS blast replies, verify confirmed bookings, and measure marketing attribution.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BlastAnalyzerPage,
});

function BlastAnalyzerPage() {
  const { jobId: initialJobId } = Route.useSearch();
  const queryClient = useQueryClient();
  const listFn = useServerFn(listClients);
  const startFn = useServerFn(startBlastJob);
  const stepFn = useServerFn(stepBlastJob);
  const listJobsFn = useServerFn(listBlastJobs);
  const cancelFn = useServerFn(cancelBlastJob);
  const resumeFn = useServerFn(resumeBlastJob);
  const getAnalysisFn = useServerFn(getBlastAnalysis);

  const { data: clients, isLoading } = useQuery({ queryKey: ["clients"], queryFn: listFn });
  const { data: jobs } = useQuery({ queryKey: ["blast-jobs"], queryFn: listJobsFn });

  const [clientId, setClientId] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [workflowName, setWorkflowName] = useState("");
  const [phrase, setPhrase] = useState("");
  const [replyTag, setReplyTag] = useState("");
  const [job, setJob] = useState<BlastJobView | null>(null);
  const [running, setRunning] = useState(false);
  const stopRef = useRef(false);
  const autoAttachedJobRef = useRef<string | null>(null);

  const selectedClient = (clients ?? []).find((c) => c.id === clientId);

  const { data: report } = useQuery({
    queryKey: ["blast-analysis", job?.analysisId],
    queryFn: () => getAnalysisFn({ data: { id: job!.analysisId! } }),
    enabled: !!job?.analysisId,
  });

  async function drive(jobId: string) {
    setRunning(true);
    stopRef.current = false;
    let consecutiveNetworkErrors = 0;
    try {
      while (!stopRef.current) {
        let next: BlastJobView;
        try {
          next = await stepFn({ data: { jobId } });
          consecutiveNetworkErrors = 0;
        } catch (e) {
          consecutiveNetworkErrors++;
          if (consecutiveNetworkErrors >= 8) {
            toast.error(
              `Connection problem: ${(e as Error).message}. Press Resume to continue — no progress is lost.`,
            );
            break;
          }
          const delay = Math.min(30_000, 2000 * 2 ** (consecutiveNetworkErrors - 1));
          setJob((j) =>
            j
              ? { ...j, phaseLabel: `Connection hiccup — retrying in ${Math.round(delay / 1000)}s` }
              : j,
          );
          const until = Date.now() + delay;
          while (!stopRef.current && Date.now() < until) {
            await new Promise((r) => setTimeout(r, 500));
          }
          continue;
        }
        setJob(next);
        if (next.status !== "running") {
          if (next.status === "done") toast.success("Blast analysis complete and saved.");
          else if (next.status === "failed") toast.error("Run stopped — see the run log for why.");
          break;
        }
        if (next.waitMs) {
          const until = Date.now() + next.waitMs;
          while (!stopRef.current && Date.now() < until) {
            await new Promise((r) => setTimeout(r, 500));
          }
        }
      }
    } finally {
      setRunning(false);
      queryClient.invalidateQueries({ queryKey: ["blast-jobs"] });
      queryClient.invalidateQueries({ queryKey: ["blast-reports"] });
    }
  }

  // Automatically attach and drive when redirected from "Reanalyze with v2"
  useEffect(() => {
    if (!initialJobId || autoAttachedJobRef.current === initialJobId) return;
    autoAttachedJobRef.current = initialJobId;
    setJob({
      id: initialJobId,
      clientId: "",
      clientName: "Reanalysis Run",
      status: "running",
      percent: 1,
      phaseLabel: "Starting v2 reanalysis…",
      error: null,
      workflowName: "",
      messagePhrase: "",
      dateStart: "",
      dateEnd: "",
      logs: [],
      analysisId: null,
      createdAt: new Date().toISOString(),
    });
    void drive(initialJobId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialJobId]);

  async function handleStart() {
    try {
      const { jobId } = await startFn({
        data: {
          clientId,
          dateStart: start,
          dateEnd: end,
          workflowName,
          messagePhrase: phrase,
          replyTag: replyTag.trim(),
        },
      });
      setJob({
        id: jobId,
        clientId,
        clientName: selectedClient?.name ?? null,
        status: "running",
        percent: 1,
        phaseLabel: "Starting",
        error: null,
        workflowName,
        messagePhrase: phrase,
        dateStart: start,
        dateEnd: end,
        logs: [],
        analysisId: null,
        createdAt: new Date().toISOString(),
      });
      void drive(jobId);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function handleStop() {
    stopRef.current = true;
    if (job) {
      await cancelFn({ data: { jobId: job.id } }).catch(() => {});
      setJob({ ...job, status: "cancelled", phaseLabel: "Cancelled" });
      queryClient.invalidateQueries({ queryKey: ["blast-jobs"] });
    }
  }

  async function handleResume(j: BlastJobView) {
    try {
      if (j.status !== "running") await resumeFn({ data: { jobId: j.id } });
      setJob({ ...j, status: "running", error: null, phaseLabel: "Resuming" });
      void drive(j.id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const canRun =
    !!clientId &&
    !!selectedClient?.has_token &&
    !!start &&
    !!end &&
    !!workflowName.trim() &&
    phrase.trim().length >= 3 &&
    !!replyTag.trim() &&
    !running;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Blast Analyzer</h1>
        <p className="text-sm text-muted-foreground">
          Evaluates pre-blast (90+ day) and post-blast conversations for reply sentiment, verified
          scheduled bookings, service type, and true campaign attribution — strictly read-only.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Run analysis</CardTitle>
          <CardDescription>
            Pick the client, the blast workflow name, the dates it ran, the reply tag, and a
            distinctive phrase from the blast message.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isLoading ? (
            <div className="flex items-center text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading clients…
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="bc">Client</Label>
                  <select
                    id="bc"
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                  >
                    <option value="">Select…</option>
                    {(clients ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.has_token ? "" : " · no token"}
                      </option>
                    ))}
                  </select>
                  {selectedClient && !selectedClient.has_token && (
                    <p className="text-xs text-destructive">
                      This client has no private integration token. Add one on the Clients page.
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="wf">Blast workflow name</Label>
                  <Input
                    id="wf"
                    placeholder="e.g. Ceramic Coating Blast — Nov"
                    value={workflowName}
                    onChange={(e) => setWorkflowName(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="bs">Start date</Label>
                  <Input
                    id="bs"
                    type="date"
                    value={start}
                    onChange={(e) => setStart(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="be">End date</Label>
                  <Input id="be" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="rt">Reply tag (required)</Label>
                  <Input
                    id="rt"
                    placeholder="e.g. Replied to Blast"
                    value={replyTag}
                    onChange={(e) => setReplyTag(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Broadcast size comes from the workflow's enrollment logs. Tagged contacts have
                    both pre-blast and post-blast conversations analyzed.
                  </p>
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="bp">Blast message phrase (required)</Label>
                  <Input
                    id="bp"
                    placeholder="A distinctive phrase from the blast message"
                    value={phrase}
                    onChange={(e) => setPhrase(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Used to pinpoint each contact's exact blast timestamp as the attribution
                    dividing line between pre-blast and post-blast history.
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                <Button disabled={!canRun} onClick={handleStart}>
                  {running ? (
                    <>
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Running…
                    </>
                  ) : (
                    <>
                      <Bomb className="mr-1.5 h-4 w-4" /> Run Analysis
                    </>
                  )}
                </Button>
                {running && (
                  <Button variant="outline" onClick={handleStop}>
                    <Square className="mr-1.5 h-4 w-4" /> Stop
                  </Button>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {job && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-3">
              <CardTitle className="text-base">Current run</CardTitle>
              <StatusBadge status={job.status} />
            </div>
            <CardDescription>{job.phaseLabel}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Progress value={job.percent} />
            {job.error && (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                {job.error}
              </p>
            )}
            {job.status !== "done" && !running && (
              <Button size="sm" variant="outline" onClick={() => handleResume(job)}>
                <Play className="mr-1 h-3.5 w-3.5" /> Resume from where it stopped
              </Button>
            )}
            <RunLog logs={job.logs} />
          </CardContent>
        </Card>
      )}

      {job?.status === "done" && job.analysisId && (
        <div className="space-y-4">
          <Card className="border-primary/30 bg-primary/5">
            <CardContent className="flex items-center gap-3 py-4">
              <FileText className="h-5 w-5 text-primary" />
              <div className="flex-1">
                <p className="text-sm font-medium">Saved as a v2 report</p>
                <p className="text-xs text-muted-foreground">Reopen it anytime from Reports.</p>
              </div>
              <Button asChild variant="outline" size="sm">
                <Link to="/reports/$reportId" params={{ reportId: job.analysisId }}>
                  Open report
                </Link>
              </Button>
            </CardContent>
          </Card>
          {report && (
            <BlastReportView
              report={{
                id: report.id,
                clientName: report.clientName ?? "",
                locationId: report.locationId,
                dateStart: report.dateStart,
                dateEnd: report.dateEnd,
                replyTag: report.replyTag,
                workflowName: report.workflowName,
                messagePhrase: report.messagePhrase,
                classificationVersion: report.classificationVersion,
                recipientDenominatorType: report.recipientDenominatorType,
                warnings: report.warnings,
                analysisMethod: report.analysisMethod,
                summary: report.summary,
                taggedContactCount: report.taggedContactCount,
                broadcastSize: report.broadcastSize,
                scheduledCount: report.scheduledCount,
                totalRepliedContacts: report.totalRepliedContacts,
                positiveCount: report.positiveCount,
                neutralCount: report.neutralCount,
                negativeCount: report.negativeCount,
                optOutCount: report.optOutCount,
                needsReviewCount: report.needsReviewCount,
                replies: report.replies,
              }}
              onManualUpdated={() => {
                void queryClient.invalidateQueries({
                  queryKey: ["blast-analysis", job.analysisId],
                });
                void queryClient.invalidateQueries({ queryKey: ["blast-reports"] });
              }}
            />
          )}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recent runs</CardTitle>
          <CardDescription>
            Every run with its log — open one to see step-by-step progress or resume where it
            stopped.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {(jobs ?? []).length === 0 && (
            <p className="text-sm text-muted-foreground">No runs yet.</p>
          )}
          {(jobs ?? []).map((j) => (
            <JobRow key={j.id} job={j} disabled={running} onResume={() => handleResume(j)} />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  if (status === "done")
    return <Badge className="bg-success/15 text-success hover:bg-success/15">Done</Badge>;
  if (status === "failed") return <Badge variant="destructive">Failed</Badge>;
  if (status === "cancelled") return <Badge variant="secondary">Cancelled</Badge>;
  return <Badge variant="outline">Running</Badge>;
}

function RunLog({ logs }: { logs: BlastLogEntry[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [logs.length]);
  return (
    <div
      ref={ref}
      className="max-h-72 overflow-y-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs"
    >
      {logs.length === 0 ? (
        <p className="text-muted-foreground">Waiting for the first step…</p>
      ) : (
        logs.map((l, i) => (
          <div
            key={i}
            className={
              l.level === "error"
                ? "text-destructive"
                : l.level === "warn"
                  ? "text-warning"
                  : "text-foreground"
            }
          >
            <span className="text-muted-foreground">{new Date(l.at).toLocaleTimeString()} </span>
            {l.level !== "info" && <strong>{l.level.toUpperCase()} </strong>}
            {l.message}
          </div>
        ))
      )}
    </div>
  );
}

function JobRow({
  job,
  disabled,
  onResume,
}: {
  job: BlastJobView;
  disabled: boolean;
  onResume: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-md border border-border">
      <div className="flex flex-wrap items-center gap-3 p-3">
        <button
          type="button"
          className="flex flex-1 items-center gap-2 text-left text-sm"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          <span className="font-medium">{job.clientName ?? "Client"}</span>
          <span className="text-muted-foreground">
            {job.workflowName ? `· ${job.workflowName} ` : ""}· {job.dateStart} → {job.dateEnd}
          </span>
        </button>
        <span className="text-xs text-muted-foreground">
          {new Date(job.createdAt).toLocaleString()}
        </span>
        <StatusBadge status={job.status} />
        {job.status !== "done" && (
          <Button size="sm" variant="outline" disabled={disabled} onClick={onResume}>
            <Play className="mr-1 h-3.5 w-3.5" /> Resume
          </Button>
        )}
        {job.status === "done" && job.analysisId && (
          <Button asChild size="sm" variant="outline">
            <Link to="/reports/$reportId" params={{ reportId: job.analysisId }}>
              Report
            </Link>
          </Button>
        )}
      </div>
      {open && (
        <div className="space-y-2 border-t border-border p-3">
          {job.error && <p className="text-sm text-destructive">{job.error}</p>}
          <RunLog logs={job.logs} />
        </div>
      )}
    </div>
  );
}
