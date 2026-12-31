import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Loader2, RefreshCw } from "lucide-react";
import { getBlastAnalysis, reanalyzeBlastReport } from "@/lib/blast.functions";
import { BlastReportView } from "@/components/blast-report-view";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/reports/$reportId")({
  head: () => ({
    meta: [
      { title: "Blast Report — Lead Hero Health Check" },
      {
        name: "description",
        content:
          "Saved Blast Analyzer report with scheduling verification and marketing attribution.",
      },
      { property: "og:title", content: "Blast Report — Lead Hero Health Check" },
      {
        property: "og:description",
        content:
          "Saved Blast Analyzer report with scheduling verification and marketing attribution.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ReportDetailPage,
  errorComponent: ({ error }) => (
    <div role="alert" className="text-sm text-destructive">
      {error instanceof Error ? error.message : "Something went wrong."}
    </div>
  ),
  notFoundComponent: () => <p className="text-sm text-muted-foreground">Report not found.</p>,
});

function ReportDetailPage() {
  const { reportId } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const getFn = useServerFn(getBlastAnalysis);
  const reanalyzeFn = useServerFn(reanalyzeBlastReport);

  const { data, isLoading, error } = useQuery({
    queryKey: ["blast-report", reportId],
    queryFn: () => getFn({ data: { id: reportId } }),
  });

  const reanalyzeMutation = useMutation({
    mutationFn: () => reanalyzeFn({ data: { reportId } }),
    onSuccess: ({ jobId }) => {
      toast.success(
        "Started a non-destructive v2 reanalysis run. Your original report remains untouched.",
      );
      void navigate({
        to: "/blast-analyzer",
        search: { jobId },
      });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) {
    return (
      <div className="flex items-center text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading report…
      </div>
    );
  }

  if (error || !data) {
    throw notFound();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Blast Report</h1>
          <p className="text-sm text-muted-foreground">
            Saved run · {new Date(data.createdAt).toLocaleString()} · Classification{" "}
            <span className="font-mono font-medium text-foreground">
              {data.classificationVersion}
            </span>
            {data.reanalyzedFromId && (
              <>
                {" · Reanalyzed from "}
                <Link
                  to="/reports/$reportId"
                  params={{ reportId: data.reanalyzedFromId }}
                  className="text-primary underline"
                >
                  original report
                </Link>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Button
            variant="outline"
            size="sm"
            disabled={reanalyzeMutation.isPending}
            onClick={() => reanalyzeMutation.mutate()}
            title="Creates a new v2 report using these parameters without modifying this saved report"
          >
            {reanalyzeMutation.isPending ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="mr-1.5 h-4 w-4" />
            )}
            Reanalyze with v2 (Preserve Original)
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to="/reports">
              <ArrowLeft className="mr-1.5 h-4 w-4" /> All reports
            </Link>
          </Button>
        </div>
      </div>

      <BlastReportView
        report={{
          id: data.id,
          clientName: data.clientName ?? data.clientId,
          locationId: data.locationId,
          dateStart: data.dateStart,
          dateEnd: data.dateEnd,
          replyTag: data.replyTag,
          workflowName: data.workflowName,
          messagePhrase: data.messagePhrase,
          classificationVersion: data.classificationVersion,
          recipientDenominatorType: data.recipientDenominatorType,
          warnings: data.warnings,
          analysisMethod: data.analysisMethod,
          summary: data.summary,
          taggedContactCount: data.taggedContactCount,
          broadcastSize: data.broadcastSize,
          scheduledCount: data.scheduledCount,
          totalRepliedContacts: data.totalRepliedContacts,
          positiveCount: data.positiveCount,
          neutralCount: data.neutralCount,
          negativeCount: data.negativeCount,
          optOutCount: data.optOutCount,
          needsReviewCount: data.needsReviewCount,
          replies: data.replies,
        }}
        onManualUpdated={() => {
          void queryClient.invalidateQueries({ queryKey: ["blast-report", reportId] });
          void queryClient.invalidateQueries({ queryKey: ["blast-reports"] });
        }}
      />
    </div>
  );
}
