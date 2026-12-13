"use server";
import { revalidatePath } from "next/cache";
import { recordWhatsAppSent } from "@/modules/outbound/service";
import { requireSession } from "@/lib/auth";
import { runAction } from "@/lib/actions";
import { addLeadNote, deleteLeads, markLeadsNotReplied, markLeadsReplied, removeLeadNote, createManualLead, deleteLead, updateLead, updateLeadOutcome, updateLeadStatus } from "@/modules/leads/service";
import { createQuoteDraft, whatsappForLead } from "@/modules/quotes/service";
import type { LeadStatus } from "@/modules/leads/types";
import type { DocumentType } from "@/modules/documents/types";

export async function setStatusAction(leadId: string, status: LeadStatus, reason?: string) {
  const s = await requireSession();
  const r = await runAction(() => updateLeadStatus(s.ctx, { leadId, status, reason: reason || undefined }), "Status updated");
  revalidatePath("/leads");
  revalidatePath(`/leads/${leadId}`);
  return r.ok ? { ok: true as const, message: r.message } : r;
}

export async function addNoteAction(leadId: string, body: string) {
  const s = await requireSession();
  const r = await runAction(() => addLeadNote(s.ctx, { leadId, body }), "Note added");
  revalidatePath(`/leads/${leadId}`);
  return r.ok ? { ok: true as const, message: r.message } : r;
}

/** Lead page → a note → Remove (its author, or someone who may delete leads). */
export async function removeNoteAction(noteId: string) {
  const s = await requireSession("notes.write");
  const r = await runAction(() => removeLeadNote(s.ctx, { noteId }), "Note removed");
  if (r.ok) revalidatePath(`/leads/${r.data.leadId}`);
  return r.ok ? { ok: true as const } : r;
}

export async function quoteAction(leadId: string, gradeIds?: string[], attach?: DocumentType[]) {
  const s = await requireSession();
  const r = await runAction(() => createQuoteDraft(s.ctx, { leadId, gradeIds: gradeIds?.length ? gradeIds : undefined, attach: attach?.length ? attach : undefined }));
  revalidatePath(`/leads/${leadId}`);
  revalidatePath("/leads");
  if (!r.ok) return r;
  return { ok: true as const, draftUrl: r.data.draftUrl, warning: r.data.warning, status: r.data.quotation.status, attached: r.data.attached };
}

export async function whatsappTextAction(leadId: string) {
  const s = await requireSession();
  return runAction(() => whatsappForLead(s.ctx, { leadId }));
}

export async function updateLeadAction(leadId: string, fields: Record<string, string | boolean | null>, quantityKg?: number | null) {
  const s = await requireSession();
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) clean[k] = v === "" ? null : v;
  if (quantityKg !== undefined) clean.quantityKg = quantityKg;
  const r = await runAction(() => updateLead(s.ctx, { leadId, fields: clean }), "Lead saved");
  revalidatePath(`/leads/${leadId}`);
  return r.ok ? { ok: true as const, message: r.message } : r;
}

export async function createLeadAction(fields: Record<string, string>) {
  const s = await requireSession();
  const r = await runAction(() => createManualLead(s.ctx, fields as never), "Lead created");
  revalidatePath("/leads");
  return r.ok ? { ok: true as const, leadId: r.data.leadId } : r;
}

/** Removes a lead from every list (owners and admins). The row and its history are kept, marked deleted. */
export async function deleteLeadAction(leadId: string) {
  const s = await requireSession("leads.delete");
  const r = await runAction(() => deleteLead(s.ctx, { leadId }), "Lead deleted");
  revalidatePath("/leads");
  revalidatePath("/");
  return r.ok ? { ok: true as const, message: r.message } : r;
}

/** Leads list (one or many) and the lead page: the team answered outside Inquira. */
export async function markRepliedAction(leadIds: string[]) {
  const s = await requireSession("leads.update_status");
  const r = await runAction(() => markLeadsReplied(s.ctx, { leadIds }));
  revalidatePath("/leads", "layout");
  return r.ok ? { ok: true as const, data: { count: r.data.count } } : r;
}

/** Undo "Mark as replied". */
export async function markNotRepliedAction(leadIds: string[]) {
  const s = await requireSession("leads.update_status");
  const r = await runAction(() => markLeadsNotReplied(s.ctx, { leadIds }));
  revalidatePath("/leads", "layout");
  return r.ok ? { ok: true as const, data: { count: r.data.count } } : r;
}

/** Leads list → select → Delete. */
export async function deleteLeadsAction(leadIds: string[]) {
  const s = await requireSession("leads.delete");
  const r = await runAction(() => deleteLeads(s.ctx, { leadIds }));
  revalidatePath("/leads", "layout");
  return r.ok ? { ok: true as const, data: { count: r.data.count } } : r;
}

/** WhatsApp button (Leads list, lead page): opening WhatsApp counts as sent. */
export async function whatsappSentAction(leadId: string, text: string) {
  const s = await requireSession("quotes.create");
  const r = await runAction(() => recordWhatsAppSent(s.ctx, { leadId, text }));
  revalidatePath("/leads", "layout");
  revalidatePath("/outbox");
  return r.ok ? { ok: true as const } : r;
}

/**
 * Lead page and Calls tab → Outcome: who handled it, converted, the order and a remark. The form sends text; empty
 * numbers are "not known". A number that is not a number is refused here with the field named.
 */
export async function updateOutcomeAction(input: { leadId: string; handledBy: string; remark: string; converted: "yes" | "no" | "open"; orderVolumeKg: string; orderRatePerKg: string }) {
  const s = await requireSession("leads.edit");
  const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/,/g, "").trim()));
  const volume = num(input.orderVolumeKg);
  const rate = num(input.orderRatePerKg);
  const bad: Record<string, string[]> = {};
  if (volume !== null && !Number.isFinite(volume)) bad.orderVolumeKg = ["Enter kilograms as a number, for example 500"];
  if (rate !== null && !Number.isFinite(rate)) bad.orderRatePerKg = ["Enter ₹ per kg as a number, for example 350"];
  if (Object.keys(bad).length) return { ok: false as const, error: "Check the highlighted fields", fieldErrors: bad };
  const r = await runAction(() => updateLeadOutcome(s.ctx, {
    leadId: input.leadId, handledBy: input.handledBy || null, remark: input.remark, converted: input.converted, orderVolumeKg: volume, orderRatePerKg: rate,
  }), "Saved");
  revalidatePath("/leads");
  revalidatePath(`/leads/${input.leadId}`);
  return r.ok ? { ok: true as const } : r;
}
