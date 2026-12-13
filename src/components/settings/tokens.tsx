"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Alert, Badge, Field, Input, Select } from "@/components/ui/primitives";
import { formatDateTime, formatRelative } from "@/lib/format";
import { CopyButton } from "@/components/leads/actions";
import { createTokenAction, revokeTokenAction } from "@/app/(app)/settings/actions";

export type TokenView = { id: string; name: string; kind: string; tokenPrefix: string; createdAt: string; lastUsedAt: string | null; expiresAt: string | null; revokedAt: string | null };

/**
 * Settings → Claude / MCP. The connector (claude.ai web, desktop, mobile: sign in and Allow, no token) comes first,
 * because that is how a team uses Claude (owner, 13 Dec 2026). Below: who has access, each revocable. Tokens to paste
 * by hand are only for developer tools that cannot show a sign-in page (Claude Code in a terminal, the MCP
 * Inspector, scripts), so creating one sits folded away under "For developers".
 */
export function McpTokens({ tokens, mcpUrl }: { tokens: TokenView[]; mcpUrl: string }) {
  const [shown, setShown] = useState<{ name: string; token: string } | null>(null);
  const [pending, start] = useTransition();
  const active = tokens.filter((t) => !t.revokedAt && !(t.expiresAt && new Date(t.expiresAt) < new Date()));
  const old = tokens.filter((t) => !active.includes(t));
  const row = (t: TokenView) => (
    <li key={t.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2 text-sm">
      <span className="font-medium">{t.kind === "oauth" ? "Claude" : t.name}</span>
      <Badge tone={t.kind === "oauth" ? "info" : "neutral"}>{t.kind === "oauth" ? "Connector (signed in)" : "Developer token"}</Badge>
      {t.revokedAt ? <Badge tone="danger">Revoked</Badge> : t.expiresAt && new Date(t.expiresAt) < new Date() ? <Badge tone="warning">Expired</Badge> : <Badge tone="success">Active</Badge>}
      <span className="text-xs text-muted">since {formatDateTime(t.createdAt)} · {t.lastUsedAt ? `last used ${formatRelative(t.lastUsedAt)}` : "never used"}</span>
      {!t.revokedAt ? (
        <ConfirmDialog trigger={<Button variant="ghost" size="sm" className="ml-auto text-danger">Revoke</Button>} danger title={`Revoke ${t.kind === "oauth" ? "this Claude connection" : `“${t.name}”`}?`}
          description={t.kind === "oauth" ? "Claude loses access at once. To use Inquira from Claude again, click Connect on the connector in Claude." : "Anything using this token loses access at once. This can't be undone."}
          confirmLabel="Revoke"
          onConfirm={() => start(async () => { const r = await revokeTokenAction(t.id); if (r.ok) toast.success("Access revoked"); else toast.error(r.error); })} />
      ) : null}
    </li>
  );
  return (
    <div className="grid gap-6">
      <section aria-labelledby="mcp-connect" className="grid gap-3">
        <h3 id="mcp-connect" className="text-sm font-semibold">Connect Claude (web, desktop app, phone)</h3>
        <ol className="grid list-decimal gap-1 pl-5 text-sm">
          <li>In Claude: <strong>Settings → Connectors → Add custom connector</strong>.</li>
          <li>Name <strong>Inquira</strong>, and this address:</li>
        </ol>
        <div className="flex flex-wrap items-center gap-2 pl-5">
          <code className="break-all rounded bg-surface-2 px-2 py-1 text-sm">{mcpUrl}</code>
          <CopyButton value={mcpUrl} label="connector address" />
        </div>
        <ol start={3} className="grid list-decimal gap-1 pl-5 text-sm">
          <li>Click <strong>Connect</strong>, sign in to Inquira and click <strong>Allow</strong>. No token is needed.</li>
        </ol>
        <p className="text-xs text-muted">Claude can read leads and rates, add notes, change a status, sort review emails and create Gmail drafts. It can&apos;t delete, change rates or settings, see keys, or send anything. Everything it does is in the history as Claude.</p>
      </section>

      <section aria-labelledby="mcp-access" className="grid gap-2">
        <h3 id="mcp-access" className="text-sm font-semibold">Who has access</h3>
        {active.length === 0 ? <p className="text-sm text-muted">Nothing is connected yet.</p> : <ul className="grid gap-2" aria-label="Active access">{active.map(row)}</ul>}
        {old.length ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">Revoked or expired ({old.length})</summary>
            <ul className="mt-2 grid gap-2">{old.map(row)}</ul>
          </details>
        ) : null}
      </section>

      <details className="rounded-lg border border-border p-3" open={!!shown}>
        <summary className="cursor-pointer text-sm font-semibold">For developers (optional): tokens</summary>
        <div className="mt-3 grid gap-3">
          <p className="text-sm text-muted">Not needed for Claude on the web, desktop or phone. A token is only for tools that can&apos;t show a sign-in page: Claude Code in a terminal, the MCP Inspector or your own scripts (sent as <code>Authorization: Bearer …</code>). Treat it like a password.</p>
          {shown ? (
            <Alert tone="warning" title={`Copy the token for “${shown.name}” now — it won't be shown again`}>
              <code className="mt-1 block break-all rounded bg-surface px-2 py-1 text-foreground">{shown.token}</code>
              <div className="mt-2 flex gap-2"><CopyButton value={shown.token} label="token" /><Button variant="ghost" onClick={() => setShown(null)}>Done</Button></div>
            </Alert>
          ) : null}
          <form className="grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-end" onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const fd = new FormData(form);
            const name = String(fd.get("name") ?? "");
            const exp = String(fd.get("expires") ?? "");
            start(async () => {
              const r = await createTokenAction(name, exp ? Number(exp) : null);
              if (r.ok) { setShown({ name: r.data.name, token: r.data.token }); form.reset(); } else toast.error(r.error);
            });
          }}>
            <Field label="Token name" htmlFor="tok-name" hint="Shown in the history as mcp:<name>"><Input id="tok-name" name="name" required minLength={2} maxLength={60} placeholder="claude-code-laptop" /></Field>
            <Field label="Expires" htmlFor="tok-exp"><Select id="tok-exp" name="expires" defaultValue="90"><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option><option value="">Never</option></Select></Field>
            <Button type="submit" variant="outline" disabled={pending}>Create token</Button>
          </form>
        </div>
      </details>
    </div>
  );
}
