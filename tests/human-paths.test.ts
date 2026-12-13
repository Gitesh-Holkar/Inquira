/**
 * Every service called the way the web app calls it: as a signed-in person, under RLS (role
 * `authenticated`). Most other tests use system/MCP contexts, which bypass RLS; these catch
 * services that work in tests but fail for real users.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, getDb, withSystemTx } from "@/db/client";
import { auditLogs, integrations, jobs, organizations } from "@/modules/core/schema";
import { emailMessages } from "@/modules/email/schema";
import { getIntegrationInternal, getOrgSettings, listAudit, renameOrganization, listIntegrations, listSyncRuns, readSecretsInternal, updateIntegrationInternal, writeSecretsInternal } from "@/modules/core/service";
import { disconnectGmail, saveGmailClient, startGmailConnect, syncGmail } from "@/modules/sources/gmail/service";
import { disconnectTradeIndia, saveTradeIndiaCredentials, syncTradeIndia } from "@/modules/sources/tradeindia/service";
import { tick } from "@/modules/sources/jobs";
import { getDashboard } from "@/modules/dashboard/service";
import { addLeadNote, createManualLead, deleteLead, getLead, listLeads, removeLeadNote, updateLead, updateLeadOutcome, updateLeadStatus } from "@/modules/leads/service";
import { listMembers, listTeam, setMemberPhone } from "@/modules/core/members";
import { createProduct, getCurrentRates, listProducts } from "@/modules/catalog/service";
import { createOutboundRule, getOutboundSettings } from "@/modules/outbound/service";
import { planPriceListImport } from "@/modules/catalog/price-list-service";
import { listTemplates } from "@/modules/templates/service";
import { getBuyleadRules, getBuyleadSummary, listBuyleadDecisions, logBuyleadDecision, updateBuyleadRules } from "@/modules/buyleads/service";
import { createClassificationRule, getReconciliation, ingestMessageInternal, listClassificationRules, listEmailsNeedingReview, moveClassificationRule, submitEmailClassification } from "@/modules/email/service";
import { listMcpTokens } from "@/modules/mcp/service";
import { buildMime, formatAddress } from "@/modules/quotes/mime";
import { fakeGoogle, fixture, toGmailMessage } from "./helpers/fake-google";
import { addMember, createUser, mcpCtx, resetDb, setupOrgWithUser, systemCtx } from "./helpers/db";
import type { Ctx, Role } from "@/modules/core/types";

const human = (orgId: string, user: { id: string; email: string }, role: Role): Ctx => ({ orgId, actor: { kind: "human", userId: user.id, email: user.email, role } });

describe("signed-in users (RLS) can use every screen", () => {
  beforeEach(resetDb);
  afterAll(closeDb);

  it("an owner can save Gmail + TradeIndia credentials, start Connect Gmail and disconnect", async () => {
    const { org, ctx } = await setupOrgWithUser("owner");
    const g = await saveGmailClient(ctx, { clientId: "1234-abc.apps.googleusercontent.com", clientSecret: "GOCSPX-secret-123" });
    expect(g.redirectUri).toBe("http://localhost:3000/api/integrations/gmail/callback");
    const { url } = await startGmailConnect(ctx, {});
    const u = new URL(url);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("scope")).toContain("gmail.compose");
    expect(u.searchParams.get("state")).toMatch(new RegExp(`^${org.id}\\.`));

    await saveTradeIndiaCredentials(ctx, { userId: "u1", profileId: "p1", key: "key-12345678" });
    const secrets = await withSystemTx(async (tx) => readSecretsInternal<Record<string, string>>(tx, (await getIntegrationInternal(tx, org.id, "tradeindia")).id));
    expect(secrets).toMatchObject({ userId: "u1", profileId: "p1", key: "key-12345678" });

    await disconnectGmail(ctx, {});
    const [gm] = await getDb().select().from(integrations).where(and(eq(integrations.orgId, org.id), eq(integrations.provider, "gmail")));
    expect(gm!.status).toBe("configured");

    // Audit rows name the person, never the secret values.
    const audits = await getDb().select().from(auditLogs).where(eq(auditLogs.orgId, org.id));
    const secretAudit = audits.find((a) => a.action === "integration.secrets_update");
    expect(secretAudit?.actor).toBe(`human:${(ctx.actor as { userId: string }).userId}`);
    expect(JSON.stringify(audits)).not.toContain("GOCSPX-secret-123");
    expect(JSON.stringify(audits)).not.toContain("key-12345678");
  });

  it("sales and viewers cannot manage integrations", async () => {
    const { org } = await setupOrgWithUser("owner");
    for (const role of ["sales", "viewer"] as const) {
      const u = await createUser();
      await addMember(org.id, u, role);
      await expect(saveGmailClient(human(org.id, u, role), { clientId: "1-a.apps.googleusercontent.com", clientSecret: "secret-123456" })).rejects.toThrow(/Not allowed/);
      await expect(saveTradeIndiaCredentials(human(org.id, u, role), { userId: "u", profileId: "p", key: "key-12345678" })).rejects.toThrow(/Not allowed/);
    }
  });

  it("every read screen loads for owner, sales and viewer", async () => {
    const { org, ctx: owner } = await setupOrgWithUser("owner");
    // What the seed creates, so the read paths never need to insert.
    await withSystemTx(async (tx) => {
      await getIntegrationInternal(tx, org.id, "gmail");
      await getIntegrationInternal(tx, org.id, "tradeindia");
    });
    await getBuyleadRules(owner, {});
    for (const role of ["owner", "sales", "viewer"] as const) {
      const u = await createUser();
      await addMember(org.id, u, role);
      const ctx = human(org.id, u, role);
      await expect(Promise.all([
        listIntegrations(ctx, {}), getReconciliation(ctx, {}), getDashboard(ctx, {}), listLeads(ctx, {}), listProducts(ctx, {}),
        getCurrentRates(ctx, {}), listTemplates(ctx, {}), getBuyleadRules(ctx, {}), getBuyleadSummary(ctx, {}), listBuyleadDecisions(ctx, {}),
        listClassificationRules(ctx, {}), listEmailsNeedingReview(ctx, {}), listSyncRuns(ctx, {}), getOrgSettings(ctx, {}), listAudit(ctx, {}),
        planPriceListImport(ctx, { text: "Sample Item - 10 Rs/Kg" }), // writes are covered in tests/price-list-import.test.ts
      ])).resolves.toBeTruthy();
    }
    await expect(listMcpTokens(owner, {})).resolves.toEqual([]);
    // QA and Accounts open every page in their menu (Accounts has no Settings).
    for (const role of ["qa", "accounts"] as const) {
      const u = await createUser();
      await addMember(org.id, u, role);
      const ctx = human(org.id, u, role);
      await expect(Promise.all([
        getReconciliation(ctx, {}), getDashboard(ctx, {}), listLeads(ctx, {}), listProducts(ctx, {}), getCurrentRates(ctx, {}), listTemplates(ctx, {}),
        getBuyleadSummary(ctx, {}), listBuyleadDecisions(ctx, {}), listEmailsNeedingReview(ctx, {}), getOrgSettings(ctx, {}), listAudit(ctx, {}),
      ])).resolves.toBeTruthy();
      if (role === "qa") await expect(Promise.all([listIntegrations(ctx, {}), listSyncRuns(ctx, {}), listClassificationRules(ctx, {})])).resolves.toBeTruthy();
      else await expect(listIntegrations(ctx, {})).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("sales can work leads and the review queue; viewers cannot write", async () => {
    const { org } = await setupOrgWithUser("owner");
    const s = await createUser();
    await addMember(org.id, s, "sales");
    const sales = human(org.id, s, "sales");
    const { leadId } = await createManualLead(sales, { contactName: "Asha", phone: "98765 43210", productText: "Pea protein" });
    await addLeadNote(sales, { leadId, body: "Called" });
    await updateLeadStatus(sales, { leadId, status: "contacted" });

    await withSystemTx((tx) => ingestMessageInternal(tx, systemCtx(org.id), {
      gmailMessageId: "m-review", gmailThreadId: "t-review", fromEmail: "buyer@foods.example", fromName: "Buyer", toEmails: ["sales@seller.example"], ccEmails: [],
      subject: "Requirement", snippet: null, text: "Please quote 500 kg of pea protein isolate.", html: null, labelIds: ["INBOX"], headers: {}, receivedAt: new Date(),
    }, { ownAddresses: ["sales@seller.example"] }));
    const [email] = await getDb().select().from(emailMessages);
    expect(email!.classification).toBe("needs_review");
    const r = await submitEmailClassification(sales, { emailId: email!.id, classification: "inquiry", confidence: "high", reason: "Reviewed" });
    expect(r.leadId).toBeTruthy();

    // The Calls tab and the team's sheet on a lead (13 Dec 2026): the list, the team, the outcome.
    expect((await listLeads(sales, { calls: true })).items).toEqual([]);
    const team = await listTeam(sales, {});
    await updateLeadOutcome(sales, { leadId, handledBy: s.id, remark: "Asked for COA", converted: "yes", orderVolumeKg: 50, orderRatePerKg: 320.5 });
    expect((await getLead(sales, { leadId })).lead).toMatchObject({ handledBy: s.id, status: "won", orderValue: 16025 });
    expect(team.some((t) => t.userId === s.id)).toBe(true);

    const v = await createUser();
    await addMember(org.id, v, "viewer");
    await expect(addLeadNote(human(org.id, v, "viewer"), { leadId, body: "x" })).rejects.toThrow(/Not allowed/);
  });

  it("an owner sets a member's work phone (for calls); it shows on the members list", async () => {
    const { org, ctx } = await setupOrgWithUser("owner");
    const s = await createUser();
    await addMember(org.id, s, "sales");
    const m = (await listMembers(ctx, {})).find((x) => x.userId === s.id)!;
    await setMemberPhone(ctx, { memberId: m.id, phone: "90000 01399" });
    expect((await listMembers(ctx, {})).find((x) => x.userId === s.id)!.phone).toBe("+919000001399");
  });
});

describe("settings that were missing (audit of 23 Nov 2026)", () => {
  beforeEach(resetDb);

  it("only an owner renames the company; it is audited", async () => {
    const { org, ctx } = await setupOrgWithUser("owner");
    const admin = await createUser();
    await addMember(org.id, admin, "admin");
    await expect(renameOrganization(human(org.id, admin, "admin"), { name: "Other Name" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await renameOrganization(ctx, { name: "Renamed Foods Pvt. Ltd." });
    const [o] = await getDb().select().from(organizations).where(eq(organizations.id, org.id));
    expect(o).toMatchObject({ name: "Renamed Foods Pvt. Ltd.", slug: org.slug });
    expect((await getOrgSettings(ctx, {})).orgName).toBe("Renamed Foods Pvt. Ltd.");
    expect((await getDb().select().from(auditLogs).where(eq(auditLogs.action, "org.rename")))).toHaveLength(1);
    await expect(renameOrganization(ctx, { name: " " })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("an owner disconnects TradeIndia: credentials are gone and the sync stops", async () => {
    const { org, ctx } = await setupOrgWithUser("owner");
    await saveTradeIndiaCredentials(ctx, { userId: "u1", profileId: "p1", key: "key-12345678" });
    await disconnectTradeIndia(ctx, {});
    const [ti] = await getDb().select().from(integrations).where(and(eq(integrations.orgId, org.id), eq(integrations.provider, "tradeindia")));
    expect(ti).toMatchObject({ status: "not_connected" });
    expect(ti!.config).not.toHaveProperty("userId");
    const secrets = await withSystemTx(async (tx) => readSecretsInternal<Record<string, string>>(tx, ti!.id));
    expect(secrets ?? {}).toEqual({});
    expect(await syncTradeIndia(systemCtx(org.id))).toMatchObject({ skipped: "not configured" });
  });

  it("a note is removed by its author or by someone who may delete leads; another sales member cannot; the text stays in the audit", async () => {
    const { org, ctx } = await setupOrgWithUser("owner");
    const lead = await createManualLead(ctx, { contactName: "Test Buyer", phone: "+919000000909", productText: "Sample Protein" });
    const [a, b] = [await createUser(), await createUser()];
    await addMember(org.id, a, "sales");
    await addMember(org.id, b, "sales");
    const note = await addLeadNote(human(org.id, a, "sales"), { leadId: lead.leadId, body: "Called, wrong number" });
    await expect(removeLeadNote(human(org.id, b, "sales"), { noteId: note.id })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await removeLeadNote(human(org.id, a, "sales"), { noteId: note.id });
    expect((await getLead(ctx, { leadId: lead.leadId })).notes).toHaveLength(0);
    const other = await addLeadNote(human(org.id, b, "sales"), { leadId: lead.leadId, body: "Sent COA" });
    await removeLeadNote(ctx, { noteId: other.id }); // the owner may delete leads
    const [audit] = await getDb().select().from(auditLogs).where(and(eq(auditLogs.orgId, org.id), eq(auditLogs.action, "lead.note_remove")));
    expect(audit!.changes).toMatchObject({ body: "Called, wrong number" });
  });

  it("an admin adds a team hold rule directly (not only from Don't send)", async () => {
    const { org } = await setupOrgWithUser("owner");
    const admin = await createUser();
    await addMember(org.id, admin, "admin");
    await createOutboundRule(human(org.id, admin, "admin"), { matchType: "buyer_domain", pattern: "distributor.example", note: "Existing distributor" });
    expect((await getOutboundSettings(human(org.id, admin, "admin"), {})).rules).toMatchObject([{ matchType: "buyer_domain", pattern: "distributor.example" }]);
  });
});

describe("lead fixes", () => {
  beforeEach(resetDb);
  afterAll(closeDb);

  it("an owner can delete a lead (spam, tests); it leaves every list and is audited; sales cannot", async () => {
    const { org, ctx: owner, user } = await setupOrgWithUser("owner");
    const s = await createUser();
    await addMember(org.id, s, "sales");
    const { leadId } = await createManualLead(owner, { contactName: "Test Buyer", phone: "+919000000321", productText: "Test product" });
    await expect(deleteLead(human(org.id, s, "sales"), { leadId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await deleteLead(owner, { leadId });
    expect((await listLeads(owner, {})).items).toHaveLength(0);
    await expect(getLead(owner, { leadId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await getDashboard(owner, {})).newTodayTotal).toBe(0);
    const [a] = await getDb().select().from(auditLogs).where(and(eq(auditLogs.orgId, org.id), eq(auditLogs.action, "lead.delete")));
    expect(a).toMatchObject({ actor: `human:${user.id}`, entityId: leadId });
  });

  it("rejects an invalid phone on a manual lead instead of silently dropping it", async () => {
    const { ctx } = await setupOrgWithUser("sales");
    await expect(createManualLead(ctx, { contactName: "Asha", phone: "12" })).rejects.toThrow(/phone number/);
  });

  it("finds a +91 lead when searching the number with spaces or a leading 0", async () => {
    const { ctx } = await setupOrgWithUser("sales");
    await createManualLead(ctx, { contactName: "Asha", phone: "+91 98765 43210" });
    for (const q of ["98765 43210", "098765-43210", "+91 98765 43210"]) expect((await listLeads(ctx, { q })).total).toBe(1);
  });

  it("can't link a lead to another organisation's product", async () => {
    const a = await setupOrgWithUser("admin");
    const b = await setupOrgWithUser("admin");
    const { product } = await createProduct(b.ctx, { name: "Other Org Product" });
    const { leadId } = await createManualLead(a.ctx, { contactName: "Asha" });
    await expect(updateLead(a.ctx, { leadId, fields: { productId: product.id } })).rejects.toThrow(/Product not found/);
  });
});

describe("rules, buy leads and audit", () => {
  beforeEach(resetDb);
  afterAll(closeDb);

  it("audits emails cleared from the review queue by a new ignore rule", async () => {
    const { org, ctx } = await setupOrgWithUser("admin");
    await withSystemTx((tx) => ingestMessageInternal(tx, systemCtx(org.id), {
      gmailMessageId: "m1", gmailThreadId: "t1", fromEmail: "ads@vendor.example", fromName: null, toEmails: [], ccEmails: [],
      subject: "Packaging offer", snippet: null, text: "We supply pouches for protein powder.", html: null, labelIds: ["INBOX"], headers: {}, receivedAt: new Date(),
    }, { ownAddresses: [] }));
    const r = await createClassificationRule(ctx, { name: "Vendor", matchType: "sender_domain", pattern: "vendor.example", action: "ignore", applyToReviewQueue: true });
    expect(r.applied).toBe(1);
    const rows = await getDb().select().from(auditLogs).where(eq(auditLogs.action, "rule.apply_to_review_queue"));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.changes).toMatchObject({ ignored: 1 });
  });

  it("email rules are checked top to bottom; moving a rule changes which one decides; sales cannot move rules", async () => {
    const { org, ctx } = await setupOrgWithUser("admin");
    const ignore = await createClassificationRule(ctx, { name: "Vendor", matchType: "sender_domain", pattern: "vendor.example", action: "ignore" });
    const enquiry = await createClassificationRule(ctx, { name: "Price", matchType: "subject_contains", pattern: "price", action: "needs_review" });
    expect((await listClassificationRules(ctx, {})).map((r) => r.id)).toEqual([ignore.rule.id, enquiry.rule.id]); // a new rule goes last
    const mail = (id: string) => withSystemTx((tx) => ingestMessageInternal(tx, systemCtx(org.id), {
      gmailMessageId: id, gmailThreadId: `t-${id}`, fromEmail: "sales@vendor.example", fromName: "Vendor", toEmails: ["sales@seller.example"], ccEmails: [],
      subject: "Price list for packaging", snippet: "x", text: "Our new price list", html: null, labelIds: ["INBOX"], headers: {}, receivedAt: new Date(),
    }, { ownAddresses: ["sales@seller.example"] }));
    expect((await mail("m-1")).classification).toBe("ignored");
    await moveClassificationRule(ctx, { id: enquiry.rule.id, direction: "up" });
    expect((await listClassificationRules(ctx, {})).map((r) => r.id)).toEqual([enquiry.rule.id, ignore.rule.id]);
    expect((await mail("m-2")).classification).toBe("needs_review");
    expect(await moveClassificationRule(ctx, { id: enquiry.rule.id, direction: "up" })).toEqual({ moved: false }); // already first
    const sales = await createUser();
    await addMember(org.id, sales, "sales");
    await expect(moveClassificationRule(human(org.id, sales, "sales"), { id: ignore.rule.id, direction: "up" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("Buy Leads are suggestions only: the daily limit counts suggestions, and nothing can be logged as bought (ADR-020)", async () => {
    const { org, ctx } = await setupOrgWithUser("admin");
    await updateBuyleadRules(ctx, { productTerms: [], excludedTerms: [], allowedCountries: ["India"], allowedStates: [], excludedStates: [], minQuantityKg: null, maxQuantityKg: null, dailyCap: 1 });
    const first = await logBuyleadDecision(ctx, { lead_title: "Pea protein 1 ton", decision: "would_contact", reason: "match" });
    expect(first).toMatchObject({ remaining_today: 0, over_cap: false });
    const second = await logBuyleadDecision(ctx, { lead_title: "Pea protein 2 ton", decision: "would_contact", reason: "match" });
    expect(second.over_cap).toBe(true);
    // No actor, human or assistant, can record that software bought a Buy Lead.
    for (const actor of [ctx, mcpCtx(org.id), systemCtx(org.id)]) {
      await expect(logBuyleadDecision(actor, { lead_title: "Clicked anyway", decision: "contacted" as never, reason: "match" })).rejects.toMatchObject({ code: "VALIDATION" });
    }
    const decisions = await listBuyleadDecisions(ctx, {});
    expect(decisions.map((d) => d.decision)).toEqual(["would_contact", "would_contact"]);
    expect(await getBuyleadSummary(ctx, {})).toMatchObject({ mode: "suggest_only", would_contact: 2, contacted: 0, remaining_today: 0 });
  });
});

describe("Gmail sync robustness", () => {
  beforeEach(resetDb);
  afterAll(closeDb);

  async function connected(orgId: string) {
    await withSystemTx(async (tx) => {
      const integ = await getIntegrationInternal(tx, orgId, "gmail");
      await writeSecretsInternal(tx, systemCtx(orgId), integ, { clientId: "x.apps.googleusercontent.com", clientSecret: "secret-123456", refreshToken: "rt" });
      await updateIntegrationInternal(tx, systemCtx(orgId), integ.id, { status: "connected", accountEmail: "sales@seller.example", config: { ownAddresses: ["sales@seller.example"] } });
    });
  }

  it("doesn't download messages it already stored", async () => {
    const { org } = await setupOrgWithUser();
    await connected(org.id);
    const g = fakeGoogle({ messages: [toGmailMessage(fixture("tradeindia-inquiry")), toGmailMessage(fixture("ignored-newsletter"))] });
    await syncGmail(systemCtx(org.id), { fetchImpl: g.fetch });
    // Force a date-based resync (as after an expired history id): same two messages are listed again.
    await withSystemTx(async (tx) => updateIntegrationInternal(tx, systemCtx(org.id), (await getIntegrationInternal(tx, org.id, "gmail")).id, { cursor: {} }));
    const before = g.calls.length;
    const second = await syncGmail(systemCtx(org.id), { fetchImpl: g.fetch });
    expect(second).toMatchObject({ fetched: 0, duplicates: 2, errors: 0 });
    expect(g.calls.slice(before).filter((c) => /\/messages\/[^?]+\?format=full/.test(c.url))).toHaveLength(0);
  });

  it("drops a message deleted in Gmail instead of retrying it forever", async () => {
    const { org } = await setupOrgWithUser();
    await connected(org.id);
    const g = fakeGoogle({ messages: [toGmailMessage(fixture("tradeindia-inquiry"))] });
    const listing = g.fetch;
    // Listed, but gone by the time it is fetched.
    g.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/messages?")) return new Response(JSON.stringify({ messages: [{ id: "gone-1", threadId: "t" }, { id: "tradeindia-inquiry", threadId: "t2" }] }), { status: 200 });
      return listing(input, init);
    }) as typeof fetch;
    const r = await syncGmail(systemCtx(org.id), { fetchImpl: g.fetch });
    expect(r).toMatchObject({ fetched: 1, errors: 0 });
    const [integ] = await getDb().select().from(integrations).where(and(eq(integrations.orgId, org.id), eq(integrations.provider, "gmail")));
    expect((integ!.cursor as { backlog?: string[] }).backlog).toEqual([]);
  });

  it("stops at the time budget and keeps the rest for the next run", async () => {
    const { org } = await setupOrgWithUser();
    await connected(org.id);
    const ids = ["tradeindia-inquiry", "ignored-newsletter", "indiamart-enquiry-by-phone"];
    const g = fakeGoogle({ messages: ids.map((i) => toGmailMessage(fixture(i))) });
    const r = await syncGmail(systemCtx(org.id), { fetchImpl: g.fetch, timeBudgetMs: -1 });
    expect(r.fetched).toBe(0);
    const [integ] = await getDb().select().from(integrations).where(and(eq(integrations.orgId, org.id), eq(integrations.provider, "gmail")));
    expect(new Set((integ!.cursor as { backlog?: string[] }).backlog)).toEqual(new Set(ids));
  });

  it("cron tick leaves jobs queued (not locked) when its start budget is used up", async () => {
    const { org } = await setupOrgWithUser();
    const r = await tick({ startBudgetMs: -1 });
    expect(r.processed).toBe(0);
    const rows = await getDb().select().from(jobs).where(eq(jobs.orgId, org.id));
    expect(rows.map((j) => j.type).sort()).toEqual(["ai.work", "backup.nightly", "email.recheck", "gmail.sync", "indiamart.sync", "leads.cleanup", "leads.rescore", "outbound.plan", "outbound.send", "report.daily", "tradeindia.sync"]);
    expect(rows.every((j) => j.status === "queued")).toBe(true);
  });
});

describe("quote email headers", () => {
  it("quotes or encodes the sender name and strips line breaks from header values", () => {
    expect(formatAddress("sales@seller.example", "Seller Foods, Pune")).toBe(`"Seller Foods, Pune" <sales@seller.example>`);
    expect(formatAddress("sales@seller.example", "सेलर फूड्स")).toMatch(/^=\?UTF-8\?B\?.+\?= <sales@seller.example>$/);
    const mime = buildMime({ from: null, to: "buyer@example.com", subject: "Re: Hi\r\nBcc: evil@example.com", text: "x", html: "x", inReplyTo: "<a@b>\r\nBcc: evil@example.com" });
    const head = mime.split("\r\n\r\n")[0]!;
    expect(head.split("\r\n").some((l) => /^Bcc:/i.test(l))).toBe(false);
  });
});
