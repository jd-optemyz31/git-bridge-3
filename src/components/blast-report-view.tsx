import { useMemo, useState } from "react";
import { AlertTriangle, Download, FileDown, Info, Sparkles } from "lucide-react";
import {
  buildBlastReportCsv,
  computeBookingAttributionMetrics,
} from "@/lib/blast-attribution-metrics";
import type { BlastReply } from "@/lib/blast.functions";
import {
  BlastAttributionDashboard,
  matchesMetricFilter,
  type MetricFilterKey,
} from "@/components/blast-attribution-dashboard";
import { BlastContactsTable, type BlastTableFilterState } from "@/components/blast-contacts-table";
import { BlastManualCorrectionDialog } from "@/components/blast-manual-correction-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export type BlastReportViewData = {
  id?: string | undefined;
  clientName: string;
  locationId?: string | null | undefined;
  dateStart: string;
  dateEnd: string;
  replyTag: string;
  workflowName?: string | null | undefined;
  messagePhrase: string;
  classificationVersion?: string | undefined;
  recipientDenominatorType?: string | undefined;
  warnings?: string[] | undefined;
  analysisMethod: string | null;
  summary: string | null;
  taggedContactCount: number;
  broadcastSize: number;
  scheduledCount: number;
  totalRepliedContacts: number;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  optOutCount: number;
  needsReviewCount: number;
  replies: BlastReply[];
};

const REPLY_SORT_ORDER = ["Positive", "Negative", "Neutral", "Opt-out", "Needs review"];

function replyRank(c: string): number {
  const i = REPLY_SORT_ORDER.indexOf(c);
  return i === -1 ? REPLY_SORT_ORDER.length : i;
}

