"use client";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/primitives";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { isStaleVersion } from "@/lib/stale-version";

/** A page opened before a new version went live asks for a reload (see `isStaleVersion`); anything else gets the generic message. */
export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  if (isStaleVersion(error)) {
    return (
      <EmptyState icon={<RefreshCw />} title="Inquira was updated while this page was open"
        action={<Button onClick={() => window.location.reload()}><RefreshCw />Reload the page</Button>}>
        What you just did was not saved. Reload the page, then do it again.
      </EmptyState>
    );
  }
  return (
    <EmptyState icon={<AlertTriangle />} title="This page couldn't load" action={<Button onClick={reset}>Try again</Button>}>
      Something went wrong on our side. Your data is safe. If it keeps happening, check Settings → Integrations or the server logs.
    </EmptyState>
  );
}
