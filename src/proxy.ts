import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC = [/^\/login/, /^\/auth\//, /^\/api\//, /^\/\.well-known\//, /^\/_next\//, /^\/favicon/, /^\/icon/, /^\/manifest/];

/** Refreshes the Supabase session cookie and sends signed-out users to /login. */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  // Public paths (login, auth callbacks, APIs with their own auth, OAuth discovery) need no
  // session check — skipping it keeps MCP and cron calls fast and off Supabase Auth.
  if (PUBLIC.some((re) => re.test(path))) return NextResponse.next({ request });
  let response = NextResponse.next({ request });

  const devMode = process.env.AUTH_MODE === "dev" && process.env.NODE_ENV !== "production" && !process.env.VERCEL;
  let signedIn = false;
  // The publishable key, or the legacy anon key until it is set (src/lib/env.ts, supabaseKeys).
  const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (devMode) {
    signedIn = !!request.cookies.get("inquira_dev_session")?.value;
  } else if (process.env.AUTH_MODE === "local") {
    // Local sign-in: the cookie is verified on every page (src/lib/auth.ts); here it only has to exist.
    signedIn = !!request.cookies.get("inquira_session")?.value;
  } else if (process.env.NEXT_PUBLIC_SUPABASE_URL && supabasePublishableKey) {
    const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, supabasePublishableKey, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          for (const { name, value } of list) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of list) response.cookies.set(name, value, options);
        },
      },
    });
    const { data } = await supabase.auth.getUser();
    signedIn = !!data.user;
  }

  if (!signedIn) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = path === "/" ? "" : `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  // Skip all Next internals (static files, image optimiser, dev HMR websocket) and static assets.
  matcher: ["/((?!_next/|favicon.ico|icon.svg|.*\.(?:png|svg|jpg|jpeg|ico|webp|css|js|map)$).*)"],
};
