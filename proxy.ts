import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ── OAuth safety net ─────────────────────────────────────────────────────
  // Supabase falls back to the project "Site URL" when the redirect target is
  // not in its allow list, so the ?code= can land on "/" (or any other page)
  // instead of /auth/callback. Catch it here and forward to the real callback
  // so the code exchange still completes. API routes are excluded so their own
  // handlers are never rewritten; static files are excluded by the matcher.
  if (!pathname.startsWith("/api") && pathname !== "/auth/callback") {
    const code = request.nextUrl.searchParams.get("code");
    if (code) {
      const callbackUrl = request.nextUrl.clone();
      callbackUrl.pathname = "/auth/callback";
      callbackUrl.search = "";
      callbackUrl.searchParams.set("code", code);
      const next = request.nextUrl.searchParams.get("next");
      if (next) callbackUrl.searchParams.set("next", next);
      return NextResponse.redirect(callbackUrl);
    }
  }

  // OAuth / email plumbing endpoints (e.g. /auth/callback) read the session
  // themselves. Running a redundant `getUser()` here would add a full round
  // trip to Supabase on the critical login path, so skip them entirely.
  if (pathname.startsWith("/auth/")) {
    return NextResponse.next({ request });
  }

  // Protected routes: /dashboard, /jobs, /resume, /profile, /application-status, /billing
  const protectedRoutes = ["/dashboard", "/jobs", "/resume", "/profile", "/application-status", "/billing"];
  const isProtectedRoute = protectedRoutes.some(route => pathname.startsWith(route));

  // Auth pages that should bounce an already-signed-in user to the dashboard.
  // /forgot-password and /reset-password are intentionally omitted so users can
  // initiate or complete a password recovery flow even if a session cookie exists.
  const authPages = ["/login", "/signup"];
  const isAuthPage = authPages.includes(pathname);

  // Public routes (marketing, docs, etc.) need neither a session nor a refresh.
  // Returning early avoids a Supabase round trip on every page view.
  if (!isProtectedRoute && !isAuthPage) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Single session refresh + user lookup per request.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (isProtectedRoute && !user) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/login";
    redirectUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(redirectUrl);
  }

  if (isAuthPage && user) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = "/dashboard";
    return NextResponse.redirect(redirectUrl);
  }

  // Profile completeness gating:
  // Redirect from /dashboard, /dashboard/jobs and /jobs to /dashboard/profile if required fields are missing.
  // /dashboard/resume, /dashboard/profile, and public routes stay accessible.
  const gatedPaths = ["/dashboard", "/dashboard/", "/dashboard/jobs", "/dashboard/jobs/", "/jobs", "/jobs/"];
  const isGatedPath = gatedPaths.includes(pathname);

  if (isGatedPath && user) {
    const [profileRes, skillsRes, expRes, eduRes, certRes] = await Promise.all([
      supabase.from("profiles").select("full_name, email, phone, location, summary").eq("id", user.id).maybeSingle(),
      supabase.from("skills").select("name").eq("user_id", user.id).limit(1),
      supabase.from("experiences").select("company, title, start_date").eq("user_id", user.id).limit(1),
      supabase.from("educations").select("institution, degree").eq("user_id", user.id).limit(1),
      supabase.from("certifications").select("name, issuer, issue_date, credential_url").eq("user_id", user.id),
    ]);

    const p = profileRes.data;
    const hasPersonal = Boolean(p?.full_name?.trim() && p?.email?.trim() && p?.phone?.trim() && p?.location?.trim());
    const hasSummary = Boolean(p?.summary?.trim() && p.summary.trim().length > 0);
    const hasSkills = Boolean(skillsRes.data && skillsRes.data.length > 0 && skillsRes.data[0].name?.trim());
    const hasExp = Boolean(expRes.data && expRes.data.length > 0 && expRes.data[0].company?.trim() && expRes.data[0].title?.trim() && expRes.data[0].start_date?.trim());
    const hasEdu = Boolean(eduRes.data && eduRes.data.length > 0 && eduRes.data[0].institution?.trim() && eduRes.data[0].degree?.trim());

    let certsValid = true;
    if (certRes.data && certRes.data.length > 0) {
      certsValid = certRes.data.every((c) => {
        if (!c.name?.trim() || !c.issuer?.trim() || !c.issue_date?.trim() || !c.credential_url?.trim()) return false;
        try {
          const u = new URL(c.credential_url.trim());
          return u.protocol === "http:" || u.protocol === "https:";
        } catch {
          return false;
        }
      });
    }

    if (!hasPersonal || !hasSummary || !hasSkills || !hasExp || !hasEdu || !certsValid) {
      const redirectUrl = request.nextUrl.clone();
      redirectUrl.pathname = "/dashboard/profile";
      return NextResponse.redirect(redirectUrl);
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image  (image optimisation)
     * - favicon.ico  (browser icon)
     * - api/inngest  (Inngest Cloud / dev server must reach it unauthenticated)
     * - public assets (svg, png, jpg …)
     */
    "/((?!_next/static|_next/image|favicon.ico|api/inngest|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
