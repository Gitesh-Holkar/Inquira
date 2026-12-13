import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1).default("postgres://postgres:postgres@127.0.0.1:54322/postgres"),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  /** Supabase's publishable key (sb_publishable_…), safe in the browser. Replaces the legacy anon key. */
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  /** Supabase's secret key (sb_secret_…), server only. Replaces the legacy service_role key. */
  SUPABASE_SECRET_KEY: z.string().optional(),
  /** Legacy keys, read only until the new ones are set; Supabase retires them in early 2027 (supabaseKeys). */
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  APP_URL: z.string().url().default("http://localhost:3000"),
  APP_ENCRYPTION_KEY: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  /** supabase (cloud), local (own passwords, for running on your own computer), dev (local development and tests only). */
  AUTH_MODE: z.enum(["supabase", "local", "dev"]).optional(),
  /** Where uploaded documents are kept: Supabase Storage or a folder on disk (src/modules/documents/storage.ts). */
  FILE_STORAGE: z.enum(["supabase", "disk"]).optional(),
  FILE_STORAGE_DIR: z.string().optional(),
  DB_POOL_MAX: z.coerce.number().int().positive().default(5),
  NODE_ENV: z.string().default("development"),
  VERCEL: z.string().optional(),
});

export type Env = z.infer<typeof schema>;
let cached: Env | null = null;

/** Parsed lazily so `next build` doesn't need runtime secrets. */
export function env(): Env {
  if (!cached) {
    // Treat empty strings (common in dashboards and .env files) as "not set".
    const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ""));
    cached = schema.parse(raw);
  }
  return cached;
}

export function resetEnvCache() {
  cached = null;
}

/**
 * Development sign-in (ADR-011) is for local development and tests only. It is refused in every
 * deployed build: a production build or any Vercel deployment. No other switch exists, and none may
 * be added (GOAL G-PLT-1, AGENTS.md rule 5); tests/sign-in.test.ts fails if one appears.
 */
export function isDevAuth(): boolean {
  const e = env();
  if (e.AUTH_MODE !== "dev") return false;
  if (e.NODE_ENV === "production") return false;
  if (e.VERCEL) return false;
  return true;
}

/** Local sign-in (src/lib/local-auth.ts): real passwords, allowed in any build. */
export function isLocalAuth(): boolean {
  return env().AUTH_MODE === "local";
}

export function appUrl(): string {
  return env().APP_URL.replace(/\/$/, "");
}

/**
 * Supabase API keys (docs/SETUP.md section 2). Supabase retires the legacy `anon` and `service_role` keys in
 * early 2027; their replacements are the publishable key (`sb_publishable_…`) and the secret key
 * (`sb_secret_…`). The new names win; the legacy names are read only while the new ones are not set, so a
 * deployment keeps working through the switch. `legacy` lists the variables still in use that hold a legacy
 * key (also a new name holding an old `eyJ…` key), for the notice owners see.
 */
export function supabaseKeys(e: Env = env()): { publishable?: string; secret?: string; legacy: string[] } {
  const publishable = e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? e.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const secret = e.SUPABASE_SECRET_KEY ?? e.SUPABASE_SERVICE_ROLE_KEY;
  const legacy: string[] = [];
  if (publishable && isLegacySupabaseKey(publishable)) legacy.push(e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ? "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" : "NEXT_PUBLIC_SUPABASE_ANON_KEY");
  if (secret && isLegacySupabaseKey(secret)) legacy.push(e.SUPABASE_SECRET_KEY ? "SUPABASE_SECRET_KEY" : "SUPABASE_SERVICE_ROLE_KEY");
  return { publishable, secret, legacy };
}

/** Legacy Supabase keys are JWTs ("eyJ…"); the new ones are short strings starting with "sb_". */
export const isLegacySupabaseKey = (key: string) => key.startsWith("eyJ");

/**
 * Headers for calling Supabase's APIs (Auth admin, Storage) with a key. The new secret key goes on `apikey`
 * only: it is not a JWT, so it must not be sent as `Authorization: Bearer` (Supabase's migration guide).
 * A legacy JWT key keeps both headers, as before.
 */
export function supabaseKeyHeaders(key: string): Record<string, string> {
  return isLegacySupabaseKey(key) ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
}
