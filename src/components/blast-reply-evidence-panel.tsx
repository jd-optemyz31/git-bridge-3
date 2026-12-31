import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  History,
  MessageSquare,
  Pencil,
} from "lucide-react";
import { confidenceTierLabel } from "@/lib/blast-attribution-types";
import type { BlastReply } from "@/lib/blast.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

function formatPct(score: number | null | undefined): string {
  if (score == null || !Number.isFinite(score)) return "—";
  return `${Math.round(score * 100)}%`;
}

function buildLeadHeroConversationUrl(
  locationId: string | null | undefined,
  reply: BlastReply,
): string | null {
  if (!locationId) return null;
  if (reply.conversationId) {
    return `https://app.leadhero.ai/v2/location/${encodeURIComponent(locationId)}/conversations/conversations/${encodeURIComponent(reply.conversationId)}`;
  }
  if (reply.contactId) {
    return `https://app.leadhero.ai/v2/location/${encodeURIComponent(locationId)}/contacts/detail/${encodeURIComponent(reply.contactId)}`;
  }
  return null;
}

export function BlastReplyEvidencePanel({
  reply,
  locationId,
  canEdit,
  onEdit,
}: {
  reply: BlastReply;
  locationId?: string | null | undefined;
  canEdit?: boolean;
  onEdit?: () => void;
}) {
  const crmUrl = buildLeadHeroConversationUrl(locationId, reply);

  return (
    <div className="space-y-4 bg-muted/30 px-6 py-4 text-xs">
      {/* Warnings & Manual Review Banner */}
      {(reply.manualReviewFlag || reply.historyIncomplete) && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-attr-pending-border bg-attr-pending-soft p-3 text-attr-pending">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              {reply.manualReviewFlag && (
                <div>
                  <strong>Flagged for Manual Review:</strong>{" "}
                  {reply.manualReviewReason ||
                    "Ambiguous or unverified booking/attribution evidence."}
                </div>
              )}
              {reply.historyIncomplete && (
                <div>
                  <strong>History Limitation:</strong>{" "}
                  {reply.historyWarning ||
                    "Pre-blast conversation history may be truncated; attribution confidence reduced."}
                </div>
              )}
            </div>
          </div>
          {canEdit && onEdit && (
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onEdit}>
              <Pencil className="mr-1 h-3 w-3" /> Review & Override
            </Button>
          )}
        </div>
      )}

      {/* Manual Correction Audit Record */}
      {reply.manuallyCorrected && (
        <div className="rounded-md border border-attr-influenced-border bg-attr-influenced-soft p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-attr-influenced">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5" /> Manually Corrected
            </span>
            <span className="text-[11px] text-muted-foreground">
              {reply.correctedByEmail ? `${reply.correctedByEmail} · ` : ""}
              {reply.correctedAt ? new Date(reply.correctedAt).toLocaleString() : ""}
            </span>
          </div>
          <p className="mt-1 text-foreground">
            <strong>Reason:</strong> {reply.correctionReason || "Manual review update"}
          </p>
          {reply.originalAiClassification && (
            <p className="mt-1 text-muted-foreground">
              <strong>Original AI Classification:</strong>{" "}
              {reply.originalAiClassification.classification} ·{" "}
              {reply.originalAiClassification.schedulingStatus} ·{" "}
              {reply.originalAiClassification.serviceType} ·{" "}
              {reply.originalAiClassification.blastAttribution}
              {reply.originalAiClassification.jobValue != null
                ? ` ($${reply.originalAiClassification.jobValue.toLocaleString()})`
                : ""}
            </p>
          )}
        </div>
      )}

      {/* Context & Evidence Grid */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        <div className="rounded-md border border-border bg-card p-3">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <History className="h-3.5 w-3.5 text-muted-foreground" /> Pre-Blast Context (90d+
            lookback)
          </div>
          <p className="mt-1.5 leading-relaxed text-muted-foreground">
            {reply.preBlastContext || "No prior conversation messages before this blast."}
          </p>
        </div>

        <div className="rounded-md border border-border bg-card p-3">
          <div className="font-semibold text-foreground">Post-Blast Summary</div>
          <p className="mt-1.5 leading-relaxed text-muted-foreground">
            {reply.postBlastSummary || reply.summary || "—"}
          </p>
          {reply.promotionAppliedToExistingBooking && (
            <Badge
              variant="outline"
              className="mt-2 border-attr-existing-border text-attr-existing"
            >
              Promo applied to existing booking
            </Badge>
          )}
        </div>

        <div className="rounded-md border border-border bg-card p-3">
          <div className="font-semibold text-foreground">Separate Confidence Scores</div>
          <div className="mt-1.5 space-y-1 text-muted-foreground">
            <div className="flex justify-between gap-2">
              <span>Reply Sentiment:</span>
              <span className="font-medium text-foreground">
                {formatPct(reply.replyConfidence)} ({confidenceTierLabel(reply.replyConfidence)})
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Booking Confirmation:</span>
              <span className="font-medium text-foreground">
                {formatPct(reply.bookingConfidence)} ({confidenceTierLabel(reply.bookingConfidence)}
                )
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Blast Attribution:</span>
              <span className="font-medium text-foreground">
                {formatPct(reply.attributionConfidence)} (
                {confidenceTierLabel(reply.attributionConfidence)})
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-md border border-border bg-card p-3">
          <div className="font-semibold text-foreground">Booking Evidence</div>
          <p className="mt-1.5 leading-relaxed text-muted-foreground">
            {reply.bookingEvidence || "No confirmed appointment agreement in messages."}
          </p>
        </div>

        <div className="rounded-md border border-border bg-card p-3">
          <div className="font-semibold text-foreground">Attribution Evidence</div>
          <p className="mt-1.5 leading-relaxed text-muted-foreground">
            {reply.attributionEvidence || "No direct or assisted blast attribution established."}
          </p>
        </div>

        <div className="rounded-md border border-border bg-card p-3">
          <div className="font-semibold text-foreground">Exclusion / Validation Notes</div>
          <p className="mt-1.5 leading-relaxed text-muted-foreground">
            {reply.exclusionReason ||
              reply.analysisNote ||
              (reply.blastGeneratedBooking || reply.blastAssistedBooking
                ? "Included in campaign booking totals."
                : "Not counted toward blast-generated bookings.")}
          </p>
        </div>
      </div>

      {/* Multi-Service / Individual Bookings Breakdown (e.g., Test 12 add-on vs pre-existing) */}
      {reply.individualBookings && reply.individualBookings.length > 1 && (
        <div className="rounded-md border border-border bg-card p-3">
          <div className="font-semibold text-foreground">
            Individual Service Evaluations ({reply.individualBookings.length})
          </div>
          <div className="mt-2 divide-y divide-border">
            {reply.individualBookings.map((b, idx) => (
              <div key={idx} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <div>
                  <span className="font-medium text-foreground">{b.service}</span> ·{" "}
                  <span className="text-muted-foreground">{b.serviceType}</span> ·{" "}
                  <span className="text-muted-foreground">{b.blastAttribution}</span>
                </div>
                <div className="flex items-center gap-2">
                  {b.jobValue != null && (
                    <span className="font-mono font-medium text-foreground">
                      ${b.jobValue.toLocaleString()}
                    </span>
                  )}
                  <Badge variant={b.excludedFromCampaign ? "secondary" : "default"}>
                    {b.excludedFromCampaign ? "Excluded from blast" : "Counted for blast"}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Chronological Real Conversation Excerpts */}
      {reply.evidenceExcerpts && reply.evidenceExcerpts.length > 0 && (
        <div className="rounded-md border border-border bg-card p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
              <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" /> Conversation Evidence
              Excerpts ({reply.evidenceExcerpts.length})
            </div>
            <div className="flex items-center gap-2">
              {crmUrl && (
                <a
                  href={crmUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  Open in Lead Hero <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {canEdit && onEdit && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs print:hidden"
                  onClick={onEdit}
                >
                  <Pencil className="mr-1 h-3 w-3" /> Manual Override
                </Button>
              )}
            </div>
          </div>
          <div className="mt-2 max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {reply.evidenceExcerpts.map((ex, i) => (
              <div
                key={i}
                className={`rounded border px-2.5 py-1.5 ${
                  ex.phase === "blast"
                    ? "border-gold-border bg-gold-soft/60"
                    : ex.direction === "inbound"
                      ? "border-border bg-muted/50"
                      : "border-border bg-background"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="font-semibold uppercase tracking-wide text-foreground">
                    {ex.phase === "blast"
                      ? "BLAST SENT"
                      : ex.direction === "inbound"
                        ? "CUSTOMER"
                        : ex.direction === "call"
                          ? "PHONE CALL"
                          : "BUSINESS"}{" "}
                    · {ex.phase}
                  </span>
                  <span className="font-mono">
                    {ex.timestamp ? new Date(ex.timestamp).toLocaleString() : "—"}
                  </span>
                </div>
                <p className="mt-0.5 whitespace-pre-wrap text-foreground">{ex.text}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Action Footer if no excerpts stored (e.g. historical v1 row) */}
      {(!reply.evidenceExcerpts || reply.evidenceExcerpts.length === 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-3">
          <div className="text-muted-foreground">
            {reply.evidence ? (
              <>
                <strong className="text-foreground">Key Quote:</strong> {reply.evidence}
              </>
            ) : (
              "Historical v1 entry — reanalyze this report with v2 to capture pre/post-blast excerpts."
            )}
          </div>
          <div className="flex items-center gap-2">
            {crmUrl && (
              <a
                href={crmUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
              >
                Open in Lead Hero <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {canEdit && onEdit && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs print:hidden"
                onClick={onEdit}
              >
                <Pencil className="mr-1 h-3 w-3" /> Manual Override
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
