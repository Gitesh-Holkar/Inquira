/**
 * LOCAL DEMO DATA ONLY. Loads the anonymised email fixtures through the real ingest pipeline
 * (parsers → classification → leads), plus a few buy-lead decisions and one rate marked "to check"
 * (as an import marks an unclear line), so every screen has content.
 * Refuses to run against anything but a localhost database.
 *   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54322/inquira_dev npm run demo:data
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { withSystemTx, closeDb } from "@/db/client";
import { listOrgIdsInternal, getIntegrationInternal, updateIntegrationInternal } from "@/modules/core/service";
import { ingestMessageInternal } from "@/modules/email/service";
import { logBuyleadDecision } from "@/modules/buyleads/service";
import { listLeads, updateLeadStatus, addLeadNote, upsertLeadInternal } from "@/modules/leads/service";
import { listMembers, setMemberPhone } from "@/modules/core/members";
import { normalizeIndiaMart } from "@/modules/sources/indiamart/normalize";
import { getCurrentRates, updateRates } from "@/modules/catalog/service";
import type { Ctx } from "@/modules/core/types";

const url = process.env.DATABASE_URL ?? "";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) {
  console.error("Refusing: demo data is for a local database only (DATABASE_URL must point at localhost).");
  process.exit(1);
}

type Fixture = { id: string; from: string; to: string[]; subject: string; date: string; text: string | null; html: string | null; headers?: Record<string, string>; labels?: string[] };

try {
  const [orgId] = await withSystemTx((tx) => listOrgIdsInternal(tx));
  if (!orgId) throw new Error("No organisation. Run npm run db:seed first.");
  const ctx: Ctx = { orgId, actor: { kind: "system", job: "demo-data" } };
  const dir = path.join(process.cwd(), "fixtures/emails");
  const now = Date.now();
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  let i = 0;
  for (const f of files) {
    const fx = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Fixture;
    const from = fx.from.match(/<([^>]+)>/)?.[1] ?? fx.from;
    const fromName = fx.from.includes("<") ? fx.from.replace(/<[^>]+>/, "").trim() : null;
    // Spread over the last ~30 hours so "today" and relative times look realistic.
    const receivedAt = new Date(now - (i++ * 105 + 7) * 60_000);
    const r = await withSystemTx((tx) => ingestMessageInternal(tx, ctx, {
      gmailMessageId: `demo-${fx.id}`, gmailThreadId: `demo-thread-${fx.id}`, rfcMessageId: `<demo-${fx.id}@mail.example>`,
      fromEmail: from.toLowerCase(), fromName, toEmails: fx.to, ccEmails: [], subject: fx.subject, snippet: (fx.text ?? "").slice(0, 120),
      text: fx.text, html: fx.html, labelIds: fx.labels ?? ["INBOX"], headers: fx.headers ?? {}, receivedAt,
    }, { ownAddresses: ["sales@seller.example"] }));
    console.log(`${fx.id.padEnd(36)} → ${r.duplicate ? "already loaded" : r.classification}${r.leadCreated ? " (lead)" : ""}`);
  }
  await withSystemTx(async (tx) => {
    const g = await getIntegrationInternal(tx, orgId, "gmail");
    await updateIntegrationInternal(tx, ctx, g.id, { status: "not_connected" });
  });
  const leads = await listLeads(ctx, { pageSize: 50, international: "all" });
  const first = leads.items.find((l) => !l.isInternational && l.status === "new");
  if (first) {
    await updateLeadStatus(ctx, { leadId: first.id, status: "contacted", reason: "Called; wants COA and rate" });
    await addLeadNote(ctx, { leadId: first.id, body: "Spoke on phone. Needs sample of 200 g first." });
  }
  // One call through IndiaMART's API (who answered, for how long), answered on the owner's work phone (all invented).
  const [owner] = await listMembers(ctx, {});
  if (owner && !owner.phone) await setMemberPhone(ctx, { memberId: owner.id, phone: "+919000009901" });
  const ist = new Date(now - 50 * 60_000 + 5.5 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
  const call = normalizeIndiaMart({
    UNIQUE_QUERY_ID: "DEMO-CALL-1", QUERY_TYPE: "P", QUERY_TIME: ist, SENDER_NAME: "Nikhil Joshi", SENDER_MOBILE: "+91-9000001501", SENDER_EMAIL: "",
    SENDER_COMPANY: "Joshi Bakery Supplies", SENDER_CITY: "Nashik", SENDER_STATE: "Maharashtra", SENDER_COUNTRY_ISO: "IN",
    QUERY_PRODUCT_NAME: "Soy Protein Isolate", QUERY_MESSAGE: "", CALL_DURATION: "134", RECEIVER_MOBILE: "+91-9000009901",
  });
  if (call) await withSystemTx((tx) => upsertLeadInternal(tx, ctx, call));
  for (const d of [
    { lead_title: "Pea Protein Isolate 500 kg, Pune", product: "Pea Protein Isolate", location: "Pune, MH", quantity: "500 kg", decision: "would_contact" as const, reason: "Matches pea protein; Maharashtra; qty in range" },
    { lead_title: "Potato starch production plant", product: "Potato Starch", location: "Sidhpur, GJ", decision: "skipped" as const, reason: "Excluded term: production plant" },
  ]) await logBuyleadDecision(ctx, d);
  // One rate marked "to check", so the Rates screen shows the Confirm badge and its flow.
  const toCheck = (await getCurrentRates(ctx, {})).find((r) => r.pricePerKgInr && !r.needsConfirmation && r.productName === "Soya Isoflavones")
    ?? (await getCurrentRates(ctx, {})).find((r) => r.pricePerKgInr && !r.needsConfirmation);
  if (toCheck) {
    await updateRates(ctx, { items: [{
      gradeId: toCheck.gradeId, pricePerKgInr: toCheck.pricePerKgInr!, gstPercent: toCheck.gstPercent!, priceBasis: toCheck.priceBasis!,
      moqKg: toCheck.moqKg, packSize: toCheck.packSize, needsConfirmation: true, note: "Demo: marked to check",
    }] });
  }
  console.log("Demo data loaded.");
} finally {
  await closeDb();
}
