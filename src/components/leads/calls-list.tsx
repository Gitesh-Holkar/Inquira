import Link from "next/link";
import { PhoneCall, PhoneMissed } from "lucide-react";
import { SourceBadge } from "@/components/status";
import { Card } from "@/components/ui/primitives";
import { formatDate, formatDateTime, formatRelative } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import type { LeadSource } from "@/modules/leads/types";
import { CallButton } from "./actions";
import { OutcomeButton } from "./outcome";
import { callLabel, ConvertedBadge, orderText, type OutcomeView, type TeamMember } from "./outcome-format";

/** One call in Leads → Calls: the team's sheet columns plus how the call went. */
export type CallRow = OutcomeView & {
  id: string; receivedAt: string; source: LeadSource; channel: string | null;
  contactName: string | null; companyName: string | null; phone: string | null; email: string | null;
  productText: string | null; productCategory: string | null;
  callDurationSeconds: number | null; callReceiverPhone: string | null;
};

function CallState({ r, stacked }: { r: CallRow; stacked?: boolean }) {
  const missed = r.callDurationSeconds === 0;
  const Icon = missed ? PhoneMissed : PhoneCall;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-x-1 text-xs", missed ? "text-danger" : "text-muted")}>
      <span className="inline-flex items-center gap-1 whitespace-nowrap"><Icon className="size-3.5" aria-hidden />{callLabel(r.callDurationSeconds)}</span>
      {r.callReceiverPhone ? <span className={cn("whitespace-nowrap tabular-nums", stacked && "basis-full pl-[1.125rem]")}>on {formatPhone(r.callReceiverPhone)}</span> : null}
    </span>
  );
}

const buyer = (r: CallRow) => r.contactName ?? r.companyName ?? (r.phone ? formatPhone(r.phone) : "Unknown caller");

/**
 * Leads → Calls (owner's request of 13 Dec 2026): calls to the company from IndiaMART and TradeIndia, newest first,
 * with the columns of the team's sheet. A table on computers, one card per call on phones.
 */
export function CallsList({ rows, team, canEdit }: { rows: CallRow[]; team: TeamMember[]; canEdit: boolean }) {
  return (
    <>
      <Card className="hidden overflow-x-auto lg:block">
        <table className="w-full min-w-[60rem] text-sm" aria-label="Calls">
          <thead className="border-b border-border bg-surface-2/60 text-left text-xs text-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Date</th>
              <th scope="col" className="px-3 py-2 font-medium">Caller</th>
              <th scope="col" className="px-3 py-2 font-medium">Product</th>
              <th scope="col" className="px-3 py-2 font-medium">Source · call</th>
              <th scope="col" className="px-3 py-2 font-medium">Handled by</th>
              <th scope="col" className="px-3 py-2 font-medium">Converted?</th>
              <th scope="col" className="px-3 py-2 font-medium">Order</th>
              <th scope="col" className="px-3 py-2 font-medium">Remark</th>
              <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border align-top last:border-0">
                <td className="whitespace-nowrap px-3 py-2.5" title={formatDateTime(r.receivedAt)}>{formatDate(r.receivedAt)}<span className="block text-xs text-muted">{formatRelative(r.receivedAt)}</span></td>
                <td className="max-w-56 px-3 py-2.5">
                  <Link href={`/leads/${r.id}`} className="font-medium text-primary underline-offset-4 hover:underline [overflow-wrap:anywhere]">{buyer(r)}</Link>
                  {r.contactName && r.companyName ? <span className="block break-words text-xs text-muted">{r.companyName}</span> : null}
                  {r.phone && (r.contactName || r.companyName) ? <span className="block text-xs tabular-nums">{formatPhone(r.phone)}</span> : null}
                  {r.email ? <span className="block break-all text-xs text-muted">{r.email}</span> : null}
                </td>
                <td className="max-w-48 px-3 py-2.5">{r.productText ?? <span className="text-muted">Not stated</span>}{r.productCategory ? <span className="block text-xs text-muted">{r.productCategory}</span> : null}</td>
                <td className="px-3 py-2.5"><SourceBadge source={r.source} channel={null} /><span className="mt-1 block"><CallState r={r} stacked /></span></td>
                <td className="px-3 py-2.5">{r.handledByName ?? <span className="text-muted">—</span>}</td>
                <td className="px-3 py-2.5"><ConvertedBadge c={r.converted} /></td>
                <td className="px-3 py-2.5 tabular-nums">{orderText(r) ?? <span className="text-muted">—</span>}</td>
                <td className="max-w-64 px-3 py-2.5"><span className="line-clamp-3 break-words" title={r.remark ?? undefined}>{r.remark ?? <span className="text-muted">—</span>}</span></td>
                <td className="px-3 py-2.5">
                  <div className="flex justify-end gap-1.5">
                    {r.phone ? <CallButton phone={r.phone} compact /> : null}
                    {canEdit ? <OutcomeButton o={r} team={team} compact /> : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <ul className="grid gap-2 lg:hidden" aria-label="Calls">
        {rows.map((r) => (
          <li key={r.id} className="rounded-lg border border-border bg-surface p-3 shadow-card">
            <div className="flex flex-wrap items-center gap-1.5">
              <SourceBadge source={r.source} channel={null} />
              <CallState r={r} />
              <span className="ml-auto text-xs text-muted" title={formatDateTime(r.receivedAt)}>{formatRelative(r.receivedAt)}</span>
            </div>
            <Link href={`/leads/${r.id}`} className="mt-1.5 block font-semibold text-primary underline-offset-4 hover:underline">{buyer(r)}</Link>
            <p className="text-sm text-muted">
              {[r.contactName ? r.companyName : null, r.productText ?? "Product not stated", r.productCategory].filter(Boolean).join(" · ")}
            </p>
            {r.phone && (r.contactName || r.companyName) ? <p className="text-sm tabular-nums">{formatPhone(r.phone)}</p> : null}
            <dl className="mt-2 grid grid-cols-[6.5rem_1fr] gap-x-2 gap-y-1 text-sm">
              <dt className="text-muted">Handled by</dt><dd>{r.handledByName ?? "—"}</dd>
              <dt className="text-muted">Converted?</dt><dd><ConvertedBadge c={r.converted} /></dd>
              <dt className="text-muted">Order</dt><dd className="tabular-nums">{orderText(r) ?? "—"}</dd>
              {r.remark ? <><dt className="text-muted">Remark</dt><dd className="break-words">{r.remark}</dd></> : null}
            </dl>
            <div className="mt-3 flex flex-wrap gap-2">
              {r.phone ? <CallButton phone={r.phone} /> : null}
              {canEdit ? <OutcomeButton o={r} team={team} /> : null}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
