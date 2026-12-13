# ADR-035: Supabase's new API keys, with the legacy names as a fallback

- **Status:** Accepted
- **Date:** 13 Dec 2026
- **Requirement:** GOAL G-PLT-1 (sign-in), G-PLT-2 (members), G-PLT-7 (backups); `docs/SETUP.md` §2a

## Context

Supabase retires the legacy `anon` and `service_role` keys in early 2027 (its migration guide, read 13 Dec 2026). Their replacements are the publishable key (`sb_publishable_…`) and the secret key (`sb_secret_…`). The new keys are short strings, not JWTs; the secret key must go on the `apikey` header, not as `Authorization: Bearer`, and Supabase refuses it from a browser. Inquira used the anon key for sign-in and the service_role key, sent on both headers, for the Auth admin API (adding members), Storage (documents, backups) and the seed.

## Problem

Move to the new keys without breaking the live site on the day the code changes, since the owner sets the new values in Vercel afterwards.

## Options

1. Rename the variables and require the new keys at once. The site stops signing people in until the owner updates Vercel.
2. **Read the new names first and the legacy names while the new ones are empty**, send each key the way its kind needs, and tell owners while a legacy key is in use.
3. Keep the legacy names and put new keys in them. Works, but the names would mislead, and the legacy header handling would send a secret key as a Bearer token.

## Decision

Option 2. `supabaseKeys()` in `src/lib/env.ts` is the one place that picks a key: `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` else `NEXT_PUBLIC_SUPABASE_ANON_KEY`; `SUPABASE_SECRET_KEY` else `SUPABASE_SERVICE_ROLE_KEY`. `supabaseKeyHeaders()` sends a new key on `apikey` only and a legacy JWT on both headers. The browser sign-in client reads the two public names written out in full, so the build inlines them. Owners and admins see a note on every page while a legacy key is in use. The secret scan already rejects `sb_secret_…` in git.

## Reasoning

The switch is two Vercel variables and a redeploy for the owner, done when convenient before the deadline, with a visible reminder until then. Nothing else changes: the database connection (`DATABASE_URL`), the scheduler (`CRON_SECRET`) and the migration scripts (`SUPABASE_ACCESS_TOKEN`) do not use these keys.

## Consequences

- After the owner sets the new keys and disables the legacy ones in Supabase, the fallback reads nothing; it can be removed once no deployment needs it.
- JWT signing keys (a separate, optional Supabase migration) are not touched; sign-in sessions are checked through Supabase Auth as before.