function summaryPoints(summary: string | null): string[] {
  if (!summary) return [];
  const parts = summary.includes("\n")
    ? summary.split("\n")
    : summary.split(/(?<=\.)\s+(?=\d|[A-Z])/);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function matchesConfidenceTier(r: BlastReply, tier: string): boolean {
  if (tier === "All") return true;
  const scores = [r.replyConfidence, r.bookingConfidence, r.attributionConfidence].filter(
    (s): s is number => s != null && Number.isFinite(s),
  );
  if (!scores.length) return tier === "<50%";
  const minPct = Math.round(Math.min(...scores) * 100);
  if (tier === "90-100%") return minPct >= 90;
  if (tier === "75-89%") return minPct >= 75 && minPct < 90;
  if (tier === "50-74%") return minPct >= 50 && minPct < 75;
  if (tier === "<50%") return minPct < 50;
  return true;
}

const DEFAULT_FILTERS: BlastTableFilterState = {
  replyFilter: "All",
  schedulingFilter: "All",
  serviceTypeFilter: "All",
  attributionFilter: "All",
  confidenceFilter: "All",
  manualReviewOnly: false,
};

export function BlastReportView({
  report,
  onManualUpdated,
}: {
  report: BlastReportViewData;
  onManualUpdated?: () => void;
}) {
  const [filters, setFilters] = useState<BlastTableFilterState>(DEFAULT_FILTERS);
  const [metricFilter, setMetricFilter] = useState<MetricFilterKey>("all");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [editingReply, setEditingReply] = useState<BlastReply | null>(null);

  const version = report.classificationVersion || "v2";
  const metrics = useMemo(
    () =>
      computeBookingAttributionMetrics(report.replies, {
        broadcastSize: report.broadcastSize,
        taggedContactCount: report.taggedContactCount,
        recipientDenominatorType: report.recipientDenominatorType,
      }),
    [
      report.replies,
      report.broadcastSize,
      report.taggedContactCount,
      report.recipientDenominatorType,
    ],
  );

  const sortedFiltered = useMemo(() => {
    const list = [...report.replies].sort((a, b) => {
      if (a.analyzed !== b.analyzed) return a.analyzed ? -1 : 1;
      const r = replyRank(a.classification) - replyRank(b.classification);
      if (r !== 0) return r;
      if (a.blastGeneratedBooking !== b.blastGeneratedBooking)
        return a.blastGeneratedBooking ? -1 : 1;
      if (a.blastAssistedBooking !== b.blastAssistedBooking) return a.blastAssistedBooking ? -1 : 1;
      if (a.scheduledService !== b.scheduledService) return a.scheduledService ? -1 : 1;
      return (b.lastReplyDate || "").localeCompare(a.lastReplyDate || "");
    });

    return list.filter((r) => {
      if (!matchesMetricFilter(r, metricFilter)) return false;
      if (filters.replyFilter !== "All" && r.classification !== filters.replyFilter) return false;
      if (filters.schedulingFilter !== "All" && r.schedulingStatus !== filters.schedulingFilter)
        return false;
      if (filters.serviceTypeFilter !== "All" && r.serviceType !== filters.serviceTypeFilter)
        return false;
      if (filters.attributionFilter !== "All" && r.blastAttribution !== filters.attributionFilter)
        return false;
      if (!matchesConfidenceTier(r, filters.confidenceFilter)) return false;
      if (
        filters.manualReviewOnly &&
        !(
          r.manualReviewFlag ||
          r.classification === "Needs review" ||
          r.schedulingStatus === "Needs Review"
        )
      ) {
        return false;
      }
      return true;
    });
  }, [report.replies, metricFilter, filters]);

  const hasActiveFilters =
    metricFilter !== "all" ||
    filters.replyFilter !== "All" ||
    filters.schedulingFilter !== "All" ||
    filters.serviceTypeFilter !== "All" ||
    filters.attributionFilter !== "All" ||
    filters.confidenceFilter !== "All" ||
    filters.manualReviewOnly;

  function resetAllFilters() {
    setMetricFilter("all");
    setFilters(DEFAULT_FILTERS);
  }

  function handleExportCsv() {
    const csv = buildBlastReportCsv({
      clientName: report.clientName,
      workflowName: report.workflowName,
      dateStart: report.dateStart,
      dateEnd: report.dateEnd,
      classificationVersion: version,
      replies: report.replies,
    });
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeClient = report.clientName.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "report";
    a.href = url;
    a.download = `blast-report-${safeClient}-${report.dateStart}-${version}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const campaignStats = [
    {
      label: "Broadcast size",
      value: report.broadcastSize || report.taggedContactCount,
      tone: "text-foreground",
    },
    {
      label: report.replyTag ? "Tagged contacts" : "Workflow contacts",
      value: report.taggedContactCount,
      tone: "text-foreground",
    },
    { label: "Replied", value: report.totalRepliedContacts, tone: "text-foreground" },
    { label: "Positive", value: report.positiveCount, tone: "text-attr-direct" },
    { label: "Neutral", value: report.neutralCount, tone: "text-muted-foreground" },
    { label: "Negative", value: report.negativeCount, tone: "text-attr-cancelled" },
    { label: "Opt-out", value: report.optOutCount, tone: "text-attr-existing" },
    { label: "Needs review", value: report.needsReviewCount, tone: "text-attr-pending" },
  ];

  const points = summaryPoints(report.summary);
  const warnings = report.warnings ?? [];

  return (
    <div className="space-y-5">
      {(warnings.length > 0 || version === "v1") && (
        <div className="rounded-lg border border-attr-pending-border bg-attr-pending-soft p-3.5 text-xs text-attr-pending">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              {version === "v1" && (
                <div>
                  <strong>Historical v1 Report:</strong> Generated before v2 pre/post-blast
                  attribution. Use <strong>Reanalyze with v2</strong> above to evaluate 90-day
                  pre-blast history and attribution without altering this saved report.
                </div>
              )}
              {warnings.map((w, idx) => (
                <div key={idx}>{w}</div>
              ))}
            </div>
          </div>
        </div>
      )}

      <Card className="print:shadow-none">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" /> Report summary
              <Badge variant="outline" className="font-mono text-[11px]">
                Logic {version}
              </Badge>
            </CardTitle>
            <CardDescription>
              {report.clientName} · {report.dateStart} → {report.dateEnd}
              {report.analysisMethod ? ` · ${report.analysisMethod}` : ""}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Button variant="outline" size="sm" onClick={handleExportCsv}>
              <Download className="mr-1.5 h-4 w-4" /> Export CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <FileDown className="mr-1.5 h-4 w-4" /> Export PDF
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {campaignStats.map((s) => (
              <div key={s.label} className="rounded-lg border border-border bg-muted/40 p-3">
                <div className={`text-2xl font-semibold ${s.tone}`}>{s.value}</div>
                <div className="text-xs text-muted-foreground">{s.label}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
            {report.workflowName && (
              <div>
                <span className="text-muted-foreground">Workflow: </span>
                <span className="font-medium">{report.workflowName}</span>
              </div>
            )}
            {report.replyTag && (
              <div>
                <span className="text-muted-foreground">Reply tag: </span>
                <span className="font-medium">{report.replyTag}</span>
              </div>
            )}
            <div className="sm:col-span-3">
              <span className="text-muted-foreground">Blast phrase: </span>
              <span className="font-medium">{report.messagePhrase}</span>
            </div>
          </div>

          {points.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {points.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <BlastAttributionDashboard
        metrics={metrics}
        recipientDenominatorType={report.recipientDenominatorType}
        metricFilter={metricFilter}
        onSelectMetric={setMetricFilter}
      />

      <Card className="print:hidden">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Info className="h-4 w-4 text-primary" /> How Attribution & Booking Validation Works
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            <li>
              <strong className="text-attr-direct">Directly Attributed:</strong> New paid service
              confirmed after the blast with clear campaign/promo evidence and no prior booking.
            </li>
            <li>
              <strong className="text-attr-influenced">Blast Influenced / Reactivated:</strong>{" "}
              Dormant lead or prior quote re-engaged following the blast and booked paid work.
            </li>
            <li>
              <strong className="text-attr-existing">Excluded Work:</strong> Pre-existing bookings,
              active job continuations, warranty fixes, and complimentary aftercare never inflate
              ROI.
            </li>
            <li>
              <strong className="text-attr-pending">Strict Verification:</strong> Price
              negotiations, taken slots, and calls without transcripts stay <em>Pending</em> or{" "}
              <em>Needs Review</em>.
            </li>
          </ul>
        </CardContent>
      </Card>

      <BlastContactsTable
        totalCount={report.replies.length}
        rows={sortedFiltered}
        needsManualReviewCount={metrics.needsManualReview}
        filters={filters}
        hasActiveFilters={hasActiveFilters}
        onChangeFilters={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
        onResetFilters={resetAllFilters}
        expandedIds={expandedIds}
        onToggleExpanded={(id) => setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))}
        locationId={report.locationId}
        canEdit={Boolean(report.id)}
        onEditReply={setEditingReply}
      />

      {report.id && (
        <BlastManualCorrectionDialog
          open={Boolean(editingReply)}
          onOpenChange={(next) => {
            if (!next) setEditingReply(null);
          }}
          analysisId={report.id}
          reply={editingReply}
          onSaved={() => onManualUpdated?.()}
        />
      )}
    </div>
  );
}
