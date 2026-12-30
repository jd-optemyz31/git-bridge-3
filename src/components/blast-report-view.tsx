import { useMemo, useState } from "react";
import { CalendarCheck, FileDown, Info, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { BlastReply } from "@/lib/blast.functions";

export type BlastReportViewData = {
  clientName: string;
  dateStart: string;
  dateEnd: string;
  replyTag: string;
  workflowName?: string | null;
  messagePhrase: string;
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

const ORDER = ["Positive", "Negative", "Neutral", "Opt-out", "Needs review"];
const FILTERS = ["All", ...ORDER];

function rank(c: string) {
  const i = ORDER.indexOf(c);
  return i === -1 ? ORDER.length : i;
}

function summaryPoints(summary: string | null): string[] {
  if (!summary) return [];
  const parts = summary.includes("\n")
    ? summary.split("\n")
    : summary.split(/(?<=\.)\s+(?=\d|[A-Z])/);
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function BlastReportView({ report }: { report: BlastReportViewData }) {
  const [filter, setFilter] = useState("All");

  const stats: { label: string; value: number; tone: string }[] = [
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
    { label: "Positive", value: report.positiveCount, tone: "text-emerald-600" },
    { label: "Scheduled service", value: report.scheduledCount, tone: "text-primary" },
    { label: "Neutral", value: report.neutralCount, tone: "text-muted-foreground" },
    { label: "Negative", value: report.negativeCount, tone: "text-rose-600" },
    { label: "Opt-out", value: report.optOutCount, tone: "text-amber-600" },
    { label: "Needs review", value: report.needsReviewCount, tone: "text-sky-600" },
  ];

  const sorted = useMemo(() => {
    const list = [...report.replies].sort((a, b) => {
      const r = rank(a.classification) - rank(b.classification);
      if (r !== 0) return r;
      if (a.scheduledService !== b.scheduledService) return a.scheduledService ? -1 : 1;
      return (b.lastReplyDate || "").localeCompare(a.lastReplyDate || "");
    });
    return filter === "All" ? list : list.filter((r) => r.classification === filter);
  }, [report.replies, filter]);

  const counts = (f: string) =>
    f === "All"
      ? report.replies.length
      : report.replies.filter((r) => r.classification === f).length;

  const points = summaryPoints(report.summary);
  const replyRate = report.taggedContactCount
    ? Math.round((report.totalRepliedContacts / report.taggedContactCount) * 100)
    : 0;

  return (
    <div className="space-y-4">
      <Card className="print:shadow-none">
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" /> Report summary
            </CardTitle>
            <CardDescription>
              {report.clientName} · {report.dateStart} → {report.dateEnd}
              {report.analysisMethod ? ` · ${report.analysisMethod}` : ""}
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="print:hidden"
            onClick={() => window.print()}
          >
            <FileDown className="mr-1.5 h-4 w-4" /> Export PDF
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {stats.map((s) => (
              <div key={s.label} className="rounded-lg border border-border bg-muted/40 p-3">
                <div className={`text-2xl font-semibold ${s.tone}`}>{s.value}</div>
                <div className="text-xs text-muted-foreground">{s.label}</div>
              </div>
            ))}
          </div>
          <div className="space-y-1 text-sm">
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
            <div>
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

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Info className="h-4 w-4 text-primary" /> What this means
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">
                Broadcast size ({report.broadcastSize || report.taggedContactCount}):
              </strong>{" "}
              {report.replyTag
                ? "total people the blast was sent to — tagged contacts plus other outbound messages containing the blast phrase."
                : "total contacts who went through the blast workflow in the selected dates."}
            </li>
            <li>
              <strong className="text-foreground">
                Replied ({report.totalRepliedContacts}, {replyRate}% of{" "}
                {report.replyTag ? "tagged" : "workflow contacts"}):
              </strong>{" "}
              contacts who texted back after the blast.
            </li>
            <li>
              <strong className="text-foreground">Positive ({report.positiveCount}):</strong>{" "}
              interested in the offer — pricing, booking or scheduling questions.
            </li>
            <li>
              <strong className="text-foreground">
                Scheduled service ({report.scheduledCount}):
              </strong>{" "}
              positive leads whose conversation shows a booked or confirmed appointment afterwards.
            </li>
            <li>
              <strong className="text-foreground">Neutral:</strong> questions or chatter not tied to
              the offer. <strong className="text-foreground">Negative:</strong> not interested.{" "}
              <strong className="text-foreground">Opt-out:</strong> asked to stop or are on
              Do-Not-Disturb. <strong className="text-foreground">Needs review:</strong> unclear,
              check manually.
            </li>
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Classified replies</CardTitle>
          <CardDescription>
            Showing {sorted.length} of {report.replies.length} contact
            {report.replies.length === 1 ? "" : "s"}.
          </CardDescription>
          <div className="flex flex-wrap gap-2 pt-2 print:hidden">
            {FILTERS.map((f) => (
              <Button
                key={f}
                size="sm"
                variant={filter === f ? "default" : "outline"}
                onClick={() => setFilter(f)}
              >
                {f} ({counts(f)})
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {sorted.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-muted-foreground">
              No contacts to show.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Contact</TableHead>
                  <TableHead>Last reply</TableHead>
                  <TableHead>Classification</TableHead>
                  <TableHead>Scheduled</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Conf.</TableHead>
                  <TableHead>Summary</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.map((r: BlastReply) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.contactName}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.lastReplyDate ? new Date(r.lastReplyDate).toLocaleString() : "—"}
                    </TableCell>
                    <TableCell>
                      <ClassificationBadge value={r.classification} />
                    </TableCell>
                    <TableCell>
                      {r.scheduledService ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                          <CalendarCheck className="h-3.5 w-3.5" /> Scheduled
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.analysisMethod || "—"}
                    </TableCell>
                    <TableCell className="text-right text-xs text-muted-foreground">
                      {r.confidence != null ? `${Math.round(r.confidence * 100)}%` : "—"}
                    </TableCell>
                    <TableCell className="max-w-md text-xs text-muted-foreground">
                      {r.summary}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function ClassificationBadge({ value }: { value: string }) {
  const variant =
    value === "Positive"
      ? "default"
      : value === "Negative" || value === "Opt-out"
        ? "destructive"
        : value === "Needs review"
          ? "outline"
          : "secondary";
  return <Badge variant={variant as never}>{value}</Badge>;
}
