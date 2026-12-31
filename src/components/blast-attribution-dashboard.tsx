import { FilterX, TrendingUp } from "lucide-react";
import type { BookingAttributionSummary } from "@/lib/blast-attribution-metrics";
import type { BlastReply } from "@/lib/blast.functions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export type MetricFilterKey =
  | "all"
  | "blast_generated"
  | "blast_assisted"
  | "blast_related"
  | "confirmed_bookings"
  | "new_paid"
  | "direct_attributed"
  | "blast_influenced"
  | "organic_unrelated"
  | "pre_existing"
  | "existing_job"
  | "warranty_corrective"
  | "complimentary_aftercare"
  | "scheduling_pending"
  | "cancelled_bookings"
  | "attribution_uncertain"
  | "manual_review";

export function matchesMetricFilter(r: BlastReply, metric: MetricFilterKey): boolean {
  switch (metric) {
    case "all":
      return true;
    case "blast_generated":
    case "direct_attributed":
      return (
        r.schedulingStatus === "Confirmed Booking" &&
        r.serviceType === "New Paid Service" &&
        r.blastAttribution === "Directly Attributed to Blast"
      );
    case "blast_assisted":
    case "blast_influenced":
      return (
        r.schedulingStatus === "Confirmed Booking" &&
        r.serviceType === "New Paid Service" &&
        r.blastAttribution === "Blast Influenced / Reactivated"
      );
    case "blast_related":
      return r.blastGeneratedBooking || r.blastAssistedBooking;
    case "confirmed_bookings":
      return r.schedulingStatus === "Confirmed Booking";
    case "new_paid":
      return r.schedulingStatus === "Confirmed Booking" && r.serviceType === "New Paid Service";
    case "organic_unrelated":
      return (
        r.schedulingStatus === "Confirmed Booking" &&
        r.blastAttribution === "Organic / Unrelated Booking"
      );
    case "pre_existing":
      return (
        r.schedulingStatus === "Confirmed Booking" &&
        (r.serviceType === "Existing Booking" ||
          (r.individualBookings || []).some((b) => b.serviceType === "Existing Booking"))
      );
    case "existing_job":
      return (
        r.schedulingStatus === "Confirmed Booking" &&
        r.serviceType === "Existing Job / Continuation"
      );
    case "warranty_corrective":
      return (
        r.schedulingStatus === "Confirmed Booking" && r.serviceType === "Warranty / Corrective Work"
      );
    case "complimentary_aftercare":
      return (
        r.schedulingStatus === "Confirmed Booking" && r.serviceType === "Complimentary Aftercare"
      );
    case "scheduling_pending":
      return r.schedulingStatus === "Scheduling Pending";
    case "cancelled_bookings":
      return r.schedulingStatus === "Cancelled / Lost Booking";
    case "attribution_uncertain":
      return (
        r.schedulingStatus === "Confirmed Booking" &&
        (r.blastAttribution === "Attribution Uncertain" || r.serviceType === "Unknown")
      );
    case "manual_review":
      return (
        r.manualReviewFlag ||
        r.classification === "Needs review" ||
        r.schedulingStatus === "Needs Review"
      );
  }
}

function denominatorDescription(type: string | undefined): string {
  if (type === "verified_delivery") return "Confirmed Outbound Delivery";
  if (type === "tagged_contacts") return "Tagged Contacts Fallback (workflow logs unavailable)";
  return "Workflow Enrollment Logs (not individual carrier delivery receipts)";
}

