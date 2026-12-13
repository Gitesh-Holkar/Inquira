/**
 * Supabase's new API keys (early-2027 retirement of the legacy anon and service_role keys): the new names win,
 * the legacy names keep a site working until they are set, and a new secret key is never sent as a Bearer token.
 */
import { describe, expect, it } from "vitest";
import { findOrCreateSupabaseUser } from "./accounts";
import { supabaseKeyHeaders, supabaseKeys, type Env } from "./env";
import { supabaseStore } from "@/modules/documents/storage";

const LEGACY = ["eyJhbGciOiJIUzI1NiJ9", "eyJyb2xlIjoic2VydmljZSJ9", "fake-signature"].join(".");
const base = { DATABASE_URL: "x", APP_URL: "http://localhost:3000", DB_POOL_MAX: 5, NODE_ENV: "test" } as Env;

describe("Supabase keys", () => {
  it("prefers the new keys and falls back to the legacy names until they are set", () => {
    expect(supabaseKeys({ ...base, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_new", NEXT_PUBLIC_SUPABASE_ANON_KEY: LEGACY, SUPABASE_SECRET_KEY: "sb_secret_new", SUPABASE_SERVICE_ROLE_KEY: LEGACY }))
      .toEqual({ publishable: "sb_publishable_new", secret: "sb_secret_new", legacy: [] });
    expect(supabaseKeys({ ...base, NEXT_PUBLIC_SUPABASE_ANON_KEY: LEGACY, SUPABASE_SERVICE_ROLE_KEY: LEGACY }))
      .toEqual({ publishable: LEGACY, secret: LEGACY, legacy: ["NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"] });
    // An old JWT pasted under a new name still counts as a legacy key.
    expect(supabaseKeys({ ...base, SUPABASE_SECRET_KEY: LEGACY }).legacy).toEqual(["SUPABASE_SECRET_KEY"]);
    expect(supabaseKeys(base)).toEqual({ publishable: undefined, secret: undefined, legacy: [] });
  });

  it("sends a new secret key on apikey only, a legacy key on both headers", () => {
    expect(supabaseKeyHeaders("sb_secret_abc")).toEqual({ apikey: "sb_secret_abc" });
    expect(supabaseKeyHeaders(LEGACY)).toEqual({ apikey: LEGACY, Authorization: `Bearer ${LEGACY}` });
  });

  it("the Auth admin and Storage calls use those headers", async () => {
    const seen: Headers[] = [];
    const f = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Headers(init?.headers));
      return new Response(JSON.stringify({ users: [{ id: "u1", email: "a@example.com" }] }), { status: 200 });
    }) as typeof fetch;
    expect(await findOrCreateSupabaseUser({ url: "https://ref.supabase.co", serviceKey: "sb_secret_abc" }, "a@example.com", f)).toEqual({ id: "u1", created: false });
    await supabaseStore({ url: "https://ref.supabase.co", serviceKey: "sb_secret_abc" }, f).put("00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002.pdf", new Uint8Array([1]), "application/pdf");
    expect(seen).toHaveLength(2);
    for (const h of seen) {
      expect(h.get("apikey")).toBe("sb_secret_abc");
      expect(h.get("authorization")).toBeNull();
    }
  });
});
