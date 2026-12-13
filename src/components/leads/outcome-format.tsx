/**
 * Formatting for the team's sheet on a lead (Calls tab, lead page). Plain functions and one presentational
 * component, safe in server and client components alike; the editing dialog is in `outcome.tsx`.
 */
import { Badge } from "@/components/ui/primitives";
import { formatINR, formatNumber } from "@/lib/format";
import { CONVERTED_LABELS, type Converted } from "@/modules/leads/types";

export type TeamMember = { userId: string; name: string };

/** The team's sheet on a lead (Calls tab and lead page): who handled it, converted, the order, a remark. */
export type OutcomeView = {
  leadId: string; buyer: string; handledBy: string | null; handledByName: string | null; remark: string | null;
  converted: Converted; orderVolumeKg: string | null; orderRatePerKg: string | null; orderValue: number | null;
};

const CONVERTED_TONE: Record<Converted, "success" | "neutral" | "info"> = { yes: "success", no: "neutral", open: "info" };

/** "Converted?" as the sheet shows it, with colour and text (never colour alone). */
export function ConvertedBadge({ c }: { c: Converted }) {
  return <Badge tone={CONVERTED_TONE[c]}>{CONVERTED_LABELS[c]}</Badge>;
}

/** How a call went: "Answered · 2 min 5 s", "Missed call", or just "Call" when the portal did not say. */
export function callLabel(seconds: number | null): string {
  if (seconds === null) return "Call";
  if (seconds === 0) return "Missed call";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `Answered · ${m ? `${m} min ` : ""}${m && !s ? "" : `${s} s`}`.trim();
}

/** "100 kg × ₹350.00 = ₹35,000.00", or the parts that are known. */
export function orderText(o: Pick<OutcomeView, "orderVolumeKg" | "orderRatePerKg" | "orderValue">): string | null {
  const parts = [o.orderVolumeKg ? `${formatNumber(o.orderVolumeKg)} kg` : null, o.orderRatePerKg ? `${formatINR(o.orderRatePerKg)}/kg` : null].filter(Boolean).join(" × ");
  if (!parts) return null;
  return o.orderValue !== null ? `${parts} = ${formatINR(o.orderValue)}` : parts;
}

