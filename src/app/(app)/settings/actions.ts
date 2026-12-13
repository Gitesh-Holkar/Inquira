"use server";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { runAction } from "@/lib/actions";
import { renameOrganization, updateOrgSettings } from "@/modules/core/service";
import { disconnectTradeIndia, saveTradeIndiaCredentials, syncTradeIndia, testTradeIndiaConnection } from "@/modules/sources/tradeindia/service";
import { disconnectGmail, saveGmailClient, startGmailConnect, syncGmail } from "@/modules/sources/gmail/service";
import { createIndiaMartPushAddress, disconnectIndiaMart, saveIndiaMartKey, syncIndiaMart, testIndiaMartConnection } from "@/modules/sources/indiamart/service";
import { createMcpToken, revokeMcpToken } from "@/modules/mcp/service";
import { createClassificationRule, moveClassificationRule, updateClassificationRule } from "@/modules/email/service";
import { updateBuyleadRules } from "@/modules/buyleads/service";
import { authorize } from "@/modules/core/permissions";
import { removeAiKey, saveAiTier, testAiTier, type saveAiTierInput } from "@/modules/ai/service";
import { createOutboundRule, removeOutboundRule, saveOutboundSettings } from "@/modules/outbound/service";
import { backupNow } from "@/modules/backup/service";
import type { OutboundSettings } from "@/modules/outbound/types";
import type { z } from "zod";
import { changeMemberRole, createSignInLink, inviteMember, removeMember, setMemberAccess, setMemberPhone } from "@/modules/core/members";
import type { AbilityId } from "@/modules/core/permissions";
import type { Role } from "@/modules/core/types";

const done = <T,>(r: Awaited<ReturnType<typeof runAction<T>>>) => { revalidatePath("/settings"); revalidatePath("/", "layout"); return r; };

export async function saveTradeIndiaAction(input: { userId: string; profileId: string; key: string }) {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => saveTradeIndiaCredentials(s.ctx, input)));
}
export async function testTradeIndiaAction() {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => testTradeIndiaConnection(s.ctx, {})));
}
export async function syncNowAction(provider: "gmail" | "tradeindia" | "indiamart") {
  const s = await requireSession("sync.run");
  return done(await runAction(async () => {
    authorize(s.ctx, "sync.run");
    const sys = { orgId: s.ctx.orgId, actor: { kind: "system" as const, job: `manual:${provider}` } };
    return provider === "gmail" ? syncGmail(sys) : provider === "indiamart" ? syncIndiaMart(sys) : syncTradeIndia(sys);
  }));
}
export async function saveGmailClientAction(input: { clientId: string; clientSecret: string }) {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => saveGmailClient(s.ctx, input)));
}
export async function connectGmailAction() {
  const s = await requireSession("integrations.manage");
  return runAction(() => startGmailConnect(s.ctx, {}));
}
export async function disconnectGmailAction() {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => disconnectGmail(s.ctx, {})));
}
export async function createTokenAction(name: string, expiresInDays: number | null) {
  const s = await requireSession("mcp_tokens.manage");
  return done(await runAction(() => createMcpToken(s.ctx, { name, expiresInDays })));
}
export async function revokeTokenAction(id: string) {
  const s = await requireSession("mcp_tokens.manage");
  return done(await runAction(() => revokeMcpToken(s.ctx, { id })));
}
export async function createRuleAction(input: { name: string; matchType: "sender_email" | "sender_domain" | "subject_contains" | "body_contains"; pattern: string; action: "ignore" | "needs_review" | "international" | "inquiry" }) {
  const s = await requireSession("rules.write");
  return done(await runAction(() => createClassificationRule(s.ctx, { ...input, enabled: true, applyToReviewQueue: input.action === "ignore" })));
}
/** Settings → Email rules → ↑ / ↓. */
export async function moveRuleAction(id: string, direction: "up" | "down") {
  const s = await requireSession("rules.write");
  return done(await runAction(() => moveClassificationRule(s.ctx, { id, direction })));
}
export async function updateRuleAction(id: string, patch: { enabled?: boolean; deleted?: boolean }) {
  const s = await requireSession("rules.write");
  return done(await runAction(() => updateClassificationRule(s.ctx, { id, ...patch })));
}
export async function saveBuyleadRulesAction(input: Parameters<typeof updateBuyleadRules>[1]) {
  const s = await requireSession("buylead.rules.write");
  return done(await runAction(() => updateBuyleadRules(s.ctx, input)));
}
export async function saveOrgAction(input: { quoteValidityDays: number; defaultPriceBasis: string; paymentTerms: string; removeRepliedAfterDays?: number | null; samplePolicy?: { freeSampleSize: string | null; requiredDetails: string[]; note: string | null } }) {
  const s = await requireSession("settings.write");
  return done(await runAction(() => updateOrgSettings(s.ctx, input)));
}

