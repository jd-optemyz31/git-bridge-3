import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, ShieldAlert } from "lucide-react";
import {
  BLAST_ATTRIBUTIONS,
  REPLY_CLASSIFICATIONS,
  SCHEDULING_STATUSES,
  SERVICE_TYPES,
  type BlastAttribution,
  type ReplyClassification,
  type SchedulingStatus,
  type ServiceType,
} from "@/lib/blast-attribution-types";
import { updateBlastReplyClassification, type BlastReply } from "@/lib/blast.functions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";

export function BlastManualCorrectionDialog({
  open,
  onOpenChange,
  analysisId,
  reply,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  analysisId: string;
  reply: BlastReply | null;
  onSaved: () => void;
}) {
  const updateFn = useServerFn(updateBlastReplyClassification);

  const [classification, setClassification] = useState<ReplyClassification>("Neutral");
  const [schedulingStatus, setSchedulingStatus] = useState<SchedulingStatus>("No Booking");
  const [serviceType, setServiceType] = useState<ServiceType>("Not Applicable");
  const [blastAttribution, setBlastAttribution] = useState<BlastAttribution>("Not Applicable");
  const [serviceRequested, setServiceRequested] = useState("");
  const [appointmentDate, setAppointmentDate] = useState("");
  const [jobValueText, setJobValueText] = useState("");
  const [promoOnExisting, setPromoOnExisting] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!reply) return;
    const cls = (REPLY_CLASSIFICATIONS as readonly string[]).includes(reply.classification)
      ? (reply.classification as ReplyClassification)
      : "Neutral";
    setClassification(cls);
    setSchedulingStatus(reply.schedulingStatus);
    setServiceType(reply.serviceType);
    setBlastAttribution(reply.blastAttribution);
    setServiceRequested(reply.serviceRequested || "");
    setAppointmentDate(reply.appointmentDate || "");
    setJobValueText(reply.jobValue != null ? String(reply.jobValue) : "");
    setPromoOnExisting(Boolean(reply.promotionAppliedToExistingBooking));
    setReason(reply.correctionReason || "");
  }, [reply, open]);

  // Keep form coherent with Section 13 invariants as user switches scheduling/service
  function handleSchedulingChange(next: SchedulingStatus) {
    setSchedulingStatus(next);
    if (next !== "Confirmed Booking") {
      setServiceType("Not Applicable");
      setBlastAttribution("Not Applicable");
    } else {
      if (serviceType === "Not Applicable") setServiceType("New Paid Service");
      if (blastAttribution === "Not Applicable") setBlastAttribution("Attribution Uncertain");
    }
  }

  function handleServiceTypeChange(next: ServiceType) {
    setServiceType(next);
    if (
      next === "Existing Booking" ||
      next === "Existing Job / Continuation" ||
      next === "Warranty / Corrective Work" ||
      next === "Complimentary Aftercare"
    ) {
      setBlastAttribution("Pre-Existing / Non-Attributable");
    } else if (
      next === "New Paid Service" &&
      blastAttribution === "Pre-Existing / Non-Attributable"
    ) {
      setBlastAttribution("Directly Attributed to Blast");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reply) return;
    if (reason.trim().length < 2) {
      toast.error("Please enter a brief correction reason.");
      return;
    }
    const parsedVal =
      jobValueText.trim() === "" ? null : Number(jobValueText.replace(/[$,\s]/g, ""));
    if (parsedVal !== null && (!Number.isFinite(parsedVal) || parsedVal < 0)) {
      toast.error("Enter a valid non-negative job value.");
      return;
    }

    setSaving(true);
    try {
      await updateFn({
        data: {
          replyId: reply.id,
          analysisId,
          classification,
          schedulingStatus,
          serviceType,
          blastAttribution,
          serviceRequested: serviceRequested.trim(),
          appointmentDate: appointmentDate.trim(),
          jobValue: parsedVal,
          promotionAppliedToExistingBooking: promoOnExisting,
          correctionReason: reason.trim(),
        },
      });
      toast.success("Manual review saved and report metrics recalculated.");
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (!reply) return null;

  const isConfirmed = schedulingStatus === "Confirmed Booking";
  const orig = reply.originalAiClassification;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Manual Review & Classification Override</DialogTitle>
          <DialogDescription>
            Updating <strong>{reply.contactName}</strong> inside this saved Blast Analyzer report
            only. No changes are ever written back to Lead Hero CRM.
          </DialogDescription>
        </DialogHeader>

        {orig && (
          <div className="rounded-md border border-border bg-muted/50 p-3 text-xs">
            <div className="font-medium text-foreground">Original Automated Classification</div>
            <div className="mt-1 text-muted-foreground">
              Reply: <span className="text-foreground">{orig.classification}</span> · Scheduling:{" "}
              <span className="text-foreground">{orig.schedulingStatus}</span> · Service:{" "}
              <span className="text-foreground">{orig.serviceType}</span> · Attribution:{" "}
              <span className="text-foreground">{orig.blastAttribution}</span>
              {orig.jobValue != null ? ` · Value: $${orig.jobValue.toLocaleString()}` : ""}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="mc-reply">Reply Classification</Label>
              <select
                id="mc-reply"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={classification}
                onChange={(e) => setClassification(e.target.value as ReplyClassification)}
              >
                {REPLY_CLASSIFICATIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mc-sched">Scheduling Status</Label>
              <select
                id="mc-sched"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={schedulingStatus}
                onChange={(e) => handleSchedulingChange(e.target.value as SchedulingStatus)}
              >
                {SCHEDULING_STATUSES.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mc-stype">Service Type</Label>
              <select
                id="mc-stype"
                disabled={!isConfirmed}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50"
                value={serviceType}
                onChange={(e) => handleServiceTypeChange(e.target.value as ServiceType)}
              >
                {SERVICE_TYPES.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mc-attr">Blast Attribution</Label>
              <select
                id="mc-attr"
                disabled={!isConfirmed}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50"
                value={blastAttribution}
                onChange={(e) => setBlastAttribution(e.target.value as BlastAttribution)}
              >
                {BLAST_ATTRIBUTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mc-service">Service Requested</Label>
              <Input
                id="mc-service"
                placeholder="e.g. Full Front PPF + Ceramic"
                value={serviceRequested}
                onChange={(e) => setServiceRequested(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mc-appt">Appointment Date</Label>
              <Input
                id="mc-appt"
                placeholder="e.g. 2026-12-04 09:00 AM"
                value={appointmentDate}
                onChange={(e) => setAppointmentDate(e.target.value)}
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="mc-val">Confirmed / Estimated New Job Value (USD)</Label>
              <Input
                id="mc-val"
                type="number"
                step="0.01"
                min="0"
                disabled={!isConfirmed}
                placeholder="Leave blank if unknown or non-revenue"
                value={jobValueText}
                onChange={(e) => setJobValueText(e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="mc-promo-existing"
              checked={promoOnExisting}
              onCheckedChange={(v) => setPromoOnExisting(Boolean(v))}
            />
            <Label htmlFor="mc-promo-existing" className="text-xs font-normal">
              Promotion was applied to an existing pre-blast booking
            </Label>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="mc-reason">Correction Reason (required)</Label>
            <Textarea
              id="mc-reason"
              rows={3}
              placeholder="Explain why this classification was updated (e.g. verified phone booking for Dec 5 ceramic package)…"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <div className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-2.5 text-xs text-muted-foreground">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span>
              Validation rules apply automatically: non-confirmed bookings and
              existing/warranty/aftercare appointments are never counted as blast-generated
              bookings.
            </span>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Save Override
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
