import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

/**
 * Resolve the public origin the user actually hit.
 * On Vercel the app sits behind a proxy that sets x-forwarded-host/proto, so we
 * prefer those. Otherwise fall back to the request's own origin (local dev).
 */
function resolveOrigin(request: Request): string {
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (host) {
    const proto =
      request.headers.get("x-forwarded-proto") ??
      (host.startsWith("localhost") || host.startsWith("127.0.0.1")
        ? "http"
        : "https");
    return `${proto}://${host}`;
  }
  return new URL(request.url).origin;
}

/**
 * Only allow same-site relative paths. Reject protocol-relative ("//host") and
 * absolute URLs to avoid open redirects.
 */
function resolveNext(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) {
    return "/dashboard";
  }
  return next;
}

/**
 * OAuth callback handler.
 * Supabase redirects here after Google sign-in with a ?code= param.
 * We exchange the code for a session and redirect to `next` (default /dashboard).
 */
export async function GET(request: Request) {
  const t0 = performance.now();
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const next = resolveNext(searchParams.get("next"));
  const origin = resolveOrigin(request);

  if (code) {
    const supabase = await createClient();
    const tClient = performance.now();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    const tExchange = performance.now();
    console.log(
      `[callback] createClient=${Math.round(tClient - t0)}ms ` +
        `exchangeCodeForSession=${Math.round(tExchange - tClient)}ms ` +
        `total=${Math.round(tExchange - t0)}ms`
    );
    if (!error) {
      // Redirect immediately — profile rows are provisioned by the
      // `on_auth_user_created` DB trigger, so there is nothing to write here.
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  // Something went wrong — never leave a blank page. Send to login with a
  // readable error hint the login page already renders.
  return NextResponse.redirect(`${origin}/login?error=oauth_failed`);
}
