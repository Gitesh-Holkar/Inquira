import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { env, supabaseKeys } from "@/lib/env";

export function supabaseConfigured() {
  return !!(env().NEXT_PUBLIC_SUPABASE_URL && supabaseKeys().publishable);
}

/** Supabase client bound to the request cookies (Server Components, actions, route handlers). */
export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(env().NEXT_PUBLIC_SUPABASE_URL!, supabaseKeys().publishable!, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Called from a Server Component: the proxy refreshes cookies instead.
        }
      },
    },
  });
}
