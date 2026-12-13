/**
 * Whether an error means the page was opened before a new version went live: its server actions no longer exist,
 * so Next.js answers "Server action not found" (or an unexpected response) and nothing was saved. The error page
 * then asks for a full reload instead of showing the generic message.
 */
export function isStaleVersion(e: { message?: string } | undefined): boolean {
  return /server action not found|failed to find server action|unexpected response was received from the server/i.test(e?.message ?? "");
}