/** Settings → Organisation → Company name (owners only). */
export async function renameOrgAction(name: string) {
  const s = await requireSession("settings.write");
  return done(await runAction(() => renameOrganization(s.ctx, { name })));
}

/** Settings → TradeIndia / IndiaMART → Disconnect. */
export async function disconnectTradeIndiaAction() {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => disconnectTradeIndia(s.ctx, {})));
}
export async function disconnectIndiaMartAction() {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => disconnectIndiaMart(s.ctx, {})));
}

export async function inviteMemberAction(input: { email: string; role: Role }) {
  const s = await requireSession("members.manage");
  const r = await runAction(() => inviteMember(s.ctx, input));
  revalidatePath("/settings");
  return r.ok ? { ok: true as const, data: { accountKind: r.data.accountKind, setupLink: r.data.setupLink } } : r;
}
export async function changeMemberRoleAction(memberId: string, role: Role) {
  const s = await requireSession("members.manage");
  const r = await runAction(() => changeMemberRole(s.ctx, { memberId, role }));
  revalidatePath("/settings");
  return r.ok ? { ok: true as const } : r;
}
export async function removeMemberAction(memberId: string) {
  const s = await requireSession("members.manage");
  const r = await runAction(() => removeMember(s.ctx, { memberId }));
  revalidatePath("/settings");
  return r.ok ? { ok: true as const } : r;
}
export async function setMemberAccessAction(memberId: string, abilities: AbilityId[]) {
  const s = await requireSession("members.manage");
  const r = await runAction(() => setMemberAccess(s.ctx, { memberId, abilities }));
  revalidatePath("/settings");
  return r.ok ? { ok: true as const } : r;
}
/** Settings → Members → Work phone: an IndiaMART call answered on this number shows the member as "Handled by". */
export async function setMemberPhoneAction(memberId: string, phone: string) {
  const s = await requireSession("members.manage");
  const r = await runAction(() => setMemberPhone(s.ctx, { memberId, phone }), phone.trim() ? "Phone saved" : "Phone removed");
  revalidatePath("/settings");
  return r.ok ? { ok: true as const } : r;
}
export async function createSignInLinkAction(memberId: string) {
  const s = await requireSession("members.manage");
  const r = await runAction(() => createSignInLink(s.ctx, { memberId }));
  return r.ok ? { ok: true as const, data: { url: r.data.url, expires: r.data.expires.toISOString() } } : r;
}
export async function saveIndiaMartKeyAction(key: string) {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => saveIndiaMartKey(s.ctx, { key })));
}
export async function testIndiaMartAction() {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => testIndiaMartConnection(s.ctx, {})));
}
export async function createIndiaMartPushAddressAction() {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => createIndiaMartPushAddress(s.ctx, {})));
}

export async function saveAiTierAction(input: z.input<typeof saveAiTierInput>) {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => saveAiTier(s.ctx, input)));
}
export async function testAiTierAction(tier: "basic" | "advanced") {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => testAiTier(s.ctx, { tier })));
}
export async function removeAiKeyAction(tier: "basic" | "advanced") {
  const s = await requireSession("integrations.manage");
  return done(await runAction(() => removeAiKey(s.ctx, { tier })));
}

export async function saveSendingAction(input: OutboundSettings) {
  const s = await requireSession("settings.write");
  return done(await runAction(() => saveOutboundSettings(s.ctx, input)));
}
/** Settings → Sending → Team hold rules → Add rule. */
export async function createOutboundRuleAction(input: { matchType: "buyer_email" | "buyer_domain" | "buyer_phone" | "product" | "text_contains"; pattern: string; note: string }) {
  const s = await requireSession("settings.write");
  return done(await runAction(() => createOutboundRule(s.ctx, { matchType: input.matchType, pattern: input.pattern, note: input.note || null })));
}

export async function removeOutboundRuleAction(id: string) {
  const s = await requireSession("settings.write");
  return done(await runAction(() => removeOutboundRule(s.ctx, { id })));
}

export async function backupNowAction() {
  const s = await requireSession("settings.read");
  return done(await runAction(() => backupNow(s.ctx), "Backup made"));
}

