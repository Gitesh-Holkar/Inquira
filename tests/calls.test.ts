/**
 * Call leads and the team's sheet on a lead (owner's request of 13 Dec 2026, ADR-036): phone calls from IndiaMART
 * (API type P, "Enquiry by Phone" emails) and TradeIndia ("Call from …", "Phone Inquiry" emails, the API) land in
 * the Calls tab with their details; the number that took an IndiaMART call names who handled it; "Handled by",
 * remark, converted and the order (kg × ₹/kg) are kept on the lead. People act as signed-in roles under RLS.
 * All buyer data is invented.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, getDb, withSystemTx } from "@/db/client";
import { auditLogs, memberships } from "@/modules/core/schema";
import { listMembers, listTeam, setMemberPhone } from "@/modules/core/members";
import { createProduct } from "@/modules/catalog/service";
import { leads, leadStatusChanges } from "@/modules/leads/schema";
import { getLead, listLeads, updateLeadOutcome, upsertLeadInternal } from "@/modules/leads/service";
import { ingestMessageInternal, recheckReviewQueueInternal } from "@/modules/email/service";
import { emailMessages } from "@/modules/email/schema";
import { normalizeIndiaMart } from "@/modules/sources/indiamart/normalize";
import { normalizeTradeIndia } from "@/modules/sources/tradeindia/normalize";
import type { Ctx } from "@/modules/core/types";
import { addMember, createUser, resetDb, setupOrgWithUser, systemCtx } from "./helpers/db";

let owner: Ctx;
let sales: Ctx;
let salesUserId: string;
let orgId: string;
let sys: Ctx;

const asCtx = (u: { id: string; email: string }, role: "sales" | "viewer"): Ctx => ({ orgId, actor: { kind: "human", userId: u.id, email: u.email, role } });
const memberId = async (userId: string) => (await getDb().select().from(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId))))[0]!.id;
const row = async (id: string) => (await getDb().select().from(leads).where(eq(leads.id, id)))[0]!;
const imCall = (over: Record<string, string> = {}) => normalizeIndiaMart({
  UNIQUE_QUERY_ID: "2700000001", QUERY_TYPE: "P", QUERY_TIME: "2026-12-12 11:00:00", SENDER_NAME: "Call Buyer", SENDER_MOBILE: "+91-9000001301",
  SENDER_EMAIL: "", SENDER_COMPANY: "Callers Foods", SENDER_CITY: "Pune", SENDER_STATE: "Maharashtra", SENDER_COUNTRY_ISO: "IN",
  QUERY_PRODUCT_NAME: "Sample Pea Protein", QUERY_MESSAGE: "", CALL_DURATION: "125", RECEIVER_MOBILE: "+91-9000001399", ...over,
})!;

beforeEach(async () => {
  await resetDb();
  const s = await setupOrgWithUser("owner");
  owner = s.ctx;
  orgId = s.org.id;
  sys = systemCtx(orgId);
  const u = await createUser();
  await addMember(orgId, u, "sales");
  sales = asCtx(u, "sales");
  salesUserId = u.id;
  await createProduct(owner, { name: "Sample Pea Protein", category: "Proteins", grades: ["Standard"] });
});
afterAll(closeDb);

describe("call leads", () => {
  it("an IndiaMART call keeps its duration and number, and the member with that work phone handled it", async () => {
    await setMemberPhone(owner, { memberId: await memberId(salesUserId), phone: "90000 01399" });
    const r = await withSystemTx((tx) => upsertLeadInternal(tx, sys, imCall()));
    expect(await row(r.leadId)).toMatchObject({ isCall: true, callDurationSeconds: 125, callReceiverPhone: "+919000001399", handledBy: salesUserId, channel: "indiamart_api_p" });
    // A missed call (0 s) was handled by nobody, even on a member's number.
    const missed = await withSystemTx((tx) => upsertLeadInternal(tx, sys, imCall({ UNIQUE_QUERY_ID: "2700000002", SENDER_MOBILE: "+91-9000001302", CALL_DURATION: "0" })));
    expect(await row(missed.leadId)).toMatchObject({ isCall: true, callDurationSeconds: 0, handledBy: null });
    // A number nobody has: the number is kept, "Handled by" stays empty for a person to fill.
    const other = await withSystemTx((tx) => upsertLeadInternal(tx, sys, imCall({ UNIQUE_QUERY_ID: "2700000003", SENDER_MOBILE: "+91-9000001303", RECEIVER_MOBILE: "9000001388" })));
    expect(await row(other.leadId)).toMatchObject({ callReceiverPhone: "+919000001388", handledBy: null });
    // A written enquiry is not a call.
    const written = await withSystemTx((tx) => upsertLeadInternal(tx, sys, imCall({ UNIQUE_QUERY_ID: "2700000004", QUERY_TYPE: "W", SENDER_MOBILE: "+91-9000001304" })));
    expect(await row(written.leadId)).toMatchObject({ isCall: false, callDurationSeconds: null, callReceiverPhone: null, handledBy: null });
  });

  it("the call email and the API copy of the same call are one lead with every call detail", async () => {
    await setMemberPhone(owner, { memberId: await memberId(salesUserId), phone: "+919000001399" });
    const res = await withSystemTx((tx) => ingestMessageInternal(tx, sys, {
      gmailMessageId: "call-email-1", gmailThreadId: "t-call-1", fromEmail: "buyershelp+enq@indiamart.com", fromName: "Call Buyer", toEmails: ["sales@seller.example"], ccEmails: [],
      subject: "Sample Pea Protein Enquiry by Phone on 12-DEC-2026 at 11:00 AM", snippet: "x", html: null, labelIds: ["INBOX"], headers: {}, receivedAt: new Date("2026-12-12T05:31:00Z"),
      text: "Hi Ravi Kumar ,\n\nI found your company on IndiaMART while searching for Sample Pea Protein. I need Sample Pea Protein .\n\nCall\n\nChat\n\nRegards,\n\nCall Buyer\n\nCallers Foods\n\nClick to call: +91-9000001301\n\nPune - 411001, Maharashtra, India\n",
    }, { ownAddresses: ["sales@seller.example"] }));
    expect(res.leadId).toBeTruthy();
    expect(await row(res.leadId!)).toMatchObject({ isCall: true, callDurationSeconds: null, handledBy: null });
    const api = await withSystemTx((tx) => upsertLeadInternal(tx, sys, imCall()));
    expect(api.leadId).toBe(res.leadId);
    expect(await row(res.leadId!)).toMatchObject({ isCall: true, callDurationSeconds: 125, callReceiverPhone: "+919000001399", handledBy: salesUserId });
  });

  it("TradeIndia: a call or a phone inquiry from the API is a call; TradeIndia's placeholder is not the buyer's name", () => {
    expect(normalizeTradeIndia({ rfi_id: "900000031", sender_name: "Phone Inquiry", message: "Buyer needs a Call Back Immediately at +919000001311.", product_name: "Sample Pea Protein" }))
      .toMatchObject({ isCall: true, contactName: null, phone: "+919000001311" });
    expect(normalizeTradeIndia({ rfi_id: "900000032", sender_name: "Test Buyer", sender_mobile: "+919000001312", inquiry_type: "Call", product_name: "Sample Pea Protein" }))
      .toMatchObject({ isCall: true, contactName: "Test Buyer" });
    expect(normalizeTradeIndia({ rfi_id: "900000033", sender_name: "Test Buyer", sender_mobile: "+919000001313", message: "Need 100 kg", inquiry_type: "Direct" })!.isCall).toBeUndefined();
  });

  it("the Calls tab lists calls only, replied or not, with who handled them, the category and converted", async () => {
    await setMemberPhone(owner, { memberId: await memberId(salesUserId), phone: "+919000001399" });
    const call = await withSystemTx((tx) => upsertLeadInternal(tx, sys, imCall()));
    await withSystemTx((tx) => upsertLeadInternal(tx, sys, imCall({ UNIQUE_QUERY_ID: "2700000009", QUERY_TYPE: "W", SENDER_MOBILE: "+91-9000001309" })));
    await getDb().update(leads).set({ repliedAt: new Date(), lastBuyerMessageAt: new Date(Date.now() - 60_000) }).where(eq(leads.id, call.leadId));
    const res = await listLeads(sales, { calls: true, international: "all" });
    expect(res.items.map((l) => l.id)).toEqual([call.leadId]);
    expect(res.items[0]).toMatchObject({ handledByName: expect.any(String), productCategory: "Proteins", converted: "open", orderValue: null });
    expect((await listLeads(sales, { replied: "no" })).items.map((l) => l.id)).not.toContain(call.leadId); // replied: not Pending
  });
});

describe("call emails already waiting in Review", () => {
  it("are read again with today's readers: a TradeIndia call becomes a call lead; what is still unreadable stays", async () => {
    const own = { ownAddresses: ["sales@seller.example"] };
    const base = { toEmails: ["sales@seller.example"], ccEmails: [], snippet: "x", html: null, labelIds: ["INBOX"], headers: {}, receivedAt: new Date("2026-11-02T10:48:06Z") };
    // An email stored before its reader existed: it waited in Review.
    await getDb().insert(emailMessages).values({
      orgId, gmailMessageId: "old-call", gmailThreadId: "t-old-call", fromEmail: "noreply@noreply.tradeindia.com", fromName: "Inquiry from +919000001401",
      toEmails: ["sales@seller.example"], ccEmails: [], subject: "Inquiry through tradeindia.com mobile website. Call from +919000001401",
      bodyText: "Dear Sir/Mam, There was a call from +919000001401 on 2026-11-02 via your listing hosted at tradeindia.com Product Name : Sample Pea Protein Product URL : https://www.tradeindia.com/products/x-0.html HERE ***Do not reply*** Thanks",
      labelIds: ["INBOX"], receivedAt: new Date("2026-11-02T10:48:06Z"), classification: "needs_review", classificationReason: "Unrecognised portal format", classifiedBy: "system", createdBy: "system:test",
    });
    await withSystemTx(async (tx) => {
      await ingestMessageInternal(tx, sys, { ...base, gmailMessageId: "odd-portal", gmailThreadId: "t-odd", fromEmail: "inquiry.paid@rfis.tradeindia.com", fromName: "Tradeindia",
        subject: "New inquiry format we do not know", text: "Something unusual from TradeIndia with no buyer." }, own);
      await ingestMessageInternal(tx, sys, { ...base, gmailMessageId: "direct", gmailThreadId: "t-direct", fromEmail: "someone@buyer.example", fromName: "Someone",
        subject: "Question", text: "Do you sell machines?" }, own);
    });
    const r = await withSystemTx((tx) => recheckReviewQueueInternal(tx, sys));
    expect(r).toMatchObject({ checked: 2, filed: 1, leads: 1 }); // the direct email is not a portal email
    const [mail] = await getDb().select().from(emailMessages).where(eq(emailMessages.gmailMessageId, "old-call"));
    expect(mail).toMatchObject({ classification: "inquiry", parserFormat: "tradeindia.call" });
    const lead = await row(mail!.leadId!);
    expect(lead).toMatchObject({ isCall: true, phone: "+919000001401", source: "tradeindia" });
    const [odd] = await getDb().select().from(emailMessages).where(eq(emailMessages.gmailMessageId, "odd-portal"));
    expect(odd!.classification).toBe("needs_review");
    // Nothing left to do: a second pass changes nothing.
    expect(await withSystemTx((tx) => recheckReviewQueueInternal(tx, sys))).toMatchObject({ filed: 0, leads: 0 });
  });
});

describe("the team's sheet on a lead (outcome)", () => {
  it("sales record who handled it, a remark, converted and the order; the value is kg × rate; it is audited", async () => {
    const { leadId } = await withSystemTx((tx) => upsertLeadInternal(tx, sys, imCall()));
    await updateLeadOutcome(sales, { leadId, handledBy: salesUserId, remark: "Wants COA first. Rate quoted 350/kg.", converted: "yes", orderVolumeKg: 100, orderRatePerKg: 350 });
    const { lead } = await getLead(sales, { leadId });
    expect(lead).toMatchObject({ handledBy: salesUserId, remark: "Wants COA first. Rate quoted 350/kg.", status: "won", converted: "yes", orderValue: 35000 });
    expect(Number(lead.orderVolumeKg)).toBe(100);
    expect(lead.handledByName).toBeTruthy();
    const changes = await getDb().select().from(leadStatusChanges).where(eq(leadStatusChanges.leadId, leadId));
    expect(changes.map((c) => c.toStatus)).toContain("won");
    expect(await getDb().select().from(auditLogs).where(and(eq(auditLogs.entityId, leadId), eq(auditLogs.action, "lead.outcome")))).toHaveLength(1);
    // "Not yet" moves a won lead back to Contacted; "No" marks it Lost; clearing works.
    await updateLeadOutcome(sales, { leadId, handledBy: null, remark: "", converted: "open", orderVolumeKg: null, orderRatePerKg: null });
    expect(await row(leadId)).toMatchObject({ status: "contacted", handledBy: null, remark: null, orderVolumeKg: null, orderRatePerKg: null });
    await updateLeadOutcome(sales, { leadId, handledBy: null, remark: null, converted: "no", orderVolumeKg: null, orderRatePerKg: null });
    expect((await row(leadId)).status).toBe("lost");
    // Saving again with nothing changed writes nothing.
    const before = (await getDb().select().from(auditLogs).where(eq(auditLogs.entityId, leadId))).length;
    await updateLeadOutcome(sales, { leadId, handledBy: null, remark: null, converted: "no", orderVolumeKg: null, orderRatePerKg: null });
    expect((await getDb().select().from(auditLogs).where(eq(auditLogs.entityId, leadId))).length).toBe(before);
  });

  it("only the team can be 'Handled by'; a viewer cannot change it; bad numbers are refused", async () => {
    const { leadId } = await withSystemTx((tx) => upsertLeadInternal(tx, sys, imCall()));
    const stranger = await createUser();
    await expect(updateLeadOutcome(sales, { leadId, handledBy: stranger.id, remark: null, converted: "open", orderVolumeKg: null, orderRatePerKg: null })).rejects.toMatchObject({ code: "VALIDATION" });
    const v = await createUser();
    await addMember(orgId, v, "viewer");
    await expect(updateLeadOutcome(asCtx(v, "viewer"), { leadId, handledBy: null, remark: "x", converted: "open", orderVolumeKg: null, orderRatePerKg: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(updateLeadOutcome(sales, { leadId, handledBy: null, remark: null, converted: "open", orderVolumeKg: -5, orderRatePerKg: null })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("members' work phones: owners set them, numbers are checked and not shared; sales see the team but not the phones", async () => {
    const id = await memberId(salesUserId);
    await expect(setMemberPhone(owner, { memberId: id, phone: "not a phone" })).rejects.toMatchObject({ code: "VALIDATION" });
    await setMemberPhone(owner, { memberId: id, phone: "098765 43210" });
    expect((await listMembers(owner, {})).find((m) => m.id === id)!.phone).toBe("+919876543210");
    const ownerMember = await memberId((owner.actor as { userId: string }).userId);
    await expect(setMemberPhone(owner, { memberId: ownerMember, phone: "+91 98765 43210" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(setMemberPhone(sales, { memberId: id, phone: "" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await setMemberPhone(owner, { memberId: id, phone: "" });
    expect((await listMembers(owner, {})).find((m) => m.id === id)!.phone).toBeNull();
    const team = await listTeam(sales, {});
    expect(team.map((t) => t.userId).sort()).toEqual([salesUserId, (owner.actor as { userId: string }).userId].sort());
    expect(Object.keys(team[0]!)).toEqual(["userId", "name"]);
  });
});