export function BlastAttributionDashboard({
  metrics,
  recipientDenominatorType,
  metricFilter,
  onSelectMetric,
}: {
  metrics: BookingAttributionSummary;
  recipientDenominatorType?: string | undefined;
  metricFilter: MetricFilterKey;
  onSelectMetric: (next: MetricFilterKey) => void;
}) {
  function toggle(key: MetricFilterKey) {
    onSelectMetric(metricFilter === key ? "all" : key);
  }

  const breakdownCards: {
    key: MetricFilterKey;
    label: string;
    value: number;
    toneClass: string;
  }[] = [
    {
      key: "confirmed_bookings",
      label: "Total Confirmed Bookings",
      value: metrics.totalConfirmedBookings,
      toneClass: "border-border bg-muted/40 text-foreground",
    },
    {
      key: "new_paid",
      label: "New Paid Service Bookings",
      value: metrics.newPaidServiceBookings,
      toneClass: "border-border bg-muted/40 text-foreground",
    },
    {
      key: "direct_attributed",
      label: "Directly Attributed Bookings",
      value: metrics.directlyAttributedBookings,
      toneClass: "border-attr-direct-border bg-attr-direct-soft text-attr-direct",
    },
    {
      key: "blast_influenced",
      label: "Blast Influenced / Reactivated",
      value: metrics.blastInfluencedBookings,
      toneClass: "border-attr-influenced-border bg-attr-influenced-soft text-attr-influenced",
    },
    {
      key: "organic_unrelated",
      label: "Organic / Unrelated Bookings",
      value: metrics.organicUnrelatedBookings,
      toneClass: "border-attr-organic-border bg-attr-organic-soft text-attr-organic",
    },
    {
      key: "pre_existing",
      label: "Pre-Existing Bookings",
      value: metrics.preExistingBookings,
      toneClass: "border-attr-existing-border bg-attr-existing-soft text-attr-existing",
    },
    {
      key: "existing_job",
      label: "Existing Job Continuations",
      value: metrics.existingJobContinuations,
      toneClass: "border-attr-existing-border bg-attr-existing-soft text-attr-existing",
    },
    {
      key: "warranty_corrective",
      label: "Warranty / Corrective",
      value: metrics.warrantyCorrectiveAppointments,
      toneClass: "border-attr-existing-border bg-attr-existing-soft text-attr-existing",
    },
    {
      key: "complimentary_aftercare",
      label: "Complimentary Aftercare",
      value: metrics.complimentaryAftercare,
      toneClass: "border-attr-existing-border bg-attr-existing-soft text-attr-existing",
    },
    {
      key: "scheduling_pending",
      label: "Scheduling Pending",
      value: metrics.schedulingPending,
      toneClass: "border-attr-pending-border bg-attr-pending-soft text-attr-pending",
    },
    {
      key: "cancelled_bookings",
      label: "Cancelled Bookings",
      value: metrics.cancelledBookings,
      toneClass: "border-attr-cancelled-border bg-attr-cancelled-soft text-attr-cancelled",
    },
    {
      key: "attribution_uncertain",
      label: "Attribution Uncertain",
      value: metrics.attributionUncertain,
      toneClass: "border-attr-pending-border bg-attr-pending-soft text-attr-pending",
    },
    {
      key: "manual_review",
      label: "Needs Manual Review",
      value: metrics.needsManualReview,
      toneClass: "border-attr-pending-border bg-attr-pending-soft text-attr-pending",
    },
  ];

  return (
    <Card className="print:shadow-none">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm uppercase tracking-wide">
              <TrendingUp className="h-4 w-4 text-primary" /> Booking & Attribution Performance
            </CardTitle>
            <CardDescription>
              Click any metric card to filter the contact results below. Pre-existing, warranty,
              complimentary, unrelated, pending, and uncertain appointments are excluded from
              campaign conversions.
            </CardDescription>
          </div>
          {metricFilter !== "all" && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs print:hidden"
              onClick={() => onSelectMetric("all")}
            >
              <FilterX className="mr-1 h-3.5 w-3.5" /> Clear card filter
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Primary Headline Conversion Cards */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <button
            type="button"
            onClick={() => toggle("blast_generated")}
            className={`rounded-xl border-2 p-4 text-left transition ${
              metricFilter === "blast_generated"
                ? "border-attr-direct bg-attr-direct-soft ring-2 ring-ring"
                : "border-attr-direct-border bg-attr-direct-soft/70 hover:bg-attr-direct-soft"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-attr-direct">
              Blast-Generated Bookings (Primary)
            </div>
            <div className="mt-1 text-3xl font-bold text-attr-direct">
              {metrics.blastGeneratedBookings}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Confirmed New Paid Service · Directly Attributed to Blast
            </p>
          </button>

          <button
            type="button"
            onClick={() => toggle("blast_assisted")}
            className={`rounded-xl border-2 p-4 text-left transition ${
              metricFilter === "blast_assisted"
                ? "border-attr-influenced bg-attr-influenced-soft ring-2 ring-ring"
                : "border-attr-influenced-border bg-attr-influenced-soft/70 hover:bg-attr-influenced-soft"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-attr-influenced">
              Blast-Assisted Bookings
            </div>
            <div className="mt-1 text-3xl font-bold text-attr-influenced">
              {metrics.blastAssistedBookings}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Confirmed New Paid Service · Blast Influenced / Reactivated
            </p>
          </button>

          <button
            type="button"
            onClick={() => toggle("blast_related")}
            className={`rounded-xl border-2 p-4 text-left transition ${
              metricFilter === "blast_related"
                ? "border-primary bg-gold-soft ring-2 ring-ring"
                : "border-gold-border bg-gold-soft/60 hover:bg-gold-soft"
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-foreground">
              Total Blast-Related Bookings
            </div>
            <div className="mt-1 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold text-foreground">
                {metrics.totalBlastRelatedBookings}
              </span>
              <span className="text-xs font-medium text-muted-foreground">
                ({metrics.blastGeneratedBookings} Direct + {metrics.blastAssistedBookings} Assisted)
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {metrics.blastRelatedEstimatedValue > 0
                ? `Known campaign job value: $${metrics.blastRelatedEstimatedValue.toLocaleString()}`
                : "Confirmed new revenue appointments tied to this blast"}
            </p>
          </button>
        </div>

        {/* 13 Clickable Breakdown Tiles */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {breakdownCards.map((item) => {
            const active = metricFilter === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => toggle(item.key)}
                className={`rounded-lg border p-3 text-left transition hover:opacity-95 ${
                  item.toneClass
                } ${active ? "ring-2 ring-ring" : ""}`}
              >
                <div className="text-xl font-semibold">{item.value}</div>
                <div className="text-xs font-medium opacity-90">{item.label}</div>
              </button>
            );
          })}
        </div>

        {/* Section 11: Unique-Customer Conversion Rate Calculations */}
        <div className="rounded-lg border border-border bg-muted/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-foreground">
              Unique-Customer Conversion Rates
            </div>
            <span className="text-xs text-muted-foreground">
              Denominator:{" "}
              <strong className="text-foreground">
                {metrics.uniqueBlastRecipients.toLocaleString()} recipients
              </strong>{" "}
              ({denominatorDescription(recipientDenominatorType)})
            </span>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-md border border-border bg-card p-2.5">
              <div className="text-lg font-semibold text-foreground">{metrics.replyRatePct}%</div>
              <div className="text-xs font-medium text-foreground">Reply Rate</div>
              <div className="text-[11px] text-muted-foreground">
                {metrics.uniqueRespondents} unique respondents / {metrics.uniqueBlastRecipients}
              </div>
            </div>

            <div className="rounded-md border border-border bg-card p-2.5">
              <div className="text-lg font-semibold text-attr-direct">
                {metrics.positiveResponseRatePct}%
              </div>
              <div className="text-xs font-medium text-foreground">Positive Response Rate</div>
              <div className="text-[11px] text-muted-foreground">
                {metrics.positiveRespondents} positive / {metrics.uniqueBlastRecipients}
              </div>
            </div>

            <div className="rounded-md border border-border bg-card p-2.5">
              <div className="text-lg font-semibold text-attr-direct">
                {metrics.directBookingRatePct}%
              </div>
              <div className="text-xs font-medium text-foreground">Direct Booking Rate</div>
              <div className="text-[11px] text-muted-foreground">
                {metrics.uniqueDirectBookingCustomers} direct customers /{" "}
                {metrics.uniqueBlastRecipients}
              </div>
            </div>

            <div className="rounded-md border border-border bg-card p-2.5">
              <div className="text-lg font-semibold text-attr-influenced">
                {metrics.blastRelatedBookingRatePct}%
              </div>
              <div className="text-xs font-medium text-foreground">Blast-Related Booking Rate</div>
              <div className="text-[11px] text-muted-foreground">
                {metrics.uniqueBlastRelatedBookingCustomers} direct+influenced /{" "}
                {metrics.uniqueBlastRecipients}
              </div>
            </div>

            <div className="rounded-md border border-border bg-card p-2.5">
              <div className="text-lg font-semibold text-foreground">
                {metrics.positiveToBookingConversionRatePct}%
              </div>
              <div className="text-xs font-medium text-foreground">Positive-to-Booking Rate</div>
              <div className="text-[11px] text-muted-foreground">
                {metrics.positiveWithBlastBookingCustomers} booked / {metrics.positiveRespondents}{" "}
                positive
              </div>
            </div>
          </div>

          {(metrics.totalIndividualConfirmedBookings !== metrics.totalConfirmedBookings ||
            metrics.promotionAppliedToExistingCount > 0 ||
            metrics.automatedUnrelatedCount > 0) && (
            <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {metrics.totalIndividualConfirmedBookings !== metrics.totalConfirmedBookings && (
                <span>
                  Unique confirmed customers:{" "}
                  <strong className="text-foreground">{metrics.totalConfirmedBookings}</strong>{" "}
                  (across{" "}
                  <strong className="text-foreground">
                    {metrics.totalIndividualConfirmedBookings}
                  </strong>{" "}
                  individual services; rates use unique customers).
                </span>
              )}
              {metrics.promotionAppliedToExistingCount > 0 && (
                <span>
                  Promo applied to existing pre-blast booking:{" "}
                  <strong className="text-attr-existing">
                    {metrics.promotionAppliedToExistingCount}
                  </strong>{" "}
                  (excluded from blast-generated totals).
                </span>
              )}
              {metrics.automatedUnrelatedCount > 0 && (
                <span>
                  Automated / other-business inbound messages excluded from respondents:{" "}
                  <strong className="text-foreground">{metrics.automatedUnrelatedCount}</strong>.
                </span>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
