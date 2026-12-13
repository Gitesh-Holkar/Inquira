"use client";
import { useState, useTransition } from "react";
import { ClipboardPen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { formatINR } from "@/lib/format";
import { CONVERTED_LABELS, orderValue, type Converted } from "@/modules/leads/types";
import type { OutcomeView, TeamMember } from "./outcome-format";

export { callLabel, ConvertedBadge, orderText, type OutcomeView, type TeamMember } from "./outcome-format";
import { updateOutcomeAction } from "@/app/(app)/leads/actions";

/**
 * Edits the outcome. "Converted?" moves the status (Yes → Won, No → Lost, Not yet → back to Contacted), so the
 * history shows it; the order value is worked out from kg × ₹/kg and never typed.
 */
export function OutcomeButton({ o, team, compact }: { o: OutcomeView; team: TeamMember[]; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [volume, setVolume] = useState(o.orderVolumeKg ? String(Number(o.orderVolumeKg)) : "");
  const [rate, setRate] = useState(o.orderRatePerKg ? String(Number(o.orderRatePerKg)) : "");
  const value = orderValue(volume.trim() ? volume.replace(/,/g, "") : null, rate.trim() ? rate.replace(/,/g, "") : null);
  const reset = () => { setErrors({}); setVolume(o.orderVolumeKg ? String(Number(o.orderVolumeKg)) : ""); setRate(o.orderRatePerKg ? String(Number(o.orderRatePerKg)) : ""); };
  const formerMember = o.handledBy && !team.some((t) => t.userId === o.handledBy);
  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) reset(); }}>
      {compact
        ? <Button variant="outline" size="icon" aria-label={`Edit outcome for ${o.buyer}`} title="Handled by, converted, order, remark" onClick={() => setOpen(true)}><ClipboardPen /></Button>
        : <Button variant="outline" onClick={() => setOpen(true)}><ClipboardPen />Edit outcome</Button>}
      <DialogContent title={`Outcome · ${o.buyer}`} description="Who handled it, whether it converted, what was ordered and a remark. Saved on the lead and shown under Leads → Calls.">
        <form className="grid gap-4" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          start(async () => {
            const r = await updateOutcomeAction({
              leadId: o.leadId, handledBy: String(f.get("handledBy") ?? ""), remark: String(f.get("remark") ?? ""),
              converted: String(f.get("converted") ?? "open") as Converted, orderVolumeKg: volume, orderRatePerKg: rate,
            });
            if (!r.ok) { setErrors(r.fieldErrors ?? {}); return void toast.error(r.error); }
            toast.success("Outcome saved");
            setOpen(false);
            setErrors({});
          });
        }}>
          <Field label="Handled by" htmlFor={`oc-by-${o.leadId}`} error={errors.handledBy}>
            <Select id={`oc-by-${o.leadId}`} name="handledBy" defaultValue={o.handledBy ?? ""}>
              <option value="">Nobody yet</option>
              {formerMember ? <option value={o.handledBy!}>{o.handledByName ?? "Former member"}</option> : null}
              {team.map((t) => <option key={t.userId} value={t.userId}>{t.name}</option>)}
            </Select>
          </Field>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">Converted?</legend>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-surface-2 p-1">
              {(["open", "yes", "no"] as const).map((c) => (
                <label key={c} className="flex min-h-11 cursor-pointer items-center justify-center rounded-md px-2 text-center text-sm font-medium text-muted has-[:checked]:bg-surface has-[:checked]:text-foreground has-[:checked]:shadow-card has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                  <input type="radio" name="converted" value={c} className="sr-only" defaultChecked={o.converted === c} />
                  {CONVERTED_LABELS[c]}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted">Yes sets the status to Won, No to Lost.</p>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Order volume (kg)" htmlFor={`oc-vol-${o.leadId}`} error={errors.orderVolumeKg}>
              <Input id={`oc-vol-${o.leadId}`} inputMode="decimal" value={volume} onChange={(e) => setVolume(e.target.value)} placeholder="for example 500" />
            </Field>
            <Field label="Rate (₹/kg)" htmlFor={`oc-rate-${o.leadId}`} error={errors.orderRatePerKg}>
              <Input id={`oc-rate-${o.leadId}`} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="for example 350" />
            </Field>
          </div>
          <p className="text-sm" aria-live="polite">Total value: <strong className="tabular-nums">{value !== null ? formatINR(value) : "—"}</strong> <span className="text-xs text-muted">(volume × rate)</span></p>
          <Field label="Remark" htmlFor={`oc-rem-${o.leadId}`} hint="One line for the team, for example “Interested in 100 kg, quoted ₹350/kg, not a direct buyer”.">
            <Textarea id={`oc-rem-${o.leadId}`} name="remark" rows={3} maxLength={1000} defaultValue={o.remark ?? ""} />
          </Field>
          <DialogFooter>
            <div className="ml-auto flex gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save outcome"}</Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
