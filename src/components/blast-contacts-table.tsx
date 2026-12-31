import { Fragment } from "react";
import { ChevronDown, ChevronRight, FilterX, Flag, Pencil } from "lucide-react";
import {
  BLAST_ATTRIBUTIONS,
  REPLY_CLASSIFICATIONS,
  SCHEDULING_STATUSES,
  SERVICE_TYPES,
  formatDurationMinutes,
} from "@/lib/blast-attribution-types";
import type { BlastReply } from "@/lib/blast.functions";
import { BlastReplyEvidencePanel } from "@/components/blast-reply-evidence-panel";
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

export type BlastTableFilterState = {
  replyFilter: string;
  schedulingFilter: string;
  serviceTypeFilter: string;
  attributionFilter: string;
  confidenceFilter: string;
  manualReviewOnly: boolean;
};

export function BlastContactsTable({
  totalCount,
  rows,
  needsManualReviewCount,
  filters,
  hasActiveFilters,
  onChangeFilters,
  onResetFilters,
  expandedIds,
  onToggleExpanded,
  locationId,
  canEdit,
  onEditReply,
}: {
  totalCount: number;
  rows: BlastReply[];
  needsManualReviewCount: number;
  filters: BlastTableFilterState;
  hasActiveFilters: boolean;
  onChangeFilters: (patch: Partial<BlastTableFilterState>) => void;
  onResetFilters: () => void;
  expandedIds: Record<string, boolean>;
  onToggleExpanded: (id: string) => void;
  locationId?: string | null | undefined;
  canEdit: boolean;
  onEditReply: (reply: BlastReply) => void;
}) {
  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Contact Results & Attribution Evidence</CardTitle>
            <CardDescription>
              Showing {rows.length} of {totalCount} contact{totalCount === 1 ? "" : "s"}. Expand any
              row for pre-blast context, message excerpts, and confidence scores.
            </CardDescription>
          </div>
          {hasActiveFilters && (
            <Button size="sm" variant="outline" className="print:hidden" onClick={onResetFilters}>
              <FilterX className="mr-1.5 h-3.5 w-3.5" /> Reset all filters
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-2 lg:grid-cols-6 print:hidden">
          <FilterSelect
            label="Reply Sentiment"
            value={filters.replyFilter}
            onChange={(v) => onChangeFilters({ replyFilter: v })}
            allLabel="All sentiments"
            options={[...REPLY_CLASSIFICATIONS, "Not analyzed"]}
          />
          <FilterSelect
            label="Scheduling Status"
            value={filters.schedulingFilter}
            onChange={(v) => onChangeFilters({ schedulingFilter: v })}
            allLabel="All scheduling"
            options={SCHEDULING_STATUSES}
          />
          <FilterSelect
            label="Service Type"
            value={filters.serviceTypeFilter}
            onChange={(v) => onChangeFilters({ serviceTypeFilter: v })}
            allLabel="All service types"
            options={SERVICE_TYPES}
          />
          <FilterSelect
            label="Blast Attribution"
            value={filters.attributionFilter}
            onChange={(v) => onChangeFilters({ attributionFilter: v })}
            allLabel="All attribution"
            options={BLAST_ATTRIBUTIONS}
          />
          <FilterSelect
            label="Min Confidence Tier"
            value={filters.confidenceFilter}
            onChange={(v) => onChangeFilters({ confidenceFilter: v })}
            allLabel="All confidence"
            options={["90-100%", "75-89%", "50-74%", "<50%"]}
          />
          <div className="flex items-end">
            <Button
              type="button"
              size="sm"
              variant={filters.manualReviewOnly ? "default" : "outline"}
              className="h-8 w-full text-xs"
              onClick={() => onChangeFilters({ manualReviewOnly: !filters.manualReviewOnly })}
            >
              <Flag className="mr-1.5 h-3.5 w-3.5" />
              Manual Review ({needsManualReviewCount})
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {rows.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-muted-foreground">
            No contacts match the selected filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8 print:hidden" />
                  <TableHead>Contact</TableHead>
                  <TableHead>Blast & Response Timing</TableHead>
                  <TableHead>Reply</TableHead>
                  <TableHead>Scheduling Status</TableHead>
                  <TableHead>Service & Type</TableHead>
                  <TableHead>Blast Attribution</TableHead>
                  <TableHead className="text-right">Confidence</TableHead>
                  <TableHead className="text-right">Job Value</TableHead>
                  <TableHead>Analysis Summary</TableHead>
                  <TableHead className="text-right print:hidden">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r: BlastReply) => {
                  const isOpen = Boolean(expandedIds[r.id]);
                  return (
                    <Fragment key={r.id}>
                      <TableRow className={isOpen ? "bg-muted/20" : undefined}>
                        <TableCell className="align-top print:hidden">
                          <button
                            type="button"
                            aria-label={`Toggle analysis for ${r.contactName}`}
                            onClick={() => onToggleExpanded(r.id)}
                            className="mt-0.5 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            {isOpen ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>
                        </TableCell>
                        <TableCell className="align-top">
                          <div className="font-medium text-foreground">{r.contactName}</div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {r.manualReviewFlag && (
                              <span className="inline-flex items-center gap-1 rounded border border-attr-pending-border bg-attr-pending-soft px-1.5 py-0.5 text-[10px] font-medium text-attr-pending">
                                <Flag className="h-2.5 w-2.5" /> Review
                              </span>
                            )}
                            {r.manuallyCorrected && (
                              <span className="inline-flex items-center rounded border border-attr-influenced-border bg-attr-influenced-soft px-1.5 py-0.5 text-[10px] font-medium text-attr-influenced">
                                Edited
                              </span>
                            )}
                            {r.historyIncomplete && (
                              <span className="inline-flex items-center rounded border border-attr-pending-border bg-attr-pending-soft px-1.5 py-0.5 text-[10px] font-medium text-attr-pending">
                                Partial history
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="align-top text-xs text-muted-foreground">
                          {r.blastSentDate && (
                            <div>
                              <span className="text-foreground">Blast:</span>{" "}
                              {new Date(r.blastSentDate).toLocaleDateString()}
                            </div>
                          )}
                          {r.firstResponseDate && (
                            <div>
                              <span className="text-foreground">1st:</span>{" "}
                              {new Date(r.firstResponseDate).toLocaleDateString()} (
                              {formatDurationMinutes(r.timeToFirstResponseMinutes)})
                            </div>
                          )}
                          <div>
                            <span className="text-foreground">Last:</span>{" "}
                            {r.lastReplyDate ? new Date(r.lastReplyDate).toLocaleDateString() : "—"}
                          </div>
                        </TableCell>
                        <TableCell className="align-top">
                          <StatusPill value={r.classification} kind="reply" />
                          {r.replySubcategory && (
                            <div className="mt-1 text-[11px] text-muted-foreground">
                              {r.replySubcategory}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="align-top">
                          <StatusPill value={r.schedulingStatus} kind="scheduling" />
                          {r.appointmentDate && (
                            <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                              Appt: {r.appointmentDate}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="align-top text-xs">
                          {r.serviceRequested && (
                            <div className="font-medium text-foreground">{r.serviceRequested}</div>
                          )}
                          {r.serviceType !== "Not Applicable" ? (
                            <div
                              className={`mt-0.5 text-[11px] font-medium ${
                                r.serviceType === "New Paid Service"
                                  ? "text-attr-direct"
                                  : r.serviceType === "Unknown"
                                    ? "text-attr-pending"
                                    : "text-attr-existing"
                              }`}
                            >
                              {r.serviceType}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="align-top">
                          {r.blastAttribution && r.blastAttribution !== "Not Applicable" ? (
                            <StatusPill value={r.blastAttribution} kind="attribution" />
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                          {r.promotionAppliedToExistingBooking && (
                            <div className="mt-1 text-[10px] font-medium text-attr-existing">
                              Promo on existing booking
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="align-top text-right font-mono text-xs text-muted-foreground">
                          {r.analyzed ? (
                            <div className="space-y-0.5">
                              <div>
                                Bk:{" "}
                                {r.bookingConfidence != null
                                  ? `${Math.round(r.bookingConfidence * 100)}%`
                                  : "—"}
                              </div>
                              <div>
                                At:{" "}
                                {r.attributionConfidence != null
                                  ? `${Math.round(r.attributionConfidence * 100)}%`
                                  : "—"}
                              </div>
                            </div>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell className="align-top text-right font-mono text-xs">
                          {r.jobValue != null ? (
                            <div>
                              <span className="font-semibold text-foreground">
                                ${r.jobValue.toLocaleString()}
                              </span>
                              {r.jobValueStatus && (
                                <div className="text-[10px] text-muted-foreground">
                                  {r.jobValueStatus}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="max-w-xs align-top text-xs text-muted-foreground">
                          <p className="line-clamp-3">{r.summary}</p>
                        </TableCell>
                        <TableCell className="align-top text-right print:hidden">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => onToggleExpanded(r.id)}
                            >
                              {isOpen ? "Hide" : "View Analysis"}
                            </Button>
                            {canEdit && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                title="Manual Override"
                                onClick={() => onEditReply(r)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                      {isOpen && (
                        <TableRow>
                          <TableCell colSpan={11} className="p-0">
                            <BlastReplyEvidencePanel
                              reply={r}
                              locationId={locationId}
                              canEdit={canEdit}
                              onEdit={() => onEditReply(r)}
                            />
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  allLabel,
  options,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  allLabel: string;
  options: readonly string[];
}) {
  return (
    <div>
      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">{label}</label>
      <select
        className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="All">{allLabel}</option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    </div>
  );
}

function StatusPill({
  value,
  kind,
}: {
  value: string;
  kind: "reply" | "scheduling" | "attribution";
}) {
  let cls = "border-border bg-secondary text-secondary-foreground";
  if (kind === "reply") {
    if (value === "Positive")
      cls = "border-attr-direct-border bg-attr-direct-soft text-attr-direct";
    else if (value === "Negative")
      cls = "border-attr-cancelled-border bg-attr-cancelled-soft text-attr-cancelled";
    else if (value === "Opt-out")
      cls = "border-attr-existing-border bg-attr-existing-soft text-attr-existing";
    else if (value === "Needs review")
      cls = "border-attr-pending-border bg-attr-pending-soft text-attr-pending";
  } else if (kind === "scheduling") {
    if (value === "Confirmed Booking")
      cls = "border-attr-direct-border bg-attr-direct-soft text-attr-direct";
    else if (value === "Scheduling Pending" || value === "Needs Review")
      cls = "border-attr-pending-border bg-attr-pending-soft text-attr-pending";
    else if (value === "Cancelled / Lost Booking")
      cls = "border-attr-cancelled-border bg-attr-cancelled-soft text-attr-cancelled";
    else cls = "border-border bg-muted text-muted-foreground";
  } else {
    if (value === "Directly Attributed to Blast")
      cls = "border-attr-direct-border bg-attr-direct-soft text-attr-direct";
    else if (value === "Blast Influenced / Reactivated")
      cls = "border-attr-influenced-border bg-attr-influenced-soft text-attr-influenced";
    else if (value === "Organic / Unrelated Booking")
      cls = "border-attr-organic-border bg-attr-organic-soft text-attr-organic";
    else if (value === "Pre-Existing / Non-Attributable")
      cls = "border-attr-existing-border bg-attr-existing-soft text-attr-existing";
    else cls = "border-attr-pending-border bg-attr-pending-soft text-attr-pending";
  }
  return (
    <span className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${cls}`}>
      {value}
    </span>
  );
}
